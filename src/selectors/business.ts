import { totalInTransit } from '../domain/storeLedger';
import { addDays, businessDate } from '../domain/time';
import type { BusinessState, InventoryBatch, InventoryFact, Location, Product, Store, StoreAssortment, StoreData, StoreId } from '../domain/types';

export interface StoreFacts {
  store: Store;
  data: StoreData;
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
  const today = businessDate(state.clock.now);
  const start = businessDate(addDays(state.clock.now, -28));
  const rows = data.assortment.map(assortment => {
    const skuId = assortment.skuId;
    const inventory = data.ledger[skuId];
    const sales = data.sales.filter(sale => sale.skuId === skuId && sale.date >= start && sale.date < today);
    const purchases = data.history.filter(record => record.skuId === skuId);
    return {
      product: state.products[skuId], assortment, erp: inventory?.erp ?? null, total: inventory?.total ?? null,
      positions: data.locations.map(location => ({ location, fact: inventory?.positions[location.id] ?? null })),
      batches: inventory?.batches ?? [],
      sales28: sales.length ? sales.reduce((total, sale) => total + sale.units, 0) : null,
      inTransit: totalInTransit(data, skuId),
      purchasedUnits: purchases.length ? purchases.reduce((total, row) => total + row.units, 0) : null,
    };
  });
  const running = rows.filter(row => row.assortment.status === 'active' || row.assortment.status === 'trial');
  const total = data.store.assortmentComplete ? running.length : null;
  return {
    store: data.store, data, rows,
    coverage: {
      known: running.filter(row => row.total?.quantity != null && row.total.quality === 'verified').length,
      estimated: running.filter(row => row.total?.quantity != null && row.total.quality === 'estimated').length,
      total,
    },
    salesCoverage: { known: running.filter(row => row.sales28 !== null).length, total },
  };
}

export function selectOperatorFacts(state: BusinessState, storeId: StoreId): StoreFacts | null {
  const facts = selectStoreFacts(state, storeId);
  if (!facts) return null;
  const access = facts.store.authorization;
  if (!access.assets && !access.purchasing && !access.operationSummary && !access.operationDetail) return null;
  if (access.operationDetail && access.purchasing) return facts;
  const data = { ...facts.data };
  if (!access.operationDetail) {
    Object.assign(data, {
      locations: [], assortment: [], ledger: {}, sales: [], demandSignals: [], sessions: [], issues: [], recommendations: [],
      tasks: [], memories: [], evaluations: [],
    });
  }
  if (!access.purchasing) Object.assign(data, { history: [], orders: [], carts: [] });
  return {
    ...facts, data,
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
