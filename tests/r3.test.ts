import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BusinessState } from '../src/domain/businessState.ts';
import type { Command } from '../src/domain/events.ts';
import type { DecisionCommand } from '../src/domain/events.ts';
import type { DemandDay, RecommendationKind, SkuId, StoreId } from '../src/domain/types.ts';
import { coordinatePurchase } from '../src/domain/purchasePlanning.ts';
import { refreshDecisionState } from '../src/domain/decisionCommands.ts';
import { baselineTime, dayMs, initialBusinessState } from '../src/fixtures/demo.ts';
import { selectStoreFacts } from '../src/selectors/storeFacts.ts';
import { dispatchCommand } from '../src/services/businessService.ts';
import { loadDemoSession, saveDemoSession } from '../src/services/persistence.ts';

const A = 'STORE-001';
const B = 'STORE-002';
const C = 'STORE-003';
const WATER = 'SKU-001';
const TEA = 'SKU-002';
const PEAR = 'SKU-004';
const PUDDING = 'SKU-005';

function run(storeId: StoreId = A, baseline: BusinessState = initialBusinessState()) {
  let state = baseline;
  const commands: Command[] = [];
  const ledger = () => state.stores.find(row => row.store.storeId === storeId)!;
  const apply = (input: Command) => {
    const outcome = dispatchCommand(state, input);
    assert.equal(outcome.status, 'applied', outcome.status === 'rejected' ? outcome.reason : undefined);
    state = outcome.state;
    commands.push(input);
  };
  const action = (command: DecisionCommand) => apply({ ...command, commandId: `r3-${commands.length}` });
  const rec = (type: RecommendationKind, skuId: SkuId) =>
    ledger().recommendations.find(row => row.status === 'pending' && row.type === type && row.skuId === skuId);
  const pick = (type: RecommendationKind, skuId: SkuId) => {
    const selected = rec(type, skuId)!;
    action({ storeId, type: 'add-to-cart', recommendationId: selected.recommendationId, revision: selected.revision });
  };
  const cart = () => ledger().carts.at(-1)!;
  const checkout = (type: 'confirm-cart' | 'confirm-demo-order' | 'cancel-cart') =>
    action({ storeId, type, cartId: cart().cartId, version: cart().version });
  return { state: () => state, commands, ledger, rec, action, apply, pick, cart, checkout };
}

function verifyTea(flow: ReturnType<typeof run>) {
  flow.apply({ type: 'start-inventory', storeId: B, sessionId: 'tea-check', scope: 'focus', targetIds: [TEA], commandId: 't1' });
  flow.apply({ type: 'record-inventory', storeId: B, sessionId: 'tea-check', commandId: 't2', readings: [
    { skuId: TEA, target: { scope: 'location', locationId: 'LOC-001' }, quantity: 0, source: 'manual' },
    { skuId: TEA, target: { scope: 'location', locationId: 'LOC-005' }, quantity: 25, source: 'manual' },
  ] });
  const observationIds = flow.ledger().sessions[0].observations.map(row => row.observationId);
  flow.apply({ type: 'confirm-inventory', storeId: B, sessionId: 'tea-check', commandId: 't3',
    observationIds, completeSkuIds: [TEA], activateSkuIds: [] });
}

test('S01 calculates 3 packs at ¥108 without a count, pauses 14 days and isolates 6 expiring cups', () => {
  const flow = run();
  assert.equal(flow.ledger().sessions.length, 0);
  const water = flow.rec('replenish', WATER)!;
  assert.deepEqual([water.purchase?.demandUnits, water.purchase?.startingUnits, water.purchase?.netUnits, water.purchase?.packSize, water.purchase?.recommendedPacks,
    water.purchase?.amountCents], [90, 18, 72, 24, 3, 10800]);
  const pause = flow.rec('pause', PEAR)!;
  flow.action({ type: 'decide-recommendation', storeId: A, recommendationId: pause.recommendationId, revision: pause.revision, choice: 'accept' });
  const followup = flow.ledger().tasks.find(row => row.type === 'pause-review');
  assert.equal(followup?.dueAt, baselineTime + 14 * dayMs);
  assert.equal(flow.ledger().purchasePauses[0].until, followup?.dueAt);
  assert.equal(flow.ledger().inventory.find(row => row.skuId === PEAR)?.total.quantity, 30);
  const expiry = flow.rec('expiry', PUDDING)!;
  assert.equal(expiry.payload.units, 6);
  assert.equal(expiry.payload.expansion, 'P2');
  assert.equal(flow.rec('trial', 'SKU-006')?.purchase?.orderPacks, 1);
});

test('S02 is verification-only at first, then calculates 24 daily, 0 packs and shelf transfer 12', () => {
  const flow = run(B);
  assert.ok(flow.rec('verify', TEA));
  assert.equal(flow.rec('replenish', TEA), undefined);
  verifyTea(flow);
  const quote = flow.rec('replenish', TEA)!;
  assert.equal(quote.payload.excludedDays, 4);
  assert.equal(quote.payload.dailyUnits, 24);
  assert.deepEqual([quote.purchase?.demandUnits, quote.purchase?.startingUnits, quote.purchase?.incomingUnits, quote.purchase?.recommendedPacks], [48, 25, 30, 0]);
  const shelf = flow.rec('shelf', TEA)!;
  assert.equal(shelf.payload.units, 12);
  assert.equal(shelf.payload.fromLocationId, 'LOC-005');
  assert.equal(shelf.payload.toLocationId, 'LOC-001');
  flow.action({ type: 'decide-recommendation', storeId: B, recommendationId: shelf.recommendationId, revision: shelf.revision, choice: 'accept' });
  assert.equal(flow.ledger().tasks[0].type, 'shelf-transfer');
  assert.equal(flow.ledger().tasks[0].payload.units, 12);
  assert.equal(flow.ledger().inventory.find(row => row.skuId === TEA)?.positions.find(row => row.scope === 'location' && row.locationId === 'LOC-001')?.quantity, 0);
});

test('S05 uses 14 packs across nonoverlapping windows and only adds 11 after the daily simulated order', () => {
  const flow = run();
  const initialSeason = flow.rec('holiday', WATER)!.purchase!;
  assert.deepEqual([initialSeason.demandUnits, initialSeason.netUnits, initialSeason.orderPacks, initialSeason.amountCents], [342, 324, 14, 50400]);
  const incoming = () => selectStoreFacts(flow.state(), A, 'mobile').rows.find(row => row.product.skuId === WATER)?.incomingUnits;
  flow.pick('replenish', WATER);
  assert.equal(flow.cart().lines[0].orderPacks, 3);
  assert.equal(incoming(), 0);
  flow.checkout('confirm-cart');
  assert.equal(incoming(), 0);
  assert.equal(flow.rec('holiday', WATER)?.purchase?.reservedUnits, 72);
  assert.equal(flow.rec('holiday', WATER)?.purchase?.orderPacks, 11);
  flow.checkout('confirm-demo-order');
  assert.equal(incoming(), 72);
  assert.deepEqual([flow.rec('holiday', WATER)?.purchase?.incomingUnits, flow.rec('holiday', WATER)?.purchase?.reservedUnits], [72, 0]);
  flow.pick('holiday', WATER);
  assert.deepEqual([flow.cart().lines[0].orderPacks, flow.cart().quotedPriceCents, flow.cart().lines[0].deliveryDate], [11, 39600, '2026-09-30']);
  flow.checkout('confirm-cart');
  assert.equal(incoming(), 72);
  flow.checkout('confirm-demo-order');
  assert.equal(incoming(), 336);
  assert.equal(flow.ledger().inventory.find(row => row.skuId === WATER)?.total.quantity, 18);
  assert.equal(flow.ledger().receipts.length, 0);
});

test('overlapping festival demand replaces regular days, different days are additive', () => {
  const state = initialBusinessState();
  const ledger = state.stores[0];
  const product = state.products[0];
  const demand: DemandDay[] = [
    { date: '2026-09-28', units: 48, kind: 'daily' }, { date: '2026-09-28', units: 120, kind: 'holiday' },
  ];
  const quote = coordinatePurchase(ledger, product, demand, baselineTime, { startingUnits: 0 });
  assert.equal(quote.demandUnits, 120);
  assert.equal(quote.recommendedPacks, 5);
  const otherDay = coordinatePurchase(ledger, product, [{ ...demand[0], date: '2026-09-29' }, demand[1]], baselineTime, { startingUnits: 0 });
  assert.equal(otherDay.recommendedPacks, 7);
  const combined = run();
  combined.pick('replenish', WATER);
  combined.pick('holiday', WATER);
  assert.equal(combined.cart().lines.length, 1);
  assert.equal(combined.cart().lines[0].orderPacks, 14);
});

test('late receipts do not cover earlier demand and supplier lead time exposes the remaining shortfall', () => {
  const flow = run(B);
  verifyTea(flow);
  const ledger = flow.ledger();
  const product = flow.state().products.find(row => row.skuId === TEA)!;
  const inTime = flow.rec('replenish', TEA)!.purchase!;
  const delayed = { ...ledger, orders: ledger.orders.map(order => ({ ...order, expectedAt: baselineTime + 3 * dayMs })) };
  const quote = coordinatePurchase(delayed, product, inTime.demand, baselineTime, { leadDays: 3 });
  assert.equal(quote.incomingUnits, 0);
  assert.equal(quote.netUnits, 23);
  assert.equal(quote.recommendedPacks, 2);
  assert.ok(quote.shortages.some(row => row.date === '2026-09-29' && row.units === 23));
});

test('budget, inventory capacity and box units guard the draft and proposal', () => {
  const state = initialBusinessState();
  const ledger = { ...state.stores[0], store: { ...state.stores[0].store,
    constraints: { ...state.stores[0].store.constraints, purchaseBudgetCents: 3600, waterCapacity: 75 } } };
  const product = state.products[0];
  const demand = state.stores[0].recommendations.find(row => row.type === 'replenish' && row.skuId === WATER)!.purchase!.demand;
  const quote = coordinatePurchase(ledger, product, demand, baselineTime);
  assert.deepEqual(quote.blockers, ['超出可用预算', '预计到货量超出存储容量']);
  assert.equal(quote.units, quote.orderPacks * product.packSize);
  const flow = run();
  flow.pick('replenish', WATER);
  flow.action({ type: 'set-forecast-settings', storeId: A, weather: 'normal', purchaseBudgetCents: 3600 });
  const blocked = dispatchCommand(flow.state(), { type: 'confirm-cart', storeId: A, commandId: 'blocked', cartId: flow.cart().cartId, version: flow.cart().version });
  assert.equal(blocked.status, 'rejected');
  flow.action({ type: 'edit-cart', storeId: A, cartId: flow.cart().cartId, version: flow.cart().version, skuId: WATER, packs: 1 });
  assert.equal(flow.cart().lines[0].units, 24);
  flow.checkout('confirm-cart');
  const decision = flow.ledger().recommendations.find(row => row.type === 'replenish' && row.status === 'task-created')?.decision;
  assert.deepEqual([decision?.originalPacks, decision?.selectedPacks], [3, 1]);
});

test('weather supersedes pending recommendations and preserves confirmed cart, task and placed order quantities', () => {
  const flow = run();
  const before = flow.rec('holiday', WATER)!;
  flow.pick('replenish', WATER);
  flow.checkout('confirm-cart');
  const taskBefore = flow.ledger().tasks[0];
  const cartBefore = flow.cart();
  flow.action({ storeId: A, type: 'set-forecast-settings', weather: 'hot', purchaseBudgetCents: 80000 });
  const after = flow.rec('holiday', WATER)!;
  assert.equal(after.payload.weather, 'hot');
  assert.equal(after.purchase?.demandUnits, 384);
  assert.notEqual(after.recommendationId, before.recommendationId);
  assert.equal(flow.ledger().recommendations.find(row => row.recommendationId === before.recommendationId)?.status, 'superseded');
  assert.equal(flow.ledger().tasks[0], taskBefore);
  assert.equal(flow.cart(), cartBefore);
  flow.checkout('confirm-demo-order');
  const order = flow.ledger().orders.at(-1)!;
  flow.action({ storeId: A, type: 'set-forecast-settings', weather: 'rain', purchaseBudgetCents: 80000 });
  assert.equal(flow.ledger().orders.at(-1), order);
  assert.equal(order.lines[0].units, 72);
});

test('pause conflict requires an explicit exception and decline/defer preserve reasons and cooling', () => {
  const flow = run();
  const rec = flow.rec('trial', 'SKU-006')!;
  flow.action({ type: 'decide-recommendation', storeId: A, recommendationId: rec.recommendationId, revision: rec.revision, choice: 'decline', reason: '暂无档期' });
  assert.equal(flow.rec('trial', 'SKU-006'), undefined);
  assert.equal(flow.ledger().recommendations.find(row => row.recommendationId === rec.recommendationId)?.decision?.reason, '暂无档期');
  const expiry = flow.rec('expiry', PUDDING)!;
  flow.action({ type: 'decide-recommendation', storeId: A, recommendationId: expiry.recommendationId, revision: expiry.revision, choice: 'defer' });
  assert.equal(flow.rec('expiry', PUDDING), undefined);
  flow.apply({ type: 'advance-clock', commandId: 'd1', targetTime: baselineTime + dayMs });
  assert.ok(flow.rec('expiry', PUDDING));
  assert.equal(flow.rec('trial', 'SKU-006'), undefined);
  const state = initialBusinessState();
  const ledger = { ...state.stores[0], purchasePauses: [{ skuId: WATER, until: baselineTime + dayMs, recommendationId: 'pause' }] };
  const seasonal = state.stores[0].recommendations.find(row => row.type === 'holiday' && row.skuId === WATER)!.purchase!;
  assert.ok(coordinatePurchase(ledger, state.products[0], seasonal.demand, baselineTime).blockers.some(row => row.includes('例外')));
  assert.equal(coordinatePurchase(ledger, state.products[0], seasonal.demand, baselineTime, { allowPause: true }).blockers.length, 0);
});

test('first-trial memory limits 2 to 1 and withdrawal restores 2 without changing ordinary replenishment', () => {
  const state = initialBusinessState();
  const first = state.stores[0];
  const setup = { ...first, demandSignals: [...first.demandSignals, { storeId: A, signalId: 'sku009-survey', confirmed: true, categoryId: '无糖茶', observedAt: baselineTime, skuId: 'SKU-009' as const }] };
  const before = refreshDecisionState(setup, state);
  const get = (ledger: typeof setup, kind: RecommendationKind, id: SkuId) =>
    ledger.recommendations.find(row => row.status === 'pending' && row.type === kind && row.skuId === id);
  assert.equal(get(before, 'trial', 'SKU-009')?.purchase?.orderPacks, 2);
  const capped = refreshDecisionState({ ...before, memories: [{
    storeId: A, memoryId: 'first-trial-1', scope: 'first_trial', key: 'max_packs', value: 1,
    sourceRefs: ['store-owner'], status: 'active', confirmedAt: baselineTime, priority: 1, version: 1,
  }] }, state);
  assert.equal(get(capped, 'trial', 'SKU-009')?.purchase?.orderPacks, 1);
  assert.deepEqual(get(capped, 'trial', 'SKU-009')?.memoryRefs, ['first-trial-1/1']);
  assert.deepEqual(get(capped, 'replenish', WATER), get(before, 'replenish', WATER));
  const uncapped = refreshDecisionState({ ...capped, memories: capped.memories.map(memory => ({ ...memory, status: 'withdrawn' })) }, state);
  assert.equal(get(uncapped, 'trial', 'SKU-009')?.purchase?.orderPacks, 2);
});

test('external purchase draft has no effect, confirmation updates actual incoming and recommendation and replays on refresh', () => {
  const flow = run();
  const before = flow.rec('replenish', WATER)!;
  flow.action({ type: 'report-external-purchase', storeId: A, skuId: WATER, packs: 1, arrived: false, expectedAt: baselineTime + dayMs });
  assert.equal(flow.rec('replenish', WATER), before);
  const report = flow.ledger().externalPurchases[0];
  flow.action({ type: 'confirm-external-purchase', storeId: A, reportId: report.reportId });
  assert.equal(flow.ledger().orders.at(-1)?.channel, 'external');
  const next = flow.rec('replenish', WATER)!;
  assert.equal(next.purchase?.incomingUnits, 24);
  assert.equal(next.purchase?.recommendedPacks, 2);
  const storage = new Map<string, string>();
  const api = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) };
  saveDemoSession(api, { storeId: A, commands: flow.commands, business: flow.state() });
  assert.deepEqual(loadDemoSession(api).business, flow.state());
});

test('C estimates one box after providing 10 units per day and no incoming, keeping POS unknown', () => {
  const flow = run(C);
  flow.apply({ type: 'start-inventory', storeId: C, sessionId: 'c-count', scope: 'focus', targetIds: [WATER], commandId: 'c1' });
  flow.apply({ type: 'record-inventory', storeId: C, sessionId: 'c-count', commandId: 'c2', readings: [{
    skuId: WATER, target: { scope: 'total' }, quantity: 24, source: 'manual',
  }] });
  flow.apply({ type: 'confirm-inventory', storeId: C, sessionId: 'c-count', commandId: 'c3',
    observationIds: [flow.ledger().sessions[0].observations[0].observationId], completeSkuIds: [], activateSkuIds: [WATER] });
  flow.action({ type: 'set-sales-estimate', storeId: C, skuId: WATER, dailyUnits: 10, noIncoming: true });
  const estimate = flow.rec('estimate', WATER)!;
  assert.equal(estimate.confidence, 'estimated');
  assert.deepEqual([estimate.purchase?.netUnits, estimate.purchase?.recommendedPacks, estimate.purchase?.packSize], [6, 1, 24]);
  assert.equal(flow.ledger().sales.length, 0);
  const rejected = dispatchCommand(flow.state(), { type: 'add-to-cart', storeId: C, commandId: 'estimate-cart',
    recommendationId: estimate.recommendationId, revision: estimate.revision });
  assert.equal(rejected.status, 'rejected');
});

test('configured safety stock, minimum order and supplier lead time share the same coordinator', () => {
  const state = initialBusinessState();
  const store = state.stores[0];
  const ledger = { ...store, store: { ...store.store,
    constraints: { ...store.store.constraints, safetyUnitsBySku: { [WATER]: 12 }, leadDaysBySku: { [WATER]: 1 } } } };
  const product = { ...state.products[0], minOrderPacks: 5 };
  const demand = store.recommendations.find(row => row.type === 'replenish' && row.skuId === WATER)!.purchase!.demand;
  const result = coordinatePurchase(ledger, product, demand, baselineTime);
  assert.deepEqual([result.safetyUnits, result.netUnits, result.recommendedPacks, result.deliveryDate], [12, 84, 5, '2026-09-29']);
  assert.ok(result.shortages.some(row => row.date === '2026-09-28' && row.units === 12));
  assert.ok(coordinatePurchase(ledger, product, demand, baselineTime, { packs: 4 }).blockers.includes('低于商品起订量'));
});

test('cancelling a confirmed cart restores a pending suggestion without altering the historical decision', () => {
  const flow = run();
  const original = flow.rec('replenish', WATER)!;
  flow.pick('replenish', WATER);
  flow.checkout('confirm-cart');
  flow.checkout('cancel-cart');
  const again = flow.rec('replenish', WATER)!;
  assert.equal(again.purchase?.orderPacks, 3);
  assert.notEqual(again.recommendationId, original.recommendationId);
  assert.equal(flow.ledger().recommendations.find(row => row.recommendationId === original.recommendationId)?.status, 'task-created');
  assert.equal(flow.ledger().tasks[0].status, 'cancelled');
  assert.equal(flow.ledger().orders.length, 1);
});
