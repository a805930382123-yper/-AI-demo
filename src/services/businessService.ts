import { applyStoreOperation, type StoreOperation } from '../domain/storeOperations';
import { applyPlatformCommand, type PlatformCommand } from '../domain/platform';
import { applyLearningCommand, cancelUnfulfilledTrial, type LearningCommand } from '../domain/trial';
import { applyFulfillmentCommand, type FulfillmentCommand } from '../domain/fulfillment';
import { applyTaskCommand, completeVerifiedTasks, syncCampaignTask, type TaskCommand } from '../domain/tasks';
import { runDueEvents, scheduleSeasonalStory, type ScenarioCommand } from './simulationService';
import { applyDecisionCommand, type DecisionCommand } from '../domain/decisions';
import { recomputeRecommendations } from '../domain/recommendations';
import { recomputeIssues } from '../domain/diagnosis';
import { applyInventoryCommand, type InventoryCommand } from '../domain/inventory';
import { currentSellable, recordRetailSale, usableFact } from '../domain/storeLedger';
import { businessDate, parseTime } from '../domain/time';
import type { Actor, BusinessEvent, BusinessState, SkuId, StoreId, Weather } from '../domain/types';

export type BusinessCommand = InventoryCommand | DecisionCommand | FulfillmentCommand | TaskCommand | ScenarioCommand | PlatformCommand | LearningCommand | StoreOperation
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

export function executeCommand(state: BusinessState, command: BusinessCommand, actorOverride?: Actor): CommandResult {
  if (!command.id.trim()) return fail(state, '缺少操作编号。');
  if (state.commandIds.includes(command.id)) return duplicate(state);

  switch (command.type) {
    case 'isolate_expired_batch':
    case 'remove_expired_batch':
    case 'set_operating_constraints':
    case 'record_operator_followup': {
      const result = applyStoreOperation(state, command);
      if ('error' in result) return fail(state, result.error);
      const event = businessEvent(state, command, result.eventType, state.clock.now, result.payload, result.refs, command.type === 'record_operator_followup' ? 'operator' : 'owner');
      const next = { ...state, stores: { ...state.stores, [command.storeId]: result.data } };
      return success(refreshStoreDecisions(next, command.storeId), event);
    }

    case 'draft_plan':
    case 'publish_plan':
    case 'view_plan':
    case 'respond_plan':
    case 'withdraw_plan': {
      const result = applyPlatformCommand(state, command);
      if ('error' in result) return fail(state, result.error);
      if ('duplicate' in result) return duplicate(state);
      const event = businessEvent(state, command, result.eventType, state.clock.now, result.payload, result.refs, result.actor);
      return success(refreshAllDecisions(result.state), event);
    }
    case 'start_trial':
    case 'confirm_memory':
    case 'correct_memory':
    case 'withdraw_memory':
    case 'record_demand_signal':
    case 'set_authorization': {
      const result = applyLearningCommand(state, command);
      if ('error' in result) return fail(state, result.error);
      const event = businessEvent(state, command, result.eventType, state.clock.now, result.payload, result.refs, 'owner');
      return success(refreshStoreDecisions(result.state, command.storeId), event);
    }

    case 'confirm_order':
    case 'dispatch_order':
    case 'record_receipt':
    case 'report_order_shortage':
    case 'cancel_order_units':
    case 'reschedule_order':
    case 'start_task':
    case 'complete_task':
    case 'complete_shelf_transfer': {
      const result = command.type === 'start_task' || command.type === 'complete_task' || command.type === 'complete_shelf_transfer'
        ? applyTaskCommand(state, command) : applyFulfillmentCommand(state, command);
      if ('error' in result) return fail(state, result.error);
      if ('duplicate' in result) return duplicate(state);
      const event = businessEvent(state, command, result.eventType, state.clock.now, result.payload, result.refs, actorOverride ?? 'owner');
      const next = { ...state, stores: { ...state.stores, [command.storeId]: result.data } };
      const synchronized = command.type === 'start_task' || command.type === 'complete_task'
        ? syncCampaignTask(next, command.storeId, command.taskId)
        : command.type === 'cancel_order_units' && result.payload.status === 'cancelled'
          ? cancelUnfulfilledTrial(next, command.storeId, result.data.orders.find(order => order.id === command.orderId)?.cartId) : next;
      return success(refreshStoreDecisions(synchronized, command.storeId), event);
    }
    case 'arm_scenario': {
      const result = scheduleSeasonalStory(state, command);
      if ('error' in result) return fail(state, result.error);
      const event = businessEvent(state, command, 'scenario_scheduled', state.clock.now, { scenarioId: command.scenarioId, eventIds: result.eventIds }, result.eventIds);
      return success(result.state, event);
    }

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
      const updated = command.type === 'cancel_cart' ? cancelUnfulfilledTrial(next, command.storeId, command.cartId) : next;
      return success(refreshStoreDecisions(updated, command.storeId), event);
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
      const updatedSkus = new Set(Object.values(result.data.ledger).flatMap(ledger => ledger?.total.eventId === event.id ? [ledger.skuId] : []));
      const data = command.type === 'confirm_inventory' ? completeVerifiedTasks(result.data, updatedSkus, event.id, state.clock.now) : result.data;
      const next = { ...state, stores: { ...state.stores, [command.storeId]: data } };
      return success(command.type === 'confirm_inventory' ? refreshStoreDecisions(next, command.storeId) : next, event);
    }
    case 'advance_clock': {
      const time = parseTime(command.targetTime);
      if (!time || Date.parse(time) <= Date.parse(state.clock.now)) return fail(state, '请选择当前模拟时间之后的时间。');
      const due = runDueEvents(state, time, (snapshot, operation) => executeCommand(snapshot, operation, 'system'));
      const event = businessEvent(due.state, command, 'clock_advanced', time, { from: state.clock.now, to: time }, []);
      const changed = success(refreshAllDecisions(due.state), event);
      return changed.ok ? { ...changed, events: [...due.events, event] } : changed;
    }
    case 'record_sale': {
      const data = state.stores[command.storeId];
      const product = state.products[command.skuId];
      if (!data || !product || !data.assortment.some(row => row.skuId === command.skuId && (row.status === 'active' || row.status === 'trial'))) {
        return fail(state, '请选择本店在售商品。');
      }
      if (!command.saleId.trim()) return fail(state, '缺少销售事件编号。');
      if (data.sales.some(row => row.eventId === command.saleId && row.skuId === command.skuId && row.units === command.units)) return duplicate(state);
      if (Object.values(state.stores).some(store => store.sales.some(row => row.eventId === command.saleId))) {
        return fail(state, '该销售编号已用于其他记录。');
      }
      const time = parseTime(command.occurredAt);
      if (!time || Date.parse(time) > Date.parse(state.clock.now)) return fail(state, '销售发生时间不能晚于模拟时间。');
      const ledger = data.ledger[command.skuId];
      if (!ledger || !usableFact(ledger.total)) return fail(state, '可售库存待核实，无法记入模拟销售。');
      if (Date.parse(time) < Date.parse(ledger.total.observedAt)) return fail(state, '销售时间早于库存基准，请先核对记录。');
      const date = businessDate(time);
      const sellable = currentSellable(ledger, date);
      if (!Number.isSafeInteger(command.units) || command.units <= 0 || sellable === null || command.units > sellable) {
        return fail(state, '售出量必须为正整数，且不能超过可售库存。');
      }
      const event = businessEvent(state, command, 'sale_recorded', time, { saleId: command.saleId, units: command.units }, [command.skuId]);
      const trial = data.tasks.find(task => task.skuId === command.skuId && task.type === 'trial' && task.status === 'active' && task.orderId);
      const quoted = data.orders.find(order => order.id === trial?.orderId)?.lines.find(line => line.skuId === command.skuId);
      const unitCostCents = quoted ? quoted.costPerPackCents / quoted.packSize : product.costPerPackCents / product.packSize;
      const version = data.ledgerVersion + 1;
      const next = {
        ...state, stores: {
          ...state.stores, [command.storeId]: {
            ...data, ledgerVersion: version,
            ledger: { ...data.ledger, [command.skuId]: recordRetailSale(ledger, command.units, date, {
              observedAt: time, updatedAt: state.clock.now, eventId: event.id, version,
            }) },
            sales: [...data.sales, {
              eventId: command.saleId, skuId: command.skuId, date, units: command.units,
              revenueCents: command.units * product.retailPriceCents, unitCostCents, source: 'simulation',
            }],
          },
        },
      } satisfies BusinessState;
      return success(refreshStoreDecisions(next, command.storeId), event);
    }
  }
}
