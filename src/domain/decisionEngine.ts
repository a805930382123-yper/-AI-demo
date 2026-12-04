import { diagnoseSkuFacts } from './diagnosis';
import { seasonalDemandWindows, seasonalRate } from './seasonal';
import { outstandingUnits, usableFact } from './storeLedger';
import { addDays, businessDate, parseTime } from './time';
import type { BusinessState, DemandWindow, Order, PurchaseCart, SkuId, StoreData, StoreId, Weather } from './types';

const DAY_MS = 86_400_000;
const SHANGHAI = '+08:00';
const DAILY_DEMAND_TIME = '18:00:00';
const SOURCE_PRIORITY: Record<DemandWindow['source'], number> = { daily: 0, trial: 1, seasonal: 2 };

export type PurchaseWeather = Weather;

export interface PurchaseOptions {
  excludeCartId?: string;
  budgetCents?: number;
  requestedPacks?: number;
  allowPausedDaily?: boolean;
  expectedAt?: string;
  safetyStock?: number;
  minimumPacks?: number;
  estimatedDailyDemand?: number;
  assumeNoTransit?: boolean;
  requireCapacity?: boolean;
}

export interface DailyDemand {
  date: string;
  source: DemandWindow['source'];
  units: number;
}

export interface PurchaseDay {
  date: string;
  demand: number;
  arrivals: number;
  committed: number;
  proposed: number;
  arrivalsAfterDemand: number;
  stockAfterDemand: number | null;
  shortage: number | null;
}

export interface PurchaseArrival {
  id: string;
  expectedAt: string;
  units: number;
  kind: 'order' | 'cart';
  usable: boolean;
}

export interface PurchaseDecision {
  demandByDay: DailyDemand[];
  totalDemand: number | null;
  onHand: number | null;
  confirmedInTransit: number | null;
  timelyInTransit: number;
  committedUnits: number;
  rawDemand: number | null;
  packs: number;
  units: number;
  amountCents: number;
  blocked: boolean;
  alerts: string[];
  expectedAt: string;
  budgetCents: number | null;
  reservedBudgetCents: number;
  capacity: number | null;
  projectedPeak: number | null;
  timeline: PurchaseDay[];
  forecastExcludedSaleIds: string[];
  weather: PurchaseWeather;
  estimateOnly: boolean;
  arrivalPlan: PurchaseArrival[];
}

function dateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function dayAfter(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

function localTime(date: string, time: string): string {
  return `${date}T${time}${SHANGHAI}`;
}

function natural(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function dailyWindow(state: BusinessState, storeId: StoreId, skuId: SkuId): DemandWindow | null {
  const data = state.stores[storeId];
  if (!data || !state.products[skuId]) return null;
  const facts = diagnoseSkuFacts(state, storeId, skuId);
  const unitsPerDay = facts.dailyDemand ?? data.salesEstimates?.[skuId]?.dailyUnits ?? null;
  if (unitsPerDay === null || facts.coverageDays <= 0) return null;
  return {
    from: businessDate(state.clock.now), to: businessDate(addDays(state.clock.now, facts.coverageDays - 1)),
    source: 'daily', skuId, unitsPerDay,
  };
}

export function seasonalWindows(state: BusinessState, storeId: StoreId, skuId: SkuId): DemandWindow[] {
  if (!state.stores[storeId] || !state.products[skuId]) return [];
  return seasonalDemandWindows(state, storeId, skuId, diagnoseSkuFacts(state, storeId, skuId).dailyDemand);
}

function demandPlan(
  windows: DemandWindow[], dailyUnits: number | null, weather: PurchaseWeather, today: string,
  soldToday: number, isPaused: (date: string) => boolean,
) {
  const byDate = new Map<string, DailyDemand>();
  let invalid = false;
  let unknown = false;
  for (const window of windows) {
    if (!dateOnly(window.from) || !dateOnly(window.to) || window.to < window.from ||
        window.unitsPerDay !== undefined && !natural(window.unitsPerDay)) {
      invalid = true;
      continue;
    }
    const units = window.unitsPerDay ?? (window.source === 'seasonal' && dailyUnits !== null
      ? seasonalRate(dailyUnits, weather) : window.source === 'daily' ? dailyUnits : null);
    if (window.to < today) continue;
    if (units === null) {
      unknown = true;
      continue;
    }
    if (!natural(units)) {
      invalid = true;
      continue;
    }
    const start = window.from < today ? today : window.from;
    const end = Date.parse(window.to);
    for (let time = Date.parse(start); time <= end; time += DAY_MS) {
      const date = new Date(time).toISOString().slice(0, 10);
      const current = byDate.get(date);
      const priority = SOURCE_PRIORITY[window.source];
      if (!current || priority > SOURCE_PRIORITY[current.source] ||
          priority === SOURCE_PRIORITY[current.source] && units > current.units) {
        byDate.set(date, { date, source: window.source, units });
      }
    }
  }
  const uncovered = [...byDate.values()].sort((left, right) => left.date.localeCompare(right.date));
  const demandByDay = uncovered.filter(day => day.source !== 'daily' || !isPaused(day.date))
    .map(day => day.date === today ? { ...day, units: Math.max(0, day.units - soldToday) } : day);
  return { demandByDay, invalid, unknown, pausedDays: uncovered.length - demandByDay.length };
}

function orderValue(order: Order): number {
  if (order.status === 'cancelled') return 0;
  return order.lines.reduce((total, line) => total + Math.round(
    (line.units - line.cancelledUnits) * line.costPerPackCents / line.packSize,
  ), 0);
}

function cartCommitments(data: StoreData, cart: PurchaseCart) {
  const ordered = data.orders.filter(order => order.cartId === cart.id);
  return cart.lines.flatMap(line => {
    // 订单承接过的数量不回流为旧草稿预留，取消需走显式履约流程。
    const linkedUnits = ordered.flatMap(order => order.lines)
      .reduce((total, orderedLine) => total + (orderedLine.skuId === line.skuId ? orderedLine.units : 0), 0);
    const units = Math.max(0, line.units - linkedUnits);
    return units ? [{ ...line, units }] : [];
  });
}

function commitmentTime(cart: PurchaseCart, skuId: SkuId, now: string, today: string) {
  if (cart.expectedAt) return cart.expectedAt;
  const firstDate = cart.demandWindows.filter(window => !window.skuId || window.skuId === skuId)
    .map(window => window.from).filter(dateOnly).sort()[0];
  return firstDate && firstDate > today ? localTime(firstDate, '09:00:00') : now;
}

type Supply = Omit<PurchaseArrival, 'usable'> & { at: number; date: string; exception: boolean };

function arrivalSchedule(
  data: StoreData, skuId: SkuId, carts: PurchaseCart[], clockNow: string, today: string,
): Supply[] {
  const schedule: Supply[] = [];
  const scheduleArrival = (id: string, expectedAt: string, units: number, kind: Supply['kind'], exception = false) => {
    const at = Date.parse(expectedAt);
    if (units > 0 && Number.isFinite(at)) schedule.push({ id, expectedAt, units, kind, at, date: businessDate(expectedAt), exception });
  };
  for (const order of data.orders) {
    scheduleArrival(order.id, order.expectedAt, outstandingUnits(order, skuId), 'order', order.status === 'exception');
  }
  for (const cart of carts) {
    const units = cartCommitments(data, cart).reduce((total, line) => total + (line.skuId === skuId ? line.units : 0), 0);
    scheduleArrival(cart.id, commitmentTime(cart, skuId, clockNow, today), units, 'cart');
  }
  return schedule.sort((left, right) => left.at - right.at);
}

function reservedBudget(data: StoreData, carts: PurchaseCart[], today: string, lastDay: string | undefined, trial: boolean) {
  if (!lastDay || trial) return 0;
  let reserved = 0;
  for (const order of data.orders) {
    const date = businessDate(order.confirmedAt);
    const due = businessDate(order.expectedAt);
    if (date >= today && date <= lastDay || due >= today && due <= lastDay) reserved += orderValue(order);
  }
  for (const cart of carts) {
    const insideCycle = cart.demandWindows.some(window => window.from <= lastDay && window.to >= today);
    if (!insideCycle) continue;
    reserved += cartCommitments(data, cart)
      .reduce((total, line) => total + Math.round(line.units * line.costPerPackCents / line.packSize), 0);
  }
  return reserved;
}

function mergeMovements(
  days: DailyDemand[], supplies: Supply[], demandTime: (date: string) => number, proposedAt?: string, units = 0,
) {
  const byDay = new Map<string, Omit<PurchaseDay, 'stockAfterDemand' | 'shortage'>>();
  for (const day of days) {
    byDay.set(day.date, { date: day.date, demand: day.units, arrivals: 0, committed: 0, proposed: 0, arrivalsAfterDemand: 0 });
  }
  const on = (date: string) => {
    let movement = byDay.get(date);
    if (!movement) {
      movement = { date, demand: 0, arrivals: 0, committed: 0, proposed: 0, arrivalsAfterDemand: 0 };
      byDay.set(date, movement);
    }
    return movement;
  };
  for (const supply of supplies) {
    const movement = on(supply.date);
    if (supply.kind === 'order') movement.arrivals += supply.units;
    else movement.committed += supply.units;
    if (supply.at > demandTime(supply.date)) movement.arrivalsAfterDemand += supply.units;
  }
  if (proposedAt && units > 0) {
    const date = businessDate(proposedAt);
    const movement = on(date);
    movement.proposed += units;
    if (Date.parse(proposedAt) > demandTime(date)) movement.arrivalsAfterDemand += units;
  }
  return [...byDay.values()].sort((left, right) => left.date.localeCompare(right.date));
}

function project(
  movements: ReturnType<typeof mergeMovements>, onHand: number | null, physicalOnHand: number | null, safetyStock: number,
) {
  let stock = onHand;
  let signedStock = onHand;
  let physical = physicalOnHand;
  let peak = physicalOnHand;
  let required = 0;
  const timeline = movements.map(row => {
    const arriving = row.arrivals + row.committed + row.proposed - row.arrivalsAfterDemand;
    if (stock === null || signedStock === null || physical === null) return { ...row, stockAfterDemand: null, shortage: null };
    stock += arriving;
    signedStock += arriving - row.demand;
    required = Math.max(required, -signedStock);
    physical += arriving;
    peak = Math.max(peak ?? 0, physical);
    const sale = Math.min(stock, row.demand);
    signedStock += row.arrivalsAfterDemand;
    stock += row.arrivalsAfterDemand - sale;
    physical += row.arrivalsAfterDemand - sale;
    peak = Math.max(peak, physical);
    return { ...row, stockAfterDemand: stock, shortage: row.demand - sale };
  });
  return { timeline, peak, required: signedStock === null ? null : Math.max(required, safetyStock - signedStock) };
}

export function coordinatePurchase(
  state: BusinessState, storeId: StoreId, skuId: SkuId, windows: DemandWindow[], options: PurchaseOptions = {},
): PurchaseDecision {
  const data = state.stores[storeId];
  const product = state.products[skuId];
  const now = state.clock.now;
  const today = businessDate(now);
  const nowMs = Date.parse(now);
  const weather = state.clock.weather ?? 'normal';
  const facts = diagnoseSkuFacts(state, storeId, skuId);
  const estimate = data.salesEstimates?.[skuId];
  const estimatedUnits = options.estimatedDailyDemand ?? estimate?.dailyUnits ?? null;
  const dailyUnits = facts.dailyDemand ?? estimatedUnits;
  const estimateOnly = facts.dailyDemand === null && estimatedUnits !== null;
  const requestedWindows = windows.filter(window => !window.skuId || window.skuId === skuId);
  const isTrial = requestedWindows.length > 0 && requestedWindows.every(window => window.source === 'trial');
  const isPaused = (date: string) => !options.allowPausedDaily && (data.pauses ?? []).some(pause =>
    pause.skuId === skuId && businessDate(pause.from) <= date && Date.parse(pause.until) >
      Date.parse(date === today ? now : localTime(date, '00:00:00')));
  const soldToday = data.sales.reduce((total, record) => total + (record.skuId === skuId && record.date === today ? record.units : 0), 0);
  const { demandByDay, invalid, unknown, pausedDays } = demandPlan(requestedWindows, dailyUnits, weather, today, soldToday, isPaused);
  const lastDay = demandByDay.at(-1)?.date;
  const totalDemand = invalid || unknown ? null : demandByDay.reduce((total, day) => total + day.units, 0);
  // 日历预算以傍晚销量时点做离散投影，实际交易由模拟事件记录。
  const demandTime = (date: string) => Math.max(nowMs, Date.parse(localTime(date, DAILY_DEMAND_TIME)));

  const carts = data.carts.filter(cart => cart.status === 'confirmed' && cart.id !== options.excludeCartId);
  const supply = arrivalSchedule(data, skuId, carts, now, today);
  const isEligible = (arrival: Supply) => !!lastDay && !arrival.exception && arrival.at >= nowMs && arrival.date <= lastDay;
  const eligible = supply.filter(isEligible);
  const orderingCoverage = facts.confirmedPurchasing || options.assumeNoTransit || estimate?.noInTransit;
  const orderedUnits = data.orders.reduce((total, order) => total + outstandingUnits(order, skuId), 0);
  const confirmedInTransit = orderingCoverage || orderedUnits ? orderedUnits : null;
  const timelyInTransit = eligible.reduce((total, arrival) => total + (arrival.kind === 'order' ? arrival.units : 0), 0);
  const committedUnits = eligible.reduce((total, arrival) => total + (arrival.kind === 'cart' ? arrival.units : 0), 0);
  const isNew = isTrial && data.store.assortmentComplete && !data.assortment.some(item => item.skuId === skuId);
  const onHand = facts.sellable ?? (isNew ? 0 : null);
  const physicalOnHand = usableFact(facts.stock?.total) ? facts.stock.total.quantity : onHand;
  const safetyStock = options.safetyStock ?? 0;
  const minimumPacks = options.minimumPacks ?? 1;
  const raw = project(mergeMovements(demandByDay, eligible, demandTime), onHand, physicalOnHand, safetyStock);
  const rawDemand = totalDemand === null || !orderingCoverage ? null : lastDay ? raw.required : 0;
  const requiredPacks = rawDemand && rawDemand > 0 ? Math.max(minimumPacks, Math.ceil(rawDemand / product.packSize)) : 0;
  const validRequestedPacks = options.requestedPacks === undefined || natural(options.requestedPacks);
  const packs = validRequestedPacks ? options.requestedPacks ?? requiredPacks : 0;
  const units = packs * product.packSize;
  const amountCents = packs * product.costPerPackCents;

  const expectedAt = options.expectedAt ?? now;
  const expectedTime = parseTime(expectedAt);
  const canSchedule = expectedTime !== null && Date.parse(expectedTime) >= nowMs;
  const newDate = canSchedule ? businessDate(expectedAt) : undefined;
  const withPurchase = project(mergeMovements(demandByDay, eligible, demandTime, canSchedule ? expectedAt : undefined, units),
    onHand, physicalOnHand, safetyStock);
  const budgetCents = options.budgetCents ?? (isTrial ? data.store.constraints.trialBudgetCents : data.store.constraints.purchaseBudgetCents);
  const reservedBudgetCents = reservedBudget(data, carts, today, lastDay, isTrial);
  const capacity = isTrial ? data.store.constraints.trialCapacity : data.store.constraints.storageBySku[skuId] ?? null;

  const blockers: string[] = [];
  const warnings: string[] = [];
  if (invalid) blockers.push('采购需求日期或数量无效。');
  if (unknown) blockers.push('需求数据待补全，无法计算采购量。');
  if (onHand === null) blockers.push('可售库存待核实。');
  if (!orderingCoverage) blockers.push('已确认在途覆盖待核实。');
  if (pausedDays) {
    const note = `常规暂停约束已覆盖 ${pausedDays} 天，恢复采购需明确确认例外。`;
    if (!demandByDay.length) blockers.push(note);
    else warnings.push(note);
  }
  if (!natural(safetyStock) || !natural(minimumPacks) || !validRequestedPacks ||
      !natural(units) || !natural(amountCents) || packs > 0 && packs < minimumPacks) {
    blockers.push('采购量须满足整箱规格和最低订货量。');
  }
  if (estimateOnly) warnings.push('需求采用店主提供的估算依据。');
  if (committedUnits) warnings.push(`内部已确认采购预留 ${committedUnits} ${product.retailUnit}，下单后方可计入在途。`);
  if (supply.some(arrival => arrival.exception)) warnings.push('部分已确认在途处于履约异常，预计到货待核实。');
  if (supply.some(arrival => arrival.kind === 'order' && arrival.at < nowMs)) warnings.push('有已确认在途订单超过预计到货时间。');
  if (supply.some(arrival => arrival.kind === 'order' && lastDay && arrival.date > lastDay)) warnings.push('部分已确认在途晚于当前计划，未抵扣本期需求。');
  const firstGap = raw.timeline.find(day => day.shortage !== null && day.shortage > 0);
  if (firstGap && eligible.some(arrival => arrival.kind === 'order' && arrival.at > demandTime(firstGap.date))) {
    warnings.push(`${firstGap.date} 现有库存无法覆盖到货前需求。`);
  }
  if (packs > 0) {
    if (!lastDay) blockers.push('缺少有效采购需求窗口。');
    if (!canSchedule) blockers.push('预计到货时间无效或早于当前时间。');
    if (budgetCents === null || !natural(budgetCents)) blockers.push('采购预算待核实。');
    else if (amountCents + reservedBudgetCents > budgetCents) blockers.push('含已确认采购在内的金额超出采购预算。');
    if (capacity === null && (options.requireCapacity || isTrial || !data.store.assortmentComplete)) blockers.push('可用存储容量待核实。');
    if (capacity !== null && (withPurchase.peak ?? 0) > capacity) blockers.push('预计库存峰值超出可用存储容量。');
    if (newDate && lastDay && newDate > lastDay) warnings.push('预计新货到达晚于当前采购计划。');
    const uncovered = withPurchase.timeline.find(day => day.shortage !== null && day.shortage > 0);
    if (uncovered && newDate && Date.parse(expectedAt) > demandTime(uncovered.date)) warnings.push(`${uncovered.date} 存在预计到货前缺货风险。`);
    else if (uncovered) warnings.push(`当前订货量无法覆盖 ${uncovered.date} 的全部需求。`);
  }
  return {
    demandByDay, totalDemand, onHand, confirmedInTransit, timelyInTransit, committedUnits, rawDemand,
    packs, units, amountCents, blocked: blockers.length > 0, alerts: [...blockers, ...warnings], expectedAt,
    budgetCents, reservedBudgetCents, capacity, projectedPeak: withPurchase.peak, timeline: withPurchase.timeline,
    forecastExcludedSaleIds: facts.forecastExcludedSaleIds, weather, estimateOnly,
    arrivalPlan: supply.map(arrival => ({
      id: arrival.id, expectedAt: arrival.expectedAt, units: arrival.units, kind: arrival.kind, usable: isEligible(arrival),
    })),
  };
}
