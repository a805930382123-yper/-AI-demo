import type { BusinessState } from './businessState';
import { dayMs, simulationDay } from './dates.ts';
import type { FulfillmentCommand } from './events';
import { dateAfter } from './purchasePlanning.ts';
import type { InventoryFact, LedgerItem, Order, Receipt, StoreLedger, Task } from './types';

type FulfillmentResult = { ledger: StoreLedger; resultIds: string[] } | { reason: string };

export const remainingUnits = (line: Order['lines'][number]) => line.units - line.receivedUnits - line.cancelledUnits;
export const isOpenOrder = (order: Order) => order.status !== 'completed' && order.status !== 'cancelled';

function receiptInventory(ledger: StoreLedger, order: Order, received: Receipt['lines'], now: number, eventId: string): Pick<StoreLedger, 'inventory' | 'assortment'> {
  const inventory = [...ledger.inventory];
  const assortment = [...ledger.assortment];
  for (const { skuId, units } of received) {
    const previous = inventory.find(row => row.skuId === skuId);
    const trial = order.lines.some(line => line.skuId === skuId && line.trial);
    const newTrial = trial && !assortment.some(row => row.skuId === skuId && (row.status === 'active' || row.status === 'trial'));
    const previousTotal = previous?.total;
    const credible = previousTotal?.quality === 'effective' || previousTotal?.quality === 'estimated';
    const base = credible ? previousTotal.quantity : newTrial ? 0 : null;
    const seed: InventoryFact = {
      scope: 'total', skuId, storeId: ledger.store.storeId, quantity: null, quality: 'unknown',
      source: 'missing', observedAt: null, updatedAt: now, eventId, ledgerVersion: ledger.ledgerVersion + 1,
    };
    const item: LedgerItem = {
      skuId, book: previous?.book ?? seed, batches: previous?.batches ?? [],
      lastStockMovement: { at: now, ledgerVersion: seed.ledgerVersion },
      positions: (previous?.positions ?? []).map(position => position.quantity === null ? position :
        { ...position, quantity: null, quality: 'stale', updatedAt: now, eventId, ledgerVersion: seed.ledgerVersion }),
      total: base === null ? previousTotal ?? seed :
        { ...seed, quantity: base + units, quality: newTrial ? 'effective' : 'estimated', source: 'receipt', observedAt: now },
    };
    if (previous) inventory[inventory.indexOf(previous)] = item;
    else inventory.push(item);
    if (newTrial) {
      const entry = { storeId: ledger.store.storeId, skuId, status: 'trial' as const, source: 'receipt' as const, updatedAt: now };
      const old = assortment.find(row => row.skuId === skuId);
      if (old) assortment[assortment.indexOf(old)] = entry;
      else assortment.push(entry);
    }
  }
  return { inventory, assortment };
}

function updateOrderTasks(ledger: StoreLedger, orders: Order[], changed: Order, eventId: string) {
  return ledger.tasks.map<Task>(task => {
    if (task.type === 'trial' && changed.orderId === task.payload.orderId && task.status === 'waiting') {
      const line = changed.lines.find(row => row.skuId === task.payload.skuId);
      if (line && remainingUnits(line) === 0 && line.receivedUnits === 0) return { ...task, status: 'cancelled', resultRefs: [...task.resultRefs, eventId] };
    }
    if (task.type !== 'purchase' || !changed.cartId || changed.cartId !== task.payload.cartId) return task;
    const linked = orders.filter(order => order.cartId === changed.cartId);
    const status = linked.some(isOpenOrder) ? 'waiting' : linked.every(order => order.status === 'cancelled') ? 'cancelled' : 'completed';
    return { ...task, status, resultRefs: [...new Set([...task.resultRefs, eventId])] };
  });
}

function nextOrderStatus(lines: Order['lines'], partial: Order['status']): Order['status'] {
  return lines.some(line => remainingUnits(line) > 0) ? partial : lines.some(line => line.receivedUnits > 0) ? 'completed' : 'cancelled';
}

export function changeFulfillment(ledger: StoreLedger, state: BusinessState, command: FulfillmentCommand, eventId: string): FulfillmentResult {
  const now = state.clock.now;
  const effect = (next: StoreLedger, ...resultIds: string[]): FulfillmentResult => ({ ledger: next, resultIds });
  const version = ledger.ledgerVersion + 1;
  if (command.type === 'record-sale') {
    const { skuId, units, saleId, unitPriceCents } = command;
    const product = state.products.find(row => row.skuId === skuId);
    const stock = ledger.inventory.find(row => row.skuId === skuId);
    const assortment = ledger.assortment.find(row => row.skuId === skuId);
    const trial = ledger.tasks.find(row => row.type === 'trial' && row.payload.skuId === skuId && row.status === 'working' && row.dueAt > now);
    if (!saleId.trim() || ledger.sales.some(row => row.eventId === saleId)) return { reason: '该销售编号已登记或缺失。' };
    if (!product || !stock || !assortment || !['active', 'trial'].includes(assortment.status) ||
      (assortment.status === 'trial' && !trial) || !Number.isSafeInteger(units) || units <= 0) {
      return { reason: '请核对在售商品或试卖状态，并填写正整数销量。' };
    }
    if (unitPriceCents !== undefined && (!Number.isSafeInteger(unitPriceCents) || unitPriceCents < 0 || !Number.isSafeInteger(units * unitPriceCents))) {
      return { reason: '成交单价需为有效的非负分金额。' };
    }
    const total = stock.total;
    const date = simulationDay(now);
    const unfit = (batch: LedgerItem['batches'][number]) => batch.sellableStatus === 'quarantined' || batch.expiresAt < date;
    const unsellable = stock.batches.filter(unfit).reduce((sum, row) => sum + row.quantity, 0);
    if (total.quantity === null || !['effective', 'estimated'].includes(total.quality) || units > total.quantity - unsellable) {
      return { reason: '可售库存不足或未知，这笔销售未登记。' };
    }
    let remaining = units;
    const byExpiry = [...stock.batches].sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
    const batches = byExpiry.map(batch => {
      if (unfit(batch) || remaining === 0) return batch;
      const sold = Math.min(remaining, batch.quantity);
      remaining -= sold;
      return { ...batch, quantity: batch.quantity - sold };
    });
    const next: LedgerItem = { ...stock, batches, lastStockMovement: { at: now, ledgerVersion: version },
      total: { ...total, quantity: total.quantity - units, quality: 'estimated',
      source: 'pos', observedAt: now, updatedAt: now, ledgerVersion: version, eventId },
    positions: stock.positions.map(row => row.quantity === null ? row :
      { ...row, quantity: null, quality: 'stale', updatedAt: now, ledgerVersion: version, eventId }) };
    const trialLine = ledger.orders.find(row => row.orderId === trial?.payload.orderId)?.lines.find(line => line.skuId === skuId);
    const promotion = !trial && ledger.tasks.find(row => row.type === 'promotion' && row.payload.skuId === skuId && row.status === 'working');
    return effect({ ...ledger, ledgerVersion: version, inventory: ledger.inventory.map(row => row === stock ? next : row),
      sales: [...ledger.sales, { eventId: saleId, date, storeId: ledger.store.storeId, skuId, units, source: 'simulation',
        revenueCents: units * (unitPriceCents ?? product.retailPriceCents), costCents: Math.round(units * (trialLine?.packPriceCents ?? product.packCostCents) / product.packSize),
        trialTaskId: trial?.taskId, ...(promotion && { promotionTaskId: promotion.taskId }),
      }] }, saleId);
  }

  if (command.type === 'start-task' || command.type === 'complete-task' || command.type === 'record-task-feedback') {
    const task = ledger.tasks.find(row => row.taskId === command.taskId);
    if (!task) return { reason: '找不到本店的经营任务。' };
    const replace = (next: Task) => ledger.tasks.map(row => row === task ? next : row);
    if (command.type === 'record-task-feedback') {
      const note = command.note.trim();
      if (!note || note.length > 400 || task.status === 'cancelled') return { reason: '请填写 1 至 400 字的有效反馈。' };
      return effect({ ...ledger, tasks: replace({ ...task, feedback: [...(task.feedback ?? []), { eventId, note, at: now }] }) }, task.taskId);
    }
    if (task.type === 'purchase' || task.type === 'verification') return { reason: '请在对应订单或盘点页面执行该任务。' };
    if (task.type === 'pause-review' && now < task.dueAt) return { reason: '暂停期尚未到期。' };
    if (command.type === 'start-task') {
      if (task.type === 'trial') {
        const order = ledger.orders.find(row => row.orderId === task.payload.orderId);
        const line = order?.lines.find(row => row.skuId === task.payload.skuId && row.trial);
        if (task.status !== 'waiting' || !line || remainingUnits(line) > 0 || line.receivedUnits <= 0) {
          return { reason: '试卖须在确认订单并完成对应商品收货后开始。' };
        }
        const trialDays = Number(task.payload.trialDays) || 7;
        return effect({ ...ledger, tasks: replace({ ...task, status: 'working', dueAt: now + trialDays * dayMs,
          payload: { ...task.payload, startedAt: now }, resultRefs: [...task.resultRefs, eventId] }) }, task.taskId);
      }
      if (task.status !== 'pending') return { reason: '任务当前不可开始。' };
      if (task.type === 'promotion') {
        const days = 7;
        const today = simulationDay(now);
        const from = dateAfter(today, -days);
        const skuId = task.payload.skuId;
        const stock = ledger.inventory.find(row => row.skuId === skuId)?.total;
        const baseline = ledger.sales.filter(row => row.skuId === skuId && row.date >= from && row.date < today);
        const baselineUnits = new Set(baseline.map(row => row.date)).size === days ? baseline.reduce((sum, row) => sum + row.units, 0) : null;
        return effect({ ...ledger, tasks: replace({ ...task, status: 'working', dueAt: now + days * dayMs,
          payload: { ...task.payload, startedAt: now, startingUnits: stock?.quality === 'effective' ? stock.quantity : null,
            baselineUnits, promoPriceCents: 400 }, resultRefs: [...task.resultRefs, eventId] }) }, task.taskId);
      }
      return effect({ ...ledger, tasks: replace({ ...task, status: 'working' }) }, task.taskId);
    }
    if ((task.status !== 'pending' && task.status !== 'working') || (task.type === 'trial' && (task.status !== 'working' || now < task.dueAt))) {
      return { reason: '任务当前尚不可完成。' };
    }
    if (command.units !== undefined && task.type !== 'shelf-transfer') return { reason: '只有补架任务可以填写实补数量。' };

    if (task.type === 'promotion') {
      const stock = ledger.inventory.find(row => row.skuId === task.payload.skuId)?.total;
      const endingUnits = stock?.quality === 'effective' || stock?.quality === 'estimated' ? stock.quantity : null;
      return effect({ ...ledger, tasks: replace({ ...task, status: 'completed',
        payload: { ...task.payload, completedAt: now, endingUnits }, resultRefs: [...task.resultRefs, eventId] }) }, task.taskId);
    }

    let next: StoreLedger = { ...ledger, tasks: replace({ ...task, status: 'completed', resultRefs: [...task.resultRefs, eventId] }),
      issues: ledger.issues.map(row => task.linkedIssueIds.includes(row.issueId) && row.status !== 'resolved' ?
        { ...row, status: 'follow-up', updatedAt: now } : row) };
    if (task.type === 'shelf-transfer') {
      const item = ledger.inventory.find(row => row.skuId === task.payload.skuId);
      const units = command.units ?? task.payload.units;
      const from = item?.positions.find(row => row.scope === 'location' && row.locationId === task.payload.fromLocationId);
      const to = item?.positions.find(row => row.scope === 'location' && row.locationId === task.payload.toLocationId);
      if (!item || !from || !to || from === to || from.quality !== 'effective' || to.quality !== 'effective' || from.quantity === null ||
        to.quantity === null || typeof units !== 'number' || !Number.isSafeInteger(units) || units <= 0 || units > from.quantity) {
        return { reason: '已核实的后仓数量不足或位置状态已变化，请重新核对。' };
      }
      const destination = ledger.locations.find(row => row.locationId === task.payload.toLocationId);
      if (destination?.capacity != null && to.quantity + units > destination.capacity) return { reason: '货架剩余空间不足。' };
      const fromBatches = item.batches.filter(row => row.locationId === task.payload.fromLocationId && row.sellableStatus === 'sellable' && row.expiresAt >= simulationDay(now));
      const unsellable = item.batches.filter(row => row.locationId === task.payload.fromLocationId && !fromBatches.includes(row))
        .reduce((sum, row) => sum + row.quantity, 0);
      if (units > from.quantity - unsellable) return { reason: '后仓可售数量不足。' };
      let transfer = units;
      const batches = item.batches.flatMap(batch => {
        if (transfer <= 0 || !fromBatches.includes(batch) || to.scope !== 'location') return [batch];
        const moved = Math.min(transfer, batch.quantity);
        transfer -= moved;
        if (moved === batch.quantity) return [{ ...batch, locationId: to.locationId }];
        return [{ ...batch, quantity: batch.quantity - moved },
          { ...batch, quantity: moved, locationId: to.locationId, batchId: batch.batchId + '/' + eventId }];
      });
      const positions = item.positions.map(row => row !== from && row !== to ? row : ({
        ...row, quantity: row.quantity! + (row === from ? -units : units), source: 'shelf-transfer' as const,
        observedAt: now, updatedAt: now, eventId, ledgerVersion: version,
      }));
      next = { ...next, ledgerVersion: version, inventory: ledger.inventory.map(row => row === item ? {
        ...row, positions, batches, lastStockMovement: { at: now, ledgerVersion: version },
      } : row) };
    }
    if (task.type === 'quarantine') {
      const item = ledger.inventory.find(row => row.skuId === task.payload.skuId);
      const batch = item?.batches.find(row => row.batchId === task.payload.batchId && row.expiresAt < simulationDay(now));
      if (!item || !batch || batch.sellableStatus !== 'sellable') return { reason: '找不到仍待隔离的过期批次。' };
      next = { ...next, ledgerVersion: version, inventory: ledger.inventory.map(row => row === item ? {
        ...row, batches: row.batches.map(candidate => candidate === batch ? { ...candidate, sellableStatus: 'quarantined' } : candidate),
      } : row) };
    }
    return effect(next, task.taskId);
  }

  const order = ledger.orders.find(row => row.orderId === command.orderId);
  if (!order || !isOpenOrder(order)) return { reason: '请选择本店尚未结清的订单。' };
  const replaceOrder = (next: Order) => ledger.orders.map(row => row === order ? next : row);
  if (command.type === 'start-delivery') {
    if (order.status !== 'confirmed') return { reason: '只有已确认订单可开始配送。' };
    return effect({ ...ledger, orders: replaceOrder({ ...order, status: 'shipping' }) }, order.orderId);
  }

  if (command.type === 'schedule-redelivery') {
    if (!['exception', 'partial'].includes(order.status) || !Number.isSafeInteger(command.expectedAt) || command.expectedAt <= now) {
      return { reason: '请选择待补送的订单及晚于当前时间的送达日期。' };
    }
    return effect({ ...ledger, orders: replaceOrder({ ...order, status: 'shipping', expectedAt: command.expectedAt, shortageNote: undefined }), ledgerVersion: version }, order.orderId);
  }

  const lookup = new Map(command.lines.map(row => [row.skuId, row.units]));
  if (lookup.size !== command.lines.length || command.lines.some(row => {
    const line = order.lines.find(item => item.skuId === row.skuId);
    return !line || !Number.isSafeInteger(row.units) || row.units <= 0 || row.units > remainingUnits(line);
  })) return { reason: '订单行无效或数量超过未处理数量。' };

  if (command.type === 'cancel-order-lines') {
    if (!command.lines.length) return { reason: '请选择要取消的未收数量。' };
    const lines = order.lines.map(line => ({ ...line, cancelledUnits: line.cancelledUnits + (lookup.get(line.skuId) ?? 0) }));
    const next = { ...order, lines, status: nextOrderStatus(lines, order.status) };
    const orders = replaceOrder(next);
    return effect({ ...ledger, ledgerVersion: version, orders, tasks: updateOrderTasks(ledger, orders, next, eventId) }, order.orderId);
  }

  if (order.status === 'confirmed') return { reason: '订单开始配送后才能收货。' };
  const shortageNote = command.shortageNote?.trim();
  const alreadyRecorded = ledger.receipts.some(row => row.receiptId === command.receiptId) || state.events.some(event =>
    event.type === 'fulfillment-recorded' && event.storeId === command.storeId && event.payload.type === 'record-receipt' && event.payload.receiptId === command.receiptId);
  if (!command.receiptId.trim() || alreadyRecorded ||
    (!command.lines.length && !shortageNote) || (shortageNote?.length ?? 0) > 400) {
    return { reason: '请核对收货编号、实收数量或缺货说明。' };
  }
  const lines = order.lines.map(line => ({ ...line, receivedUnits: line.receivedUnits + (lookup.get(line.skuId) ?? 0) }));
  const status = nextOrderStatus(lines, shortageNote ? 'exception' : 'partial');
  if (shortageNote && status === 'completed') return { reason: '订单行已收齐。请去掉缺货说明或修改实收数。' };
  const next = { ...order, lines, status, shortageNote };
  const orders = replaceOrder(next);
  const received = command.lines.length ? [{ receiptId: command.receiptId, orderId: order.orderId, storeId: ledger.store.storeId, lines: command.lines, receivedAt: now }] : [];
  const facts = receiptInventory(ledger, order, command.lines, now, eventId);
  return effect({ ...ledger, ...facts, ledgerVersion: version, orders, receipts: [...ledger.receipts, ...received],
    tasks: updateOrderTasks(ledger, orders, next, eventId) }, order.orderId, ...received.map(row => row.receiptId));
}

export function applyReceivedExternalStock(ledger: StoreLedger, order: Order, receipt: Receipt, eventId: string) {
  return receiptInventory(ledger, order, receipt.lines, receipt.receivedAt, eventId);
}

export function trialTasks(ledger: StoreLedger, orders: Order[], now: number): Task[] {
  return orders.flatMap(order => order.lines.filter(line => line.trial).map(line => ({
    taskId: 'trial-' + order.orderId + '-' + line.skuId, storeId: order.storeId, type: 'trial', ownerRole: 'owner',
    status: 'waiting', dueAt: order.expectedAt, createdAt: now, dependencies: [order.orderId], resultRefs: [],
    linkedRecommendationIds: ledger.carts.find(row => row.cartId === order.cartId)?.linkedRecommendationIds ?? [],
    linkedIssueIds: [], evidenceRefs: [order.orderId],
    payload: { orderId: order.orderId, skuId: line.skuId, plannedUnits: line.units, trialDays: line.trialDays ?? 7,
      ...(line.planId && { planId: line.planId, planRevision: line.planRevision ?? 1 }) },
  })));
}
