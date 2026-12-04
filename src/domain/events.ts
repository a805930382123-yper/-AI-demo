import type { InventoryConfirmation, InventoryReading, InventorySession, LocationId, SkuId, StoreId } from './types';

export type InventoryCommand = { storeId: StoreId; sessionId: string } & (
  | { type: 'start-inventory'; scope: InventorySession['scope']; targetIds: (SkuId | LocationId)[] }
  | { type: 'record-inventory'; readings: InventoryReading[]; unmatched?: string[] }
  | { type: 'confirm-inventory'; observationIds: string[]; completeSkuIds: SkuId[]; activateSkuIds: SkuId[] }
);

export type Command = { commandId: string } & (
  | { type: 'advance-clock'; targetTime: number }
  | { type: 'sync-book-stock'; storeId: StoreId; skuId: SkuId; units: number; observedAt: number }
  | InventoryCommand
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
