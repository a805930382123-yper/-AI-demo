import { addReceivedStock, usableFact } from './storeLedger';
import { parseTime } from './time';
import type { BusinessState, Order, OrderLine, OrderReceipt, PurchaseCart, SkuId, StoreData, StoreId, Task } from './types';

type StoreCommand = { id: string; storeId: StoreId };
type OrderCommand = StoreCommand & { orderId: string };
type LineQuantity = { skuId: SkuId; units: number };

export type FulfillmentCommand =
  | (StoreCommand & { type: 'confirm_order'; cartId: string; version: number; orderId?: string; expectedAt?: string })
  | (OrderCommand & { type: 'dispatch_order' })
  | (OrderCommand & { type: 'record_receipt'; receiptId: string; receivedLines: LineQuantity[] })
  | (OrderCommand & { type: 'report_order_shortage'; reason: string })
  | (OrderCommand & { type: 'cancel_order_units'; lines: LineQuantity[] })
  | (OrderCommand & { type: 'reschedule_order'; expectedAt: string });

type FulfillmentResult =
  | { data: StoreData; eventType: string; payload: Record<string, unknown>; refs: string[] }
  | { error: string }
  | { duplicate: true };

const purchaseTaskTypes = new Set<Task['type']>(['replenish', 'seasonal', 'trial']);
const acceptingTaskStatuses = new Set<Task['status']>(['pending', 'active', 'waiting']);
const receivingStatus: Record<Order['status'], Task['status']> = {
  confirmed: 'pending', shipping: 'active', partial: 'active', complete: 'complete', cancelled: 'cancelled', exception: 'waiting',
};
const validUnits = (units: number) => Number.isSafeInteger(units) && units > 0;
const remaining = (line: OrderLine) => line.units - line.receivedUnits - line.cancelledUnits;
const isOpen = (order: Order) => order.status !== 'complete' && order.status !== 'cancelled';

function dateForOrder(now: string, value: string): string | null {
  const time = parseTime(value);
  return time && Date.parse(time) >= Date.parse(now) ? time : null;
}

function linesMatch(before: LineQuantity[], after: LineQuantity[]) {
  return before.length === after.length && before.every(line =>
    after.some(other => other.skuId === line.skuId && other.units === line.units));
}

function canAdjustLines(order: Order, changes: LineQuantity[]) {
  return changes.length > 0 && new Set(changes.map(change => change.skuId)).size === changes.length &&
    changes.every(change => {
      const line = order.lines.find(item => item.skuId === change.skuId);
      return line && validUnits(change.units) && change.units <= remaining(line);
    });
}

function statusAfterAdjustment(order: Order, lines: OrderLine[]): Order['status'] {
  const received = lines.some(line => line.receivedUnits > 0);
  if (!lines.some(line => remaining(line) > 0)) return received ? 'complete' : 'cancelled';
  if (order.status === 'exception') return 'exception';
  return received ? 'partial' : order.status;
}

function validateCartLines(state: BusinessState, cart: PurchaseCart) {
  if (!cart.lines.length || new Set(cart.lines.map(line => line.skuId)).size !== cart.lines.length) return false;
  let amount = 0;
  for (const line of cart.lines) {
    const product = state.products[line.skuId];
    if (!product || !validUnits(line.units) || line.packSize !== product.packSize || line.units % line.packSize !== 0 ||
        !Number.isSafeInteger(line.costPerPackCents) || line.costPerPackCents < 0) return false;
    amount += line.units / line.packSize * line.costPerPackCents;
  }
  return Number.isSafeInteger(amount) && amount === cart.quoteCents;
}

function confirmOrder(
  state: BusinessState, data: StoreData, command: Extract<FulfillmentCommand, { type: 'confirm_order' }>,
): FulfillmentResult {
  const cart = data.carts.find(item => item.id === command.cartId && item.storeId === command.storeId);
  if (!cart) return { error: '本店采购草稿不存在。' };
  const orderId = command.orderId?.trim() ?? `ORDER-${cart.id}`;
  if (!orderId) return { error: '缺少订单编号。' };
  const existing = data.orders.find(item => item.cartId === cart.id);
  if (existing && existing.id === orderId && cart.status === 'ordered' && cart.version === command.version + 1 &&
      (!command.expectedAt || Date.parse(command.expectedAt) === Date.parse(existing.expectedAt))) return { duplicate: true };
  if (existing || cart.status !== 'confirmed' || command.version !== cart.version) {
    return { error: '请选择已确认、当前版本且未下单的采购草稿。' };
  }
  if (Object.values(state.stores).some(store => store.orders.some(order => order.id === orderId))) {
    return { error: '订单编号已用于其他订单。' };
  }
  if (!validateCartLines(state, cart)) return { error: '草稿箱规或报价有变化，请重新核对。' };
  const now = state.clock.now;
  const expectedAt = dateForOrder(now, command.expectedAt ?? cart.expectedAt ?? now);
  if (!expectedAt) return { error: '预计到货时间必须有效且不得早于当前模拟时间。' };
  const eventId = `event:${command.id}`;
  const order: Order = {
    id: orderId, storeId: cart.storeId, cartId: cart.id, channel: 'platform', status: 'confirmed',
    expectedAt, confirmedAt: now, lines: cart.lines.map(line => ({ ...line, receivedUnits: 0, cancelledUnits: 0 })), receipts: [],
  };
  const taskId = `TASK-RECEIVING-${order.id}`;
  if (data.tasks.some(task => task.id === taskId)) return { error: '收货任务编号已存在，请核对订单。' };
  const recommendations = data.recommendations.filter(rec => cart.recommendationIds.includes(rec.id));
  const purchaseTasks = data.tasks.filter(task => task.cartId === cart.id && purchaseTaskTypes.has(task.type) && acceptingTaskStatuses.has(task.status));
  const receiving: Task = {
    id: taskId, storeId: data.store.id, type: 'receiving', cartId: cart.id, orderId: order.id,
    recommendationIds: [...cart.recommendationIds], issueIds: [...new Set(recommendations.flatMap(rec => rec.issueIds))],
    status: 'pending', owner: 'owner', createdAt: now, dueAt: expectedAt,
    dependencies: purchaseTasks.filter(task => task.type !== 'trial').map(task => task.id), resultRefs: [eventId],
    ...(order.lines.length === 1 && { skuId: order.lines[0].skuId, units: order.lines[0].units }),
  };
  return {
    data: {
      ...data, orders: [...data.orders, order],
      carts: data.carts.map(item => item.id === cart.id ? { ...item, status: 'ordered', version: item.version + 1, expectedAt } : item),
      tasks: [...data.tasks.map(task => purchaseTasks.includes(task) ? {
        ...task, orderId, status: task.type === 'trial' ? task.status : 'complete' as const,
        ...((task.type === 'replenish' || task.type === 'seasonal') && { completedAt: now }), resultRefs: [...task.resultRefs, eventId],
      } : task), receiving],
    },
    eventType: 'order_confirmed',
    payload: { orderId, cartId: cart.id, expectedAt, quoteCents: cart.quoteCents, lines: order.lines },
    refs: [orderId, cart.id, taskId, ...purchaseTasks.map(task => task.id)],
  };
}

function updateOrder(
  at: string, data: StoreData, order: Order, command: FulfillmentCommand, eventType: string, payload: Record<string, unknown>, refs: string[] = [],
): FulfillmentResult {
  const taskIds: string[] = [];
  const tasks = data.tasks.map(task => {
    if (task.type !== 'receiving' || task.orderId !== order.id || !acceptingTaskStatuses.has(task.status)) return task;
    taskIds.push(task.id);
    return {
      ...task, status: eventType === 'order_rescheduled' ? task.status : receivingStatus[order.status], dueAt: order.expectedAt,
      ...(order.status === 'complete' && { completedAt: at }),
      resultRefs: [...task.resultRefs, `event:${command.id}`],
    };
  });
  return {
    data: { ...data, tasks, orders: data.orders.map(item => item.id === order.id ? order : item) },
    eventType, payload: { orderId: order.id, status: order.status, ...payload }, refs: [order.id, ...taskIds, ...refs],
  };
}

function verifiedReceipt(
  state: BusinessState, data: StoreData, order: Order, command: Extract<FulfillmentCommand, { type: 'record_receipt' }>,
): FulfillmentResult {
  const receiptId = command.receiptId.trim();
  if (!receiptId) return { error: '缺少收货单编号。' };
  const previous = Object.values(state.stores).flatMap(store => store.orders)
    .flatMap(item => (item.receipts ?? []).map(receipt => ({ item, receipt })))
    .find(({ receipt }) => receipt.id === receiptId);
  if (previous) {
    if (previous.item.id === order.id && previous.item.storeId === order.storeId &&
        linesMatch(previous.receipt.lines, command.receivedLines)) return { duplicate: true };
    return { error: '收货单编号已用于其他收货记录。' };
  }
  if (!isOpen(order) || !canAdjustLines(order, command.receivedLines)) {
    return { error: '收货明细须为未收商品、正整数且不得超过订单的未收量。' };
  }
  const at = state.clock.now;
  const receipt: OrderReceipt = {
    id: receiptId, eventId: `event:${command.id}`, receivedAt: at,
    lines: command.receivedLines.map(({ skuId, units }) => ({ skuId, units })),
  };
  const cart = data.carts.find(item => item.id === order.cartId);
  const ledger = { ...data.ledger };
  const version = data.ledgerVersion + 1;
  const unknownTotalSkuIds: SkuId[] = [];
  for (const { skuId, units } of receipt.lines) {
    const assortment = data.assortment.find(item => item.skuId === skuId);
    const stock = ledger[skuId];
    const trial = (cart?.lineWindows?.[skuId] ?? cart?.demandWindows ?? []).some(window => window.source === 'trial' &&
      (window.skuId === skuId || !window.skuId && (cart?.lineWindows?.[skuId] || cart?.lines.length === 1)));
    if (!assortment && order.channel === 'platform') return { error: '请先确认商品在册，再登记收货。' };
    if (trial && (assortment?.status !== 'trial' && assortment?.status !== 'active' || !usableFact(stock?.total))) {
      return { error: '请先确认商品在册并建立试卖库存基准，再登记收货。' };
    }
    if (!usableFact(stock?.total)) {
      unknownTotalSkuIds.push(skuId);
      continue;
    }
    if (!Number.isSafeInteger(stock.total.quantity + units) || Date.parse(stock.total.observedAt) > Date.parse(at)) {
      return { error: '数量超出可记录范围或收货早于已知库存基准。' };
    }
    ledger[skuId] = addReceivedStock(stock, units, { eventId: receipt.eventId, observedAt: at, updatedAt: at, version });
  }

  const lines = order.lines.map(line => {
    const delivered = receipt.lines.find(row => row.skuId === line.skuId);
    return delivered ? { ...line, receivedUnits: line.receivedUnits + delivered.units } : line;
  });
  const status = statusAfterAdjustment(order, lines);
  const nextOrder = { ...order, lines, status, shortageReason: status === 'exception' ? order.shortageReason : undefined,
    receipts: [...(order.receipts ?? []), receipt] };
  const updatedStock = unknownTotalSkuIds.length !== receipt.lines.length;
  const next = updatedStock ? { ...data, ledger, ledgerVersion: version } : data;
  return updateOrder(at, next, nextOrder, command, 'receipt_recorded',
    { receiptId, receivedLines: receipt.lines, unknownTotalSkuIds }, [receiptId, ...receipt.lines.map(row => row.skuId)]);
}

export function applyFulfillmentCommand(state: BusinessState, command: FulfillmentCommand): FulfillmentResult {
  const data = state.stores[command.storeId];
  if (!data) return { error: '该样板门店不存在。' };
  if (command.type === 'confirm_order') return confirmOrder(state, data, command);
  const order = data.orders.find(item => item.id === command.orderId && item.storeId === command.storeId);
  if (!order) return { error: '本店订单不存在。' };
  if (command.type === 'record_receipt') return verifiedReceipt(state, data, order, command);
  if (!isOpen(order)) return { error: '订单已结束，无需继续履约。' };

  switch (command.type) {
    case 'dispatch_order': {
      if (order.status === 'shipping' || order.status === 'partial' && order.dispatchedAt) return { duplicate: true };
      const status = order.lines.some(line => line.receivedUnits > 0) ? 'partial' : 'shipping';
      const dispatchedAt = state.clock.now;
      return updateOrder(state.clock.now, data, { ...order, status, dispatchedAt, shortageReason: undefined }, command, 'order_dispatched', { dispatchedAt });
    }
    case 'report_order_shortage': {
      const shortageReason = command.reason.trim();
      if (!shortageReason) return { error: '请填写缺货待补送原因。' };
      if (order.status === 'exception' && order.shortageReason === shortageReason) return { duplicate: true };
      return updateOrder(state.clock.now, data, { ...order, status: 'exception', shortageReason }, command, 'order_shortage_reported', { shortageReason });
    }
    case 'cancel_order_units': {
      if (!canAdjustLines(order, command.lines)) return { error: '取消量须为未收商品的正整数，且不得超过未收量。' };
      const lines = order.lines.map(line => {
        const cancelled = command.lines.find(row => row.skuId === line.skuId);
        return cancelled ? { ...line, cancelledUnits: line.cancelledUnits + cancelled.units } : line;
      });
      const status = statusAfterAdjustment(order, lines);
      return updateOrder(state.clock.now, data, { ...order, lines, status, shortageReason: status === 'exception' ? order.shortageReason : undefined },
        command, 'order_units_cancelled', { cancelledLines: command.lines }, command.lines.map(row => row.skuId));
    }
    case 'reschedule_order': {
      const expectedAt = dateForOrder(state.clock.now, command.expectedAt);
      if (!expectedAt) return { error: '预计到货时间必须有效且不得早于当前模拟时间。' };
      if (Date.parse(order.expectedAt) === Date.parse(expectedAt)) return { duplicate: true };
      return updateOrder(state.clock.now, data, { ...order, expectedAt }, command, 'order_rescheduled', { previousExpectedAt: order.expectedAt, expectedAt });
    }
  }
}
