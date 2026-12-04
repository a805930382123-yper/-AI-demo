import { describe, expect, it } from 'vitest';
import type { BusinessState, RecommendationType, SkuId, StoreId } from '../src/domain/types';
import { addDays } from '../src/domain/time';
import { executeCommand, type BusinessCommand } from '../src/services/businessService';
import { initializeBusinessState } from '../src/services/persistence';

const A = 'STORE-001';
const B = 'STORE-002';
const C = 'STORE-003';
const water = 'SKU-001';
const tea = 'SKU-002';
const pear = 'SKU-004';
const pudding = 'SKU-005';

function run(state: BusinessState, command: BusinessCommand) {
  const result = executeCommand(state, command);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

function rec(state: BusinessState, storeId: StoreId, type: RecommendationType, skuId: SkuId) {
  const result = state.stores[storeId].recommendations.find(item => item.status === 'pending' && item.type === type && item.skuId === skuId);
  if (!result) throw new Error(`${storeId} ${type} ${skuId} 未找到待确认建议`);
  return result;
}

function take(state: BusinessState, storeId: StoreId, type: RecommendationType, skuId: SkuId, id: string, packs?: number) {
  const { id: recommendationId, revision } = rec(state, storeId, type, skuId);
  return run(state, { type: 'accept_recommendation', id, storeId, recommendationId, revision, packs });
}

function verifyPositions(state: BusinessState, storeId: StoreId, skuId: SkuId, display: number, warehouse: number, active = false) {
  const sessionId = `count-${storeId}-${skuId}`;
  state = run(state, { type: 'start_inventory', id: `${sessionId}-start`, storeId, scope: 'focus', sessionId, targetIds: [skuId] });
  state = run(state, { type: 'save_observations', id: `${sessionId}-draft`, storeId, sessionId, observations: [
    { skuId, locationId: 'LOC-001', quantity: display, source: 'manual' },
    { skuId, locationId: 'LOC-005', quantity: warehouse, source: 'manual' },
  ] });
  return run(state, { type: 'confirm_inventory', id: `${sessionId}-confirm`, storeId, sessionId,
    completeLocationSkuIds: [skuId], activeSkuIds: active ? [skuId] : [] });
}

describe('建议、草稿和规则生命周期', () => {
  it('S01 D0 无盘点得到水3箱108元、暂停14日与布丁近批次6杯', () => {
    let state = initializeBusinessState();
    expect(state.stores[A].sessions).toEqual([]);
    const daily = rec(state, A, 'replenish', water);
    expect(daily.payload).toMatchObject({ units: 72, packs: 3, amountCents: 10800 });
    expect(daily.trace).toMatchObject({ totalDemand: 90, onHand: 18, confirmedInTransit: 0, rawDemand: 72, blocked: false });
    const expiring = rec(state, A, 'expiry', pudding);
    expect(expiring.payload).toMatchObject({ units: 6, p2: true });
    expect(rec(state, A, 'pause', pear).rationale.join(' ')).toContain('120 天');
    state = take(state, A, 'pause', pear, 'confirmed-pause');
    expect(state.stores[A].pauses?.[0]).toMatchObject({ skuId: pear, until: addDays(state.clock.now, 14) });
    expect(state.stores[A].tasks[0]).toMatchObject({ type: 'follow_up', status: 'pending', dueAt: addDays(state.clock.now, 14) });
    expect(state.stores[A].ledger[pear]?.total.quantity).toBe(30);
    expect(state.stores[A].recommendations.filter(item => item.type === 'pause' && item.skuId === pear && item.status === 'pending')).toEqual([]);
  });

  it('S02 盘点后推荐补架12，新增采购0并带原始依据', () => {
    const state = verifyPositions(initializeBusinessState(), B, tea, 0, 25);
    const shelf = rec(state, B, 'shelf_transfer', tea);
    expect(shelf.payload).toMatchObject({ units: 12, locationId: 'LOC-001', fromLocationId: 'LOC-005' });
    expect(shelf.rationale.join(' ')).toContain('24 瓶/天');
    expect(shelf.rationale.join(' ')).toContain('新增采购 0 箱');
    expect(state.stores[B].recommendations.filter(item => item.type === 'replenish' && item.skuId === tea && item.status === 'pending')).toEqual([]);
  });

  it('S05 日常与节日同稿错开日期合并，14箱504元，未增加在途', () => {
    let state = initializeBusinessState();
    const seasonal = rec(state, A, 'seasonal', water);
    expect(seasonal.payload).toMatchObject({ units: 336, packs: 14, amountCents: 50400 });
    expect(seasonal.trace).toMatchObject({ totalDemand: 342, rawDemand: 324, capacity: 360 });
    state = take(state, A, 'replenish', water, 'select-daily');
    state = take(state, A, 'seasonal', water, 'select-seasonal');
    const [cart] = state.stores[A].carts;
    expect(cart.recommendationIds).toHaveLength(2);
    expect(cart.lines).toMatchObject([{ skuId: water, units: 336 }]);
    expect(cart.quoteCents).toBe(50400);
    expect(state.stores[A].orders).toHaveLength(1);
    expect(state.stores[A].ledger[water]?.total.quantity).toBe(18);
  });

  it('S05 日常草稿单独确认只预留3箱，仍需追加11箱396元', () => {
    let state = initializeBusinessState();
    state = take(state, A, 'replenish', water, 'select-daily');
    const { id: cartId, version } = state.stores[A].carts[0];
    state = run(state, { type: 'confirm_cart', id: 'confirm-daily-draft', storeId: A, cartId, version });
    const add = rec(state, A, 'seasonal', water);
    expect(add.payload).toMatchObject({ packs: 11, amountCents: 39600 });
    expect(add.trace).toMatchObject({ committedUnits: 72, confirmedInTransit: 0 });
    state = take(state, A, 'seasonal', water, 'select-seasonal');
    expect(state.stores[A].carts[0]).toMatchObject({ status: 'confirmed', quoteCents: 10800 });
    expect(state.stores[A].carts[1]).toMatchObject({ status: 'editing', quoteCents: 39600 });
  });

  it('天气改版保护旧建议与确认草稿，拒绝处理已替换版本', () => {
    let state = initializeBusinessState();
    const before = rec(state, A, 'seasonal', water);
    state = run(state, { type: 'set_weather', id: 'heat', weather: 'heat' });
    const after = rec(state, A, 'seasonal', water);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.supersedes).toBe(before.id);
    expect(after.trace?.weather).toBe('heat');
    expect(after.trace?.demandByDay.filter(day => day.source === 'seasonal').map(day => day.units)).toEqual(Array(7).fill(42));
    expect(executeCommand(state, { type: 'accept_recommendation', id: 'accept-invalid', storeId: A,
      recommendationId: before.id, revision: before.revision }).ok).toBe(false);
    state = take(state, A, 'replenish', water, 'accept-daily', 2);
    const cart = state.stores[A].carts[0];
    state = run(state, { type: 'confirm_cart', id: 'confirm-edited', storeId: A, cartId: cart.id, version: cart.version });
    const frozen = state.stores[A].carts[0];
    state = run(state, { type: 'set_weather', id: 'rain', weather: 'rain' });
    expect(state.stores[A].carts[0]).toEqual(frozen);
    expect(frozen.quoteCents).toBe(7200);
  });

  it('天气改变编辑稿时强制复核，店主可明确保留原量', () => {
    let state = initializeBusinessState();
    state = take(state, A, 'seasonal', water, 'stage-festival');
    const original = state.stores[A].carts[0];
    state = run(state, { type: 'set_weather', id: 'hot-festival', weather: 'heat' });
    expect(rec(state, A, 'seasonal', water).payload.packs).toBe(16);
    expect(state.stores[A].carts[0]).toEqual(original);
    const invalid = executeCommand(state, { type: 'confirm_cart', id: 'stale-festival', storeId: A,
      cartId: original.id, version: original.version });
    expect(invalid).toMatchObject({ ok: false, state });
    state = run(state, { type: 'set_cart_quantity', id: 'retain-festival', storeId: A,
      cartId: original.id, version: original.version, skuId: water, packs: 14 });
    const reviewed = state.stores[A].carts[0];
    expect(reviewed.demandWindows.find(window => window.source === 'seasonal')?.unitsPerDay).toBe(42);
    expect(reviewed.alerts?.join(' ')).toContain('无法覆盖');
    state = run(state, { type: 'confirm_cart', id: 'confirm-reviewed-festival', storeId: A, cartId: reviewed.id, version: reviewed.version });
    expect(state.stores[A].carts[0]).toMatchObject({ status: 'confirmed', quoteCents: 50400 });
  });

  it('拒绝后的冷却阻止无关天气变化恢复同一条常规采购', () => {
    let state = initializeBusinessState();
    const daily = rec(state, A, 'replenish', water);
    state = run(state, { type: 'set_weather', id: 'rain-first', weather: 'rain' });
    expect(rec(state, A, 'replenish', water).id).toBe(daily.id);
    state = run(state, { type: 'decline_recommendation', id: 'decline-water', storeId: A, recommendationId: daily.id, revision: daily.revision });
    state = run(state, { type: 'set_weather', id: 'normal-again', weather: 'normal' });
    const candidates = state.stores[A].recommendations.filter(item => item.type === 'replenish' && item.skuId === water);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ status: 'declined', decision: { deferUntil: addDays(state.clock.now, 2) } });
  });

  it('暂停与缺货冲突须单独确认采购例外，原约束及复核保留', () => {
    let state = take(initializeBusinessState(), A, 'pause', pear, 'pause-pear');
    state = verifyPositions(state, A, pear, 0, 0);
    const conflict = rec(state, A, 'replenish', pear);
    expect(conflict.payload).toMatchObject({ packs: 1, pauseExceptionRequired: true });
    const normal = { type: 'accept_recommendation', id: 'continue-pear', storeId: A, recommendationId: conflict.id, revision: conflict.revision } as const;
    expect(executeCommand(state, normal)).toMatchObject({ ok: false, state });
    const pause = state.stores[A].pauses?.[0];
    const task = state.stores[A].tasks[0];
    state = run(state, { ...normal, allowPauseException: true });
    expect(state.stores[A].pauses?.[0]).toBe(pause);
    expect(state.stores[A].tasks[0]).toBe(task);
    expect(state.stores[A].carts[0]).toMatchObject({ pauseExceptions: [pear], quoteCents: 4500 });
    expect(state.events.at(-1)?.payload.pauseException).toBe(true);
  });

  it('版本化拒绝、暂缓、预算校验与主动取消不会产生订单', () => {
    let state = initializeBusinessState();
    const seasonal = rec(state, A, 'seasonal', water);
    state = run(state, { type: 'decline_recommendation', id: 'defer-festival', storeId: A, recommendationId: seasonal.id,
      revision: seasonal.revision, reason: '先看天气', deferDays: 2 });
    expect(state.stores[A].recommendations.find(item => item.id === seasonal.id)).toMatchObject({ status: 'deferred', decision: { reason: '先看天气' } });
    state = run(state, { type: 'set_purchase_budget', id: 'small-budget', storeId: A, budgetCents: 100 });
    const blocked = rec(state, A, 'replenish', water);
    expect(blocked.trace?.blocked).toBe(true);
    expect(executeCommand(state, { type: 'accept_recommendation', id: 'blocked', storeId: A, recommendationId: blocked.id, revision: blocked.revision }).ok).toBe(false);
    state = run(state, { type: 'set_purchase_budget', id: 'restore-budget', storeId: A, budgetCents: 80000 });
    state = take(state, A, 'replenish', water, 'cart');
    const cart = state.stores[A].carts[0];
    state = run(state, { type: 'cancel_cart', id: 'cancel', storeId: A, cartId: cart.id, version: cart.version });
    expect(state.stores[A].carts[0].status).toBe('cancelled');
    expect(rec(state, A, 'replenish', water).payload.packs).toBe(3);
    expect(state.stores[A].orders).toHaveLength(1);
  });

  it('S04 店主估计10瓶/天只产生估算1箱，不写POS或采购任务', () => {
    let state = verifyPositions(initializeBusinessState(), C, water, 8, 16, true);
    state = run(state, { type: 'set_sales_estimate', id: 'water-estimate', storeId: C, skuId: water, dailyUnits: 10, noInTransit: true });
    const estimate = rec(state, C, 'replenish', water);
    expect(estimate.payload).toMatchObject({ packs: 1, estimateOnly: true });
    expect(estimate.trace).toMatchObject({ totalDemand: 30, onHand: 24, rawDemand: 6, blocked: true });
    expect(executeCommand(state, { type: 'accept_recommendation', id: 'reject-estimate', storeId: C,
      recommendationId: estimate.id, revision: estimate.revision }).ok).toBe(false);
    expect(state.stores[C].sales).toEqual([]);
    expect(state.stores[C].orders).toEqual([]);
  });

  it('外部采购必须确认，已到货才增加有效库存', () => {
    let state = initializeBusinessState();
    state = run(state, { type: 'report_external_purchase', id: 'external-water', storeId: A, skuId: water, units: 24, arrived: true });
    expect(state.stores[A].ledger[water]?.total.quantity).toBe(18);
    expect(state.stores[A].orders).toHaveLength(1);
    state = run(state, { type: 'confirm_external_purchase', id: 'external-confirm', storeId: A, reportId: 'external-water' });
    expect(state.stores[A].ledger[water]?.total.quantity).toBe(42);
    expect(state.stores[A].ledger[water]?.erp.quantity).toBe(18);
    expect(state.stores[A].orders[1]).toMatchObject({ status: 'complete', channel: 'external', lines: [{ units: 24, receivedUnits: 24 }] });
    expect(rec(state, A, 'replenish', water).payload.packs).toBe(2);
  });
});
