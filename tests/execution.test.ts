import { describe, expect, it } from 'vitest';
import { outstandingUnits } from '../src/domain/storeLedger';
import { addDays } from '../src/domain/time';
import type { BusinessState, RecommendationType, SkuId, StoreId } from '../src/domain/types';
import { executeCommand, type BusinessCommand } from '../src/services/businessService';
import { initializeBusinessState } from '../src/services/persistence';

const A = 'STORE-001';
const B = 'STORE-002';
const water = 'SKU-001';
const tea = 'SKU-002';
const pear = 'SKU-004';

function run(state: BusinessState, command: BusinessCommand) {
  const result = executeCommand(state, command);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

function take(state: BusinessState, storeId: StoreId, type: RecommendationType, skuId: SkuId, id: string) {
  const rec = state.stores[storeId].recommendations.find(item => item.type === type && item.skuId === skuId && item.status === 'pending');
  if (!rec) throw new Error('找不到待确认建议');
  return run(state, { id, type: 'accept_recommendation', storeId, recommendationId: rec.id, revision: rec.revision });
}

function placeWaterOrder(state: BusinessState, type: 'replenish' | 'seasonal', label: string, packs: number, expectedAt: string) {
  state = take(state, A, type, water, `accept-${label}`);
  const draft = state.stores[A].carts.find(item => item.status === 'editing')!;
  expect(draft.lines.find(line => line.skuId === water)?.units).toBe(24 * packs);
  state = run(state, { id: `confirm-${label}`, type: 'confirm_cart', storeId: A, cartId: draft.id, version: draft.version });
  const quoted = state.stores[A].carts.find(item => item.id === draft.id)!;
  return run(state, { id: `order-${label}`, type: 'confirm_order', storeId: A, cartId: quoted.id, version: quoted.version, orderId: label, expectedAt });
}

function advance(state: BusinessState, targetTime: string) {
  return run(state, { id: `clock-${targetTime}`, type: 'advance_clock', targetTime });
}

function waterBalance(state: BusinessState) {
  const data = state.stores[A];
  return [data.ledger[water]?.total.quantity, data.orders.reduce((total, order) => total + outstandingUnits(order, water), 0)];
}

describe('任务与模拟事件闭环', () => {
  it('S02 发布补架任务，实际完成12/13/25，问题待复核并拒绝重复和超量', () => {
    let state = initializeBusinessState();
    const sessionId = 'verify-tea';
    state = take(state, B, 'verify', tea, 'verify-task');
    state = run(state, { id: 'inventory-start', type: 'start_inventory', storeId: B, scope: 'focus', sessionId, targetIds: [tea] });
    state = run(state, { id: 'inventory-save', type: 'save_observations', storeId: B, sessionId, observations: [
      { skuId: tea, locationId: 'LOC-001', quantity: 0, source: 'manual' }, { skuId: tea, locationId: 'LOC-005', quantity: 25, source: 'manual' },
    ] });
    state = run(state, { id: 'inventory-confirm', type: 'confirm_inventory', storeId: B, sessionId, completeLocationSkuIds: [tea] });
    expect(state.stores[B].tasks.find(task => task.type === 'verify')).toMatchObject({ status: 'complete', resultRefs: ['event:inventory-confirm'] });
    state = take(state, B, 'shelf_transfer', tea, 'take-shelf');
    const transfer = state.stores[B].tasks.find(task => task.type === 'shelf_transfer')!;
    expect(transfer).toMatchObject({ status: 'pending', units: 12, fromLocationId: 'LOC-005', locationId: 'LOC-001' });
    const command: BusinessCommand = { type: 'complete_shelf_transfer', id: 'transfer-shelf', storeId: B, taskId: transfer.id };
    expect(executeCommand(state, { ...command, id: 'oversize', units: 26 })).toMatchObject({ ok: false, state });
    state = run(state, command);
    const ledger = state.stores[B].ledger[tea]!;
    expect([ledger.positions['LOC-001']?.quantity, ledger.positions['LOC-005']?.quantity, ledger.total.quantity]).toEqual([12, 13, 25]);
    expect(ledger.erp.quantity).toBe(30);
    expect(state.stores[B].tasks.find(task => task.id === transfer.id)?.status).toBe('complete');
    expect(state.stores[B].issues.find(issue => issue.id === transfer.issueIds[0])?.status).toBe('review');
    expect(executeCommand(state, command)).toMatchObject({ ok: true, duplicate: true, state });
    expect(executeCommand(state, { ...command, id: 'other-transfer-id' })).toMatchObject({ ok: false, state });
  });

  it('S05 真实订单与 D0 部分至 D10 全部库存逐行账平', () => {
    let state = initializeBusinessState();
    const arm: BusinessCommand = { type: 'arm_scenario', id: 's05', storeId: A, scenarioId: 's05' };
    expect(executeCommand(state, arm)).toMatchObject({ ok: false, state });
    expect(waterBalance(state)).toEqual([18, 0]);
    state = placeWaterOrder(state, 'replenish', 's05-daily', 3, '2026-09-28T09:30:00+08:00');
    expect(waterBalance(state)).toEqual([18, 72]);
    state = placeWaterOrder(state, 'seasonal', 's05-festival', 11, '2026-09-30T15:00:00+08:00');
    expect(waterBalance(state)).toEqual([18, 336]);
    state = run(state, arm);
    state = advance(state, '2026-09-28T09:30:00+08:00');
    expect(waterBalance(state)).toEqual([66, 288]);
    expect(state.stores[A].orders.find(order => order.id === 's05-daily')).toMatchObject({ status: 'partial', lines: [{ receivedUnits: 48 }] });
    expect(executeCommand(state, { id: 'repeat-receipt', type: 'record_receipt', storeId: A, orderId: 's05-daily',
      receiptId: 'S05-RECEIVE-D0', receivedLines: [{ skuId: water, units: 48 }] })).toMatchObject({ ok: true, duplicate: true, state });
    const expected: [string, number, number][] = [
      ['2026-09-28T12:00:00+08:00', 36, 288], ['2026-09-29T09:30:00+08:00', 60, 264],
      ['2026-09-29T12:00:00+08:00', 30, 264], ['2026-09-30T12:00:00+08:00', 0, 264],
      ['2026-09-30T15:00:00+08:00', 264, 0], ['2026-10-07T12:00:00+08:00', 12, 0], ['2026-10-08T09:00:00+08:00', 12, 0],
    ];
    for (const [date, units, transit] of expected) {
      state = advance(state, date);
      expect(waterBalance(state)).toEqual([units, transit]);
    }
    const procurement = state.stores[A].orders.filter(order => order.lines.some(line => line.skuId === water));
    expect(procurement.map(order => order.status)).toEqual(['complete', 'complete']);
    expect(state.stores[A].tasks.filter(task => task.type === 'receiving' && procurement.some(order => order.id === task.orderId))
      .map(task => task.status)).toEqual(['complete', 'complete']);
    expect(state.stores[A].evaluations.map(({ metric, actual }) => [metric, actual])).toEqual([
      ['sales_units', 342], ['received_units', 336], ['in_transit_units', 0], ['ending_stock', 12],
    ]);
    expect(state.events.some(event => event.type === 'scheduled_event_rejected')).toBe(false);
  });

  it('同稿同 SKU 的日常和节日始终是一个采购任务，调整和下单使用同一最终数量', () => {
    let state = take(initializeBusinessState(), A, 'replenish', water, 'merge-daily');
    const originalTask = state.stores[A].tasks.find(task => task.skuId === water)!;
    expect(originalTask.units).toBe(72);
    state = take(state, A, 'seasonal', water, 'merge-seasonal');
    let cart = state.stores[A].carts[0];
    let tasks = state.stores[A].tasks.filter(task => task.cartId === cart.id && task.type !== 'receiving');
    expect(tasks).toMatchObject([{ id: originalTask.id, units: 336, recommendationIds: cart.recommendationIds }]);
    expect(state.stores[A].recommendations.filter(rec => cart.recommendationIds.includes(rec.id)).map(rec => rec.payload.units)).toEqual([72, 336]);
    state = run(state, { id: 'adjust-merged', type: 'set_cart_quantity', storeId: A, cartId: cart.id, version: cart.version, skuId: water, packs: 10 });
    cart = state.stores[A].carts[0];
    tasks = state.stores[A].tasks.filter(task => task.cartId === cart.id && task.type !== 'receiving');
    expect(tasks).toMatchObject([{ id: originalTask.id, units: 240 }]);
    state = run(state, { id: 'confirm-merged', type: 'confirm_cart', storeId: A, cartId: cart.id, version: cart.version });
    cart = state.stores[A].carts[0];
    state = run(state, { id: 'order-merged', type: 'confirm_order', storeId: A, cartId: cart.id, version: cart.version });
    tasks = state.stores[A].tasks.filter(task => task.cartId === cart.id && task.type !== 'receiving');
    expect(tasks).toMatchObject([{ id: originalTask.id, units: 240, status: 'complete', orderId: state.stores[A].orders[1].id }]);
    expect(state.stores[A].orders[1].lines).toMatchObject([{ skuId: water, units: 240 }]);
  });

  it('部分取消在实际关闭时完成收货任务，保留已收与取消的独立数量', () => {
    let state = placeWaterOrder(initializeBusinessState(), 'replenish', 'partial-cancel', 3, '2026-09-28T09:30:00+08:00');
    state = advance(state, '2026-09-28T10:00:00+08:00');
    state = run(state, { id: 'receipt48', type: 'record_receipt', storeId: A, orderId: 'partial-cancel', receiptId: 'receipt48',
      receivedLines: [{ skuId: water, units: 48 }] });
    const receivedAt = state.clock.now;
    state = advance(state, '2026-09-29T10:00:00+08:00');
    state = run(state, { id: 'cancel24', type: 'cancel_order_units', storeId: A, orderId: 'partial-cancel', lines: [{ skuId: water, units: 24 }] });
    expect(state.stores[A].orders.at(-1)).toMatchObject({ status: 'complete', lines: [{ receivedUnits: 48, cancelledUnits: 24 }] });
    expect(state.stores[A].tasks.find(task => task.type === 'receiving' && task.orderId === 'partial-cancel')).toMatchObject({
      status: 'complete', completedAt: state.clock.now,
    });
    expect(state.clock.now).not.toBe(receivedAt);
    expect(waterBalance(state)).toEqual([66, 0]);
  });

  it('复核任务跨日保存，到期才可记录实际反馈', () => {
    let state = take(initializeBusinessState(), A, 'pause', pear, 'pause-task');
    const task = state.stores[A].tasks.find(item => item.type === 'follow_up')!;
    const command: BusinessCommand = { id: 'finish-pause-review', type: 'complete_task', storeId: A, taskId: task.id, note: '已重新查看动销' };
    expect(executeCommand(state, command)).toMatchObject({ ok: false, state });
    state = advance(state, addDays(state.clock.now, 14));
    expect(state.stores[A].tasks.find(item => item.id === task.id)?.status).toBe('pending');
    state = run(state, command);
    expect(state.stores[A].tasks.find(item => item.id === task.id)).toMatchObject({ status: 'complete', resultRefs: ['event:finish-pause-review'] });
    expect(state.stores[A].ledger[pear]?.total.quantity).toBe(30);
  });

  it('无采纳与履约前置条件，模拟试卖到货或销售继续留在队列', () => {
    let state = initializeBusinessState();
    const taskId = 'trial-never-started';
    const orderId = 'trial-never-ordered';
    const due = addDays(state.clock.now, 1);
    state = { ...state, clock: { ...state.clock, pendingEvents: [...state.clock.pendingEvents,
      { id: 'TRIAL-ARRIVAL', type: 'receipt', storeId: A, dueAt: due, condition: { orderId },
        payload: { orderId, lines: [{ skuId: 'SKU-006', units: 15 }] } },
      { id: 'TRIAL-SALE', type: 'sale', storeId: A, dueAt: due, condition: { taskId, taskStatus: 'active' }, payload: { skuId: 'SKU-006', units: 2 } },
    ] } };
    state = advance(state, due);
    expect(state.stores[A].sales.some(sale => sale.skuId === 'SKU-006')).toBe(false);
    expect(state.clock.processedEventIds).not.toContain('TRIAL-ARRIVAL');
    expect(state.clock.pendingEvents.map(item => item.id)).toContain('TRIAL-SALE');
    expect(state.stores[A].ledger['SKU-006']).toBeUndefined();
  });

  it('订单改期后，原自动收货遵守新的到货时间', () => {
    let state = initializeBusinessState();
    const orderId = 'ORDER-SEED-STORE-001-SKU-008';
    const target = '2026-09-30T10:00:00+08:00';
    state = run(state, { id: 'milk-moved', type: 'reschedule_order', storeId: A, orderId, expectedAt: target });
    state = advance(state, '2026-09-29T09:00:00+08:00');
    expect(state.stores[A].ledger['SKU-008']?.total.quantity).toBe(30);
    state = advance(state, target);
    expect(state.stores[A].ledger['SKU-008']?.total.quantity).toBe(42);
    expect(state.stores[A].orders.find(order => order.id === orderId)?.status).toBe('complete');
  });
});
