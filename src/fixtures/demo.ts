import type { BusinessState } from '../domain/businessState';
import { dayMs } from '../domain/dates.ts';
import { refreshIssues } from '../domain/diagnosis.ts';
import { regularDemand } from '../domain/purchasePlanning.ts';
import { refreshRecommendations } from '../domain/recommendations.ts';
import { sampleLocations } from './locations.ts';
import type {
  DataQuality, FactSource, HistoricalPurchase, InventoryFact, InventoryScope, LedgerItem,
  LocationId, Order, PeerSample, PlatformResource, Product, SalesRecord, SkuId, Store, StoreLedger,
} from '../domain/types';

export { dayMs } from '../domain/dates.ts';
export const baselineTime = Date.parse('2026-09-28T09:00:00+08:00');
export const fixtureVersion = 1;

const catalog: [SkuId, string, string, string, number, number, number][] = [
  ['SKU-001', '农夫山泉饮用水', '包装水', '瓶', 24, 3600, 250],
  ['SKU-002', '统一冰红茶', '茶饮料', '瓶', 15, 4500, 500],
  ['SKU-003', '乐事薯片', '膨化食品', '包', 12, 4800, 600],
  ['SKU-004', '冰糖雪梨饮料', '果汁饮料', '瓶', 15, 4500, 500],
  ['SKU-005', '芒果布丁', '冷藏甜品', '杯', 12, 3000, 400],
  ['SKU-006', '茉莉花无糖茶', '无糖茶', '瓶', 15, 6000, 600],
  ['SKU-007', '红烧牛肉方便面', '方便食品', '桶', 12, 3600, 500],
  ['SKU-008', '纯牛奶', '乳制品', '盒', 12, 4800, 600],
  ['SKU-009', '无糖乌龙茶', '无糖茶', '瓶', 15, 6000, 600],
];

const historicalStart = Date.UTC(2026, 7, 31);
const staleReadingAt = Date.parse('2026-09-12T09:00:00+08:00');

type StockSeed = [
  skuId: SkuId, sales28: number, displayId: LocationId, book: number | null,
  effective: number | null, quality: DataQuality, displayQty: number | null, backroomQty: number | null,
];

const stockA: StockSeed[] = [
  ['SKU-001', 840, 'LOC-001', 18, 18, 'effective', 12, 6],
  ['SKU-002', 280, 'LOC-001', 90, 90, 'effective', 30, 60],
  ['SKU-003', 112, 'LOC-002', 40, 40, 'effective', 16, 24],
  ['SKU-004', 7, 'LOC-001', 30, 30, 'effective', 15, 15],
  ['SKU-005', 14, 'LOC-003', 24, 24, 'effective', 12, 12],
  ['SKU-007', 84, 'LOC-004', 36, 36, 'effective', 12, 24],
  ['SKU-008', 168, 'LOC-003', 30, 30, 'effective', 18, 12],
];

const stockB: StockSeed[] = [
  ['SKU-001', 280, 'LOC-001', 40, 40, 'effective', 20, 20],
  ['SKU-002', 560, 'LOC-001', 30, null, 'pending', null, null],
  ['SKU-003', 56, 'LOC-002', 20, null, 'stale', null, null],
  ['SKU-004', 2, 'LOC-001', 18, null, 'stale', null, null],
  ['SKU-005', 4, 'LOC-003', 12, null, 'pending', null, null],
  ['SKU-007', 84, 'LOC-004', 18, 18, 'effective', 12, 6],
  ['SKU-008', 84, 'LOC-003', null, null, 'unknown', null, null],
];

export function initialBusinessState(): BusinessState {
  const products = catalog.map<Product>(([skuId, name, categoryId, retailUnit, packSize, packCostCents, retailPriceCents]) => ({
    skuId, barcode: 'DEMO-' + skuId, name, categoryId, retailUnit, packSize,
    purchaseUnit: '箱', packCostCents, retailPriceCents,
  }));

  const stores: Store[] = [
    {
      storeId: 'STORE-001', name: '幸福里社区便利店', region: '华东', format: '社区便利店',
      areaM2: 80, businessHours: { opens: '07:00', closes: '23:00' }, dataSources: ['POS', 'ERP', 'purchase'],
      constraints: { purchaseBudgetCents: 80000, waterCapacity: 360, coverageDays: 3, coverageBySku: {}, trialBudgetCents: 15000, trialCapacity: 30 },
      authorization: ['operations', 'ledger', 'purchase', 'onboarding'],
    },
    {
      storeId: 'STORE-002', name: '翠湖邻里便利店', region: '华东', format: '社区便利店',
      areaM2: 65, businessHours: { opens: '07:00', closes: '23:00' }, dataSources: ['POS', 'ERP', 'purchase'],
      constraints: { purchaseBudgetCents: null, waterCapacity: null, coverageDays: null, coverageBySku: { 'SKU-002': 2 }, trialBudgetCents: 8000, trialCapacity: 15 },
      authorization: ['operations', 'ledger', 'purchase', 'onboarding'],
    },
    {
      storeId: 'STORE-003', name: '新港路好邻居', region: '华南', format: '社区小型零售店',
      areaM2: 45, businessHours: { opens: '08:00', closes: '22:00' }, dataSources: ['purchase'],
      constraints: { purchaseBudgetCents: null, waterCapacity: null, coverageDays: null, coverageBySku: {}, trialBudgetCents: null, trialCapacity: null },
      authorization: ['purchase', 'onboarding'],
    },
  ];

  const ledgers = stores.map<StoreLedger>((store, index) => {
    const { storeId } = store;
    const stock = index === 0 ? stockA : index === 1 ? stockB : [];
    const purchaseSeeds: [SkuId, number][] = index === 2 ? [['SKU-001', 3], ['SKU-003', 2], ['SKU-007', 2]] : [];
    const assortment = [...stock.map(([skuId]) => skuId), ...purchaseSeeds.map(([skuId]) => skuId)];
    const historicalPurchases = purchaseSeeds.map<HistoricalPurchase>(([skuId, packs]) => ({
      purchaseId: `PURCHASE-${storeId}-${skuId}`, storeId, skuId, packs,
      units: packs * products.find(product => product.skuId === skuId)!.packSize, occurredAt: baselineTime - 14 * dayMs,
    }));
    const inventory = stock.map<LedgerItem>(([skuId, , displayId, book, total, quality, displayQty, backroomQty]) => {
      const fact = (scope: InventoryScope, quantity: number | null, source: FactSource, factQuality: DataQuality): InventoryFact => ({
        ...scope, storeId, skuId, quantity, quality: factQuality, source,
        observedAt: quantity === null ? null : factQuality === 'stale' ? staleReadingAt : baselineTime,
        updatedAt: baselineTime, ledgerVersion: 1,
        eventId: `seed-${storeId}-${skuId}-${scope.scope === 'location' ? scope.locationId : source}`,
      });
      const batchData: [string, LocationId, number, string][] = index === 0 && skuId === 'SKU-005' ? [
        ['BATCH-001', 'LOC-003', 6, '2026-10-01'],
        ['BATCH-002', 'LOC-003', 6, '2026-10-20'],
        ['BATCH-003', 'LOC-005', 12, '2026-10-20'],
      ] : [];
      return {
        skuId,
        book: fact({ scope: 'total' }, book, book === null ? 'missing' : 'erp', book === null ? 'unknown' : quality === 'stale' ? 'stale' : 'effective'),
        total: fact({ scope: 'total' }, total, total === null ? 'missing' : 'inventory', quality),
        positions: [
          fact({ scope: 'location', locationId: displayId }, displayQty, displayQty === null ? 'missing' : 'inventory', displayQty === null ? 'unknown' : 'effective'),
          fact({ scope: 'location', locationId: 'LOC-005' }, backroomQty, backroomQty === null ? 'missing' : 'inventory', backroomQty === null ? 'unknown' : 'effective'),
        ],
        batches: batchData.map(([batchId, locationId, quantity, expiresAt]) => ({
          storeId, skuId, batchId, locationId, quantity, expiresAt, sellableStatus: 'sellable', source: 'inventory',
        })),
      };
    });

    const sales = stock.flatMap(([skuId, units28]) => {
      const product = products.find(row => row.skuId === skuId)!;
      return Array.from({ length: 28 }, (_, day): SalesRecord => {
        const date = new Date(historicalStart + day * dayMs).toISOString().slice(0, 10);
        const units = index === 1 && skuId === 'SKU-002' ? day < 8 ? 24 : day < 24 ? 23 : 0 :
          Math.floor(units28 / 28) + Number(day < units28 % 28);
        return {
          eventId: `sales-${storeId}-${skuId}-${date}`, storeId, skuId, date, units,
          revenueCents: units * product.retailPriceCents, costCents: Math.round(units * product.packCostCents / product.packSize), source: 'POS',
        };
      });
    });

    const openOrderSku = index === 0 ? 'SKU-008' : index === 1 ? 'SKU-002' : null;
    const openOrderProduct = products.find(row => row.skuId === openOrderSku);
    const orders: Order[] = openOrderProduct ? [{
      orderId: `ORDER-${storeId}-001`, storeId, channel: 'platform', status: 'confirmed',
      lines: [{
        skuId: openOrderProduct.skuId, packSize: openOrderProduct.packSize, units: index === 0 ? 12 : 30,
        packPriceCents: openOrderProduct.packCostCents, receivedUnits: 0, cancelledUnits: 0,
      }],
      confirmedAt: baselineTime - dayMs,
      expectedAt: Date.parse(index === 0 ? '2026-09-28T15:00:00+08:00' : '2026-09-29T09:00:00+08:00'),
    }] : [];

    return {
      store, ledgerVersion: 1, assortmentComplete: index !== 2,
      assortment: assortment.map(skuId => ({
        storeId, skuId, status: index === 2 ? 'historical' : 'active',
        source: index === 2 ? 'purchase' : 'inventory', updatedAt: baselineTime,
      })),
      locations: index === 2 ? [] : sampleLocations(storeId),
      inventory, sales, orders, historicalPurchases,
      demandSignals: Array.from({ length: index === 0 ? 3 : index === 1 ? 2 : 0 }, (_, i) => ({
        signalId: `demand-${storeId}-${i + 1}`, storeId, categoryId: '无糖茶', confirmed: true,
        observedAt: baselineTime - (i + 1) * dayMs,
      })),
      receipts: [], sessions: [], issues: [], recommendations: [], tasks: [], carts: [], memories: [], evaluations: [],
      weather: 'normal', purchasePauses: [], externalPurchases: [], salesEstimates: [],
    };
  });

  const sampleSales = {
    'SKU-006': [6, 8, 9, 10, 11, 12, 12, 13, 14, 15, 16, 18],
    'SKU-009': [15, 18, 20, 21, 23, 24, 24, 25, 27, 29, 30, 33],
  } as const;
  const peerSamples = Array.from({ length: 20 }, (_, i): PeerSample => {
    const operatedIndex = i < 7 ? i : i >= 12 && i < 17 ? i - 5 : null;
    return {
      sampleId: `PEER-${String(i + 1).padStart(2, '0')}`, source: i < 12 ? 'internal' : 'external',
      areaM2: 55 + 5 * (i % 9), format: '社区便利店', region: i < 16 ? '华东' : '华南',
      observations: (['SKU-006', 'SKU-009'] as const).map(skuId => ({
        skuId, operated: operatedIndex !== null, weeklyUnits: operatedIndex === null ? null : sampleSales[skuId][operatedIndex],
        quality: 'effective',
      })),
    };
  });

  const resources: PlatformResource[] = [
    { resourceId: 'RES-001', name: '日常订货', skuIds: products.map(row => row.skuId), status: 'available', conditions: '按报价与箱规，店主确认后配送' },
    { resourceId: 'RES-002', name: '水饮节日保供', skuIds: ['SKU-001', 'SKU-002'], status: 'available', conditions: '节日专项配送', start: '2026-09-28', end: '2026-10-07' },
    { resourceId: 'RES-003', name: '社区店无糖茶试卖', skuIds: ['SKU-006'], status: 'available', conditions: '初次试卖 1 箱', packPriceCents: 6000, trialDays: 7, initialPacks: 1, sellThroughTarget: 0.7 },
    { resourceId: 'RES-004', name: '饮料库存优化活动', skuIds: ['SKU-004'], status: 'available', conditions: '核对实盘库存与毛利后安排促销及陈列', expansion: 'P2' },
    { resourceId: 'RES-005', name: '无糖乌龙茶试卖', skuIds: ['SKU-009'], status: 'available', conditions: '基础试卖 2 箱', packPriceCents: 6000, initialPacks: 2, requiresSkuDemand: true },
  ];

  const state: BusinessState = {
    clock: { now: baselineTime, pendingEvents: [], processedEventIds: [], scenarioId: 'baseline', seedVersion: fixtureVersion },
    stores: ledgers.map(ledger => refreshIssues(ledger, products, baselineTime)), products, peerSamples, resources, plans: [], events: [],
    seasonalForecasts: (['SKU-001', 'SKU-002', 'SKU-003'] as const).map((skuId, index) => {
      const history = [45, 25, 19][index];
      const hotFactor = [1.17, 1.19, 1.1][index];
      const rainFactor = [0.83, 0.81, 0.9][index];
      const product = products.find(row => row.skuId === skuId)!;
      const { dailyUnits } = regularDemand(ledgers[0], product, baselineTime);
      const normal = Math.round(0.6 * dailyUnits! + 0.4 * history);
      return { forecastId: `FORECAST-00${index + 1}`, storeId: 'STORE-001', skuId, recentDailyUnits: dailyUnits ?? undefined,
        days: Array.from({ length: 7 }, (_, i) => ({ date: `2026-10-0${i + 1}`, normal,
          hot: Math.round(normal * hotFactor), rain: Math.round(normal * rainFactor) })) };
    }),
  };
  return { ...state, stores: state.stores.map(ledger => refreshRecommendations(ledger, state)) };
}
