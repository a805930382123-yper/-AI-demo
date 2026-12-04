import { seasonalDemandWindows } from './seasonal';
import { primaryLocationBySku } from '../fixtures/products';
import { currentSellable, outstandingUnits, usableFact } from './storeLedger';
import { addDays, businessDate } from './time';
import type {
  BusinessState, InventoryBatch, InventoryFact, InventoryLedger, InventoryScope, Issue, IssueType,
  LocationId, Product, SalesRecord, SkuId, StoreData, StoreId,
} from './types';

const DAYS_IN_WINDOW = 28;
const ZERO_SALES_DAYS = 4;
const HIGH_SELLER_UNITS = 28;
const SLOW_SALES_UNITS = 7;
const SLOW_STOCK_DAYS = 30;
const EXPIRY_WARNING_DAYS = 14;
const DAY_MS = 86_400_000;

type IssueSignal = Pick<Issue, 'type' | 'subjectKey' | 'skuId' | 'evidenceRefs' | 'locationIds' | 'severity'> & {
  status: 'verify' | 'confirmed';
};

const severityOrder: Record<Issue['severity'], number> = { urgent: 0, today: 1, planned: 2, opportunity: 3 };
const unique = <T,>(items: T[]) => [...new Set(items)];
const issueKey = (issue: Pick<Issue, 'type' | 'subjectKey'>) => `${issue.type}/${issue.subjectKey}`;
const isClosed = (issue: Issue) => issue.status === 'resolved' || issue.status === 'dismissed';
const isSelling = (item: StoreData['assortment'][number]) => item.status === 'active' || item.status === 'trial';

function salesWindow(data: StoreData, skuId: SkuId, now: string) {
  const today = businessDate(now);
  const start = businessDate(addDays(now, -DAYS_IN_WINDOW));
  const daily = new Map<string, SalesRecord[]>();
  for (const record of data.sales) {
    if (record.skuId !== skuId || record.date < start || record.date >= today) continue;
    daily.set(record.date, [...(daily.get(record.date) ?? []), record]);
  }
  const units = (records: SalesRecord[]) => records.reduce((sum, record) => sum + record.units, 0);
  const complete = daily.size === DAYS_IN_WINDOW;
  const total = complete ? units([...daily.values()].flat()) : null;
  const recentZeroRecords = Array.from({ length: ZERO_SALES_DAYS }, (_, index) => {
    const day = businessDate(addDays(now, index - ZERO_SALES_DAYS));
    return daily.get(day) ?? [];
  });
  const consecutivePosZeros = recentZeroRecords.every(records =>
    records.some(record => record.source === 'POS') && units(records) === 0);
  return {
    daily, units, complete, total,
    recentZeroRecords: consecutivePosZeros ? recentZeroRecords.flat() : [],
    refs: [...daily.values()].flat().map(record => record.eventId),
  };
}

function locationFacts(data: StoreData, stock: InventoryLedger | undefined, type: 'display' | 'stockroom') {
  return data.locations.flatMap(location => {
    if (location.type !== type) return [];
    const fact = stock?.positions[location.id];
    return usableFact(fact) && fact.quality === 'verified' ? [{ id: location.id, fact }] : [];
  });
}

function emptyShelfCheckTimes(data: StoreData, skuId: SkuId) {
  const backroomIds = new Set(data.locations.filter(location => location.type === 'stockroom').map(location => location.id));
  const displayIds = new Set(data.locations.filter(location => location.type === 'display').map(location => location.id));
  return data.sessions.flatMap(session => {
    const confirmed = session.observations.filter(row => row.skuId === skuId && row.confirmedAt);
    return confirmed.flatMap(row => row.quantity === 0 && row.locationId && displayIds.has(row.locationId) &&
      confirmed.some(other => other.locationId && backroomIds.has(other.locationId) && other.quantity !== null &&
        other.quantity > 0 && businessDate(other.observedAt) === businessDate(row.observedAt)) ? [row.observedAt] : []);
  });
}

function expiryDays(batch: InventoryBatch, today: string) {
  return (Date.parse(batch.expiresOn) - Date.parse(today)) / DAY_MS;
}

function batchSignals(stock: InventoryLedger | undefined, today: string) {
  const sellable = (stock?.batches ?? []).filter(batch => batch.quantity > 0 && batch.status !== 'isolated');
  return {
    near: sellable.filter(batch => batch.status === 'sellable' && expiryDays(batch, today) >= 0 && expiryDays(batch, today) <= EXPIRY_WARNING_DAYS),
    overdue: sellable.filter(batch => batch.status === 'expired' || expiryDays(batch, today) < 0),
  };
}

function backroomSellable(stock: InventoryLedger | undefined, id: LocationId, quantity: number, today: string) {
  const unavailable = (stock?.batches ?? []).filter(batch =>
    (!batch.locationId || batch.locationId === id) && (batch.status !== 'sellable' || expiryDays(batch, today) < 0));
  return quantity - unavailable.reduce((sum, batch) => sum + batch.quantity, 0);
}

export function diagnoseSkuFacts(state: BusinessState, storeId: StoreId, skuId: SkuId) {
  const data = state.stores[storeId];
  const stock = data.ledger[skuId];
  const today = businessDate(state.clock.now);
  const sales = salesWindow(data, skuId, state.clock.now);
  const batches = batchSignals(stock, today);
  const display = locationFacts(data, stock, 'display');
  const backroom = locationFacts(data, stock, 'stockroom');
  const emptyDisplay = display.filter(({ fact }) => fact.quantity === 0);
  const suppliedBackroom = backroom.filter(({ id, fact }) => backroomSellable(stock, id, fact.quantity, today) > 0);
  const erp = stock?.erp.quantity ?? null;
  const verifiedTotal = stock?.total.quality === 'verified' ? stock.total.quantity : null;
  const discrepancy = erp !== null && verifiedTotal !== null ? verifiedTotal - erp : null;
  const suspected = (sales.total ?? 0) >= HIGH_SELLER_UNITS && sales.recentZeroRecords.length > 0 &&
    (erp ?? 0) > 0 && !usableFact(stock?.total);
  // 保留确认盘点的日期，补架后仍能查明哪些实际零销量用于异常校正。
  const countTimes = emptyShelfCheckTimes(data, skuId);
  if (suppliedBackroom.length) countTimes.push(...emptyDisplay.map(({ fact }) => fact.observedAt));
  const excludedDates = new Set(unique(countTimes).flatMap(time => {
    const period = salesWindow(data, skuId, time);
    return (period.total ?? 0) >= HIGH_SELLER_UNITS ? period.recentZeroRecords.map(record => record.date) : [];
  }));
  const forecastExcludedSaleIds: string[] = [];
  const forecastDays = [...sales.daily].flatMap(([date, records]) => {
    if (!excludedDates.has(date) && !records.some(record => record.excludedFromForecast)) return [records];
    forecastExcludedSaleIds.push(...records.map(record => record.eventId));
    return [];
  });
  const dailyDemand = sales.complete && forecastDays.length
    ? Math.ceil(forecastDays.reduce((sum, records) => sum + sales.units(records), 0) / forecastDays.length)
    : null;

  const ledgerSellable = currentSellable(stock);
  const sellable = ledgerSellable === null ? null : ledgerSellable -
    batches.overdue.filter(batch => batch.status === 'sellable').reduce((sum, batch) => sum + batch.quantity, 0);
  const stockDays = sellable === null || sales.total === null || sellable <= 0
    ? null : sales.total === 0 ? Infinity : sellable * DAYS_IN_WINDOW / sales.total;

  const coverageDays = data.store.constraints.coverageBySku?.[skuId] ?? data.store.constraints.coverageDays;
  const now = Date.parse(state.clock.now);
  const deadline = Date.parse(addDays(state.clock.now, coverageDays));
  const shipments = data.orders.flatMap(order => {
    const units = outstandingUnits(order, skuId);
    return units > 0 ? [{ id: order.id, units, due: Date.parse(order.expectedAt), expectedAt: order.expectedAt }] : [];
  }).sort((left, right) => left.due - right.due);
  const overdueOrders = shipments.filter(ship => ship.due < now);
  const timelyOrders = shipments.filter(ship => ship.due >= now && ship.due <= deadline);
  const timelyUnits = timelyOrders.reduce((sum, ship) => sum + ship.units, 0);
  const target = dailyDemand === null ? null : dailyDemand * coverageDays;
  let lateForCurrentStock = false;
  if (dailyDemand !== null && sellable !== null) {
    let received = 0;
    for (const ship of timelyOrders) {
      const needBeforeArrival = Math.ceil(dailyDemand * (ship.due - now) / DAY_MS);
      lateForCurrentStock ||= sellable + received < needBeforeArrival;
      received += ship.units;
    }
  }
  const confirmedPurchasing = data.store.purchaseCoverage === 'verified';
  const gap = target === null || sellable === null || !confirmedPurchasing
    ? null : Math.max(0, target - sellable - timelyUnits);
  const canWait = target !== null && sellable !== null && target > sellable && gap === 0;

  return {
    stock, sales, batches, display, backroom, emptyDisplay, suppliedBackroom, discrepancy, suspected,
    forecastExcludedSaleIds, dailyDemand, sellable, stockDays, coverageDays, target, gap, canWait, timelyUnits,
    lateForCurrentStock, shipments, overdueOrders, confirmedPurchasing,
  };
}

type SkuFacts = ReturnType<typeof diagnoseSkuFacts>;

function defaultLocations(data: StoreData, skuId: SkuId, stock?: InventoryLedger): LocationId[] {
  const recorded = Object.keys(stock?.positions ?? {}) as LocationId[];
  const primary = primaryLocationBySku[skuId];
  return unique([...recorded, primary]).filter(id => data.locations.some(location => location.id === id));
}

function createSkuSignals(data: StoreData, skuId: SkuId, facts: SkuFacts): IssueSignal[] {
  const { stock, sales, batches, emptyDisplay, suppliedBackroom, discrepancy, suspected, gap, stockDays, sellable } = facts;
  const locations = defaultLocations(data, skuId, stock);
  const signals: IssueSignal[] = [];
  const add = (
    type: IssueType,
    severity: Issue['severity'],
    status: IssueSignal['status'],
    refs: (string | undefined)[],
    area = locations,
  ) => signals.push({ type, severity, status, subjectKey: skuId, skuId, evidenceRefs: refs.filter((ref): ref is string => !!ref), locationIds: area });

  if (suspected || discrepancy !== null && discrepancy !== 0) {
    add('stock_discrepancy', 'today', suspected ? 'verify' : 'confirmed', [
      stock?.erp.eventId, stock?.total.eventId, ...sales.recentZeroRecords.map(record => record.eventId),
    ]);
  }
  if (emptyDisplay.length && suppliedBackroom.length) {
    const locationsWithEvidence = [...emptyDisplay, ...suppliedBackroom];
    add('empty_shelf', 'today', 'confirmed', locationsWithEvidence.map(({ fact }) => fact.eventId),
      locationsWithEvidence.map(({ id }) => id));
  }
  if (gap !== null && (gap > 0 || facts.lateForCurrentStock)) {
    add('stock_shortage', 'today', 'confirmed', [stock?.total.eventId, ...sales.refs, ...facts.shipments.map(ship => ship.id)]);
  }
  if (facts.canWait || facts.overdueOrders.length) {
    add('waiting_arrival', 'today', 'confirmed', [stock?.total.eventId, ...facts.shipments.map(ship => ship.id)]);
  }
  if (sales.total !== null && sales.total <= SLOW_SALES_UNITS && stockDays !== null && stockDays >= SLOW_STOCK_DAYS) {
    add('slow_sales', 'planned', 'confirmed', [stock?.total.eventId, ...sales.refs]);
  }
  if (batches.near.length) {
    add('near_expiry', 'planned', 'confirmed', batches.near.map(batch => batch.id),
      unique(batches.near.flatMap(batch => batch.locationId ? [batch.locationId] : locations)));
  }
  if (batches.overdue.length) {
    add('expired', 'urgent', 'confirmed', batches.overdue.map(batch => batch.id),
      unique(batches.overdue.flatMap(batch => batch.locationId ? [batch.locationId] : locations)));
  }
  if (sellable === null || !sales.complete || !facts.confirmedPurchasing) {
    add('missing_data', 'planned', 'verify', [stock?.total.eventId, ...sales.refs]);
  }
  return signals;
}

function peerEvidence(state: BusinessState, data: StoreData, skuId: SkuId) {
  return state.peerSamples.flatMap(sample => {
    if (sample.region !== data.store.region || sample.format !== data.store.format) return [];
    const item = sample.products[skuId];
    return item?.carries && item.quality === 'verified' && item.weeklyUnits !== null
      ? [{ id: sample.id, units: item.weeklyUnits }] : [];
  });
}

function opportunitySignals(state: BusinessState, data: StoreData): IssueSignal[] {
  if (!data.store.assortmentComplete) return [];
  const currentSkus = new Set(data.assortment.filter(isSelling).map(item => item.skuId));
  return Object.values(state.products).flatMap(product => {
    const { id, name, categoryId } = product;
    if (currentSkus.has(id)) return [];
    const demand = data.demandSignals.filter(signal => signal.confirmed && Date.parse(signal.occurredAt) <= Date.parse(state.clock.now) &&
      [id, name, categoryId].includes(signal.subject));
    if (!demand.length) return [];
    const peers = peerEvidence(state, data, id);
    if (!peers.length) return [];
    return [{
      type: 'category_opportunity', severity: 'opportunity', status: 'confirmed', subjectKey: id, skuId: id,
      evidenceRefs: [...demand.map(signal => signal.id), ...peers.map(peer => peer.id)], locationIds: [],
    }];
  });
}

function currentSignals(state: BusinessState, data: StoreData): IssueSignal[] {
  const storeId = data.store.id;
  const signals = data.assortment.filter(isSelling).flatMap(({ skuId }) => {
    const facts = diagnoseSkuFacts(state, storeId, skuId);
    const signals = createSkuSignals(data, skuId, facts);
    if (facts.sellable === null || !seasonalDemandWindows(state, storeId, skuId, facts.dailyDemand).length) return signals;
    const resource = state.resources.find(row => row.type === 'seasonal' && row.skuIds.includes(skuId));
    if (resource) signals.push({ type: 'seasonal_demand', subjectKey: skuId, skuId, severity: 'planned', status: 'confirmed',
      locationIds: defaultLocations(data, skuId, facts.stock), evidenceRefs: [resource.id, ...facts.sales.refs],
    });
    return signals;
  });
  signals.push(...opportunitySignals(state, data));
  if (!data.store.assortmentComplete) {
    signals.push({
      type: 'missing_data', severity: 'planned', status: 'verify', subjectKey: 'store-assortment',
      evidenceRefs: data.history.map(record => record.id), locationIds: [],
    });
  }
  return signals;
}

function issueScopes(signal: IssueSignal): InventoryScope[] {
  return signal.locationIds.length ? ['focus', 'area', 'full'] : ['focus', 'full'];
}

function sameEntries<T>(a: T[], b: T[]) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function updateIssue(issue: Issue, signal: IssueSignal, now: string): Issue {
  const evidenceRefs = unique([...issue.evidenceRefs, ...signal.evidenceRefs]);
  const preserveAction = issue.status === 'in_progress' || issue.status === 'review' && signal.type !== 'empty_shelf';
  const status = preserveAction ? issue.status : signal.status;
  const scopes = issueScopes(signal);
  if (status === issue.status && signal.severity === issue.severity && sameEntries(evidenceRefs, issue.evidenceRefs) &&
      sameEntries(signal.locationIds, issue.locationIds) && sameEntries(scopes, issue.scopes)) return issue;
  return { ...issue, status, scopes, evidenceRefs, locationIds: signal.locationIds, severity: signal.severity, updatedAt: now };
}

function statusAfterSignalEnds(state: BusinessState, issue: Issue): Issue['status'] {
  if (!issue.skuId || issue.type === 'category_opportunity' || issue.type === 'missing_data' ||
      issue.type === 'near_expiry' || issue.type === 'expired') return 'resolved';

  const facts = diagnoseSkuFacts(state, issue.storeId, issue.skuId);
  if (issue.type === 'empty_shelf') {
    const confirmedPositiveDisplay = facts.display.some(({ id, fact }) => issue.locationIds.includes(id) && fact.quantity > 0);
    const laterSales = state.stores[issue.storeId].sales.some(sale =>
      sale.skuId === issue.skuId && sale.date > businessDate(issue.updatedAt) && sale.units > 0);
    return confirmedPositiveDisplay && laterSales ? 'resolved' : 'review';
  }
  if (issue.type === 'stock_discrepancy') return facts.discrepancy === null ? 'review' : 'resolved';
  if (issue.type === 'slow_sales') return facts.sales.total === null || facts.sellable === null ? 'review' : 'resolved';
  if (issue.type === 'stock_shortage') return facts.gap === null ? 'review' : 'resolved';
  return 'resolved';
}

export function recomputeIssues(state: BusinessState, storeId: StoreId): BusinessState {
  const data = state.stores[storeId];
  if (!data) return state;
  const now = state.clock.now;
  const signals = new Map(currentSignals(state, data).map(signal => [issueKey(signal), signal]));
  const issues = data.issues.map(issue => {
    if (isClosed(issue)) return issue;
    const key = issueKey(issue);
    const signal = signals.get(key);
    if (signal) {
      signals.delete(key);
      return updateIssue(issue, signal, now);
    }
    const status = statusAfterSignalEnds(state, issue);
    return status === issue.status ? issue : { ...issue, status, updatedAt: now };
  });
  for (const [key, signal] of signals) {
    const previous = issues.filter(issue => issueKey(issue) === key);
    const last = previous.at(-1);
    if (last?.status === 'dismissed' && signal.evidenceRefs.every(ref => last.evidenceRefs.includes(ref))) continue;
    issues.push({
      ...signal, id: `ISSUE-${storeId}-${signal.type}-${signal.subjectKey}-${previous.length + 1}`,
      storeId, scopes: issueScopes(signal), openedAt: now, updatedAt: now,
    });
  }
  if (sameEntries(issues, data.issues)) return state;
  return { ...state, stores: { ...state.stores, [storeId]: { ...data, issues } } };
}

export function selectDiagnosis(state: BusinessState, storeId: StoreId, scope: InventoryScope, locationId?: LocationId): Issue[] {
  return (state.stores[storeId]?.issues ?? []).filter(issue => !isClosed(issue) && issue.scopes.includes(scope) &&
    (scope !== 'area' || !locationId || issue.locationIds.includes(locationId)))
    .sort((left, right) => severityOrder[left.severity] - severityOrder[right.severity]);
}

function quantity(value: number | null | undefined, product: Product): string {
  return value == null ? '待核实' : `${value} ${product.retailUnit}`;
}

function batchQuantity(batches: InventoryBatch[], product: Product) {
  return quantity(batches.reduce((sum, batch) => sum + batch.quantity, 0), product);
}

function factQuantity(fact: InventoryFact | undefined, product: Product) {
  return usableFact(fact) ? quantity(fact.quantity, product) : '待核实';
}

export function diagnosisEvidence(state: BusinessState, issue: Issue): { label: string; value: string }[] {
  const { storeId, skuId, type } = issue;
  const data = state.stores[storeId];
  if (!data) return [];
  if (!skuId) return [
    { label: '在售范围', value: data.store.assortmentComplete ? '已确认' : '待核实' },
    { label: '历史采购', value: `${data.history.length} 条` },
    { label: 'POS 来源', value: data.store.dataSources.includes('POS') ? '已接入' : '待接入' },
  ];
  const product = state.products[skuId];
  const facts = diagnoseSkuFacts(state, storeId, skuId);
  const { stock, sales, batches, stockDays, discrepancy } = facts;
  const stockQuantity = factQuantity(stock?.total, product);
  const salesQuantity = quantity(sales.total, product);
  switch (type) {
    case 'stock_discrepancy':
      return [
        { label: 'ERP 账面', value: quantity(stock?.erp.quantity, product) },
        { label: '有效总库存', value: stockQuantity },
        { label: '实盘差异', value: quantity(discrepancy, product) },
        { label: '近 28 天销量', value: salesQuantity },
        ...(sales.recentZeroRecords.length ? [{ label: '连续无动销', value: `${ZERO_SALES_DAYS} 天` }] : []),
      ];
    case 'empty_shelf':
      return [...facts.display, ...facts.backroom].map(({ id, fact }) => ({
        label: data.locations.find(location => location.id === id)?.name ?? id,
        value: quantity(fact.quantity, product),
      }));
    case 'expired':
    case 'near_expiry': {
      const matched = type === 'expired' ? batches.overdue : batches.near;
      return [
        { label: type === 'expired' ? '已过期数量' : '临期数量', value: batchQuantity(matched, product) },
        { label: '到期日', value: unique(matched.map(batch => batch.expiresOn)).sort().join('、') },
      ];
    }
    case 'stock_shortage':
    case 'waiting_arrival':
      return [
        { label: '可售库存', value: quantity(facts.sellable, product) },
        { label: '日需求参考', value: quantity(facts.dailyDemand, product) },
        { label: `${facts.coverageDays} 天需求`, value: quantity(facts.target, product) },
        { label: '预计及时到货', value: quantity(facts.timelyUnits, product) },
        { label: '需求缺口', value: quantity(facts.gap, product) },
        ...(stock?.total.quality === 'estimated' ? [{ label: '库存口径', value: '按已核实事实估算' }] : []),
        ...(facts.forecastExcludedSaleIds.length ? [{ label: '预测校正', value: '按已确认缺货证据排除异常销售日' }] : []),
        ...(facts.lateForCurrentStock ? [{ label: '到货前风险', value: '现货无法覆盖到货前需求' }] : []),
        ...(facts.overdueOrders.length ? [{ label: '逾期订单', value: `${facts.overdueOrders.length} 笔` }] : []),
      ];
    case 'slow_sales':
      return [
        { label: '近 28 天销量', value: salesQuantity },
        { label: '可售库存', value: quantity(facts.sellable, product) },
        { label: '库存覆盖期', value: stockDays === Infinity ? '销量为 0，覆盖期为无限' : stockDays === null ? '待核实' : `${Math.round(stockDays)} 天` },
      ];
    case 'category_opportunity': {
      const samples = peerEvidence(state, data, skuId);
      const counts = samples.map(sample => sample.units).sort((a, b) => a - b);
      const mid = Math.floor(counts.length / 2);
      const median = counts.length % 2 ? counts[mid] : counts.length ? (counts[mid - 1] + counts[mid]) / 2 : null;
      return [
        { label: '本店在售', value: '未在售' },
        { label: '顾客需求记录', value: `${data.demandSignals.filter(signal => issue.evidenceRefs.includes(signal.id)).length} 条` },
        { label: '经营此商品的同类样本', value: `${samples.length} 家` },
        { label: '同类经营样本周销量中位数', value: quantity(median, product) },
      ];
    }
    case 'missing_data':
      return [
        { label: '有效总库存', value: stockQuantity },
        { label: '近 28 天交易数据', value: `${sales.daily.size}/${DAYS_IN_WINDOW} 天` },
        { label: '采购覆盖', value: facts.confirmedPurchasing ? '已确认' : '待核实' },
      ];
    default:
      return [];
  }
}
