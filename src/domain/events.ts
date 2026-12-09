import type { AuthorizationScope, ExternalPurchaseReport, InventoryConfirmation, InventoryReading, InventorySession, LocationId, PurchaseSelection, PurchaseSource, SkuId, StoreId, Weather } from './types';

export type InventoryCommand = { storeId: StoreId; sessionId: string } & (
  | { type: 'start-inventory'; scope: InventorySession['scope']; targetIds: (SkuId | LocationId)[] }
  | { type: 'record-inventory'; readings: InventoryReading[]; unmatched?: string[] }
  | { type: 'confirm-inventory'; observationIds: string[]; completeSkuIds: SkuId[]; activateSkuIds: SkuId[] }
);

export type DecisionCommand = { storeId: StoreId } & (
  | { type: 'set-forecast-settings'; weather: Weather; purchaseBudgetCents: number | null; coverageDays?: number; trialBudgetCents?: number | null }
  | { type: 'set-round-budget'; budgetCents: number | null }
  | { type: 'save-purchase-list'; source: PurchaseSource; selections: PurchaseSelection[] }
  | { type: 'queue-arrangement'; recommendationId: string; revision: number }
  | { type: 'confirm-arrangements' }
  | { type: 'resume-purchase'; skuId: SkuId; recommendationId: string }
  | { type: 'restore-recommendation'; recommendationId: string; revision: number }
  | { type: 'decide-recommendation'; recommendationId: string; revision: number; choice: 'accept' | 'decline' | 'defer'; reason?: string }
  | { type: 'add-to-cart'; recommendationId: string; revision: number }
  | { type: 'edit-cart'; cartId: string; version: number; skuId: SkuId; packs: number; allowPause?: boolean; source?: PurchaseSource }
  | { type: 'confirm-cart' | 'confirm-demo-order' | 'cancel-cart'; cartId: string; version: number }
  | { type: 'set-sales-estimate'; skuId: SkuId; dailyUnits: number; noIncoming: boolean }
  | ({ type: 'report-external-purchase' } & Pick<ExternalPurchaseReport, 'skuId' | 'packs' | 'arrived' | 'expectedAt'>)
  | { type: 'confirm-external-purchase'; reportId: string }
);

export type FulfillmentCommand = { storeId: StoreId } & (
  | { type: 'start-delivery'; orderId: string }
  | { type: 'record-receipt'; orderId: string; receiptId: string; lines: { skuId: SkuId; units: number }[]; shortageNote?: string }
  | { type: 'schedule-redelivery'; orderId: string; expectedAt: number }
  | { type: 'cancel-order-lines'; orderId: string; lines: { skuId: SkuId; units: number }[] }
  | { type: 'start-task'; taskId: string }
  | { type: 'complete-task'; taskId: string; units?: number }
  | { type: 'record-task-feedback'; taskId: string; note: string }
  | { type: 'record-sale'; saleId: string; skuId: SkuId; units: number; unitPriceCents?: number }
);

export type PlatformCommand =
  | { type: 'draft-platform-plan'; resourceId: string; origin: 'opportunity' | 'resource'; planId?: string; revision?: number }
  | { type: 'publish-platform-plan'; planId: string; revision: number; targetStores: StoreId[] }
  | { type: 'withdraw-platform-plan'; planId: string; revision: number }
  | { type: 'respond-platform-plan'; planId: string; revision: number; storeId: StoreId;
    action: 'view' | 'accept' | 'decline' | 'note-decline-reason' | 'reconsider'; reason?: string };

export type LearningCommand = { storeId: StoreId } & (
  | { type: 'set-authorization'; scopes: AuthorizationScope[] }
  | { type: 'record-trial-demand'; skuId: SkuId; capacity: number; budgetCents: number }
  | { type: 'propose-trial-memory'; maxPacks: number; evaluationId?: string }
  | { type: 'change-trial-memory'; memoryId: string; version: number; action: 'confirm' | 'correct' | 'withdraw'; maxPacks?: number }
  | { type: 'review-trial'; taskId: string }
  | { type: 'review-promotion'; taskId: string }
);

export type Command = { commandId: string } & (
  | { type: 'advance-clock'; targetTime: number }
  | { type: 'sync-book-stock'; storeId: StoreId; skuId: SkuId; units: number; observedAt: number }
  | InventoryCommand
  | DecisionCommand
  | FulfillmentCommand
  | PlatformCommand | LearningCommand
  | { type: 'schedule-s05'; storeId: StoreId }
  | { type: 'schedule-s08'; storeId: StoreId; taskId: string }
);

type EventMetadata = {
  eventId: string;
  actor: 'simulation' | 'system' | 'owner' | 'platform';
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
  | { type: 'fulfillment-recorded'; storeId: StoreId; payload: FulfillmentCommand & { resultIds: string[] } }
  | { type: 'simulation-scheduled'; storeId: StoreId; payload: { scenarioId: string; scheduledEventIds: string[] } }
  | { type: 'scheduled-event-skipped'; storeId: StoreId; payload: { reason: string; scheduledType: PendingEvent['type'] } }
  | { type: 'platform-recorded'; storeId?: StoreId; payload: PlatformCommand & { planId: string; revision: number } }
  | { type: 'learning-recorded'; storeId: StoreId; payload: LearningCommand }
);

export type PendingEvent = {
  eventId: string;
  storeId: StoreId;
  dueAt: number;
  entityRefs: string[];
} & (
  | { type: 'receipt'; orderId: string; skuId: SkuId; maxUnits: number }
  | { type: 'sale'; skuId: SkuId; units: number; unitPriceCents?: number; promotionTaskId?: string }
);

export interface SimulationClock {
  now: number;
  pendingEvents: PendingEvent[];
  processedEventIds: string[];
  scenarioId: string;
  seedVersion: number;
}
