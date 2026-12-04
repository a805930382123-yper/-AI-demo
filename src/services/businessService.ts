import { applyDecisionCommand, type DecisionCommand } from '../domain/decisions';
import { recomputeRecommendations } from '../domain/recommendations';
import { recomputeIssues } from '../domain/diagnosis';
import { applyInventoryCommand, type InventoryCommand } from '../domain/inventory';
import { currentSellable, usableFact } from '../domain/storeLedger';
import { businessDate, parseTime } from '../domain/time';
import type { Actor, BusinessEvent, BusinessState, SkuId, StoreId, Weather } from '../domain/types';

export type BusinessCommand = InventoryCommand | DecisionCommand
  | { type: 'set_weather'; id: string; weather: Weather }
  | { type: 'advance_clock'; id: string; targetTime: string }
  | { type: 'record_sale'; id: string; storeId: StoreId; skuId: SkuId; saleId: string; units: number; occurredAt: string };

export type CommandResult =
  | { ok: true; state: BusinessState; events: BusinessEvent[]; duplicate?: true }
  | { ok: false; state: BusinessState; error: string };

function fail(state: BusinessState, error: string): CommandResult {
  return { ok: false, state, error };
}

function duplicate(state: BusinessState): CommandResult {
  return { ok: true, state, events: [], duplicate: true };
}

function success(state: BusinessState, event: BusinessEvent): CommandResult {
  return {
    ok: true,
    state: {
      ...state, revision: state.revision + 1,
      events: [...state.events, event], commandIds: [...state.commandIds, event.correlationId],
    },
    events: [event],
  };
}

function businessEvent(
  state: BusinessState, command: BusinessCommand, type: string, occurredAt: string,
  payload: Record<string, unknown>, entityRefs: string[], actor: Actor = 'system',
): BusinessEvent {
  return {
    id: `event:${command.id}`, type,
    ...('storeId' in command && { storeId: command.storeId }), actor,
    occurredAt, recordedAt: state.clock.now, payload, entityRefs, correlationId: command.id,
  };
}

function refreshStoreDecisions(state: BusinessState, storeId: StoreId): BusinessState {
  return recomputeRecommendations(recomputeIssues(state, storeId), storeId);
}

export function refreshAllDecisions(state: BusinessState): BusinessState {
  return Object.values(state.stores).reduce((current, { store }) => refreshStoreDecisions(current, store.id), state);
}

export function executeCommand(state: BusinessState, command: BusinessCommand): CommandResult {
  if (!command.id.trim()) return fail(state, '缺少操作编号。');
  if (state.commandIds.includes(command.id)) return duplicate(state);

  switch (command.type) {
    case 'accept_recommendation':
    case 'decline_recommendation':
    case 'set_cart_quantity':
    case 'confirm_cart':
    case 'cancel_cart':
    case 'set_purchase_budget':
    case 'set_sales_estimate':
    case 'report_external_purchase':
    case 'confirm_external_purchase': {
      const result = applyDecisionCommand(state, command);
      if ('error' in result) return fail(state, result.error);
      const event = businessEvent(state, command, result.eventType, state.clock.now, result.payload, result.refs, 'owner');
      const next = { ...state, stores: { ...state.stores, [command.storeId]: result.data } };
      return success(refreshStoreDecisions(next, command.storeId), event);
    }
    case 'set_weather': {
      if (!['normal', 'heat', 'rain'].includes(command.weather)) return fail(state, '请选择可用的模拟天气。');
      const next = { ...state, clock: { ...state.clock, weather: command.weather } };
      const event = businessEvent(next, command, 'weather_set', state.clock.now, { weather: command.weather }, []);
      return success(refreshAllDecisions(next), event);
    }
    case 'start_inventory':
    case 'save_observations':
    case 'confirm_inventory': {
      const result = applyInventoryCommand(state, command);
      if ('error' in result) return fail(state, result.error);
      const event = businessEvent(state, command, result.eventType, state.clock.now, result.details, [command.sessionId], 'owner');
      const next = { ...state, stores: { ...state.stores, [command.storeId]: result.data } };
      return success(command.type === 'confirm_inventory' ? refreshStoreDecisions(next, command.storeId) : next, event);
    }
    case 'advance_clock': {
      const time = parseTime(command.targetTime);
      if (!time || Date.parse(time) <= Date.parse(state.clock.now)) return fail(state, '请选择当前模拟时间之后的时间。');
      const next = { ...state, clock: { ...state.clock, now: time } };
      const event = businessEvent(next, command, 'clock_advanced', time, { from: state.clock.now, to: time }, []);
      return success(refreshAllDecisions(next), event);
    }
    case 'record_sale': {
      const data = state.stores[command.storeId];
      const product = state.products[command.skuId];
      if (!data || !product || !data.assortment.some(row => row.skuId === command.skuId && (row.status === 'active' || row.status === 'trial'))) {
        return fail(state, '请选择本店在售商品。');
      }
      if (!command.saleId.trim()) return fail(state, '缺少销售事件编号。');
      if (data.sales.some(row => row.eventId === command.saleId)) return duplicate(state);
      const time = parseTime(command.occurredAt);
      if (!time || Date.parse(time) > Date.parse(state.clock.now)) return fail(state, '销售发生时间不能晚于模拟时间。');
      const ledger = data.ledger[command.skuId];
      if (!ledger || !usableFact(ledger.total)) return fail(state, '可售库存待核实，无法记入模拟销售。');
      if (Date.parse(time) < Date.parse(ledger.total.observedAt)) return fail(state, '销售时间早于库存基准，请先核对记录。');
      const sellable = currentSellable(ledger);
      if (!Number.isSafeInteger(command.units) || command.units <= 0 || sellable === null || command.units > sellable) {
        return fail(state, '售出量必须为正整数，且不能超过可售库存。');
      }
      const activeBatches = ledger.batches.filter(row => row.status === 'sellable');
      if (activeBatches.length) return fail(state, '此商品有批次记录，请先确定具体售出批次。');
      const event = businessEvent(state, command, 'sale_recorded', time, { saleId: command.saleId, units: command.units }, [command.skuId]);
      const version = data.ledgerVersion + 1;
      const positions = Object.fromEntries(Object.entries(ledger.positions).flatMap(([id, fact]) => fact ? [[id, {
        ...fact, quality: fact.quantity === null ? fact.quality : 'stale', updatedAt: state.clock.now, eventId: event.id, version,
      }]] : []));
      const next = {
        ...state, stores: {
          ...state.stores, [command.storeId]: {
            ...data, ledgerVersion: version,
            ledger: { ...data.ledger, [command.skuId]: {
              ...ledger, positions, positionsComplete: false,
              total: { ...ledger.total, quantity: ledger.total.quantity - command.units, quality: 'estimated', source: 'POS',
                observedAt: time, updatedAt: state.clock.now, eventId: event.id, version },
            } },
            sales: [...data.sales, {
              eventId: command.saleId, skuId: command.skuId, date: businessDate(time), units: command.units,
              revenueCents: command.units * product.retailPriceCents, unitCostCents: product.costPerPackCents / product.packSize, source: 'simulation',
            }],
          },
        },
      } satisfies BusinessState;
      return success(refreshStoreDecisions(next, command.storeId), event);
    }
  }
}
