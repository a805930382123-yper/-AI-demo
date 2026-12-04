export type StoreId = `STORE-${string}`;
export type SkuId = `SKU-${string}`;
export type LocationId = `LOC-${string}`;
export type DataQuality = 'effective' | 'estimated' | 'pending' | 'stale' | 'unknown';
export type FactSource = 'erp' | 'inventory' | 'receipt' | 'purchase' | 'pos' | 'shelf-transfer' | 'owner' | 'missing';
export type View = 'mobile' | 'hub' | 'admin';

export interface Store {
  storeId: StoreId;
  name: string;
  region: string;
  format: string;
  areaM2: number;
  businessHours: { opens: string; closes: string };
  dataSources: ('POS' | 'ERP' | 'purchase')[];
  constraints: {
    purchaseBudgetCents: number | null;
    waterCapacity: number | null;
    coverageDays: number | null;
    coverageBySku: Partial<Record<SkuId, number>>;
    trialBudgetCents: number | null;
    trialCapacity: number | null;
  };
  authorization: ('operations' | 'ledger' | 'purchase' | 'onboarding')[];
}

export interface Product {
  skuId: SkuId;
  barcode: string;
  name: string;
  categoryId: string;
  retailUnit: string;
  packSize: number;
  purchaseUnit: '箱';
  packCostCents: number;
  retailPriceCents: number;
}

export interface StoreAssortment {
  storeId: StoreId;
  skuId: SkuId;
  status: 'historical' | 'active' | 'trial' | 'inactive' | 'unknown';
  source: FactSource;
  updatedAt: number;
}

export interface Location {
  storeId: StoreId;
  locationId: LocationId;
  name: string;
  type: 'display' | 'backroom';
  parentId?: LocationId;
  capacity?: number;
}

export type InventoryScope = { scope: 'total' } | { scope: 'location'; locationId: LocationId };

export type InventoryFact = InventoryScope & {
  storeId: StoreId;
  skuId: SkuId;
  quantity: number | null;
  quality: DataQuality;
  source: FactSource;
  observedAt: number | null;
  updatedAt: number;
  eventId: string;
  ledgerVersion: number;
};

export interface InventoryBatch {
  storeId: StoreId;
  skuId: SkuId;
  batchId: string;
  locationId?: LocationId;
  quantity: number;
  expiresAt: string;
  sellableStatus: 'sellable' | 'quarantined';
  source: FactSource;
}

export interface LedgerItem {
  skuId: SkuId;
  book: InventoryFact;
  total: InventoryFact;
  positions: InventoryFact[];
  batches: InventoryBatch[];
}

export interface InventoryObservation {
  observationId: string;
  skuId: SkuId;
  target: InventoryScope;
  quantity: number | null;
  observedAt: number;
  source: 'manual' | 'text' | 'voice' | 'barcode' | 'photo';
  confirmed: boolean;
}

export type InventoryReading = Omit<InventoryObservation, 'observationId' | 'confirmed' | 'observedAt'> & { observedAt?: number };

export interface InventoryConfirmation {
  eventId: string;
  confirmedAt: number;
  observationIds: string[];
  differences: { skuId: SkuId; book: number | null; effective: number | null; difference: number | null }[];
}

export interface InventorySession {
  sessionId: string;
  storeId: StoreId;
  scope: 'focus' | 'area' | 'full';
  targetIds: (SkuId | LocationId)[];
  observations: InventoryObservation[];
  unmatched: string[];
  confirmations: InventoryConfirmation[];
  status: 'draft' | 'confirmed';
  startedAt: number;
  confirmedAt?: number;
}

export interface SalesRecord {
  eventId: string;
  storeId: StoreId;
  skuId: SkuId;
  date: string;
  units: number;
  revenueCents: number;
  costCents?: number;
  source: 'POS' | 'simulation';
  locationId?: LocationId;
}

export interface PurchaseLine {
  skuId: SkuId;
  packSize: number;
  units: number;
  packPriceCents: number;
}

export interface PurchaseCart {
  cartId: string;
  storeId: StoreId;
  demandWindows: { start: string; end: string }[];
  linkedRecommendationIds: string[];
  lines: PurchaseLine[];
  status: 'editing' | 'confirmed' | 'handed-off' | 'cancelled' | 'expired' | 'review';
  version: number;
  quotedPriceCents: number;
}

export interface Order {
  orderId: string;
  storeId: StoreId;
  cartId?: string;
  channel: 'platform' | 'external';
  lines: (PurchaseLine & { receivedUnits: number; cancelledUnits: number })[];
  status: 'confirmed' | 'shipping' | 'partial' | 'completed' | 'cancelled' | 'exception';
  expectedAt: number;
  confirmedAt: number;
}

export interface Receipt {
  receiptId: string;
  storeId: StoreId;
  orderId: string;
  lines: { skuId: SkuId; units: number }[];
  receivedAt: number;
}

export type EvidenceValue = string | number | boolean | null;
export type DiagnosisView = 'focus' | 'area' | 'full';

export interface Issue {
  issueId: string;
  storeId: StoreId;
  type: string;
  subjectKey: string;
  title: string;
  detail: string;
  skuId?: SkuId;
  locationIds: LocationId[];
  evidenceRefs: string[];
  diagnosisScopes: DiagnosisView[];
  severity: 'urgent' | 'today' | 'plan' | 'opportunity';
  status: 'pending' | 'confirmed' | 'working' | 'follow-up' | 'resolved' | 'excluded';
  openedAt: number;
  updatedAt: number;
}

export interface Recommendation {
  recommendationId: string;
  storeId: StoreId;
  linkedIssueIds: string[];
  type: string;
  payload: Record<string, EvidenceValue>;
  rationale: string[];
  dataVersion: number;
  ruleVersion: string;
  memoryRefs: string[];
  status: 'pending' | 'accepted' | 'task-created' | 'declined' | 'deferred' | 'expired' | 'superseded';
  revision: number;
  validUntil: number;
  supersedes?: string;
}

export interface Task {
  taskId: string;
  storeId: StoreId;
  type: string;
  evidenceRefs: string[];
  linkedRecommendationIds: string[];
  linkedIssueIds: string[];
  payload: Record<string, EvidenceValue>;
  status: 'pending' | 'working' | 'completed' | 'waiting' | 'failed' | 'cancelled';
  ownerRole: 'owner' | 'staff' | 'platform';
  dueAt: number;
  dependencies: string[];
  createdAt: number;
  resultRefs: string[];
}

export interface PlatformResource {
  resourceId: string;
  name: string;
  skuIds: SkuId[];
  status: 'available' | 'unavailable';
  conditions: string;
  start?: string;
  end?: string;
  packPriceCents?: number;
  trialDays?: number;
  initialPacks?: number;
  sellThroughTarget?: number;
  expansion?: 'P2';
}

export interface PlatformPlan {
  planId: string;
  resourceId: string;
  skuIds: SkuId[];
  start: string;
  end: string;
  targetStores: StoreId[];
  revision: number;
  status: 'draft' | 'published' | 'running' | 'ended' | 'withdrawn' | 'expired';
  responses: { storeId: StoreId; status: 'unseen' | 'viewed' | 'accepted' | 'declined' | 'running' | 'ended'; occurredAt: number; reason?: string }[];
}

export interface Memory {
  memoryId: string;
  storeId: StoreId;
  scope: 'first_trial' | 'normal_replenishment' | 'store';
  key: string;
  value: EvidenceValue;
  sourceRefs: string[];
  status: 'candidate' | 'active' | 'corrected' | 'expired' | 'withdrawn';
  confirmedAt?: number;
  expiresAt?: number;
  priority: number;
  version: number;
}

export interface Evaluation {
  evaluationId: string;
  storeId: StoreId;
  taskId?: string;
  planId?: string;
  metricDefinition: string;
  observationWindow: { startsAt: number; endsAt: number };
  actual: number | null;
  expected?: number;
  status: 'observing' | 'ready' | 'evaluated' | 'insufficient';
  evidenceRefs: string[];
}

export interface HistoricalPurchase {
  purchaseId: string;
  storeId: StoreId;
  skuId: SkuId;
  packs: number;
  units: number;
  occurredAt: number;
}

export interface DemandSignal {
  signalId: string;
  storeId: StoreId;
  categoryId: string;
  confirmed: boolean;
  observedAt: number;
}

export interface PeerSample {
  sampleId: string;
  source: 'internal' | 'external';
  format: string;
  region: string;
  areaM2: number;
  observations: { skuId: SkuId; operated: boolean; weeklyUnits: number | null; quality: DataQuality }[];
}

export interface StoreLedger {
  store: Store;
  ledgerVersion: number;
  assortmentComplete: boolean;
  assortment: StoreAssortment[];
  locations: Location[];
  inventory: LedgerItem[];
  sales: SalesRecord[];
  demandSignals: DemandSignal[];
  historicalPurchases: HistoricalPurchase[];
  orders: Order[];
  receipts: Receipt[];
  sessions: InventorySession[];
  issues: Issue[];
  recommendations: Recommendation[];
  tasks: Task[];
  carts: PurchaseCart[];
  memories: Memory[];
  evaluations: Evaluation[];
}
