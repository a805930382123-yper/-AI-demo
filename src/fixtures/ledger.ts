import type { InventoryBatch, InventoryFact, InventoryLedger, LocationId, SkuId, StoreId } from '../domain/types';
import { primaryLocationBySku } from './products';
import { BASELINE_TIME } from './time';

export const BASELINE_LEDGER_VERSION = 1;
const BACKROOM: LocationId = 'LOC-005';
const STALE_OBSERVATION_TIME = '2026-09-07T09:00:00+08:00';

type KnownStock = [sku: SkuId, display: number, backroom: number];
type UnverifiedStock = [
  sku: SkuId,
  erp: number | null,
  quality: 'needs_check' | 'stale' | 'unknown',
];

const verifiedStock: Partial<Record<StoreId, KnownStock[]>> = {
  'STORE-001': [
    ['SKU-001', 12, 6],
    ['SKU-002', 30, 60],
    ['SKU-003', 16, 24],
    ['SKU-004', 15, 15],
    ['SKU-005', 12, 12],
    ['SKU-007', 12, 24],
    ['SKU-008', 18, 12],
  ],
  'STORE-002': [
    ['SKU-001', 20, 20],
    ['SKU-007', 12, 6],
  ],
};

const unverifiedStock: Partial<Record<StoreId, UnverifiedStock[]>> = {
  'STORE-002': [
    ['SKU-002', 30, 'needs_check'],
    ['SKU-003', 20, 'stale'],
    ['SKU-004', 18, 'stale'],
    ['SKU-005', 12, 'needs_check'],
    ['SKU-008', null, 'unknown'],
  ],
  'STORE-003': [
    ['SKU-001', null, 'unknown'],
    ['SKU-003', null, 'unknown'],
    ['SKU-007', null, 'unknown'],
  ],
};

function baselineFact(
  storeId: StoreId,
  skuId: SkuId,
  scope: 'erp' | 'total' | LocationId,
  quantity: InventoryFact['quantity'],
  quality: InventoryFact['quality'],
  source: InventoryFact['source'],
): InventoryFact {
  return {
    quantity,
    quality,
    source,
    observedAt: quality === 'stale' ? STALE_OBSERVATION_TIME : BASELINE_TIME,
    updatedAt: BASELINE_TIME,
    eventId: `SEED-STOCK-${storeId}-${skuId}-${scope}`,
    version: BASELINE_LEDGER_VERSION,
  };
}

function puddingBatches(): InventoryBatch[] {
  return [
    { id: 'BATCH-STORE-001-005-NEAR', skuId: 'SKU-005', locationId: 'LOC-003', quantity: 6, expiresOn: '2026-10-01', status: 'sellable', source: 'inventory' },
    { id: 'BATCH-STORE-001-005-LATE-DISPLAY', skuId: 'SKU-005', locationId: 'LOC-003', quantity: 6, expiresOn: '2026-10-20', status: 'sellable', source: 'inventory' },
    { id: 'BATCH-STORE-001-005-LATE-BACKROOM', skuId: 'SKU-005', locationId: BACKROOM, quantity: 12, expiresOn: '2026-10-20', status: 'sellable', source: 'inventory' },
  ];
}

export function createInventoryLedger(storeId: StoreId): Partial<Record<SkuId, InventoryLedger>> {
  const ledger: Partial<Record<SkuId, InventoryLedger>> = {};
  for (const [skuId, display, backroom] of verifiedStock[storeId] ?? []) {
    const primary = primaryLocationBySku[skuId];
    ledger[skuId] = {
      skuId,
      erp: baselineFact(storeId, skuId, 'erp', display + backroom, 'verified', 'ERP'),
      total: baselineFact(storeId, skuId, 'total', display + backroom, 'verified', 'inventory'),
      positions: {
        [primary]: baselineFact(storeId, skuId, primary, display, 'verified', 'inventory'),
        [BACKROOM]: baselineFact(storeId, skuId, BACKROOM, backroom, 'verified', 'inventory'),
      },
      positionsComplete: true,
      batches: storeId === 'STORE-001' && skuId === 'SKU-005' ? puddingBatches() : [],
    };
  }
  for (const [skuId, erp, quality] of unverifiedStock[storeId] ?? []) {
    ledger[skuId] = {
      skuId,
      erp: baselineFact(storeId, skuId, 'erp', erp, quality, erp === null ? 'seed' : 'ERP'),
      total: baselineFact(storeId, skuId, 'total', null, quality, 'seed'),
      positions: {},
      positionsComplete: false,
      batches: [],
    };
  }
  return ledger;
}
