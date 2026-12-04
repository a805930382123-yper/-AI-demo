import { parseTime } from '../domain/time';
import type { BusinessState, InventoryFact, SkuId, StoreData, StoreId } from '../domain/types';

const isObject = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value);
const safeUnits = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const validDate = (value: string) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) && !!parseTime(`${value}T00:00:00+08:00`);
const uniqueIds = (values: string[]) => values.every(id => typeof id === 'string' && !!id.trim()) && new Set(values).size === values.length;
const validFact = (fact: InventoryFact) => (fact.quantity === null || safeUnits(fact.quantity)) &&
  ['verified', 'estimated', 'needs_check', 'stale', 'unknown'].includes(fact.quality) &&
  !!parseTime(fact.observedAt) && !!parseTime(fact.updatedAt) && safeUnits(fact.version) && typeof fact.eventId === 'string';

function validStore(state: BusinessState, id: StoreId, data: StoreData) {
  const { store } = data;
  const sku = (key: SkuId) => !!state.products[key];
  const locations = new Set<string>(data.locations.map(location => location.id));
  if (store.id !== id || typeof store.name !== 'string' || !Array.isArray(store.dataSources) ||
    !store.authorization || ![store.authorization.assets, store.authorization.purchasing, store.authorization.operationSummary,
      store.authorization.operationDetail].every(value => typeof value === 'boolean') ||
    !isObject(store.constraints) || !isObject(store.constraints.storageBySku) || !safeUnits(store.constraints.coverageDays) || !store.constraints.coverageDays ||
    ![store.constraints.purchaseBudgetCents, store.constraints.trialBudgetCents, store.constraints.trialCapacity].every(value => value === null || safeUnits(value)) ||
    Object.entries(store.constraints.storageBySku).some(([id, units]) => !sku(id as SkuId) || !safeUnits(units)) || !safeUnits(data.ledgerVersion) ||
    !uniqueIds(data.locations.map(location => location.id)) ||
    !uniqueIds(data.assortment.map(row => row.skuId)) || data.assortment.some(row => !sku(row.skuId))) return false;
  for (const [key, ledger] of Object.entries(data.ledger)) {
    if (!ledger || ledger.skuId !== key || !sku(ledger.skuId) || !validFact(ledger.erp) || !validFact(ledger.total)) return false;
    if (Object.entries(ledger.positions).some(([locationId, fact]) => !locations.has(locationId) || !fact || !validFact(fact))) return false;
    if (ledger.positionsComplete) {
      const positions = Object.values(ledger.positions);
      if (!positions.length || ledger.total.quantity === null || positions.some(fact => !fact || fact.quantity === null || fact.quality !== 'verified') ||
        positions.reduce((sum, fact) => sum + (fact?.quantity ?? 0), 0) !== ledger.total.quantity) return false;
    }
    if (!Array.isArray(ledger.batches) || !uniqueIds(ledger.batches.map(batch => batch.id)) || ledger.batches.some(batch =>
      batch.skuId !== ledger.skuId || !safeUnits(batch.quantity) || !validDate(batch.expiresOn) ||
      !['sellable', 'isolated', 'expired'].includes(batch.status) || batch.locationId && !locations.has(batch.locationId))) return false;
    if (ledger.total.quantity !== null && ledger.total.quality === 'verified' &&
      ledger.batches.reduce((units, batch) => units + batch.quantity, 0) > ledger.total.quantity) return false;
  }
  if (!uniqueIds(data.orders.map(order => order.id)) || data.orders.some(order => order.storeId !== id ||
    !parseTime(order.expectedAt) || !parseTime(order.confirmedAt) || !Array.isArray(order.lines) || !order.lines.length ||
    !uniqueIds(order.lines.map(line => line.skuId)) || order.lines.some(line => !sku(line.skuId) ||
      !safeUnits(line.units) || !safeUnits(line.receivedUnits) || !safeUnits(line.cancelledUnits) || !safeUnits(line.costPerPackCents) ||
      line.packSize !== state.products[line.skuId].packSize || line.receivedUnits + line.cancelledUnits > line.units) ||
    order.receipts && (!Array.isArray(order.receipts) || !uniqueIds(order.receipts.map(receipt => receipt.id)) || order.receipts.some(receipt =>
      !parseTime(receipt.receivedAt) || !Array.isArray(receipt.lines) || receipt.lines.some(line => !sku(line.skuId) || !safeUnits(line.units)))))) return false;
  for (const order of data.orders) {
    const remaining = order.lines.reduce((sum, line) => sum + line.units - line.receivedUnits - line.cancelledUnits, 0);
    const received = order.lines.reduce((sum, line) => sum + line.receivedUnits, 0);
    if (!['confirmed', 'shipping', 'partial', 'complete', 'cancelled', 'exception'].includes(order.status) ||
      (order.status === 'complete' || order.status === 'cancelled' ? remaining !== 0 : remaining <= 0) ||
      ['confirmed', 'shipping', 'cancelled'].includes(order.status) && received !== 0 ||
      (order.status === 'partial' || order.status === 'complete') && received <= 0) return false;
  }
  if (data.sales.some(sale => !sku(sale.skuId) || !validDate(sale.date) || !safeUnits(sale.units) || !safeUnits(sale.revenueCents) ||
    !Number.isFinite(sale.unitCostCents) || sale.unitCostCents < 0)) return false;
  if (data.history.some(purchase => !sku(purchase.skuId) || !safeUnits(purchase.units) || !validDate(purchase.purchasedOn))) return false;
  const carts = new Set(data.carts.map(cart => cart.id));
  const orders = new Set(data.orders.map(order => order.id));
  const recs = new Set(data.recommendations.map(rec => rec.id));
  if (data.orders.some(order => order.cartId && !carts.has(order.cartId))) return false;
  return data.sessions.every(session => session.storeId === id && session.targetIds.every(sku) && Array.isArray(session.observations)) &&
    data.tasks.every(task => task.storeId === id && (!task.skuId || sku(task.skuId)) && Array.isArray(task.resultRefs) &&
      (!task.cartId || carts.has(task.cartId)) && (!task.orderId || orders.has(task.orderId)) && task.recommendationIds.every(id => recs.has(id))) &&
    data.recommendations.every(rec => rec.storeId === id && sku(rec.skuId) && Array.isArray(rec.rationale) && Array.isArray(rec.issueIds) && Array.isArray(rec.memoryRefs)) &&
    data.carts.every(cart => cart.storeId === id && Array.isArray(cart.lines) && Array.isArray(cart.demandWindows) && Array.isArray(cart.recommendationIds) &&
      safeUnits(cart.quoteCents) && cart.recommendationIds.every(id => recs.has(id)) && cart.lines.every(line => sku(line.skuId) && safeUnits(line.units) && safeUnits(line.costPerPackCents) &&
        line.packSize === state.products[line.skuId].packSize)) &&
    data.memories.every(memory => memory.storeId === id && safeUnits(memory.version) && Array.isArray(memory.sourceRefs));
}

export function validateSnapshotGraph(state: BusinessState): boolean {
  if (!Object.entries(state.products).every(([key, product]) => product.id === key && typeof product.name === 'string' &&
    typeof product.barcode === 'string' && safeUnits(product.packSize) && product.packSize > 0 && safeUnits(product.costPerPackCents) &&
    safeUnits(product.retailPriceCents))) return false;
  const ids = Object.keys(state.stores) as StoreId[];
  if (!ids.every(id => validStore(state, id, state.stores[id]))) return false;
  const stores = Object.values(state.stores);
  if (!uniqueIds(stores.flatMap(data => data.orders.map(order => order.id))) ||
    !uniqueIds(stores.flatMap(data => data.orders.flatMap(order => (order.receipts ?? []).map(receipt => receipt.id)))) ||
    !uniqueIds(stores.flatMap(data => data.sales.map(sale => sale.eventId)))) return false;
  if (!uniqueIds(state.commandIds) || !uniqueIds(state.events.map(event => event.id)) ||
    state.events.some(event => !parseTime(event.occurredAt) || !parseTime(event.recordedAt) ||
      !Array.isArray(event.entityRefs) || !isObject(event.payload) || event.storeId && !state.stores[event.storeId])) return false;
  if (!uniqueIds([...state.clock.processedEventIds, ...state.clock.pendingEvents.map(event => event.id)]) ||
    state.clock.pendingEvents.some(event => !parseTime(event.dueAt) || !state.stores[event.storeId] || !event.payload)) return false;
  const resources = new Set(state.resources.map(resource => resource.id));
  return uniqueIds(state.plans.map(plan => plan.id)) && state.plans.every(plan => resources.has(plan.resourceId) && validDate(plan.startsOn) &&
    validDate(plan.endsOn) && Array.isArray(plan.targetStoreIds) && plan.targetStoreIds.every(id => !!state.stores[id]) &&
    Array.isArray(plan.targetStoreIds) && Object.keys(plan.responses).every(id => plan.targetStoreIds.includes(id as StoreId) &&
      ['unseen', 'seen', 'accepted', 'active', 'complete', 'declined', 'deferred', 'cancelled'].includes(plan.responses[id as StoreId]?.status ?? '')));
}
