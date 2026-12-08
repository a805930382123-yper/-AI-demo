import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Command } from '../src/domain/events.ts';
import { allocateHolidayBudget, roundPurchaseBudget } from '../src/domain/purchasePlanning.ts';
import type { PurchaseSource, RecommendationKind, SkuId, StoreId } from '../src/domain/types.ts';
import { baselineTime, dayMs, initialBusinessState } from '../src/fixtures/demo.ts';
import { dispatchCommand } from '../src/services/businessService.ts';
import { loadDemoSession, saveDemoSession } from '../src/services/persistence.ts';

const A = 'STORE-001';
const B = 'STORE-002';
const WATER = 'SKU-001';
const TEA = 'SKU-002';
const CHIPS = 'SKU-003';
const TODAY = '2026-09-28';
type Input = Command extends infer T ? T extends Command ? Omit<T, 'commandId'> : never : never;

function flow() {
  let business = initialBusinessState();
  const commands: Command[] = [];
  const ledger = (storeId: StoreId = A) => business.stores.find(row => row.store.storeId === storeId)!;
  const act = (input: Input, expected: 'applied' | 'rejected' = 'applied') => {
    const command = { ...input, commandId: 'v6-' + commands.length } as Command;
    const result = dispatchCommand(business, command);
    assert.equal(result.status, expected, result.reason);
    if (expected === 'applied') {
      business = result.state;
      commands.push(command);
    } else assert.equal(result.state, business);
  };
  const rec = (type: RecommendationKind, skuId: SkuId, storeId: StoreId = A) =>
    ledger(storeId).recommendations.find(row => row.type === type && row.skuId === skuId && row.status === 'pending')!;
  const save = (source: PurchaseSource, items: [SkuId, number][]) => act({
    type: 'save-purchase-list', storeId: A, source, selections: items.map(([skuId, packs]) => {
      const { recommendationId, revision } = rec(source === 'daily' ? 'replenish' : source, skuId);
      return { recommendationId, revision, packs };
    }),
  });
  const cart = () => ledger().carts.at(-1)!;
  const checkout = (type: 'confirm-cart' | 'confirm-demo-order' | 'cancel-cart', expected: 'applied' | 'rejected' = 'applied') =>
    act({ type, storeId: A, cartId: cart().cartId, version: cart().version }, expected);
  return { act, ledger, rec, save, cart, checkout, commands, state: () => business };
}

test('V6 forecasts three existing SKUs from recent and holiday sales, with each weather and every pre-holiday day', () => {
  const f = flow();
  const ranges = f.state().seasonalForecasts.map(row => {
    const { normal, hot, rain } = row.days[0];
    return [row.skuId, row.recentDailyUnits, normal, hot, rain];
  });
  assert.deepEqual(ranges, [[WATER, 30, 36, 42, 30], [TEA, 10, 16, 19, 13], [CHIPS, 4, 10, 11, 9]]);
  assert.equal(f.state().products.length, 9);
  assert.deepEqual([WATER, TEA, CHIPS].map(skuId => {
    const { demandUnits, netUnits, recommendedPacks } = f.rec('holiday', skuId).purchase!;
    return [demandUnits, netUnits, recommendedPacks];
  }), [[342, 324, 14], [142, 52, 4], [82, 42, 4]]);
  f.act({ type: 'set-forecast-settings', storeId: A, weather: 'hot', purchaseBudgetCents: 80000, coverageDays: 1 });
  assert.deepEqual(f.rec('holiday', WATER).purchase?.demand.map(row => row.units), [30, 30, 30, 42, 42, 42, 42, 42, 42, 42]);
  assert.equal(f.rec('holiday', TEA).purchase?.demandUnits, 163);
  f.act({ type: 'advance-clock', targetTime: baselineTime + dayMs });
  assert.deepEqual(f.rec('holiday', WATER).purchase?.demand.slice(0, 2).map(row => [row.date, row.units]), [
    ['2026-09-29', 30], ['2026-09-30', 30],
  ]);
});

test('V6 allocates ¥1000 / ¥800 / ¥600 by whole packs and keeps the round budget separate from the store habit', () => {
  const f = flow();
  assert.equal(roundPurchaseBudget(f.ledger(), TODAY).budgetCents, 80000);
  for (const [limit, packs, deferred, total, remaining] of [
    [100000, [11, 4, 4], [0, 0, 0], 87600, 12400],
    [80000, [11, 4, 2], [0, 0, 2], 78000, 2000],
    [60000, [11, 2, 0], [0, 2, 4], 59400, 600],
  ] as const) {
    f.act({ type: 'set-round-budget', storeId: A, budgetCents: limit });
    const result = allocateHolidayBudget(f.ledger(), TODAY);
    assert.deepEqual(result.daily.map(row => row.packs), [3]);
    assert.deepEqual(result.holiday.map(row => row.packs), packs);
    assert.deepEqual(result.holiday.map(row => row.deferredPacks), deferred);
    assert.deepEqual([result.totalCents, result.remainingCents], [total, remaining]);
  }
  const manual = allocateHolidayBudget(f.ledger(), TODAY, [{ skuId: WATER, packs: 3 }],
    [{ skuId: WATER, packs: 11 }, { skuId: TEA, packs: 4 }]);
  assert.deepEqual([manual.totalCents, manual.overBudgetCents, manual.remainingCents], [68400, 8400, 0]);
  assert.equal(f.ledger().store.constraints.purchaseBudgetCents, 80000);
  assert.equal(f.ledger().store.constraints.trialBudgetCents, 15000);
  assert.equal(roundPurchaseBudget(f.ledger(B), TODAY).budgetCents, null);
  assert.equal(roundPurchaseBudget(f.ledger(), '2026-09-29').budgetCents, 80000);
});

test('V6 merges daily and holiday source selections, preserves each source during edits and excludes trial from regular spend', () => {
  const f = flow();
  const orderCount = f.ledger().orders.length;
  f.save('daily', [[WATER, 3]]);
  f.save('holiday', [[WATER, 11], [TEA, 4], [CHIPS, 2]]);
  f.save('trial', [['SKU-006', 1]]);
  const water = () => f.cart().lines.find(row => row.skuId === WATER)!;
  assert.deepEqual([water().orderPacks, water().sourcePacks, f.cart().quotedPriceCents], [14, { daily: 3, holiday: 11 }, 84000]);
  assert.deepEqual(water().demand.map(row => row.date).length, new Set(water().demand.map(row => row.date)).size);
  assert.equal(f.ledger().orders.length, orderCount);
  f.act({ type: 'edit-cart', storeId: A, cartId: f.cart().cartId, version: f.cart().version, skuId: WATER, source: 'holiday', packs: 9 });
  assert.deepEqual(water().sourcePacks, { daily: 3, holiday: 9 });
  f.save('daily', [[WATER, 4]]);
  assert.deepEqual(water().sourcePacks, { daily: 4, holiday: 9 });
  f.save('daily', []);
  assert.deepEqual(water().sourcePacks, { holiday: 9 });
  f.save('daily', [[WATER, 3]]);
  f.act({ type: 'set-round-budget', storeId: A, budgetCents: 60000 });
  assert.ok(f.cart().blockers.includes('超出可用预算'));
  f.checkout('confirm-cart', 'rejected');
  f.act({ type: 'set-round-budget', storeId: A, budgetCents: 80000 });
  f.checkout('confirm-cart');
  assert.equal(roundPurchaseBudget(f.ledger(), TODAY).reservedCents, 70800);
  f.act({ type: 'set-round-budget', storeId: A, budgetCents: 60000 });
  f.checkout('confirm-demo-order', 'rejected');
  f.act({ type: 'set-round-budget', storeId: A, budgetCents: 80000 });
  f.checkout('confirm-demo-order');
  const orderedWater = f.ledger().orders.flatMap(row => row.lines).filter(row => row.skuId === WATER);
  assert.deepEqual(orderedWater.map(row => row.units), [288]);
  assert.equal(roundPurchaseBudget(f.ledger(), TODAY).spentCents, 70800);
});

test('V6 reserves a confirmed daily order before budgeting the eleven holiday packs, then counts it once after ordering', () => {
  const f = flow();
  f.save('daily', [[WATER, 3]]);
  f.checkout('confirm-cart');
  const plan = () => allocateHolidayBudget(f.ledger(), TODAY);
  assert.deepEqual([plan().dailyCommittedCents, plan().holidayAvailableCents, plan().holiday[0].packs], [10800, 69200, 11]);
  f.checkout('confirm-demo-order');
  assert.deepEqual([plan().dailyCommittedCents, plan().holidayAvailableCents, plan().totalCents], [10800, 69200, 78000]);
  f.save('holiday', [[WATER, 11], [TEA, 4], [CHIPS, 2]]);
  assert.deepEqual(f.cart().lines.find(row => row.skuId === WATER)?.sourcePacks, { holiday: 11 });
  f.checkout('confirm-cart');
  f.checkout('confirm-demo-order');
  assert.deepEqual(f.ledger().orders.flatMap(row => row.lines).filter(row => row.skuId === WATER).map(row => row.units), [72, 264]);
  assert.equal(roundPurchaseBudget(f.ledger(), TODAY).spentCents, 78000);
});

test('V6 persists source edits and store-local arrangements, and verification reuses normal stock entry', () => {
  const f = flow();
  f.act({ type: 'set-round-budget', storeId: A, budgetCents: 60000 });
  f.save('daily', [[WATER, 3]]);
  f.save('holiday', [[WATER, 11], [TEA, 2]]);
  f.act({ type: 'edit-cart', storeId: A, cartId: f.cart().cartId, version: f.cart().version, skuId: TEA, source: 'holiday', packs: 1 });
  const queue = (storeId: StoreId, type: RecommendationKind, skuId: SkuId) => {
    const { recommendationId, revision } = f.rec(type, skuId, storeId);
    f.act({ type: 'queue-arrangement', storeId, recommendationId, revision });
  };
  queue(A, 'pause', 'SKU-004');
  queue(B, 'verify', TEA);
  assert.equal(f.ledger().purchasePauses.length, 0);
  f.act({ type: 'confirm-arrangements', storeId: B });
  assert.equal(f.ledger().arrangements?.length, 1);
  assert.equal(f.ledger(B).arrangements?.length, 0);
  const verification = f.ledger(B).tasks.find(row => row.type === 'verification')!;
  assert.equal(verification.status, 'pending');
  f.act({ type: 'start-inventory', storeId: B, sessionId: 'verify-from-list', scope: 'focus', targetIds: [TEA] });
  assert.equal(f.ledger(B).tasks.find(row => row.taskId === verification.taskId)?.status, 'working');
  f.act({ type: 'confirm-arrangements', storeId: A });
  assert.equal(f.ledger().purchasePauses[0].until, baselineTime + 14 * dayMs);

  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) };
  saveDemoSession(storage, { business: f.state(), commands: f.commands, storeId: B });
  const replayed = loadDemoSession(storage);
  assert.equal(replayed.storeId, B);
  assert.deepEqual(replayed.business, f.state());
});
