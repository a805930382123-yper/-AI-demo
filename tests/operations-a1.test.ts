import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Command } from '../src/domain/events.ts';
import type { StoreId } from '../src/domain/types.ts';
import { baselineTime, dayMs, initialBusinessState } from '../src/fixtures/demo.ts';
import { planFunnel, platformOverview } from '../src/selectors/operations.ts';
import { dispatchCommand } from '../src/services/businessService.ts';

const A = 'STORE-001';
const B = 'STORE-002';
const C = 'STORE-003';
const WATER = 'SKU-001';
type Input<T = Command> = T extends Command ? Omit<T, 'commandId'> : never;

function flow() {
  let state = initialBusinessState();
  let count = 0;
  const apply = (input: Input) => {
    const result = dispatchCommand(state, { ...input, commandId: 'ops-a1-' + ++count });
    assert.equal(result.status, 'applied', result.reason);
    state = result.state;
  };
  const ledger = (storeId: StoreId = A) => state.stores.find(row => row.store.storeId === storeId)!;
  const publish = (resourceId: string, targetStores: StoreId[]) => {
    apply({ type: 'draft-platform-plan', resourceId, origin: 'resource' });
    const { planId, revision } = state.plans.at(-1)!;
    apply({ type: 'publish-platform-plan', planId, revision, targetStores });
    return { planId, revision };
  };
  return { state: () => state, apply, ledger, publish };
}

test('A1 dashboard uses authorized shops, classifies each once and merges overlapping pending purchase suggestions', () => {
  const state = initialBusinessState();
  const view = platformOverview(state);
  assert.deepEqual([view.connected, view.active, view.samples, view.acceptanceRate], [3, 0, 20, null]);
  assert.deepEqual([view.confirmedOrderCents, view.pendingDemandCents], [0, 99600]);
  assert.deepEqual(view.purchaseDemand.filter(row => row.storeId === A && row.skuId === WATER)
    .map(row => [row.purchase.recommendedPacks, row.purchase.amountCents]), [[14, 50400]]);
  assert.deepEqual([view.followUpStores, view.followUpItems], [2, 8]);
  assert.deepEqual(view.stores.map(row => [row.storeId, row.segment, row.alertCount]), [
    [A, 'risk', 3], [B, 'risk', 5], [C, 'onboarding', 0],
  ]);
  assert.equal(view.problemDistribution.reduce((sum, row) => sum + row.items, 0), view.followUpItems);
  assert.equal(view.alerts.some(row => row.storeId === C), false);
});

test('A1 purchase KPI counts a merged ordered row once, subtracts cancellation and honors its current authorization and window', () => {
  const f = flow();
  const selected = (type: 'replenish' | 'holiday') => f.ledger().recommendations.find(row => row.skuId === WATER && row.type === type)!;
  for (const type of ['replenish', 'holiday'] as const) {
    const { recommendationId, revision } = selected(type);
    f.apply({ type: 'add-to-cart', storeId: A, recommendationId, revision });
  }
  const view = (days?: 7 | 28) => platformOverview(f.state(), days);
  assert.equal(view().confirmedOrderCents, 0);
  const { cartId, version } = f.ledger().carts.at(-1)!;
  f.apply({ type: 'confirm-cart', storeId: A, cartId, version });
  assert.equal(view().confirmedOrderCents, 0);
  f.apply({ type: 'confirm-demo-order', storeId: A, cartId, version: version + 1 });
  const order = f.ledger().orders.at(-1)!;
  assert.deepEqual(view().orderDetails.map(row => [row.orderId, row.lines.length, row.amountCents]), [[order.orderId, 1, 50400]]);
  f.apply({ type: 'cancel-order-lines', storeId: A, orderId: order.orderId, lines: [{ skuId: WATER, units: 24 }] });
  assert.equal(view().confirmedOrderCents, 46800);
  f.apply({ type: 'report-external-purchase', storeId: A, skuId: 'SKU-007', packs: 1, expectedAt: baselineTime, arrived: true });
  f.apply({ type: 'confirm-external-purchase', storeId: A, reportId: f.ledger().externalPurchases.at(-1)!.reportId });
  assert.equal(view().confirmedOrderCents, 46800);
  f.apply({ type: 'advance-clock', targetTime: baselineTime + 6 * dayMs });
  assert.deepEqual([view().active, view().confirmedOrderCents], [1, 46800]);
  f.apply({ type: 'advance-clock', targetTime: baselineTime + 7 * dayMs });
  assert.deepEqual([view().active, view().confirmedOrderCents, view(28).active, view(28).confirmedOrderCents], [0, 0, 1, 46800]);
  f.apply({ type: 'set-authorization', storeId: A, scopes: ['operations', 'ledger', 'onboarding'] });
  assert.deepEqual([view(28).confirmedOrderCents, view(28).orderDetails.length, view(28).purchaseDemand.some(row => row.storeId === A)],
    [0, 0, false]);
});

test('A1 uses a weighted plan funnel, the latest response and confirmed completion without auto-review', () => {
  const f = flow();
  const trial = f.publish('RES-003', [A, B]);
  f.apply({ type: 'respond-platform-plan', ...trial, storeId: A, action: 'view' });
  f.apply({ type: 'respond-platform-plan', ...trial, storeId: A, action: 'accept' });
  f.apply({ type: 'respond-platform-plan', ...trial, storeId: B, action: 'view' });
  f.apply({ type: 'respond-platform-plan', ...trial, storeId: B, action: 'decline' });
  const promo = f.publish('RES-004', [A]);
  f.apply({ type: 'respond-platform-plan', ...promo, storeId: A, action: 'view' });
  f.apply({ type: 'respond-platform-plan', ...promo, storeId: A, action: 'accept' });
  const task = f.ledger().tasks.find(row => row.type === 'promotion')!;
  f.apply({ type: 'start-task', storeId: A, taskId: task.taskId });
  f.apply({ type: 'complete-task', storeId: A, taskId: task.taskId });
  const view = (days?: 7 | 28) => platformOverview(f.state(), days);
  assert.equal(view().acceptanceRate, 2 / 3);
  assert.deepEqual(view().funnel, { reached: 3, viewed: 3, accepted: 2, started: 1, completed: 1, reviewed: 0, declined: 1, pendingDecision: 0 });
  f.apply({ type: 'respond-platform-plan', ...trial, storeId: B, action: 'reconsider' });
  assert.deepEqual([view().funnel.declined, view().funnel.pendingDecision, view().acceptanceRate], [0, 1, 2 / 3]);
  assert.equal(view().stores.find(row => row.storeId === B)?.latestActivity?.status, 'viewed');
  const plan = f.state().plans.find(row => row.planId === trial.planId)!;
  const duplicate = { ...plan, responses: [...plan.responses, { ...plan.responses.find(row => row.storeId === B)!, status: 'declined' as const }] };
  assert.deepEqual([planFunnel(f.state(), duplicate).viewed, planFunnel(f.state(), duplicate).declined], [2, 1]);
  f.apply({ type: 'set-authorization', storeId: B, scopes: ['onboarding', 'purchase'] });
  assert.deepEqual([view().funnel.viewed, view().funnel.accepted, view().acceptanceRate, view().stores.find(row => row.storeId === B)?.latestActivity],
    [2, 2, 1, undefined]);
  f.apply({ type: 'advance-clock', targetTime: baselineTime + 7 * dayMs });
  assert.equal(view().acceptanceRate, null);
  assert.equal(view(28).acceptanceRate, 1);
});
