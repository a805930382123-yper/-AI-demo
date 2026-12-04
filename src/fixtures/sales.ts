import type { Product, SalesRecord, SkuId, StoreId } from '../domain/types';

const DAY_MS = 24 * 60 * 60 * 1000;
const SALES_START = Date.UTC(2026, 7, 31);
const SALES_DAYS = 28;

const salesTotals = {
  'STORE-001': {
    'SKU-001': 840, 'SKU-002': 280, 'SKU-003': 112, 'SKU-004': 7,
    'SKU-005': 14, 'SKU-007': 84, 'SKU-008': 168,
  },
  'STORE-002': {
    'SKU-001': 280, 'SKU-002': 560, 'SKU-003': 56, 'SKU-004': 2,
    'SKU-005': 4, 'SKU-007': 84, 'SKU-008': 84,
  },
} satisfies Partial<Record<StoreId, Partial<Record<SkuId, number>>>>;

export function createHistoricalSales(storeId: keyof typeof salesTotals, products: Record<SkuId, Product>): SalesRecord[] {
  const totals: Partial<Record<SkuId, number>> = salesTotals[storeId];
  return Object.values(products).flatMap(product => {
    const total = totals[product.id];
    if (total === undefined) return [];

    return Array.from({ length: SALES_DAYS }, (_, day): SalesRecord => {
      const date = new Date(SALES_START + day * DAY_MS).toISOString().slice(0, 10);
      let units = Math.floor(total / SALES_DAYS) + Number(day < total % SALES_DAYS);
      if (storeId === 'STORE-002' && product.id === 'SKU-002') {
        // D0 尚未核验缺货原因，末四天保留为实际 POS 零销量。
        units = day < 8 ? 24 : day < 24 ? 23 : 0;
      }
      return {
        eventId: `SALE-${storeId}-${product.id}-${date}`,
        skuId: product.id,
        date,
        units,
        revenueCents: units * product.retailPriceCents,
        unitCostCents: product.costPerPackCents / product.packSize,
        source: 'POS',
      };
    });
  });
}
