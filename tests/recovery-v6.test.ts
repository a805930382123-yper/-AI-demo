import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canRestoreRecommendation } from '../src/domain/decisionCommands.ts';
import type { Command, PlatformCommand } from '../src/domain/events.ts';
import type { StoreId } from '../src/domain/types.ts';
import { baselineTime, dayMs, initialBusinessState } from '../src/fixtures/demo.ts';
import { planFunnel, platformStorePlans } from '../src/selectors/operations.ts';
import { dispatchCommand } from '../src/services/businessService.ts';
import { loadDemoSession, saveDemoSession } from '../src/services/persistence.ts';

const A = 'STORE-001';
const B = 'STORE-002';
const C = 'STORE-003';
const PEAR = 'SKU-004';
const PUDDING = 'SKU-005';
type Input = Command extends infer T ? T extends Command ? Omit<T, 'commandId'> : never : never;
type ResponseAction = Extract<PlatformCommand, { type: 'respond-platform-plan' }>['action'];

function flow() {
  let business = initialBusinessState();
  const commands: Command[] = [];
  const ledger = (storeId: StoreId = A) => business.stores.find(row => row.store.storeId === storeId)!;
  const plan = () => business.plans.at(-1)!;
  const act = (input: Input, expected: 'applied' | 'rejected' = 'applied') => {
    const command = { ...input, commandId: 'recovery-' + commands.length } as Command;
    const outcome = dispatchCommand(business, command);
    assert.equal(outcome.status, expected, outcome.reason);
    if (expected === 'applied') {
      business = outcome.state;
      commands.push(command);
    } else assert.equal(outcome.state, business);
  };
  const publish = () => {
    act({ type: 'draft-platform-plan', resourceId: 'RES-003', origin: 'opportunity' });
    const { planId, revision } = plan();
    act({ type: 'publish-platform-plan', planId, revision, targetStores: [A, B] });
  };
  const respond = (storeId: StoreId, action: ResponseAction, expected: 'applied' | 'rejected' = 'applied', reason?: string) => {
    const { planId, revision } = plan();
    act({ type: 'respond-platform-plan', planId, revision, storeId, action, ...(reason !== undefined && { reason }) }, expected);
  };
  const response = (storeId: StoreId) => plan().responses.find(row => row.storeId === storeId)!;
  const funnel = () => planFunnel(business, plan());
  const canReconsider = (storeId: StoreId) => platformStorePlans(business, ledger(storeId)).some(row => row.canReconsider);
  const replay = (storeId: StoreId) => {
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) };
    saveDemoSession(storage, { business, commands, storeId });
    const restored = loadDemoSession(storage);
    assert.equal(restored.storeId, storeId);
    assert.deepEqual(JSON.parse(JSON.stringify(restored.business)), JSON.parse(JSON.stringify(business)));
  };
  return { act, ledger, publish, respond, response, funnel, plan, canReconsider, replay, state: () => business };
}

test('V6 supplements one refusal and counts the current response once after reconsidering and declining again', () => {
  const f = flow();
  f.publish();
  f.respond(A, 'view');
  f.respond(A, 'accept');
  f.respond(B, 'view');
  f.respond(B, 'note-decline-reason', 'rejected', '预算不足');
  f.respond(B, 'decline');
  const { eventId, viewedEventId } = f.response(B);
  const counts = () => {
    const { viewed, accepted, declined, pendingDecision, acceptanceRate } = f.funnel();
    return [viewed, accepted, declined, pendingDecision, acceptanceRate];
  };
  assert.deepEqual(counts(), [2, 1, 1, 0, 0.5]);
  assert.equal(f.response(B).reason, undefined);
  f.respond(B, 'note-decline-reason', 'rejected', ' ');
  f.respond(B, 'note-decline-reason', 'rejected', '过'.repeat(401));
  f.respond(B, 'note-decline-reason', 'applied', ' 预算不足 ');
  assert.deepEqual([f.response(B).eventId, f.response(B).viewedEventId, f.response(B).reason], [eventId, viewedEventId, '预算不足']);
  assert.deepEqual(counts(), [2, 1, 1, 0, 0.5]);
  f.respond(B, 'note-decline-reason', 'rejected', '另一个原因');
  assert.equal(f.canReconsider(B), true);
  f.respond(B, 'reconsider');
  assert.deepEqual(counts(), [2, 1, 0, 1, 0.5]);
  assert.equal(f.response(B).viewedEventId, viewedEventId);
  assert.equal(f.response(B).reason, undefined);
  f.respond(B, 'reconsider', 'rejected');
  f.respond(B, 'decline');
  assert.deepEqual(counts(), [2, 1, 1, 0, 0.5]);
  const events = f.state().events.flatMap(event => event.type === 'platform-recorded' && event.storeId === B &&
    event.payload.type === 'respond-platform-plan' ? [event.payload.action] : []);
  assert.deepEqual(events, ['view', 'decline', 'note-decline-reason', 'reconsider', 'decline']);
  f.replay(B);
});

test('V6 only reopens current, still open and eligible activities with no trial order', () => {
  const f = flow();
  f.publish();
  f.respond(B, 'view');
  f.respond(B, 'decline');
  f.respond(C, 'reconsider', 'rejected');
  const { planId, revision } = f.plan();
  f.act({ type: 'respond-platform-plan', storeId: B, action: 'reconsider', planId, revision: revision + 1 }, 'rejected');
  f.act({ type: 'set-authorization', storeId: B, scopes: ['operations', 'ledger'] });
  assert.equal(f.canReconsider(B), false);
  f.respond(B, 'reconsider', 'rejected');
  f.act({ type: 'set-authorization', storeId: B, scopes: ['operations', 'ledger', 'purchase', 'onboarding'] });
  f.act({ type: 'set-forecast-settings', storeId: B, weather: 'normal', purchaseBudgetCents: null, trialBudgetCents: 0 });
  assert.equal(f.canReconsider(B), false);
  f.respond(B, 'reconsider', 'rejected');
  f.act({ type: 'set-forecast-settings', storeId: B, weather: 'normal', purchaseBudgetCents: null, trialBudgetCents: 8000 });
  const offer = f.ledger(B).recommendations.find(row => row.type === 'trial' && row.skuId === 'SKU-006' && row.status === 'pending')!;
  f.act({ type: 'add-to-cart', storeId: B, recommendationId: offer.recommendationId, revision: offer.revision });
  const cart = f.ledger(B).carts.at(-1)!;
  f.act({ type: 'confirm-cart', storeId: B, cartId: cart.cartId, version: cart.version });
  f.act({ type: 'confirm-demo-order', storeId: B, cartId: cart.cartId, version: cart.version + 1 });
  assert.equal(f.canReconsider(B), false);
  f.respond(B, 'reconsider', 'rejected');

  const closed = flow();
  closed.publish();
  closed.respond(B, 'view');
  closed.respond(B, 'decline');
  closed.act({ type: 'advance-clock', targetTime: baselineTime + 7 * dayMs });
  assert.equal(closed.canReconsider(B), false);
  closed.respond(B, 'reconsider', 'rejected');
});

test('V6 restores a current ordinary recommendation and keeps the historical decline', () => {
  const f = flow();
  const initial = f.ledger().recommendations.find(row => row.type === 'expiry' && row.skuId === PUDDING && row.status === 'pending')!;
  const target = { recommendationId: initial.recommendationId, revision: initial.revision, storeId: A };
  f.act({ type: 'decide-recommendation', ...target, choice: 'decline', reason: '晚点核对' });
  const declined = f.ledger().recommendations.find(row => row.recommendationId === initial.recommendationId)!;
  assert.equal(canRestoreRecommendation(declined, baselineTime, f.ledger()), true);
  f.act({ type: 'restore-recommendation', ...target, storeId: B }, 'rejected');
  f.act({ type: 'restore-recommendation', ...target, revision: target.revision + 1 }, 'rejected');
  f.act({ type: 'restore-recommendation', ...target });
  const restored = f.ledger().recommendations.find(row => row.subjectKey === initial.subjectKey && row.status === 'pending')!;
  assert.equal(restored.supersedes, initial.recommendationId);
  assert.equal(restored.revision, initial.revision + 1);
  assert.deepEqual(f.ledger().recommendations.find(row => row.recommendationId === declined.recommendationId), declined);
  assert.equal(canRestoreRecommendation(declined, baselineTime, f.ledger()), false);
  f.act({ type: 'restore-recommendation', ...target }, 'rejected');
  f.act({ type: 'decide-recommendation', ...target, recommendationId: restored.recommendationId, revision: restored.revision,
    choice: 'defer' });
  f.act({ type: 'advance-clock', targetTime: baselineTime + dayMs });
  f.act({ type: 'restore-recommendation', ...target, recommendationId: restored.recommendationId, revision: restored.revision }, 'rejected');
  f.replay(A);
});

test('V6 resumes an active store pause, cancels its pending review and keeps unrelated stores intact', () => {
  const f = flow();
  const pause = f.ledger().recommendations.find(row => row.type === 'pause' && row.skuId === PEAR && row.status === 'pending')!;
  f.act({ type: 'decide-recommendation', storeId: A, recommendationId: pause.recommendationId, revision: pause.revision, choice: 'accept' });
  const prior = f.ledger().tasks.find(row => row.type === 'pause-review')!;
  const other = f.ledger(B);
  const resume = { type: 'resume-purchase', storeId: A, recommendationId: pause.recommendationId, skuId: PEAR } as const;
  f.act({ ...resume, storeId: B }, 'rejected');
  f.act({ ...resume, recommendationId: 'wrong-pause' }, 'rejected');
  f.act(resume);
  assert.equal(f.ledger(B), other);
  assert.equal(f.ledger().purchasePauses.length, 0);
  const cancelled = f.ledger().tasks.find(row => row.taskId === prior.taskId)!;
  assert.equal(cancelled.status, 'cancelled');
  assert.deepEqual(cancelled.resultRefs, [f.state().events.at(-1)?.eventId]);
  assert.equal(f.ledger().recommendations.find(row => row.recommendationId === pause.recommendationId)?.status, 'task-created');
  assert.ok(f.ledger().recommendations.some(row => row.supersedes === pause.recommendationId && row.status === 'pending'));
  f.act(resume, 'rejected');
  f.replay(A);
});
