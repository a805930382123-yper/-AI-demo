import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Command } from '../src/domain/events.ts';
import { trialEvaluation } from '../src/domain/learning.ts';
import { matchResource } from '../src/domain/platform.ts';
import { peerBenchmark } from '../src/domain/trialContext.ts';
import type { StoreId } from '../src/domain/types.ts';
import { baselineTime, dayMs, initialBusinessState } from '../src/fixtures/demo.ts';
import { planFunnel, platformMatchDetails, platformOverview, platformStorePlans } from '../src/selectors/operations.ts';
import { selectStoreFacts } from '../src/selectors/storeFacts.ts';
import { dispatchCommand } from '../src/services/businessService.ts';
import { loadDemoSession, saveDemoSession } from '../src/services/persistence.ts';

const A = 'STORE-001';
const B = 'STORE-002';
const C = 'STORE-003';
const TEA = 'SKU-006';
const OOLONG = 'SKU-009';
type CommandInput<T = Command> = T extends Command ? Omit<T, 'commandId'> : never;

function flow() {
  let state = initialBusinessState();
  const commands: Command[] = [];
  const send = (command: CommandInput) => {
    const request: Command = { ...command, commandId: `r5-${commands.length}` };
    const response = dispatchCommand(state, request);
    assert.equal(response.status, 'applied', response.status === 'rejected' ? response.reason : undefined);
    state = response.state;
    commands.push(request);
  };
  const ledger = (id: StoreId = A) => state.stores.find(row => row.store.storeId === id)!;
  const draft = (origin: 'opportunity' | 'resource' = 'opportunity') => {
    send({ type: 'draft-platform-plan', resourceId: 'RES-003', origin });
    return state.plans.at(-1)!;
  };
  const publish = () => {
    const { planId, revision } = draft();
    send({ type: 'publish-platform-plan', planId, revision, targetStores: [A, B] });
    return { planId, revision };
  };
  const respond = (storeId: StoreId, action: 'view' | 'accept' | 'decline', reason?: string) => {
    const { planId, revision } = state.plans.at(-1)!;
    send({ type: 'respond-platform-plan', planId, revision, storeId, action, reason });
  };
  const reject = (command: CommandInput, commandId = 'rejected-attempt') => {
    const response = dispatchCommand(state, { ...command, commandId });
    assert.equal(response.status, 'rejected');
    assert.equal(response.state, state);
  };
  return { send, commands, ledger, draft, publish, respond, reject, state: () => state, plan: () => state.plans.at(-1)! };
}

function fulfill(run: ReturnType<typeof flow>) {
  const cart = run.ledger().carts.at(-1)!;
  run.send({ type: 'confirm-cart', storeId: A, cartId: cart.cartId, version: cart.version });
  run.send({ type: 'confirm-demo-order', storeId: A, cartId: cart.cartId, version: cart.version + 1 });
  const order = run.ledger().orders.at(-1)!;
  run.send({ type: 'advance-clock', targetTime: baselineTime + dayMs });
  run.send({ type: 'start-delivery', storeId: A, orderId: order.orderId });
  run.send({ type: 'record-receipt', storeId: A, orderId: order.orderId, receiptId: 'trial-delivery', lines: [{ skuId: TEA, units: 15 }] });
  const trial = run.ledger().tasks.find(row => row.type === 'trial')!;
  run.send({ type: 'start-task', storeId: A, taskId: trial.taskId });
  return trial.taskId;
}

test('S06 matches A and B with shared evidence from both entry points and keeps C pending', () => {
  const run = flow();
  const trial = run.state().resources.find(row => row.resourceId === 'RES-003')!;
  const matches = matchResource(run.state(), trial);
  assert.deepEqual(matches.map(row => [row.storeId, row.status, row.demandCount, row.packs]),
    [[A, 'eligible', 3, 1], [B, 'eligible', 2, 1], [C, 'pending', undefined, undefined]]);
  const peers = peerBenchmark(run.state(), TEA, '社区便利店');
  assert.deepEqual([peers.total, peers.operated.length, peers.median], [20, 12, 12]);
  assert.ok(matches[0].evidenceRefs.includes(peers.operated[0].sampleId));
  const demand = run.draft('opportunity');
  const resourceFlow = flow();
  const resource = resourceFlow.draft('resource');
  assert.deepEqual(demand.matches, resource.matches);
  assert.deepEqual(resource.targetStores, [A, B]);
  resourceFlow.reject({ type: 'publish-platform-plan', planId: resource.planId, revision: resource.revision, targetStores: [A, C] });
  assert.deepEqual([platformOverview(run.state()).connected, platformOverview(run.state()).samples, platformOverview(run.state()).active], [3, 20, 0]);
});

test('both origins share one resource plan even with different commands, and withdrawal advances the same plan to v2', () => {
  const run = flow();
  const { resourceId, planId, revision } = run.draft('opportunity');
  const retry = { type: 'draft-platform-plan', resourceId, origin: 'resource' } as const;
  run.reject(retry, 'retry-other-origin-before-publish');
  run.send({ type: 'publish-platform-plan', planId, revision, targetStores: [A, B] });
  run.reject(retry, 'retry-other-origin-after-publish');
  run.reject({ type: 'publish-platform-plan', planId, revision, targetStores: [A, B] }, 'retry-publish');
  assert.equal(run.state().plans.length, 1);
  assert.equal(platformStorePlans(run.state(), run.ledger(A)).filter(row => row.open).length, 1);
  assert.equal(platformStorePlans(run.state(), run.ledger(B)).filter(row => row.open).length, 1);
  run.send({ type: 'withdraw-platform-plan', planId, revision });
  run.reject(retry, 'retry-new-family-after-withdrawal');
  run.send({ ...retry, planId, revision });
  run.reject({ ...retry, planId, revision }, 'retry-create-v2');
  assert.equal(run.plan().planId, planId);
  assert.equal(run.plan().revision, 2);
  run.send({ type: 'publish-platform-plan', planId, revision: 2, targetStores: [A] });
  assert.deepEqual(platformStorePlans(run.state(), run.ledger(A)).map(row => [row.plan.revision, row.open]), [[1, false], [2, true]]);
  assert.equal(run.state().events.filter(event => event.type === 'platform-recorded' && event.payload.type === 'publish-platform-plan').length, 2);
});

test('published match details use current purchase authorization while retaining the original snapshot', () => {
  const run = flow();
  run.publish();
  const resource = run.state().resources.find(row => row.resourceId === run.plan().resourceId)!;
  const detail = (storeId: StoreId) => platformMatchDetails(run.state(), resource, run.plan().matches).find(row => row.storeId === storeId)!;
  assert.match(detail(B).reason, /预算 ¥80/);
  assert.equal(detail(B).packs, 1);
  assert.ok(detail(B).evidenceRefs.includes('demand-STORE-002-1'));
  run.send({ type: 'set-authorization', storeId: B, scopes: ['operations', 'ledger', 'onboarding'] });
  assert.deepEqual(detail(B), { storeId: B, storeName: run.ledger(B).store.name, status: 'excluded', reason: '门店未授权采购明细。', evidenceRefs: [] });
  assert.match(detail(A).reason, /预算 ¥150/);
  assert.match(run.plan().matches.find(row => row.storeId === B)!.reason, /预算 ¥80/);
  run.send({ type: 'set-authorization', storeId: B, scopes: ['operations', 'ledger', 'purchase', 'onboarding'] });
  assert.match(detail(B).reason, /预算 ¥80/);
});

test('replay retains legacy duplicate plan history but only the original published plan can receive responses', () => {
  const run = flow();
  const primary = run.publish();
  const legacyPlanId = 'plan-event-legacy-resource-draft';
  const legacyCommands: Command[] = [
    { type: 'draft-platform-plan', resourceId: 'RES-003', origin: 'resource', commandId: 'legacy-resource-draft' },
    { type: 'publish-platform-plan', planId: legacyPlanId, revision: 1, targetStores: [A, B], commandId: 'legacy-resource-publish' },
    { type: 'respond-platform-plan', planId: legacyPlanId, revision: 1, storeId: B, action: 'view', commandId: 'legacy-resource-view' },
  ];
  const storage = new Map<string, string>();
  const api = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) };
  saveDemoSession(api, { storeId: B, commands: [...run.commands, ...legacyCommands], business: run.state() });
  const restored = loadDemoSession(api);
  assert.equal(restored.business.plans.length, 2);
  const b = restored.business.stores[1];
  assert.deepEqual(platformStorePlans(restored.business, b).map(row => [row.plan.planId, row.open, row.response.status]),
    [[primary.planId, true, 'unseen'], [legacyPlanId, false, 'viewed']]);
  assert.deepEqual(platformStorePlans(restored.business, restored.business.stores[0]).map(row => row.plan.planId), [primary.planId]);
  assert.equal(dispatchCommand(restored.business, { type: 'respond-platform-plan', planId: legacyPlanId, revision: 1, storeId: B,
    action: 'accept', commandId: 'legacy-attempt-after-update' }).status, 'rejected');
});

test('S06 records unique views and responses, fulfills the accepted offer and leaves refusal independent', () => {
  const run = flow();
  const plan = run.publish();
  assert.equal(planFunnel(run.state(), run.plan()).acceptanceRate, null);
  run.reject({ type: 'publish-platform-plan', ...plan, targetStores: [A, B] });
  run.reject({ type: 'respond-platform-plan', ...plan, storeId: C, action: 'view' });
  run.reject({ type: 'respond-platform-plan', ...plan, storeId: A, action: 'accept' });
  run.respond(A, 'view');
  run.respond(B, 'view');
  run.reject({ type: 'respond-platform-plan', ...plan, storeId: A, action: 'view' });
  const issueId = run.ledger(B).issues.find(row => row.type === 'category-opportunity' && row.skuId === TEA)!.issueId;
  run.respond(B, 'decline', '本周暂不引入新品');
  run.respond(A, 'accept');
  run.reject({ type: 'respond-platform-plan', ...plan, storeId: A, action: 'accept' });
  assert.deepEqual(platformStorePlans(run.state(), run.ledger(A)).map(row => row.response.storeId), [A]);
  assert.equal(platformStorePlans(run.state(), run.ledger(C)).length, 0);
  assert.equal(run.ledger(B).issues.find(row => row.issueId === issueId)?.status, 'confirmed');
  assert.equal(run.ledger(B).carts.length, 0);
  assert.equal(run.ledger(B).sales.filter(row => row.source === 'simulation').length, 0);
  const before = planFunnel(run.state(), run.plan());
  assert.deepEqual([before.draftCents, before.confirmedCents, before.receivedCents], [6000, 0, 0]);
  const taskId = fulfill(run);
  const funnel = planFunnel(run.state(), run.plan());
  assert.deepEqual([funnel.eligible, funnel.reached, funnel.viewed, funnel.accepted, funnel.declined, funnel.started, funnel.acceptanceRate], [2, 2, 2, 1, 1, 1, 0.5]);
  assert.deepEqual([funnel.draftCents, funnel.confirmedCents, funnel.receivedCents], [0, 6000, 6000]);
  assert.equal(funnel.details[0].tasks[0].taskId, taskId);
  assert.equal(funnel.details[0].orders[0].orderId, run.ledger().orders.at(-1)?.orderId);
  assert.equal(run.ledger().tasks.find(row => row.taskId === taskId)?.payload.planId, plan.planId);
});

test('S07 evaluates seven days of recorded sales and records the result only on review', () => {
  const run = flow();
  run.publish();
  run.respond(A, 'view');
  run.respond(A, 'accept');
  const taskId = fulfill(run);
  const task = () => run.ledger().tasks.find(row => row.taskId === taskId)!;
  run.reject({ type: 'review-trial', storeId: A, taskId });
  assert.equal(trialEvaluation(run.ledger(), task(), run.state().clock.now).status, 'observing');
  for (const [index, units] of [2, 1, 2, 1, 2, 2, 2].entries()) {
    if (index) run.send({ type: 'advance-clock', targetTime: baselineTime + (index + 1) * dayMs });
    run.send({ type: 'record-sale', storeId: A, skuId: TEA, units, saleId: 'trial-sale-' + (index + 1) });
  }
  run.send({ type: 'advance-clock', targetTime: baselineTime + 8 * dayMs });
  run.send({ type: 'complete-task', storeId: A, taskId });
  assert.equal(run.ledger().evaluations.length, 0);
  assert.equal(trialEvaluation(run.ledger(), task(), run.state().clock.now).status, 'ready');
  run.send({ type: 'review-trial', storeId: A, taskId });
  const evaluation = run.ledger().evaluations[0];
  assert.equal(evaluation.status, 'evaluated');
  assert.equal(evaluation.expected, 0.7);
  assert.deepEqual(evaluation.trial, { received: 15, sold: 12, remaining: 3, sellThrough: 0.8,
    revenueCents: 7200, grossProfitCents: 2400, remainingCostCents: 1200 });
  assert.equal(run.ledger().inventory.find(row => row.skuId === TEA)?.total.quantity, 3);
  assert.ok(evaluation.evidenceRefs.includes('trial-delivery'));
  assert.equal(evaluation.evidenceRefs.filter(id => id.startsWith('trial-sale-')).length, 7);
  assert.equal(planFunnel(run.state(), run.plan()).reviewed, 1);
  run.reject({ type: 'review-trial', storeId: A, taskId });
});

test('first-trial memory needs explicit confirmation and correction or withdrawal recomputes the offer', () => {
  const run = flow();
  const suggestion = () => run.ledger().recommendations.find(row => row.skuId === OOLONG && row.type === 'trial' && row.status === 'pending');
  const water = () => run.ledger().recommendations.find(row => row.skuId === 'SKU-001' && row.type === 'replenish' && row.status === 'pending')?.purchase;
  const before = water();
  run.send({ type: 'record-trial-demand', storeId: A, skuId: OOLONG, capacity: 30, budgetCents: 15000 });
  assert.equal(suggestion()?.purchase?.recommendedPacks, 2);
  run.send({ type: 'propose-trial-memory', storeId: A, maxPacks: 1 });
  const memoryId = run.ledger().memories[0].memoryId;
  assert.equal(suggestion()?.purchase?.recommendedPacks, 2);
  run.send({ type: 'change-trial-memory', storeId: A, memoryId, action: 'confirm', version: 1 });
  assert.equal(suggestion()?.purchase?.recommendedPacks, 1);
  assert.deepEqual(suggestion()?.memoryRefs, [memoryId + '/2']);
  assert.deepEqual(water(), before);
  assert.equal(run.ledger(B).memories.length, 0);
  const accepted = suggestion()!;
  run.send({ type: 'add-to-cart', storeId: A, recommendationId: accepted.recommendationId, revision: accepted.revision });
  const cart = run.ledger().carts.at(-1)!;
  run.send({ type: 'confirm-cart', storeId: A, cartId: cart.cartId, version: cart.version });
  run.send({ type: 'confirm-demo-order', storeId: A, cartId: cart.cartId, version: cart.version + 1 });
  const [order] = run.ledger().orders.slice(-1);
  const task = run.ledger().tasks.find(row => row.type === 'trial')!;
  run.send({ type: 'change-trial-memory', storeId: A, memoryId, action: 'correct', version: 2, maxPacks: 0 });
  assert.equal(run.ledger().memories.at(-1)?.value, 0);
  assert.deepEqual(run.ledger().orders.at(-1), order);
  assert.deepEqual(run.ledger().tasks.find(row => row.taskId === task.taskId), task);

  const control = flow();
  control.send({ type: 'record-trial-demand', storeId: A, skuId: OOLONG, capacity: 30, budgetCents: 12000 });
  assert.equal(control.ledger().store.constraints.trialBudgetCents, 15000);
  assert.equal(control.ledger().store.constraints.trialBudgetCentsBySku?.[OOLONG], 12000);
  control.send({ type: 'propose-trial-memory', storeId: A, maxPacks: 1 });
  const controlMemory = control.ledger().memories[0].memoryId;
  control.send({ type: 'change-trial-memory', storeId: A, memoryId: controlMemory, action: 'confirm', version: 1 });
  control.send({ type: 'change-trial-memory', storeId: A, memoryId: controlMemory, action: 'withdraw', version: 2 });
  assert.equal(control.ledger().recommendations.find(row => row.skuId === OOLONG && row.status === 'pending')?.purchase?.recommendedPacks, 2);
  assert.deepEqual(control.ledger().recommendations.find(row => row.skuId === OOLONG && row.status === 'pending')?.memoryRefs, []);
});

test('P2 promotion requires consent and an explicit task, and completing it does not change inventory or report sales', () => {
  const run = flow();
  run.send({ type: 'draft-platform-plan', resourceId: 'RES-004', origin: 'resource' });
  const { planId, revision } = run.plan();
  run.send({ type: 'publish-platform-plan', planId, revision, targetStores: [A] });
  assert.equal(run.ledger().tasks.length, 0);
  run.respond(A, 'view');
  assert.equal(run.ledger().tasks.length, 0);
  const inventory = run.ledger().inventory;
  const sales = run.ledger().sales;
  run.respond(A, 'accept');
  const task = run.ledger().tasks.find(row => row.type === 'promotion')!;
  assert.equal(task.status, 'pending');
  run.send({ type: 'start-task', storeId: A, taskId: task.taskId });
  run.send({ type: 'complete-task', storeId: A, taskId: task.taskId });
  assert.equal(run.ledger().tasks.find(row => row.taskId === task.taskId)?.status, 'completed');
  assert.equal(run.ledger().inventory, inventory);
  assert.equal(run.ledger().sales, sales);
  assert.equal(run.ledger().evaluations.length, 0);
  assert.equal(planFunnel(run.state(), run.plan()).started, 1);
});

test('authorization, withdrawal and a new plan version use current access without leaking bulk plan data to the store', () => {
  const run = flow();
  const plan = run.publish();
  run.respond(B, 'view');
  run.send({ type: 'set-authorization', storeId: B, scopes: ['purchase', 'onboarding'] });
  const authorized = planFunnel(run.state(), run.plan());
  assert.deepEqual([authorized.eligible, authorized.reached, authorized.viewed], [1, 1, 0]);
  assert.equal(platformStorePlans(run.state(), run.ledger(B)).length, 0);
  assert.equal(selectStoreFacts(run.state(), B, 'admin').rows.length, 0);
  assert.ok(selectStoreFacts(run.state(), B, 'mobile').rows.length > 0);
  run.reject({ type: 'respond-platform-plan', ...plan, storeId: B, action: 'accept' });
  run.send({ type: 'withdraw-platform-plan', ...plan });
  const offer = platformStorePlans(run.state(), run.ledger(A))[0];
  assert.equal(offer.open, false);
  assert.equal('responses' in offer.plan, false);
  assert.equal('matches' in offer.plan, false);
  run.reject({ type: 'respond-platform-plan', ...plan, storeId: A, action: 'view' });
  run.send({ type: 'draft-platform-plan', ...plan, resourceId: 'RES-003', origin: 'resource' });
  const newVersion = run.plan();
  assert.deepEqual([newVersion.planId, newVersion.revision, newVersion.targetStores], [plan.planId, 2, [A]]);
  run.send({ type: 'publish-platform-plan', planId: newVersion.planId, revision: newVersion.revision, targetStores: [A] });
  assert.equal(run.state().plans[0].responses.length, 2);
  assert.equal(run.plan().responses.length, 1);
  assert.equal(run.plan().responses[0].status, 'unseen');
  const storage = new Map<string, string>();
  const api = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) };
  saveDemoSession(api, { storeId: B, commands: run.commands, business: run.state() });
  const restored = loadDemoSession(api);
  assert.equal(restored.storeId, B);
  assert.deepEqual(JSON.parse(JSON.stringify(restored.business)), JSON.parse(JSON.stringify(run.state())));
});
