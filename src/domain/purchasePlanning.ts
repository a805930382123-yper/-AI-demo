import { dayMs, historicalWindow, simulationDay } from './dates.ts';
import type { DemandDay, Order, Product, PurchaseCalculation, StoreLedger } from './types';

export function dateAfter(date: string, days: number) {
  return new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
}

export function mergeDemand(days: DemandDay[]) {
  const priority = { daily: 0, trial: 1, holiday: 2 };
  const result = new Map<string, DemandDay>();
  for (const day of days) {
    const previous = result.get(day.date);
    if (!previous || priority[day.kind] > priority[previous.kind] ||
      (priority[day.kind] === priority[previous.kind] && day.units > previous.units)) result.set(day.date, day);
  }
  return [...result.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const openStatuses: Order['status'][] = ['confirmed', 'shipping', 'partial', 'exception'];

export function openOrders(orders: Order[]) {
  return orders.filter(order => openStatuses.includes(order.status));
}

export function regularDemand(ledger: StoreLedger, product: Product, now: number, window?: StoreLedger['sales']) {
  const { today, firstDay } = historicalWindow(now);
  const records = window ?? ledger.sales.filter(row => row.skuId === product.skuId && row.date >= firstDay && row.date < today);
  const covered = new Set(records.map(row => row.date)).size;
  const sold = records.reduce((sum, row) => sum + row.units, 0);
  const issues = ledger.issues.filter(row => row.skuId === product.skuId);
  const anomaly = [...issues].reverse().find(row => row.type === 'stock-anomaly');
  const stock = ledger.inventory.find(row => row.skuId === product.skuId);
  const confirmedShortage = stock?.total.quality === 'effective' && stock.total.quantity !== null &&
    ((stock.book.quantity !== null && stock.book.quantity !== stock.total.quantity) || stock.positions.some(position =>
      position.scope === 'location' && position.quality === 'effective' && position.quantity === 0 &&
      ledger.locations.some(location => location.locationId === position.locationId && location.type === 'display')));
  const excluded = new Set(anomaly && confirmedShortage ? records.filter(row => row.units === 0 && anomaly.evidenceRefs.includes(row.eventId)).map(row => row.date) : []);
  const dailyUnits = covered === 28 ? Math.ceil(sold / (covered - excluded.size)) : null;
  const coverageDays = ledger.store.constraints.coverageBySku[product.skuId] ?? ledger.store.constraints.coverageDays ?? 3;
  const days = dailyUnits === null ? [] : Array.from({ length: coverageDays }, (_, i): DemandDay => ({ date: dateAfter(today, i), units: dailyUnits, kind: 'daily' }));
  return { records, covered, sold, dailyUnits, coverageDays, excludedDays: excluded.size, days };
}

export function remainingPurchaseBudget(ledger: StoreLedger, today: string) {
  const budget = ledger.store.constraints.purchaseBudgetCents;
  if (budget === null) return null;
  const orders = ledger.orders.filter(order => order.status !== 'cancelled' && simulationDay(order.confirmedAt) >= today &&
    order.lines.some(line => !line.trial));
  const spent = orders.flatMap(order => order.lines).filter(line => !line.trial)
    .reduce((sum, line) => sum + Math.round((line.units - line.cancelledUnits) / line.packSize * line.packPriceCents), 0);
  const reserved = ledger.carts.filter(cart => cart.status === 'confirmed')
    .flatMap(cart => cart.lines).filter(line => !line.trial).reduce((sum, line) => sum + line.amountCents, 0);
  return Math.max(0, budget - spent - reserved);
}

export function coordinatePurchase(
  ledger: StoreLedger, product: Product, demandInput: DemandDay[], now: number,
  options: { packs?: number; packCostCents?: number; capacity?: number | null; maxPacks?: number; leadDays?: number; allowPause?: boolean; startingUnits?: number; useReservations?: boolean } = {},
): PurchaseCalculation {
  const { skuId, packSize } = product;
  const today = simulationDay(now);
  const demand = mergeDemand(demandInput);
  const end = demand.at(-1)?.date ?? today;
  const item = ledger.inventory.find(row => row.skuId === skuId);
  const startingUnits = options.startingUnits ?? item?.total.quantity ?? 0;
  const unsellable = item?.batches.filter(row => row.expiresAt < today || row.sellableStatus === 'quarantined')
    .reduce((sum, row) => sum + row.quantity, 0) ?? 0;
  const saleableUnits = Math.max(0, startingUnits - unsellable);
  const trial = demand.some(row => row.kind === 'trial');
  const safetyUnits = trial ? 0 : ledger.store.constraints.safetyUnitsBySku?.[skuId] ?? 0;
  const minOrderPacks = product.minOrderPacks ?? 1;
  const capacity = options.capacity ?? (trial ? ledger.store.constraints.trialCapacityBySku?.[skuId] ?? ledger.store.constraints.trialCapacity
    : product.categoryId === '包装水' ? ledger.store.constraints.waterCapacity : null);
  const budgetCents = trial ? ledger.store.constraints.trialBudgetCentsBySku?.[skuId] ?? ledger.store.constraints.trialBudgetCents : remainingPurchaseBudget(ledger, today);
  const packPriceCents = options.packCostCents ?? product.packCostCents;

  const arrivals = openOrders(ledger.orders).flatMap(order => order.lines.filter(line => line.skuId === skuId)
    .map(line => ({ date: simulationDay(order.expectedAt), units: line.units - line.receivedUnits - line.cancelledUnits })))
    .filter(row => row.date >= today && row.date <= end);
  const reserved = ledger.carts.filter(cart => options.useReservations !== false && cart.status === 'confirmed').flatMap(cart => cart.lines
    .filter(line => line.skuId === skuId && line.deliveryDate >= today && line.deliveryDate <= end)
    .map(line => ({ date: line.deliveryDate, units: line.units })));
  const demandUnits = demand.reduce((sum, day) => sum + day.units, 0);
  const incomingUnits = arrivals.reduce((sum, row) => sum + row.units, 0);
  const reservedUnits = reserved.reduce((sum, row) => sum + row.units, 0);
  const dates = [...new Set([...demand.map(row => row.date), ...arrivals.map(row => row.date), ...reserved.map(row => row.date)])].sort();
  const period = dates.map(date => ({
    date, received: arrivals.filter(row => row.date === date).reduce((sum, row) => sum + row.units, 0),
    reserved: reserved.filter(row => row.date === date).reduce((sum, row) => sum + row.units, 0),
    demand: demand.find(day => day.date === date)?.units ?? 0,
  }));
  let net = saleableUnits;
  let netUnits = 0;
  let firstDeficit: string | undefined;
  for (const row of period) {
    net += row.received + row.reserved - row.demand;
    netUnits = Math.max(netUnits, -net);
    if (net < 0) firstDeficit ??= row.date;
  }

  if (demand.length) netUnits = Math.max(netUnits, safetyUnits - net);
  const recommendedPacks = netUnits ? Math.min(Math.max(Math.ceil(netUnits / packSize), minOrderPacks), options.maxPacks ?? Infinity) : 0;
  const orderPacks = options.packs ?? recommendedPacks;
  const units = orderPacks * packSize;
  const amountCents = orderPacks * packPriceCents;
  const earliest = dateAfter(today, options.leadDays ?? ledger.store.constraints.leadDaysBySku?.[skuId] ?? 0);
  const isHolidayDeficit = demand.some(row => row.date === firstDeficit && row.kind === 'holiday');
  const preferred = isHolidayDeficit && firstDeficit ? dateAfter(firstDeficit, -1) : firstDeficit ?? today;
  const deliveryDate = preferred > earliest ? preferred : earliest;
  const timeline = [...period];
  if (!timeline.some(row => row.date === deliveryDate)) {
    timeline.push({ date: deliveryDate, received: 0, reserved: 0, demand: 0 });
    timeline.sort((a, b) => a.date.localeCompare(b.date));
  }
  let projected = saleableUnits;
  let peak = projected;
  const forecast = timeline.map(row => {
    projected += row.received + row.reserved + (row.date === deliveryDate ? units : 0);
    peak = Math.max(peak, projected);
    projected -= row.demand;
    return { ...row, projected };
  });
  const shortages = forecast.filter(row => row.projected < 0).map(row => ({ date: row.date, units: -row.projected }));
  const blockers: string[] = [];
  if (orderPacks > 0 && budgetCents === null) blockers.push('采购预算待确认');
  if (budgetCents !== null && amountCents > budgetCents) blockers.push('超出可用预算');
  if (capacity !== null && peak > capacity && units > 0) blockers.push('预计到货量超出存储容量');
  if (orderPacks > (options.maxPacks ?? Infinity)) blockers.push('超出试卖数量约束');
  if (orderPacks > 0 && orderPacks < minOrderPacks) blockers.push('低于商品起订量');
  if (units > 0 && !options.allowPause && !trial && ledger.purchasePauses.some(row => row.skuId === skuId && row.until > now)) {
    blockers.push('暂停进货仍生效，请明确确认例外');
  }
  return {
    skuId, packSize, units, packPriceCents, demand, startingUnits, incomingUnits, reservedUnits,
    demandUnits, safetyUnits, netUnits, recommendedPacks, orderPacks, amountCents, saleableUnits, deliveryDate, capacity,
    budgetCents, blockers, shortages, forecast, trial,
  };
}
