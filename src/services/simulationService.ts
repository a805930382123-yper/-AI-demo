import { reviewTrial } from '../domain/trial';
import { businessDate } from '../domain/time';
import type { BusinessEvent, BusinessState, ScheduledEvent, SkuId, StoreId } from '../domain/types';
import type { BusinessCommand, CommandResult } from './businessService';

export type ScenarioCommand = { id: string; type: 'arm_scenario'; storeId: StoreId; scenarioId: 's05' };

const seasonStore: StoreId = 'STORE-001';
const water: SkuId = 'SKU-001';
const s05Dates = ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03',
  '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07'];
const nextEventTime = (date: string, time: string) => `${date}T${time}:00+08:00`;

function orderReceipt(id: string, orderId: string, units: number, date: string, time: string): ScheduledEvent {
  return { id, type: 'receipt', storeId: seasonStore, dueAt: nextEventTime(date, time), condition: { orderId },
    payload: { orderId, lines: [{ skuId: water, units }] } };
}

export function scheduleSeasonalStory(state: BusinessState, command: ScenarioCommand): { state: BusinessState; eventIds: string[] } | { error: string } {
  if (command.storeId !== seasonStore || businessDate(state.clock.now) !== s05Dates[0]) {
    return { error: '请在样板 A 的 9 月 28 日安排国庆履约。' };
  }
  if (state.clock.scenarioId === 's05' || state.clock.processedEventIds.some(id => id.startsWith('S05-'))) {
    return { error: '这条履约故事已安排。' };
  }
  const data = state.stores[seasonStore];
  const [daily, seasonal] = [false, true].map(needsSeason => data.orders.find(order => {
    const cart = data.carts.find(item => item.id === order.cartId);
    const line = order.lines.find(item => item.skuId === water);
    return order.channel === 'platform' && (order.status === 'confirmed' || order.status === 'shipping') &&
      line?.units === (needsSeason ? 264 : 72) && !line.receivedUnits && !line.cancelledUnits && cart &&
      cart.demandWindows.some(window => window.source === 'seasonal') === needsSeason;
  }));
  if (!daily || !seasonal) return { error: '请先分别确认日常 3 箱和节日追加 11 箱的模拟订单，再安排实际履约。' };
  if (Date.parse(state.clock.now) > Date.parse(nextEventTime(s05Dates[0], '09:30'))) {
    return { error: '已过该故事的首批到货时间，需从 D0 初始时间开始。' };
  }
  if (data.ledger[water]?.total.quantity !== 18 || data.sales.some(sale => sale.skuId === water && sale.date >= s05Dates[0])) {
    return { error: '初始水库存已变化，请按当前经营事实手动安排销售和履约，或加载基线。' };
  }
  const events: ScheduledEvent[] = [
    orderReceipt('S05-RECEIVE-D0', daily.id, 48, s05Dates[0], '09:30'),
    orderReceipt('S05-RECEIVE-D1', daily.id, 24, s05Dates[1], '09:30'),
    orderReceipt('S05-RECEIVE-D2', seasonal.id, 264, s05Dates[2], '15:00'),
    ...s05Dates.map((date, index): ScheduledEvent => ({
      id: `S05-SALE-D${index}`, type: 'sale', storeId: seasonStore, dueAt: nextEventTime(date, '12:00'),
      condition: { orderId: index < 3 ? daily.id : seasonal.id }, payload: { skuId: water, units: index < 3 ? 30 : 36 },
    })),
    { id: 'S05-REVIEW-D10', type: 'seasonal_review', storeId: seasonStore, dueAt: nextEventTime('2026-10-08', '09:00'),
      condition: { orderId: seasonal.id }, payload: { skuId: water, orderIds: [daily.id, seasonal.id], from: s05Dates[0], to: s05Dates[9] } },
  ];
  return { state: { ...state, clock: { ...state.clock, scenarioId: 's05', pendingEvents: [...state.clock.pendingEvents, ...events] } },
    eventIds: events.map(item => item.id) };
}

function scheduledCommand(event: ScheduledEvent, at: string): BusinessCommand | null {
  const { id, storeId, payload } = event;
  const commandId = `scheduled:${id}`;
  if (event.type === 'receipt' && typeof payload.orderId === 'string' && Array.isArray(payload.lines)) {
    const receivedLines = payload.lines.flatMap((line: unknown) => {
      if (!line || typeof line !== 'object' || !('skuId' in line) || !('units' in line) ||
        typeof line.skuId !== 'string' || !line.skuId.startsWith('SKU-') || typeof line.units !== 'number') return [];
      return [{ skuId: line.skuId as SkuId, units: line.units }];
    });
    if (receivedLines.length !== payload.lines.length) return null;
    return { id: commandId, type: 'record_receipt', storeId, orderId: payload.orderId, receiptId: id, receivedLines };
  }
  if (event.type === 'sale' && typeof payload.skuId === 'string' && payload.skuId.startsWith('SKU-') && typeof payload.units === 'number') {
    return { id: commandId, type: 'record_sale', storeId, skuId: payload.skuId as SkuId, saleId: id, units: payload.units, occurredAt: at };
  }
  return null;
}

function eligible(state: BusinessState, event: ScheduledEvent): boolean {
  const { condition } = event;
  const data = state.stores[event.storeId];
  if (!data) return false;
  if (condition?.orderId) {
    const order = data.orders.find(item => item.id === condition.orderId);
    if (!order || order.status === 'cancelled' || event.type === 'receipt' && order.status === 'exception') return false;
  }
  if (condition?.taskId && !data.tasks.some(task => task.id === condition.taskId &&
    (condition.taskStatus ? task.status === condition.taskStatus : task.status === 'active' || task.status === 'complete'))) return false;
  return true;
}

function eventOutcome(state: BusinessState, scheduled: ScheduledEvent, type: string, payload: Record<string, unknown>, refs: string[] = []) {
  const event: BusinessEvent = {
    id: `event:scheduled:${scheduled.id}`, type, storeId: scheduled.storeId, actor: 'system',
    occurredAt: state.clock.now, recordedAt: state.clock.now, payload,
    entityRefs: [scheduled.id, ...refs], correlationId: `scheduled:${scheduled.id}`,
  };
  return { state: { ...state, revision: state.revision + 1, events: [...state.events, event], commandIds: [...state.commandIds, event.correlationId] }, events: [event] };
}

function completeReview(state: BusinessState, event: ScheduledEvent) {
  const data = state.stores[event.storeId];
  const { skuId, from, to, orderIds } = event.payload;
  if (typeof skuId !== 'string' || !skuId.startsWith('SKU-') || typeof from !== 'string' || typeof to !== 'string' || !Array.isArray(orderIds)) return null;
  const sku = skuId as SkuId;
  const sales = data.sales.filter(sale => sale.skuId === sku && sale.date >= from && sale.date <= to);
  const orders = data.orders.filter(order => orderIds.includes(order.id));
  const lines = orders.flatMap(order => order.lines.filter(line => line.skuId === sku));
  const metrics = {
    sales_units: sales.reduce((sum, sale) => sum + sale.units, 0),
    received_units: lines.reduce((sum, line) => sum + line.receivedUnits, 0),
    in_transit_units: lines.reduce((sum, line) => sum + line.units - line.receivedUnits - line.cancelledUnits, 0),
    ending_stock: data.ledger[sku]?.total.quantity ?? null,
  };
  const evidenceRefs = [...sales.map(sale => sale.eventId), ...orders.map(order => order.id)];
  return eventOutcome({ ...state, stores: { ...state.stores, [event.storeId]: {
    ...data, evaluations: [...data.evaluations, ...Object.entries(metrics).map(([metric, actual]) => ({
      id: `EVAL-${event.id}-${metric}`, storeId: event.storeId, metric, actual, from, to,
      status: actual === null ? 'insufficient' as const : 'evaluated' as const, evidenceRefs,
    }))],
  } } }, event, 'seasonal_reviewed', { skuId: sku, ...metrics });
}

function evaluateScheduledTrial(state: BusinessState, event: ScheduledEvent) {
  if (typeof event.payload.taskId !== 'string') return null;
  const review = reviewTrial(state, event.storeId, event.payload.taskId, `event:scheduled:${event.id}`);
  return 'error' in review ? eventOutcome(state, event, 'scheduled_event_rejected', { scheduledType: event.type, message: review.error })
    : eventOutcome(review.state, event, review.eventType, review.payload, review.refs);
}

export function runDueEvents(state: BusinessState, target: string, execute: (state: BusinessState, command: BusinessCommand) => CommandResult) {
  let current = state;
  const events: BusinessEvent[] = [];
  const schedule = state.clock.pendingEvents.map(item => {
    const planned = Date.parse(item.dueAt);
    const order = item.type === 'receipt' && state.stores[item.storeId]?.orders.find(row => row.id === item.condition?.orderId);
    return { item, due: order ? Math.max(planned, Date.parse(order.expectedAt)) : planned };
  }).filter(({ due }) => due <= Date.parse(target))
    .sort((left, right) => left.due - right.due || left.item.id.localeCompare(right.item.id));
  for (const { item, due } of schedule) {
    if (current.clock.processedEventIds.includes(item.id) || !eligible(current, item)) continue;
    const at = new Date(Math.max(Date.parse(current.clock.now), due)).toISOString();
    const atEvent = { ...current, clock: { ...current.clock, now: at } };
    const command = scheduledCommand(item, at);
    const outcome = command ? execute(atEvent, command) : item.type === 'seasonal_review' ? completeReview(atEvent, item)
      : item.type === 'trial_review' ? evaluateScheduledTrial(atEvent, item) : null;
    if (!outcome) continue;
    const recorded = 'ok' in outcome && !outcome.ok
      ? eventOutcome(atEvent, item, 'scheduled_event_rejected', { scheduledType: item.type, message: outcome.error }) : outcome;
    if (!('events' in recorded)) continue;
    current = {
      ...recorded.state, clock: {
        ...recorded.state.clock, pendingEvents: recorded.state.clock.pendingEvents.filter(event => event.id !== item.id),
        processedEventIds: [...recorded.state.clock.processedEventIds, item.id],
      },
    };
    events.push(...recorded.events);
  }
  return { state: { ...current, clock: { ...current.clock, now: target } }, events };
}
