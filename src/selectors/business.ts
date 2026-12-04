import { inventoryLocationCatalog } from '../domain/inventory';
import { totalInTransit } from '../domain/storeLedger';
import { addDays, businessDate } from '../domain/time';
import type { BusinessEvent, BusinessState, InventoryBatch, InventoryFact, Location, Product, Store, StoreAssortment, StoreData, StoreId } from '../domain/types';

export interface StoreFacts {
  store: Store;
  data: StoreData;
  assetStatus: '待建档' | '建档中' | '已确认经营范围' | null;
  coverage: { known: number; total: number | null; estimated: number };
  salesCoverage: { known: number; total: number | null };
  rows: {
    product: Product;
    assortment: StoreAssortment;
    erp: InventoryFact | null;
    total: InventoryFact | null;
    positions: { location: Location; fact: InventoryFact | null }[];
    batches: InventoryBatch[];
    sales28: number | null;
    inTransit: number | null;
    purchasedUnits: number | null;
  }[];
}

export function selectStoreFacts(state: BusinessState, storeId: StoreId): StoreFacts | null {
  const data = state.stores[storeId];
  if (!data) return null;
  const windowDays = 28;
  const today = businessDate(state.clock.now);
  const start = businessDate(addDays(state.clock.now, -windowDays));
  const rows = data.assortment.map(assortment => {
    const skuId = assortment.skuId;
    const inventory = data.ledger[skuId];
    const sales = data.sales.filter(sale => sale.skuId === skuId && sale.date >= start && sale.date < today);
    const purchases = data.history.filter(record => record.skuId === skuId);
    return {
      product: state.products[skuId], assortment, erp: inventory?.erp ?? null, total: inventory?.total ?? null,
      positions: data.locations.map(location => ({ location, fact: inventory?.positions[location.id] ?? null })),
      batches: inventory?.batches ?? [],
      sales28: new Set(sales.map(sale => sale.date)).size === windowDays ? sales.reduce((total, sale) => total + sale.units, 0) : null,
      inTransit: totalInTransit(data, skuId),
      purchasedUnits: purchases.length ? purchases.reduce((total, row) => total + row.units, 0) : null,
    };
  });
  const running = rows.filter(row => row.assortment.status === 'active' || row.assortment.status === 'trial');
  const total = data.store.assortmentComplete ? running.length : null;
  return {
    store: data.store, data, rows,
    assetStatus: data.store.assortmentComplete ? '已确认经营范围' : running.length || data.locations.length ? '建档中' : '待建档',
    coverage: {
      known: running.filter(row => row.total?.quantity != null && row.total.quality === 'verified').length,
      estimated: running.filter(row => row.total?.quantity != null && row.total.quality === 'estimated').length,
      total,
    },
    salesCoverage: { known: running.filter(row => row.sales28 !== null).length, total },
  };
}

const purchaseEvent = /^(?:cart_|order_|receipt_|external_purchase_)/u;
const purchaseMetrics = new Set(['received_units', 'in_transit_units', 'trial_received_units', 'trial_remaining_cost_cents', 'trial_profit_cents']);

export function operatorStoreLabel(store: Store): string {
  return store.authorization.assets ? store.name : store.id;
}

export function operatorEvidenceRefs(state: BusinessState, storeId: StoreId, refs: string[]): string[] {
  const data = state.stores[storeId];
  if (!data || !data.store.authorization.operationDetail && !data.store.authorization.purchasing) return [];
  if (data.store.authorization.purchasing) return refs;
  const restricted = new Set([
    ...data.orders.flatMap(order => [order.id, ...(order.receipts ?? []).flatMap(receipt => [receipt.id, receipt.eventId])]),
    ...data.carts.map(cart => cart.id), ...data.tasks.filter(task => task.cartId && task.type !== 'trial').map(task => task.id),
    ...state.events.filter(event => event.storeId === storeId && purchaseEvent.test(event.type)).map(event => event.id),
  ]);
  return refs.filter(ref => !restricted.has(ref));
}

const operationalFields: Record<string, string[]> = {
  inventory_session_started: ['sessionId', 'scope', 'targetIds', 'locationId'],
  inventory_observations_saved: ['sessionId', 'observations'],
  inventory_confirmed: ['sessionId', 'observations', 'completeLocationSkuIds', 'activeSkuIds', 'ledgerVersion'],
  sale_recorded: ['saleId', 'units'], recommendation_accepted: ['recommendationId', 'revision', 'taskId'],
  recommendation_declined: ['revision', 'reason', 'deferUntil'], recommendation_deferred: ['revision', 'reason', 'deferUntil'],
  purchase_paused: ['recommendationId', 'revision', 'dueAt'], sales_estimate_set: ['skuId', 'dailyUnits'],
  task_started: ['taskId'], task_completed: ['taskId', 'note'],
  shelf_transfer_completed: ['taskId', 'skuId', 'fromLocationId', 'toLocationId', 'units', 'fromAfter', 'toAfter', 'total'],
  trial_started: ['taskId', 'planId', 'days', 'reviewAt'],
  trial_reviewed: ['taskId', 'planId', 'trial_sold_units', 'trial_remaining_units', 'trial_sell_through', 'trial_revenue_cents', 'observationDays'],
  seasonal_reviewed: ['skuId', 'sales_units', 'ending_stock'],
  demand_signal_recorded: ['skuId', 'signalId'],
  memory_confirmed: ['memoryId', 'scope', 'value'], memory_corrected: ['memoryId', 'scope', 'value'], memory_withdrawn: ['memoryId', 'scope'],
};

function allowedOperationalPayload(event: BusinessEvent): Record<string, unknown> {
  if (event.type === 'plan_accepted' || event.type === 'plan_viewed' || event.type === 'plan_declined' || event.type === 'plan_deferred') {
    const response = event.payload.response;
    const responseFields = ['status', 'reason', 'seenAt', 'acceptedAt', 'declinedAt', 'deferredAt', 'startedAt', 'completedAt'];
    return { planId: event.payload.planId, revision: event.payload.revision, resourceId: event.payload.resourceId,
      ...(typeof response === 'object' && response !== null ? {
        response: Object.fromEntries(Object.entries(response).filter(([key]) => responseFields.includes(key))),
      } : {}),
    };
  }
  return Object.fromEntries(Object.entries(event.payload).filter(([key]) => operationalFields[event.type]?.includes(key)));
}

export function selectOperatorEvents(state: BusinessState, storeId: StoreId): BusinessEvent[] {
  const access = state.stores[storeId]?.store.authorization;
  if (!access) return [];
  return state.events.filter(event => event.storeId === storeId && (event.type === 'operator_followup_recorded' ? access.assets :
    purchaseEvent.test(event.type) ? access.purchasing : access.operationDetail)).map(event => {
      if (access.purchasing) return access.operationDetail ? event :
        { ...event, entityRefs: event.entityRefs.filter(ref => !/^(?:REC|TASK|ISSUE)-/u.test(ref)) };
      return { ...event, entityRefs: operatorEvidenceRefs(state, storeId, event.entityRefs), payload: allowedOperationalPayload(event) };
    });
}

export function selectOperatorFacts(state: BusinessState, storeId: StoreId): StoreFacts | null {
  const facts = selectStoreFacts(state, storeId);
  if (!facts) return null;
  const access = facts.store.authorization;
  if (!access.assets && !access.purchasing && !access.operationSummary && !access.operationDetail) return null;
  if (access.assets && access.operationSummary && access.operationDetail && access.purchasing) return facts;
  const data = { ...facts.data };
  if (!access.operationDetail) {
    Object.assign(data, {
      locations: [], assortment: [], ledger: {}, sales: [], demandSignals: [], sessions: [], issues: [], recommendations: [],
      tasks: [], memories: [], evaluations: [], pauses: [], salesEstimates: {},
    });
  }
  if (!access.purchasing) Object.assign(data, {
    history: [], orders: [], carts: [], externalPurchases: [],
    recommendations: data.recommendations.filter(rec => !['replenish', 'seasonal', 'trial'].includes(rec.type)),
    evaluations: data.evaluations.filter(item => !purchaseMetrics.has(item.metric))
      .map(item => ({ ...item, evidenceRefs: operatorEvidenceRefs(state, storeId, item.evidenceRefs) })),
    tasks: data.tasks.filter(task => !task.cartId || task.type === 'trial').map(task => ({ ...task,
      orderId: undefined, cartId: undefined, resultRefs: operatorEvidenceRefs(state, storeId, task.resultRefs),
      ...(task.type === 'trial' && { units: undefined }),
    })),
  });
  const store = access.assets ? data.store : { ...data.store, name: operatorStoreLabel(data.store), region: '—', format: '—',
    areaM2: 0, businessHours: '—', dataSources: [] };
  data.store = store;
  if (!access.assets) data.operatorFollowUps = [];
  return {
    ...facts, store, data, assetStatus: access.assets ? facts.assetStatus : null,
    coverage: access.operationSummary ? facts.coverage : { known: 0, total: null, estimated: 0 },
    salesCoverage: access.operationSummary ? facts.salesCoverage : { known: 0, total: null },
    rows: facts.rows.flatMap(row => {
      if (!access.operationDetail && (!access.purchasing || row.purchasedUnits === null && row.inTransit === null)) return [];
      return [{
        ...row,
        ...(!access.operationDetail && {
          erp: null, total: null, positions: [], batches: [], sales28: null,
          assortment: { ...row.assortment, status: 'historical' as const, source: 'purchase' as const },
        }),
        ...(!access.purchasing && { inTransit: null, purchasedUnits: null }),
      }];
    }),
  };
}

export function selectInventoryLocations(state: BusinessState, storeId: StoreId): Location[] {
  const data = state.stores[storeId];
  return data ? Object.values(inventoryLocationCatalog(data.locations)) : [];
}
