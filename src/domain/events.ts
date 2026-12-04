import type { SkuId, StoreId } from './types';

export type Command = { commandId: string } & (
  | { type: 'advance-clock'; targetTime: number }
  | { type: 'sync-book-stock'; storeId: StoreId; skuId: SkuId; units: number; observedAt: number }
);

type EventMetadata = {
  eventId: string;
  actor: 'simulation' | 'system';
  occurredAt: number;
  recordedAt: number;
  entityRefs: string[];
  correlationId: string;
};

export type BusinessEvent = EventMetadata & (
  | { type: 'clock-advanced'; payload: { from: number; to: number } }
  | { type: 'book-stock-synced'; storeId: StoreId; payload: { skuId: SkuId; units: number; ledgerVersion: number } }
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
