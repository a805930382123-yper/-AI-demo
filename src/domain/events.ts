import type { ExternalPurchaseReport, InventoryConfirmation, InventoryReading, InventorySession, LocationId, SkuId, StoreId, Weather } from './types';

export type InventoryCommand = { storeId: StoreId; sessionId: string } & (
  | { type: 'start-inventory'; scope: InventorySession['scope']; targetIds: (SkuId | LocationId)[] }
  | { type: 'record-inventory'; readings: InventoryReading[]; unmatched?: string[] }
  | { type: 'confirm-inventory'; observationIds: string[]; completeSkuIds: SkuId[]; activateSkuIds: SkuId[] }
);

export type DecisionCommand = { storeId: StoreId } & (
  | { type: 'set-forecast-settings'; weather: Weather; purchaseBudgetCents: number | null }
  | { type: 'decide-recommendation'; recommendationId: string; revision: number; choice: 'accept' | 'decline' | 'defer'; reason?: string }
  | { type: 'add-to-cart'; recommendationId: string; revision: number }
  | { type: 'edit-cart'; cartId: string; version: number; skuId: SkuId; packs: number; allowPause?: boolean }
  | { type: 'confirm-cart' | 'confirm-demo-order' | 'cancel-cart'; cartId: string; version: number }
  | { type: 'set-sales-estimate'; skuId: SkuId; dailyUnits: number; noIncoming: boolean }
  | ({ type: 'report-external-purchase' } & Pick<ExternalPurchaseReport, 'skuId' | 'packs' | 'arrived' | 'expectedAt'>)
  | { type: 'confirm-external-purchase'; reportId: string }
);

export type Command = { commandId: string } & (
  | { type: 'advance-clock'; targetTime: number }
  | { type: 'sync-book-stock'; storeId: StoreId; skuId: SkuId; units: number; observedAt: number }
  | InventoryCommand
  | DecisionCommand
);

type EventMetadata = {
  eventId: string;
  actor: 'simulation' | 'system' | 'owner';
  occurredAt: number;
  recordedAt: number;
  entityRefs: string[];
  correlationId: string;
};

export type BusinessEvent = EventMetadata & (
  | { type: 'clock-advanced'; payload: { from: number; to: number } }
  | { type: 'book-stock-synced'; storeId: StoreId; payload: { skuId: SkuId; units: number; ledgerVersion: number } }
  | { type: 'inventory-started' | 'inventory-draft-saved'; storeId: StoreId; payload: { sessionId: string } }
  | { type: 'inventory-confirmed'; storeId: StoreId; payload: InventoryConfirmation & { sessionId: string; ledgerVersion: number } }
  | { type: 'decision-recorded'; storeId: StoreId; payload: DecisionCommand & { newEntityIds: string[] } }
);

export interface PendingEvent {
  eventId: string;
  storeId: StoreId;
  dueAt: number;
  type: 'receipt' | 'sale';
  entityRefs: string[];
}

export interface SimulationClock {
  now: number;
  pendingEvents: PendingEvent[];
  processedEventIds: string[];
  scenarioId: string;
  seedVersion: number;
}
