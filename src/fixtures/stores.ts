import type { DemandSignal, Location, Order, Product, PurchaseHistory, SkuId, Store, StoreData, StoreId } from '../domain/types';
import { BASELINE_LEDGER_VERSION, createInventoryLedger } from './ledger';
import { createHistoricalSales } from './sales';
import { BASELINE_TIME } from './time';

const activeSkus: SkuId[] = ['SKU-001', 'SKU-002', 'SKU-003', 'SKU-004', 'SKU-005', 'SKU-007', 'SKU-008'];

function createStoreProfiles(): Store[] {
  return [
    {
      id: 'STORE-001',
      name: '幸福里社区便利店',
      region: '华东',
      format: '社区便利店',
      areaM2: 80,
      businessHours: '待核实',
      dataSources: ['POS', 'ERP', 'purchase'],
      purchaseCoverage: 'verified',
      constraints: {
        coverageDays: 3,
        purchaseBudgetCents: 80000,
        storageBySku: { 'SKU-001': 360 },
        trialBudgetCents: 15000,
        trialCapacity: 30,
        trialBudgetBySku: { 'SKU-009': 15000 },
        trialCapacityBySku: { 'SKU-009': 30 },
      },
      authorization: { assets: true, purchasing: true, operationSummary: true, operationDetail: true },
      assortmentComplete: true,
    },
    {
      id: 'STORE-002',
      name: '翠湖邻里便利店',
      region: '华东',
      format: '社区便利店',
      areaM2: 65,
      businessHours: '待核实',
      dataSources: ['POS', 'ERP', 'purchase'],
      purchaseCoverage: 'verified',
      constraints: {
        coverageDays: 3,
        coverageBySku: { 'SKU-002': 2 },
        purchaseBudgetCents: null,
        storageBySku: {},
        trialBudgetCents: 8000,
        trialCapacity: 15,
      },
      authorization: { assets: true, purchasing: true, operationSummary: true, operationDetail: true },
      assortmentComplete: true,
    },
    {
      id: 'STORE-003',
      name: '新港路好邻居',
      region: '华南',
      format: '社区小型零售店',
      areaM2: 45,
      businessHours: '待核实',
      dataSources: ['purchase'],
      purchaseCoverage: 'unknown',
      constraints: {
        coverageDays: 3,
        purchaseBudgetCents: null,
        storageBySku: {},
        trialBudgetCents: null,
        trialCapacity: null,
      },
      authorization: { assets: true, purchasing: true, operationSummary: false, operationDetail: false },
      assortmentComplete: false,
    },
  ];
}

export function createLocationProfiles(): Location[] {
  return [
    { id: 'LOC-001', name: '常温饮料区', type: 'display' },
    { id: 'LOC-002', name: '零食区', type: 'display' },
    { id: 'LOC-003', name: '冷柜区', type: 'display' },
    { id: 'LOC-004', name: '食品区', type: 'display' },
    { id: 'LOC-005', name: '后仓', type: 'stockroom' },
  ];
}

function createPurchaseHistory(): PurchaseHistory[] {
  return [
    { id: 'PURCHASE-HISTORY-STORE-003-001', skuId: 'SKU-001', units: 72, purchasedOn: '2026-09-12' },
    { id: 'PURCHASE-HISTORY-STORE-003-002', skuId: 'SKU-003', units: 24, purchasedOn: '2026-09-17' },
    { id: 'PURCHASE-HISTORY-STORE-003-003', skuId: 'SKU-007', units: 24, purchasedOn: '2026-09-19' },
  ];
}

const demandSignalTimes: Partial<Record<StoreId, string[]>> = {
  'STORE-001': ['2026-09-25T10:15:00+08:00', '2026-09-26T15:30:00+08:00', '2026-09-27T11:45:00+08:00'],
  'STORE-002': ['2026-09-25T11:30:00+08:00', '2026-09-27T17:20:00+08:00'],
};

function createDemandSignals(storeId: StoreId): DemandSignal[] {
  return (demandSignalTimes[storeId] ?? []).map((occurredAt, index) => ({
    id: `DEMAND-${storeId}-${index + 1}`,
    subject: '无糖茶',
    occurredAt,
    confirmed: true,
  }));
}

export function createStores(products: Record<SkuId, Product>, orders: Order[]): Record<StoreId, StoreData> {
  return Object.fromEntries(createStoreProfiles().map(store => {
    const storeId = store.id;
    const hasSalesData = storeId === 'STORE-001' || storeId === 'STORE-002';
    const history = storeId === 'STORE-003' ? createPurchaseHistory() : [];
    const data: StoreData = {
      store,
      locations: storeId === 'STORE-003' ? [] : createLocationProfiles(),
      assortment: hasSalesData
        ? activeSkus.map(skuId => ({ skuId, status: 'active', source: 'seed', updatedAt: BASELINE_TIME }))
        : history.map(({ skuId }) => ({ skuId, status: 'historical', source: 'purchase', updatedAt: BASELINE_TIME })),
      ledger: createInventoryLedger(storeId),
      history,
      sales: hasSalesData ? createHistoricalSales(storeId, products) : [],
      demandSignals: createDemandSignals(storeId),
      orders: orders.filter(order => order.storeId === storeId),
      sessions: [],
      issues: [],
      recommendations: [],
      tasks: [],
      carts: [],
      memories: [],
      evaluations: [],
      ledgerVersion: BASELINE_LEDGER_VERSION,
    };
    return [storeId, data];
  }));
}
