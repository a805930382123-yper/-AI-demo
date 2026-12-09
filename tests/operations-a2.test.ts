import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initialBusinessState } from '../src/fixtures/demo.ts';
import { selectOperatingOpportunities } from '../src/selectors/operations.ts';
import { dispatchCommand } from '../src/services/businessService.ts';

const A = 'STORE-001';
const B = 'STORE-002';

test('A2 groups real platform demand by type and SKU; holiday chips remain visible without a matching supply service', () => {
  const state = initialBusinessState();
  const rows = selectOperatingOpportunities(state);
  assert.deepEqual(rows.map(row => [row.kind, row.product.skuId, row.resource?.resourceId, row.stores.map(store => store.storeId)]).sort(), [
    ['holiday', 'SKU-001', 'RES-002', [A]],
    ['holiday', 'SKU-002', 'RES-002', [A]],
    ['holiday', 'SKU-003', undefined, [A]],
    ['inventory', 'SKU-004', 'RES-004', [A]],
    ['new-product', 'SKU-006', 'RES-003', [A, B]],
    ['replenish', 'SKU-001', 'RES-001', [A]],
  ].sort());
  assert.equal(rows.some(row => row.product.skuId === 'SKU-009'), false);
  assert.deepEqual(rows.find(row => row.kind === 'inventory')?.eligibleStores, [A]);
  assert.deepEqual(rows.find(row => row.kind === 'new-product')?.eligibleStores, [A, B]);
  assert.deepEqual(rows.find(row => row.kind === 'new-product')?.stores.map(row => row.detail.split(' · ')[0]),
    ['3 次顾客需求', '2 次顾客需求']);
  assert.deepEqual(rows.find(row => row.kind === 'replenish')?.eligibleStores, []);
  const noForecast = selectOperatingOpportunities({ ...state, seasonalForecasts: [] });
  assert.equal(noForecast.some(row => row.kind === 'holiday'), false);
  assert.equal(noForecast.some(row => row.kind === 'replenish'), true);
});

test('A2 incorporates SKU-specific demand and removes each store’s opportunity details on authorization changes', () => {
  const registered = dispatchCommand(initialBusinessState(), { type: 'record-trial-demand', commandId: 'confirm-oolong-demand',
    storeId: B, skuId: 'SKU-009', capacity: 15, budgetCents: 8000 });
  assert.equal(registered.status, 'applied', registered.reason);
  const oolong = selectOperatingOpportunities(registered.state).find(row => row.kind === 'new-product' && row.product.skuId === 'SKU-009');
  assert.deepEqual([oolong?.resource?.resourceId, oolong?.stores.map(row => row.storeId), oolong?.eligibleStores], ['RES-005', [B], [B]]);
  const revokedPurchase = dispatchCommand(registered.state, { type: 'set-authorization', commandId: 'revoke-b-purchase',
    storeId: B, scopes: ['operations', 'ledger', 'onboarding'] });
  const noPurchase = selectOperatingOpportunities(revokedPurchase.state);
  assert.equal(noPurchase.some(row => row.stores.some(store => store.storeId === B)), false);
  const revokedOperations = dispatchCommand(revokedPurchase.state, { type: 'set-authorization', commandId: 'revoke-a-operations',
    storeId: A, scopes: ['ledger', 'purchase', 'onboarding'] });
  assert.deepEqual(selectOperatingOpportunities(revokedOperations.state), []);
});

test('A2 inventory opportunity and resource catalog share the same canonical promotion plan', () => {
  const state = initialBusinessState();
  const resourceId = selectOperatingOpportunities(state).find(row => row.kind === 'inventory')!.resource!.resourceId;
  const drafted = dispatchCommand(state, { type: 'draft-platform-plan', commandId: 'draft-promotion-from-catalog', resourceId, origin: 'resource' });
  assert.equal(drafted.status, 'applied', drafted.reason);
  const plan = drafted.state.plans[0];
  assert.equal(selectOperatingOpportunities(drafted.state).find(row => row.kind === 'inventory')?.plan?.planId, plan.planId);
  const duplicate = dispatchCommand(drafted.state, { type: 'draft-platform-plan', commandId: 'draft-promotion-from-opportunity', resourceId, origin: 'opportunity' });
  assert.equal(duplicate.status, 'rejected');
  assert.equal(duplicate.state.plans.length, 1);
});
