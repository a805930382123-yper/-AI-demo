import { describe, expect, it } from 'vitest';
import { coordinatePurchase, dailyWindow, seasonalWindows } from '../src/domain/decisionEngine';
import type { BusinessState, DemandWindow, Order, PurchaseCart } from '../src/domain/types';
import { createBaseline } from '../src/fixtures';

const A = 'STORE-001';
const C = 'STORE-003';
const water = 'SKU-001';

function dailyCart(state: BusinessState, status: PurchaseCart['status']): PurchaseCart {
  return {
    id: 'daily-cart', storeId: A, status, version: 1, quoteCents: 10_800,
    demandWindows: [dailyWindow(state, A, water)!], recommendationIds: ['daily-recommendation'],
    lines: [{ skuId: water, units: 72, packSize: 24, costPerPackCents: 3600 }],
    expectedAt: state.clock.now,
  };
}

function dailyOrder(state: BusinessState, cartId = 'daily-cart', expectedAt = state.clock.now): Order {
  return {
    id: 'water-order', storeId: A, cartId, channel: 'platform', status: 'confirmed',
    expectedAt, confirmedAt: state.clock.now,
    lines: [{ skuId: water, units: 72, packSize: 24, costPerPackCents: 3600, receivedUnits: 0, cancelledUnits: 0 }],
  };
}

describe('统一采购协调', () => {
  it('A 饮用水日常为 3 箱 108 元，日常和节日全周期为 14 箱 504 元', () => {
    const state = createBaseline();
    const daily = dailyWindow(state, A, water)!;
    expect(daily).toMatchObject({ from: '2026-09-28', to: '2026-09-30', unitsPerDay: 30 });
    expect(coordinatePurchase(state, A, water, [daily])).toMatchObject({
      totalDemand: 90, onHand: 18, confirmedInTransit: 0, committedUnits: 0, rawDemand: 72,
      packs: 3, units: 72, amountCents: 10_800, blocked: false,
    });
    const seasonal = seasonalWindows(state, A, water);
    const trace = coordinatePurchase(state, A, water, [daily, ...seasonal]);
    expect(trace).toMatchObject({
      totalDemand: 342, rawDemand: 324, packs: 14, units: 336, amountCents: 50_400,
      projectedPeak: 354, blocked: false,
    });
    expect(trace.demandByDay.map(({ units }) => units)).toEqual([30, 30, 30, 36, 36, 36, 36, 36, 36, 36]);
    expect(trace.timeline.at(-1)).toMatchObject({ date: '2026-10-07', stockAfterDemand: 12, shortage: 0 });
  });

  it('重叠日只计覆盖后的节日曲线，独立日期仍按日累计', () => {
    const state = createBaseline();
    state.stores[A].ledger[water]!.total.quantity = 0;
    const daily: DemandWindow = { from: '2026-09-28', to: '2026-09-30', source: 'daily', unitsPerDay: 16 };
    const holiday: DemandWindow = { ...daily, source: 'seasonal', unitsPerDay: 40 };
    expect(coordinatePurchase(state, A, water, [daily])).toMatchObject({ packs: 2 });
    expect(coordinatePurchase(state, A, water, [holiday, daily, daily])).toMatchObject({
      totalDemand: 120, packs: 5,
      demandByDay: [
        { date: '2026-09-28', source: 'seasonal', units: 40 },
        { date: '2026-09-29', source: 'seasonal', units: 40 },
        { date: '2026-09-30', source: 'seasonal', units: 40 },
      ],
    });
    expect(coordinatePurchase(state, A, water, [daily, { ...holiday, from: '2026-10-01', to: '2026-10-03' }]))
      .toMatchObject({ totalDemand: 168, packs: 7 });
  });

  it('草稿不预留、确认预留不混入在途、关联订单不会抵扣两次', () => {
    const state = createBaseline();
    const windows = seasonalWindows(state, A, water);
    state.stores[A].carts.push(dailyCart(state, 'editing'));
    expect(coordinatePurchase(state, A, water, windows)).toMatchObject({
      confirmedInTransit: 0, committedUnits: 0, packs: 14,
    });
    state.stores[A].carts[0].status = 'confirmed';
    expect(coordinatePurchase(state, A, water, windows)).toMatchObject({
      confirmedInTransit: 0, committedUnits: 72, packs: 11, amountCents: 39_600,
    });
    expect(coordinatePurchase(state, A, water, windows, { excludeCartId: 'daily-cart' })).toMatchObject({
      committedUnits: 0, packs: 14,
    });
    state.stores[A].orders.push(dailyOrder(state));
    const ordered = coordinatePurchase(state, A, water, windows);
    expect(ordered).toMatchObject({
      confirmedInTransit: 72, timelyInTransit: 72, committedUnits: 0, packs: 11, amountCents: 39_600,
    });
    expect(ordered.arrivalPlan).toEqual([expect.objectContaining({ id: 'water-order', kind: 'order', units: 72, usable: true })]);
    expect(ordered.reservedBudgetCents).toBe(15_600);

    const order = state.stores[A].orders.at(-1)!;
    order.status = 'partial';
    order.lines[0].receivedUnits = 48;
    state.stores[A].ledger[water]!.total.quantity = 66;
    expect(coordinatePurchase(state, A, water, windows)).toMatchObject({
      onHand: 66, confirmedInTransit: 24, committedUnits: 0, packs: 11,
    });
  });

  it('按日发现已确认订单到货前的缺口，期外在途不能抵扣', () => {
    const state = createBaseline();
    const daily = dailyWindow(state, A, water)!;
    state.stores[A].orders.push(dailyOrder(state, 'other-cart', '2026-09-30T09:00:00+08:00'));
    const late = coordinatePurchase(state, A, water, [daily]);
    expect(late).toMatchObject({ confirmedInTransit: 72, timelyInTransit: 72, rawDemand: 42, packs: 2 });
    expect(late.alerts).toContain('2026-09-28 现有库存无法覆盖到货前需求。');
    state.stores[A].orders.at(-1)!.expectedAt = '2026-10-02T09:00:00+08:00';
    const outside = coordinatePurchase(state, A, water, [daily], { expectedAt: '2026-10-02T09:00:00+08:00' });
    expect(outside).toMatchObject({ confirmedInTransit: 72, timelyInTransit: 0, rawDemand: 72, packs: 3 });
    expect(outside.alerts).toEqual(expect.arrayContaining([
      '部分已确认在途晚于当前计划，未抵扣本期需求。',
      '预计新货到达晚于当前采购计划。',
      '2026-09-28 存在预计到货前缺货风险。',
    ]));
  });

  it('区分同日下午与夜间到货，并扣除当天已经记账的销量', () => {
    const state = createBaseline();
    const daily = dailyWindow(state, A, water)!;
    state.stores[A].orders.push(dailyOrder(state, 'late-cart', '2026-09-28T21:00:00+08:00'));
    const late = coordinatePurchase(state, A, water, [daily]);
    expect(late).toMatchObject({ confirmedInTransit: 72, rawDemand: 12, packs: 1 });
    expect(late.alerts).toContain('2026-09-28 现有库存无法覆盖到货前需求。');
    expect(late.timeline[0]).toMatchObject({ date: '2026-09-28', arrivalsAfterDemand: 72 });

    const data = state.stores[A];
    data.orders.pop();
    data.ledger[water]!.total.quantity = 8;
    data.sales.push({ eventId: 'sold-on-d0', skuId: water, date: '2026-09-28', units: 10,
      revenueCents: 2500, unitCostCents: 150, source: 'simulation' });
    const remaining = coordinatePurchase(state, A, water, [daily]);
    expect(remaining).toMatchObject({ totalDemand: 80, onHand: 8, rawDemand: 72, packs: 3 });
    expect(remaining.timeline[0]).toMatchObject({ demand: 20 });
  });

  it('按整箱重算手改报价、预算、最低量和物理仓容', () => {
    const state = createBaseline();
    state.stores[A].store.constraints.storageBySku[water] = 60;
    const daily = dailyWindow(state, A, water)!;
    const mutable = coordinatePurchase(state, A, water, [daily], { requestedPacks: 2, budgetCents: 10_000 });
    expect(mutable).toMatchObject({
      rawDemand: 72, packs: 2, units: 48, amountCents: 7200, reservedBudgetCents: 4800, projectedPeak: 66, blocked: true,
    });
    expect(mutable.alerts).toEqual(expect.arrayContaining([
      '含已确认采购在内的金额超出采购预算。',
      '预计库存峰值超出可用存储容量。',
    ]));
    expect(coordinatePurchase(state, A, water, [daily], { requestedPacks: 1.5 })).toMatchObject({ blocked: true, packs: 0 });
    expect(coordinatePurchase(state, A, water, [daily], { requestedPacks: 2, minimumPacks: 3 }).alerts)
      .toContain('采购量须满足整箱规格和最低订货量。');
  });

  it('暂停仅约束日常窗口，仍保留节日需求与明确例外', () => {
    const state = createBaseline();
    state.stores[A].pauses = [{ id: 'pause', skuId: water, recommendationId: 'pause-r1', from: state.clock.now, until: '2026-10-12T09:00:00+08:00' }];
    const windows = seasonalWindows(state, A, water);
    expect(coordinatePurchase(state, A, water, [windows[0]])).toMatchObject({ totalDemand: 0, packs: 0, blocked: true });
    const seasonal = coordinatePurchase(state, A, water, windows);
    expect(seasonal).toMatchObject({ totalDemand: 252, packs: 10, blocked: false });
    expect(seasonal.demandByDay.every(day => day.source === 'seasonal')).toBe(true);
    expect(coordinatePurchase(state, A, water, [windows[0]], { allowPausedDaily: true })).toMatchObject({ packs: 3, blocked: false });
  });

  it('天气只改变节日预测，旧窗口保存原预测数量', () => {
    const state = createBaseline();
    const original = seasonalWindows(state, A, water);
    state.clock.weather = 'heat';
    const heat = seasonalWindows(state, A, water);
    expect(heat[0]).toEqual(original[0]);
    expect(heat[1]).toMatchObject({ unitsPerDay: 42 });
    expect(coordinatePurchase(state, A, water, original)).toMatchObject({ totalDemand: 342 });
    expect(coordinatePurchase(state, A, water, heat)).toMatchObject({ totalDemand: 384 });
    state.clock.weather = 'rain';
    expect(coordinatePurchase(state, A, water, seasonalWindows(state, A, water))).toMatchObject({ totalDemand: 300 });
  });

  it('C 的库存和 POS 未知时没有采购量，估算只能在现有约束下作参考', () => {
    const state = createBaseline();
    expect(dailyWindow(state, C, water)).toBeNull();
    expect(coordinatePurchase(state, C, water, [])).toMatchObject({ onHand: null, rawDemand: null, confirmedInTransit: null, blocked: true });
    state.stores[C].ledger[water]!.total.quantity = 24;
    state.stores[C].ledger[water]!.total.quality = 'verified';
    state.stores[C].salesEstimates = { [water]: { dailyUnits: 10, noInTransit: true, statedAt: state.clock.now } };
    const window = dailyWindow(state, C, water)!;
    expect(coordinatePurchase(state, C, water, [window])).toMatchObject({
      totalDemand: 30, rawDemand: 6, packs: 1, units: 24, estimateOnly: true, blocked: true,
    });
    expect(state.stores[C].sales).toEqual([]);
  });
});
