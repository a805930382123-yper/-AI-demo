import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BusinessState } from '../src/domain/businessState.ts';
import type { Command } from '../src/domain/events.ts';
import type { StoreId } from '../src/domain/types.ts';
import { createCheckpoint } from '../src/fixtures/checkpoints.ts';
import { initialBusinessState } from '../src/fixtures/demo.ts';
import { planFunnel, platformOverview, selectOperatingStoreProfile } from '../src/selectors/operations.ts';
import { dispatchCommand } from '../src/services/businessService.ts';

const A = 'STORE-001';
const C = 'STORE-003';
type Input<T = Command> = T extends Command ? Omit<T, 'commandId'> : never;

function flow(business: BusinessState = initialBusinessState()) {
  let index = 0;
  const send = (input: Input) => {
    const outcome = dispatchCommand(business, { ...input, commandId: 'profile-a3-' + ++index });
    assert.equal(outcome.status, 'applied', outcome.reason);
    business = outcome.state;
  };
  const ledger = (storeId: StoreId = A) => business.stores.find(row => row.store.storeId === storeId)!;
  const profile = (storeId: StoreId = A) => selectOperatingStoreProfile(business, storeId);
  return { send, ledger, profile, business: () => business };
}

test('A3 profile exposes observed 28-day portrait and keeps unverified facts and authorization separate', () => {
  const f = flow();
  const a = f.profile()!;
  assert.deepEqual(a.summary.stockCoverage, { effectiveCount: 7, assortmentCount: 7 });
  assert.equal(a.summary.alertCount, 3);
  assert.equal(a.summary.purchaseCents, 0);
  assert.equal(a.portrait!.topSellers![0].name, '农夫山泉饮用水');
  assert.equal(a.portrait!.topSellers![0].units, 840);
  assert.deepEqual(a.portrait!.salesCoverage, { covered: 7, total: 7 });
  assert.equal(a.portrait!.slowStock[0].kind, 'slow-stock');
  assert.equal(a.portrait!.shortages[0].kind, 'stock-shortage');
  assert.deepEqual(a.portrait!.demandSignals, [{ categoryId: '无糖茶', count: 3 }]);
  assert.equal('constraints' in a.store, false);
  const c = f.profile(C)!;
  assert.equal(c.assortmentComplete, false);
  assert.equal(c.summary.stockCoverage, null);
  assert.equal(c.portrait, null);
  assert.equal(c.habits, null);
  assert.equal(c.activities, null);
  f.send({ type: 'set-authorization', storeId: C, scopes: ['ledger', 'purchase', 'onboarding'] });
  assert.equal(f.profile(C)?.portrait?.topSellers, null);
  assert.equal(f.profile(C)?.portrait?.demandSignals, null);
  assert.deepEqual(f.profile(C)?.portrait?.salesCoverage, { covered: 0, total: null });
});

test('A3 only shares confirmed active habits and authorized plan outcomes through correction and revocation', () => {
  const f = flow(createCheckpoint('trial-review').business);
  const task = f.ledger().tasks.find(row => row.type === 'trial')!;
  const [plan] = f.business().plans;
  const activity = () => f.profile()?.activities?.find(row => row.planId === plan.planId);
  assert.deepEqual([activity()?.responseStatus, activity()?.tasks[0].status, activity()?.evaluations.length], ['accepted', 'completed', 0]);
  f.send({ type: 'review-trial', storeId: A, taskId: task.taskId });
  const evaluation = activity()!.evaluations[0];
  assert.deepEqual([evaluation.trial?.sellThrough, evaluation.trial?.revenueCents, evaluation.trial?.grossProfitCents], [0.8, 7200, 2400]);
  assert.equal('evidenceRefs' in evaluation, false);
  f.send({ type: 'set-round-budget', storeId: A, budgetCents: 60000 });
  f.send({ type: 'propose-trial-memory', storeId: A, maxPacks: 1 });
  const { memoryId, version } = f.ledger().memories.at(-1)!;
  assert.deepEqual([f.profile()?.habits?.purchaseBudgetCents, f.profile()?.habits?.firstTrialMaxPacks], [80000, null]);
  f.send({ type: 'change-trial-memory', storeId: A, memoryId, version, action: 'confirm' });
  assert.equal(f.profile()?.habits?.firstTrialMaxPacks, 1);
  f.send({ type: 'change-trial-memory', storeId: A, memoryId, version: version + 1, action: 'correct', maxPacks: 2 });
  assert.equal(f.profile()?.habits?.firstTrialMaxPacks, 2);
  f.send({ type: 'propose-trial-memory', storeId: A, maxPacks: 999 });
  assert.equal(f.profile()?.habits?.firstTrialMaxPacks, 2);
  f.send({ type: 'set-authorization', storeId: A, scopes: ['operations', 'ledger', 'onboarding'] });
  assert.deepEqual(f.profile()?.habits, { coverageDays: 3 });
  assert.equal(f.profile()?.summary.purchaseCents, null);
  assert.equal(activity()?.responseStatus, 'accepted');
  assert.deepEqual(activity()?.evaluations, []);
  assert.deepEqual(activity()?.tasks, []);
  f.send({ type: 'set-authorization', storeId: A, scopes: ['operations', 'ledger', 'purchase', 'onboarding'] });
  assert.equal(f.profile()?.habits?.firstTrialMaxPacks, 2);
  f.send({ type: 'change-trial-memory', storeId: A, memoryId, version: version + 2, action: 'withdraw' });
  assert.equal(f.profile()?.habits?.firstTrialMaxPacks, null);
  f.send({ type: 'set-authorization', storeId: A, scopes: ['ledger', 'purchase'] });
  assert.equal(f.profile()?.habits, null);
  assert.equal(f.profile()?.activities, null);
  assert.equal(f.profile()?.portrait?.demandSignals, null);
  assert.equal(f.profile()?.summary.purchaseCents, 6000);
  f.send({ type: 'set-authorization', storeId: A, scopes: [] });
  assert.equal(f.profile(), null);
  assert.equal(platformOverview(f.business()).connected, 2);
});

test('A3 store history and plan analytics share promotion results with live purchase-scope masking', () => {
  const f = flow();
  f.send({ type: 'draft-platform-plan', resourceId: 'RES-004', origin: 'opportunity' });
  const { planId, revision } = f.business().plans[0];
  f.send({ type: 'publish-platform-plan', planId, revision, targetStores: [A] });
  f.send({ type: 'respond-platform-plan', planId, revision, storeId: A, action: 'view' });
  f.send({ type: 'respond-platform-plan', planId, revision, storeId: A, action: 'accept' });
  const taskId = f.ledger().tasks.find(row => row.type === 'promotion')!.taskId;
  const ref = { storeId: A, taskId };
  f.send({ type: 'start-task', ...ref });
  f.send({ type: 'schedule-s08', ...ref });
  f.send({ type: 'advance-clock', targetTime: f.ledger().tasks.find(row => row.taskId === taskId)!.dueAt });
  f.send({ type: 'complete-task', ...ref });
  f.send({ type: 'review-promotion', ...ref });
  const campaign = () => f.profile()!.activities![0];
  const evaluation = () => campaign().evaluations[0].promotion!;
  assert.deepEqual([campaign().planId, campaign().revision, campaign().retailUnit], [planId, revision, '瓶']);
  assert.deepEqual([evaluation().sold, evaluation().revenueCents, evaluation().grossProfitCents], [18, 7200, 1800]);
  f.send({ type: 'set-authorization', storeId: A, scopes: ['ledger', 'operations'] });
  const sanitized = evaluation();
  for (const key of ['costCents', 'grossProfitCents', 'addedPurchaseCents', 'receivedUnits', 'stockAdjustmentUnits']) assert.equal(key in sanitized, false);
  assert.deepEqual([sanitized.sold, sanitized.revenueCents, sanitized.endingUnits], [18, 7200, 12]);
  assert.deepEqual(planFunnel(f.business(), f.business().plans[0]).details[0].evaluations[0].promotion, sanitized);
  f.send({ type: 'set-authorization', storeId: A, scopes: ['ledger'] });
  assert.equal(f.profile()?.activities, null);
  assert.equal(planFunnel(f.business(), f.business().plans[0]).details.length, 0);
});
