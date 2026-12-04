import type { BusinessState } from '../domain/businessState';
import type { BusinessEvent, Command } from '../domain/events';
import type { SkuId } from '../domain/types';
import { changeDecision, refreshDecisionState } from '../domain/decisionCommands.ts';
import { refreshIssues } from '../domain/diagnosis.ts';
import { updateInventorySession } from '../domain/inventory.ts';
import { locationOptions } from '../fixtures/locations.ts';

const lastSimulationTime = Date.parse('9999-12-31T23:59:59.999+08:00');

type CommandResult =
  | { status: 'applied'; state: BusinessState; events: [BusinessEvent] }
  | { status: 'duplicate' | 'rejected'; state: BusinessState; events: []; reason?: string; incompleteSkuId?: SkuId };

export function dispatchCommand(state: BusinessState, command: Command): CommandResult {
  const eventId = 'event-' + command.commandId;
  if (!command.commandId.trim()) {
    return { status: 'rejected', state, events: [], reason: '缺少操作编号。' };
  }
  if (state.clock.processedEventIds.includes(eventId)) {
    return { status: 'duplicate', state, events: [] };
  }

  const addEvent = (next: BusinessState, event: BusinessEvent): CommandResult => ({
    status: 'applied',
    state: {
      ...next,
      clock: { ...next.clock, processedEventIds: [...state.clock.processedEventIds, eventId] },
      events: [...state.events, event],
    },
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
      const advanced = { ...state, clock: { ...state.clock, now: targetTime } };
      return addEvent({ ...advanced, stores: state.stores.map(ledger => refreshDecisionState(refreshIssues(ledger, state.products, targetTime), advanced)) }, {
        ...metadata, type: 'clock-advanced', actor: 'simulation', occurredAt: targetTime, recordedAt: targetTime,
        entityRefs: [state.clock.scenarioId], payload: { from: now, to: targetTime },
      });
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
      if ('reason' in update) return { status: 'rejected', state, events: [], reason: update.reason, incompleteSkuId: update.incompleteSkuId };
      const next = update.confirmation ? refreshDecisionState(refreshIssues(update.ledger, state.products, now), state) : update.ledger;
      const header = { ...metadata, storeId, actor: 'owner' as const, occurredAt: now, entityRefs: [storeId, sessionId] };
      const event: BusinessEvent = update.confirmation ? {
        ...header, type: 'inventory-confirmed', payload: { ...update.confirmation, sessionId, ledgerVersion: next.ledgerVersion },
      } : { ...header, type: command.type === 'start-inventory' ? 'inventory-started' : 'inventory-draft-saved', payload: { sessionId } };
      return addEvent({ ...state, stores: state.stores.map(row => row === ledger ? next : row) }, event);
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
