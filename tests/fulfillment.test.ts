import { describe, expect, it } from 'vitest';
import { applyFulfillmentCommand, type FulfillmentCommand } from '../src/domain/fulfillment';
import { totalInTransit } from '../src/domain/storeLedger';
import type { BusinessState, PurchaseCart, Task } from '../src/domain/types';
import { createBaseline } from '../src/fixtures';

const A = 'STORE-001';
const B = 'STORE-002';
const water = 'SKU-001';
const tea = 'SKU-002';
const jasmine = 'SKU-006';
const milk = 'SKU-008';
const cartId = 'CART-R4-DAILY';
const orderId = `ORDER-${cartId}`;

function makeCart(): PurchaseCart {
  return {
    id: cartId, storeId: A, status: 'confirmed', version: 2, quoteCents: 10_800,
    demandWindows: [{ from: '2026-09-28', to: '2026-09-30', source: 'daily', skuId: water }],
    recommendationIds: ['RECOMMEND-WATER'],
    lines: [{ skuId: water, packSize: 24, units: 72, costPerPackCents: 3600 }],
  };
}

function getOrder(state: BusinessState) {
  return state.stores[A].orders.find(order => order.id === orderId)!;
}

function getReceivingTask(state: BusinessState) {
  return state.stores[A].tasks.find(task => task.orderId === orderId && task.type === 'receiving')!;
}

function perform(state: BusinessState, command: FulfillmentCommand) {
  const result = applyFulfillmentCommand(state, command);
  if (!('data' in result)) throw Error(JSON.stringify(result));
  return { result, next: { ...state, stores: { ...state.stores, [command.storeId]: result.data } } };
}

function openOrder(state = createBaseline()) {
  state.stores[A].carts.push(makeCart());
  return perform(state, { type: 'confirm_order', id: 'placed', storeId: A, cartId, version: 2 }).next;
}

describe('订单、配送与实收状态', () => {
  it('仅可下单当前已确认购物车，锁定报价并关联采购和收货任务', () => {
    const state = createBaseline();
    const cart = makeCart();
    cart.status = 'editing';
    state.stores[A].carts.push(cart);
    const input = { id: 'confirm', type: 'confirm_order', storeId: A, cartId, version: 2 } as const;
    expect(applyFulfillmentCommand(state, input)).toHaveProperty('error');
    expect(totalInTransit(state.stores[A], water)).toBe(0);
    cart.status = 'confirmed';
    expect(applyFulfillmentCommand(state, { ...input, version: 1 })).toHaveProperty('error');
    expect(applyFulfillmentCommand(state, { ...input, storeId: B })).toHaveProperty('error');
    expect(applyFulfillmentCommand(state, { ...input, orderId: state.stores[B].orders[0].id })).toHaveProperty('error');
    expect(applyFulfillmentCommand(state, { ...input, expectedAt: '2026-09-27T15:00:00+08:00' })).toHaveProperty('error');
    const purchase: Task = {
      id: 'TASK-BUY-WATER', storeId: A, cartId, type: 'replenish', recommendationIds: cart.recommendationIds,
      issueIds: [], status: 'pending', owner: 'owner', createdAt: state.clock.now, dueAt: state.clock.now, dependencies: [], resultRefs: [],
    };
    state.stores[A].tasks.push(purchase);
    const { next, result } = perform(state, input);
    expect(getOrder(next)).toMatchObject({ id: orderId, cartId, storeId: A, channel: 'platform', status: 'confirmed',
      lines: [{ skuId: water, packSize: 24, units: 72, costPerPackCents: 3600, receivedUnits: 0, cancelledUnits: 0 }] });
    expect(next.stores[A].carts[0]).toMatchObject({ status: 'ordered', version: 3, quoteCents: 10_800 });
    expect(totalInTransit(next.stores[A], water)).toBe(72);
    expect(next.stores[A].ledger[water]!.total.quantity).toBe(18);
    expect(next.stores[A].tasks.find(task => task.id === purchase.id)).toMatchObject({ orderId, status: 'complete' });
    expect(getReceivingTask(next)).toMatchObject({
      id: `TASK-RECEIVING-${orderId}`, orderId, cartId, status: 'pending', dependencies: [purchase.id],
    });
    expect(result.refs).toContain(getReceivingTask(next).id);
    expect(applyFulfillmentCommand(next, { ...input, id: 'repeated' })).toEqual({ duplicate: true });
    expect(applyFulfillmentCommand(next, { ...input, version: 3, orderId: 'second-order' })).toHaveProperty('error');
    expect(next.stores[B]).toBe(state.stores[B]);
    expect(cart.status).toBe('confirmed');
  });

  it('拒绝不符合统一箱规、报价损坏和非法重复行', () => {
    const state = createBaseline();
    const cart = makeCart();
    const input = { id: 'check-cart', type: 'confirm_order', storeId: A, cartId, version: 2 } as const;
    state.stores[A].carts.push(cart);
    cart.lines[0].units = 71;
    expect(applyFulfillmentCommand(state, input)).toHaveProperty('error');
    cart.lines[0].units = 72;
    cart.quoteCents = 108;
    expect(applyFulfillmentCommand(state, input)).toHaveProperty('error');
    cart.quoteCents = 21_600;
    cart.lines.push({ ...cart.lines[0] });
    expect(applyFulfillmentCommand(state, input)).toHaveProperty('error');
  });

  it('部分收货同步库存及在途，唯一实收单重放无变化，超收被拒绝', () => {
    const initial = openOrder();
    const dispatched = perform(initial, { id: 'dispatch', type: 'dispatch_order', storeId: A, orderId }).next;
    expect(getOrder(dispatched)).toMatchObject({ status: 'shipping', dispatchedAt: initial.clock.now });
    expect(getReceivingTask(dispatched).status).toBe('active');
    const firstReceipt = { id: 'receipt-1', type: 'record_receipt', storeId: A, orderId, receiptId: 'R4-SLIP-1',
      receivedLines: [{ skuId: water, units: 48 }] } satisfies FulfillmentCommand;
    const partial = perform(dispatched, firstReceipt).next;
    expect(getOrder(partial)).toMatchObject({ status: 'partial', lines: [{ receivedUnits: 48 }], receipts: [{
      id: 'R4-SLIP-1', eventId: 'event:receipt-1', receivedAt: initial.clock.now, lines: firstReceipt.receivedLines,
    }] });
    expect(partial.stores[A].ledger[water]!.total).toMatchObject({ quantity: 66, source: 'receipt', eventId: 'event:receipt-1' });
    expect(partial.stores[A].ledger[water]!.erp.quantity).toBe(18);
    expect(Object.values(partial.stores[A].ledger[water]!.positions).every(fact => fact?.quality === 'stale')).toBe(true);
    expect(totalInTransit(partial.stores[A], water)).toBe(24);
    expect(getReceivingTask(partial).status).toBe('active');
    expect(applyFulfillmentCommand(partial, { ...firstReceipt, id: 'real-replay' })).toEqual({ duplicate: true });
    expect(applyFulfillmentCommand(partial, { ...firstReceipt, receivedLines: [{ skuId: water, units: 12 }] })).toHaveProperty('error');
    expect(applyFulfillmentCommand(partial, { ...firstReceipt, receiptId: 'over', receivedLines: [{ skuId: water, units: 25 }] })).toHaveProperty('error');
    expect(applyFulfillmentCommand(partial, { ...firstReceipt, receiptId: 'bad-quantity', receivedLines: [{ skuId: water, units: 0 }] })).toHaveProperty('error');
    const received = perform(partial, { ...firstReceipt, id: 'receipt-2', receiptId: 'R4-SLIP-2', receivedLines: [{ skuId: water, units: 24 }] }).next;
    expect(getOrder(received)).toMatchObject({ status: 'complete', lines: [{ receivedUnits: 72 }] });
    expect(getReceivingTask(received).status).toBe('complete');
    expect(totalInTransit(received.stores[A], water)).toBe(0);
    expect(received.stores[A].ledger[water]!.total.quantity).toBe(90);
  });

  it('缺货登记保留在途与实收，改期更新任务而补送配送解除异常', () => {
    const initial = openOrder();
    const shortage = { id: 'shortage', type: 'report_order_shortage', storeId: A, orderId, reason: '联系配送补送' } as const;
    const waiting = perform(initial, shortage).next;
    expect(getOrder(waiting)).toMatchObject({ status: 'exception', shortageReason: '联系配送补送' });
    expect(getReceivingTask(waiting).status).toBe('waiting');
    expect(totalInTransit(waiting.stores[A], water)).toBe(72);
    expect(applyFulfillmentCommand(waiting, { ...shortage, id: 'duplicate-shortage' })).toEqual({ duplicate: true });
    const rescheduled = perform(waiting, { id: 'new-time', type: 'reschedule_order', storeId: A, orderId,
      expectedAt: '2026-09-29T11:00:00+08:00' }).next;
    expect(getOrder(rescheduled)).toMatchObject({ status: 'exception', expectedAt: '2026-09-29T03:00:00.000Z' });
    expect(getReceivingTask(rescheduled)).toMatchObject({ status: 'waiting', dueAt: '2026-09-29T03:00:00.000Z' });
    const shipping = perform(rescheduled, { id: 'reship', type: 'dispatch_order', storeId: A, orderId }).next;
    expect(getOrder(shipping)).toMatchObject({ status: 'shipping' });
    expect(getOrder(shipping).shortageReason).toBeUndefined();
    expect(getReceivingTask(shipping).status).toBe('active');
    expect(shipping.stores[A].ledger[water]!.total.quantity).toBe(18);
  });

  it('部分取消仅减未收在途，结清有实收订单并保留原始数量', () => {
    const initial = openOrder();
    const cancel = { id: 'cancel-1', type: 'cancel_order_units', storeId: A, orderId, lines: [{ skuId: water, units: 12 }] } satisfies FulfillmentCommand;
    const partial = perform(initial, cancel).next;
    expect(getOrder(partial)).toMatchObject({ status: 'confirmed', lines: [{ units: 72, cancelledUnits: 12 }] });
    expect(totalInTransit(partial.stores[A], water)).toBe(60);
    expect(partial.stores[A].ledger[water]!.total.quantity).toBe(18);
    const delivered = perform(partial, { id: 'partial-receipt', type: 'record_receipt', storeId: A, orderId, receiptId: 'R4-DELIVERED',
      receivedLines: [{ skuId: water, units: 48 }] }).next;
    const finished = perform(delivered, { ...cancel, id: 'cancel-2' }).next;
    expect(getOrder(finished)).toMatchObject({ status: 'complete', lines: [{ units: 72, receivedUnits: 48, cancelledUnits: 24 }] });
    expect(getReceivingTask(finished).status).toBe('complete');
    expect(totalInTransit(finished.stores[A], water)).toBe(0);
    expect(finished.stores[A].ledger[water]!.total.quantity).toBe(66);
    expect(applyFulfillmentCommand(finished, cancel)).toHaveProperty('error');

    const cancelled = perform(initial, { ...cancel, id: 'cancel-all', lines: [{ skuId: water, units: 72 }] }).next;
    expect(getOrder(cancelled).status).toBe('cancelled');
    expect(getReceivingTask(cancelled).status).toBe('cancelled');
    expect(totalInTransit(cancelled.stores[A], water)).toBe(0);
  });

  it('可靠总库存未知时照实登记收货，并且收货单号不可跨店复用', () => {
    const state = createBaseline();
    const seedOrder = state.stores[B].orders[0];
    expect(state.stores[B].ledger[tea]!.total.quantity).toBeNull();
    const request = { id: 'record-b', type: 'record_receipt', storeId: B, orderId: seedOrder.id, receiptId: 'GLOBAL-SLIP',
      receivedLines: [{ skuId: tea, units: 30 }] } satisfies FulfillmentCommand;
    expect(applyFulfillmentCommand(state, { ...request, storeId: A })).toHaveProperty('error');
    const { result, next } = perform(state, request);
    expect(result.payload.unknownTotalSkuIds).toEqual([tea]);
    expect(next.stores[B].ledger).toBe(state.stores[B].ledger);
    expect(next.stores[B].ledger[tea]!.total.quantity).toBeNull();
    expect(next.stores[B].orders[0]).toMatchObject({ status: 'complete', lines: [{ receivedUnits: 30 }] });
    expect(totalInTransit(next.stores[B], tea)).toBe(0);
    expect(applyFulfillmentCommand(next, { ...request, storeId: A, orderId: state.stores[A].orders[0].id,
      receivedLines: [{ skuId: milk, units: 12 }] })).toHaveProperty('error');
  });

  it('首次试卖需先合法建立在册和可靠零库存，履约不会私自引入商品', () => {
    const state = createBaseline();
    const cart = makeCart();
    cart.lines = [{ skuId: jasmine, units: 15, packSize: 15, costPerPackCents: 6000 }];
    cart.quoteCents = 6000;
    cart.demandWindows = [{ from: '2026-09-29', to: '2026-10-05', source: 'trial', skuId: jasmine }];
    state.stores[A].carts.push(cart);
    const ordered = perform(state, { id: 'order-trial', type: 'confirm_order', storeId: A, cartId, version: 2 }).next;
    const input = { id: 'trial-receipt', type: 'record_receipt', storeId: A, orderId, receiptId: 'TRIAL-RECEIPT',
      receivedLines: [{ skuId: jasmine, units: 15 }] } satisfies FulfillmentCommand;
    expect(applyFulfillmentCommand(ordered, input)).toHaveProperty('error');
    ordered.stores[A].assortment.push({ skuId: jasmine, status: 'trial', source: 'owner', updatedAt: ordered.clock.now });
    expect(applyFulfillmentCommand(ordered, input)).toHaveProperty('error');
    const zero = { ...ordered.stores[A].ledger[water]!.total, quantity: 0 };
    ordered.stores[A].ledger[jasmine] = { skuId: jasmine, total: zero, erp: { ...zero, quantity: null, quality: 'unknown' },
      positions: {}, positionsComplete: true, batches: [] };
    const received = perform(ordered, input).next;
    expect(received.stores[A].ledger[jasmine]!.total.quantity).toBe(15);
    expect(received.stores[A].assortment.find(item => item.skuId === jasmine)?.status).toBe('trial');
  });
});
