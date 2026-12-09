import type { BusinessState } from '../domain/businessState';
import type { BusinessEvent, Command, FulfillmentCommand, PendingEvent } from '../domain/events';
import type { InventoryObservation, SkuId } from '../domain/types';
import { changeDecision, refreshDecisionState } from '../domain/decisionCommands.ts';
import { refreshIssues } from '../domain/diagnosis.ts';
import { changeFulfillment, isOpenOrder, remainingUnits } from '../domain/fulfillment.ts';
import { updateInventorySession } from '../domain/inventory.ts';
import { changeLearning } from '../domain/learning.ts';
import { changePlatform } from '../domain/platform.ts';
import { recordVerificationResult, startInventoryTask } from '../domain/taskWorkflow.ts';
import { locationOptions } from '../fixtures/locations.ts';
import { pearPromotionScenario, preparePearPromotion, prepareWaterHoliday, waterHolidayScenario } from '../fixtures/simulation.ts';

const lastSimulationTime = Date.parse('9999-12-31T23:59:59.999+08:00');

type CommandResult =
  | { status: 'applied'; state: BusinessState; events: BusinessEvent[] }
  | { status: 'duplicate' | 'rejected'; state: BusinessState; events: []; reason?: string; incompleteSkuId?: SkuId;
    staleObservations?: InventoryObservation[] };

function appendEvent(state: BusinessState, event: BusinessEvent): BusinessState {
  return { ...state, clock: { ...state.clock, processedEventIds: [...state.clock.processedEventIds, event.eventId] }, events: [...state.events, event] };
}

function applyFulfillment(state: BusinessState, command: FulfillmentCommand, eventId: string, correlationId: string, actor: 'simulation' | 'owner'):
  { reason: string } | { event: BusinessEvent; state: BusinessState } {
  const { storeId } = command;
  const ledger = state.stores.find(row => row.store.storeId === storeId);
  if (!ledger) return { reason: '请选择样板门店。' };
  const changed = changeFulfillment(ledger, state, command, eventId);
  if ('reason' in changed) return changed;
  const now = state.clock.now;
  const fresh = refreshDecisionState(refreshIssues(changed.ledger, state.products, now), state);
  const event: BusinessEvent = { eventId, correlationId, occurredAt: now, recordedAt: now, actor, storeId,
    type: 'fulfillment-recorded', entityRefs: [storeId, ...changed.resultIds], payload: { ...command, resultIds: changed.resultIds } };
  return { event, state: appendEvent({ ...state, stores: state.stores.map(row => row === ledger ? fresh : row) }, event) };
}

function runScheduledEvent(state: BusinessState, scheduled: PendingEvent, correlationId: string): BusinessState {
  const { storeId, eventId } = scheduled;
  const skip = (reason: string) => appendEvent(state, { eventId, storeId, correlationId, actor: 'simulation',
    occurredAt: scheduled.dueAt, recordedAt: state.clock.now, entityRefs: scheduled.entityRefs,
    type: 'scheduled-event-skipped', payload: { scheduledType: scheduled.type, reason } });
  if (scheduled.type === 'sale') {
    const { skuId, units, unitPriceCents, promotionTaskId } = scheduled;
    if (promotionTaskId) {
      const task = state.stores.find(row => row.store.storeId === storeId)?.tasks.find(row =>
        row.type === 'promotion' && row.payload.skuId === skuId && row.status === 'working' && row.dueAt > state.clock.now);
      if (task?.taskId !== promotionTaskId) return skip('促销已经结束或尚未开始，未登记该笔销售。');
    }
    const sale = applyFulfillment(state, { type: 'record-sale', skuId, units, saleId: eventId, storeId,
      ...(unitPriceCents !== undefined && { unitPriceCents }) }, eventId, correlationId, 'simulation');
    return 'reason' in sale ? skip(sale.reason) : sale.state;
  }
  const order = state.stores.find(row => row.store.storeId === storeId)?.orders.find(row => row.orderId === scheduled.orderId);
  const line = order?.lines.find(row => row.skuId === scheduled.skuId);
  if (!order || !line || !isOpenOrder(order) || order.status === 'exception' || remainingUnits(line) <= 0 || order.expectedAt > scheduled.dueAt) {
    return skip('订单不存在、已结清、仍缺货待补或尚未到送达时间。');
  }
  if (line.trial && !state.stores.find(row => row.store.storeId === storeId)?.tasks.some(task =>
    task.type === 'trial' && task.status === 'waiting' && task.payload.orderId === order.orderId && task.payload.skuId === line.skuId)) {
    return skip('试卖订单尚未确认。');
  }
  const ready = order.status === 'confirmed' ? applyFulfillment(state, { type: 'start-delivery', storeId, orderId: order.orderId },
    eventId + '/delivery', correlationId, 'simulation') : { state };
  if ('reason' in ready) return skip(ready.reason);
  const receipt = applyFulfillment(ready.state, { type: 'record-receipt', storeId, orderId: order.orderId, receiptId: eventId,
    lines: [{ skuId: line.skuId, units: Math.min(scheduled.maxUnits, remainingUnits(line)) }] }, eventId, correlationId, 'simulation');
  return 'reason' in receipt ? skip(receipt.reason) : receipt.state;
}

export function dispatchCommand(state: BusinessState, command: Command, source: 'live' | 'history' = 'live'): CommandResult {
  const eventId = 'event-' + command.commandId;
  if (!command.commandId.trim()) {
    return { status: 'rejected', state, events: [], reason: '缺少操作编号。' };
  }
  if (state.clock.processedEventIds.includes(eventId)) {
    return { status: 'duplicate', state, events: [] };
  }

  const addEvent = (next: BusinessState, event: BusinessEvent): CommandResult => ({
    status: 'applied',
    state: appendEvent(next, event),
    events: [event],
  });
  const now = state.clock.now;
  const metadata = { eventId, correlationId: command.commandId, recordedAt: now };

  switch (command.type) {
    case 'advance-clock': {
      const { targetTime } = command;
      if (!Number.isSafeInteger(targetTime) || targetTime <= now || targetTime > lastSimulationTime) {
        return { status: 'rejected', state, events: [], reason: '请选择有效且晚于当前时间的模拟日期。' };
      }
      const due = state.clock.pendingEvents.filter(row => row.dueAt <= targetTime).sort((a, b) => a.dueAt - b.dueAt || a.eventId.localeCompare(b.eventId));
      let advanced = { ...state, clock: { ...state.clock, pendingEvents: state.clock.pendingEvents.filter(row => row.dueAt > targetTime) } };
      for (const row of due) {
        if (advanced.clock.processedEventIds.includes(row.eventId)) continue;
        advanced = runScheduledEvent({ ...advanced, clock: { ...advanced.clock, now: Math.max(row.dueAt, advanced.clock.now) } }, row, command.commandId);
      }
      advanced = { ...advanced, clock: { ...advanced.clock, now: targetTime } };
      const stateWithEvents = appendEvent({ ...advanced, stores: advanced.stores.map(ledger => refreshDecisionState(refreshIssues(ledger, state.products, targetTime), advanced)) }, {
        ...metadata, type: 'clock-advanced', actor: 'simulation', occurredAt: targetTime, recordedAt: targetTime,
        entityRefs: [state.clock.scenarioId], payload: { from: now, to: targetTime },
      });
      return { status: 'applied', state: stateWithEvents, events: stateWithEvents.events.slice(state.events.length) };
    }
    case 'schedule-s05':
    case 'schedule-s08': {
      const ledger = state.stores.find(row => row.store.storeId === command.storeId);
      if (!ledger) return { status: 'rejected', state, events: [], reason: '请选择样板门店。' };
      const pending = command.type === 'schedule-s08' ? preparePearPromotion(state, ledger, command.taskId) : prepareWaterHoliday(state, ledger);
      if (typeof pending === 'string') return { status: 'rejected', state, events: [], reason: pending };
      const scenarioId = command.type === 'schedule-s08' ? pearPromotionScenario : waterHolidayScenario;
      return addEvent({ ...state, clock: { ...state.clock, scenarioId, pendingEvents: [...state.clock.pendingEvents, ...pending] } }, {
        ...metadata, type: 'simulation-scheduled', actor: 'simulation', storeId: command.storeId, occurredAt: now,
        entityRefs: command.type === 'schedule-s08' ? [scenarioId, command.taskId] : [scenarioId],
        payload: { scenarioId, scheduledEventIds: pending.map(row => row.eventId) },
      });
    }
    case 'draft-platform-plan':
    case 'publish-platform-plan':
    case 'withdraw-platform-plan':
    case 'respond-platform-plan': {
      const changed = changePlatform(state, command, eventId, source === 'history');
      if ('reason' in changed) return { status: 'rejected', state, events: [], reason: changed.reason };
      const storeId = command.type === 'respond-platform-plan' ? command.storeId : undefined;
      const { planId, revision } = changed.plan;
      return addEvent(changed.state, { ...metadata, type: 'platform-recorded', storeId, actor: storeId ? 'owner' : 'platform', occurredAt: now,
        entityRefs: [planId, ...(storeId ? [storeId] : []), ...changed.entityRefs], payload: { ...command, planId, revision } });
    }
    case 'set-authorization':
    case 'record-trial-demand':
    case 'propose-trial-memory':
    case 'change-trial-memory':
    case 'review-trial':
    case 'review-promotion': {
      const ledger = state.stores.find(row => row.store.storeId === command.storeId);
      if (!ledger) return { status: 'rejected', state, events: [], reason: '请选择样板门店。' };
      const changed = changeLearning(ledger, state, command, eventId);
      if ('reason' in changed) return { status: 'rejected', state, events: [], reason: changed.reason };
      const next = refreshDecisionState(refreshIssues(changed.ledger, state.products, now), state);
      return addEvent({ ...state, stores: state.stores.map(row => row === ledger ? next : row) }, { ...metadata, type: 'learning-recorded',
        actor: 'owner', occurredAt: now, storeId: command.storeId, entityRefs: [command.storeId, ...changed.entityRefs], payload: command });
    }
    case 'sync-book-stock': {
      const { storeId, skuId, units, observedAt } = command;
      const ledger = state.stores.find(row => row.store.storeId === storeId);
      const item = ledger?.inventory.find(row => row.skuId === skuId);
      if (!ledger || !item || !ledger.store.dataSources.includes('ERP')) {
        return { status: 'rejected', state, events: [], reason: '门店暂无该商品的 ERP 库存档案。' };
      }
      if (!Number.isSafeInteger(units) || units < 0) {
        return { status: 'rejected', state, events: [], reason: '账面库存必须为非负整数。' };
      }
      if (!Number.isSafeInteger(observedAt) || observedAt < 0 || observedAt > now ||
        (item.book.observedAt !== null && observedAt < item.book.observedAt)) {
        return { status: 'rejected', state, events: [], reason: '账面记录时间早于已有记录或晚于当前模拟时间。' };
      }
      const version = ledger.ledgerVersion + 1;
      const book = { ...item.book, quantity: units, quality: 'effective' as const, source: 'erp' as const,
        observedAt, updatedAt: now, eventId, ledgerVersion: version };
      const next = refreshDecisionState(refreshIssues({ ...ledger, ledgerVersion: version,
        inventory: ledger.inventory.map(row => row === item ? { ...row, book } : row) }, state.products, now), state);
      return addEvent({ ...state, stores: state.stores.map(row => row === ledger ? next : row) }, {
        ...metadata, type: 'book-stock-synced', actor: 'system', occurredAt: observedAt, storeId,
        entityRefs: [storeId, skuId], payload: { skuId, units, ledgerVersion: version },
      });
    }
    case 'start-inventory':
    case 'record-inventory':
    case 'confirm-inventory': {
      const { storeId, sessionId } = command;
      const ledger = state.stores.find(row => row.store.storeId === storeId);
      if (!ledger) return { status: 'rejected', state, events: [], reason: '请选择样板门店。' };
      const update = updateInventorySession(ledger, command, state.products, locationOptions(ledger), now, eventId);
      if ('reason' in update) return { status: 'rejected', state, events: [], ...update };
      const next = update.confirmation ? refreshDecisionState(refreshIssues(recordVerificationResult(update.ledger, sessionId, eventId), state.products, now), state)
        : command.type === 'start-inventory' ? startInventoryTask(update.ledger, update.ledger.sessions.at(-1)!, eventId, now) : update.ledger;
      const header = { ...metadata, storeId, actor: 'owner' as const, occurredAt: now, entityRefs: [storeId, sessionId] };
      const event: BusinessEvent = update.confirmation ? {
        ...header, type: 'inventory-confirmed', payload: { ...update.confirmation, sessionId, ledgerVersion: next.ledgerVersion },
      } : { ...header, type: command.type === 'start-inventory' ? 'inventory-started' : 'inventory-draft-saved', payload: { sessionId } };
      return addEvent({ ...state, stores: state.stores.map(row => row === ledger ? next : row) }, event);
    }
    case 'start-delivery':
    case 'record-receipt':
    case 'schedule-redelivery':
    case 'cancel-order-lines':
    case 'start-task':
    case 'complete-task':
    case 'record-task-feedback':
    case 'record-sale': {
      const result = applyFulfillment(state, command, eventId, command.commandId, 'owner');
      if ('reason' in result) return { status: 'rejected', state, events: [], reason: result.reason };
      return { status: 'applied', state: result.state, events: [result.event] };
    }
    default: {
      const { storeId } = command;
      const ledger = state.stores.find(row => row.store.storeId === storeId);
      if (!ledger) return { status: 'rejected', state, events: [], reason: '请选择样板门店。' };
      const changed = changeDecision(ledger, state, command, eventId);
      if ('reason' in changed) return { status: 'rejected', state, events: [], reason: changed.reason };
      const shouldDiagnose = command.type === 'confirm-external-purchase' || command.type === 'confirm-demo-order';
      const fresh = shouldDiagnose ? refreshIssues(changed.ledger, state.products, now) : changed.ledger;
      const next = refreshDecisionState(fresh, state);
      return addEvent({ ...state, stores: state.stores.map(row => row === ledger ? next : row) }, {
        ...metadata, storeId, actor: 'owner', occurredAt: now, entityRefs: [storeId, ...changed.newEntityIds],
        type: 'decision-recorded', payload: { ...command, newEntityIds: changed.newEntityIds },
      });
    }
  }
}

export function dispatchCommands(state: BusinessState, steps: readonly (Command | ((state: BusinessState) => Command))[]): CommandResult & { commands: Command[] } {
  let current = state;
  const commands: Command[] = [];
  const events: BusinessEvent[] = [];
  for (const step of steps) {
    const command = typeof step === 'function' ? step(current) : step;
    const result = dispatchCommand(current, command);
    if (result.status !== 'applied') return { ...result, state, commands: [], reason: result.reason ?? '该操作已记录。' };
    current = result.state;
    commands.push(command);
    events.push(...result.events);
  }
  return { status: 'applied', state: current, events, commands };
}
