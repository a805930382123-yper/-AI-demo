export type StoreId = `STORE-${string}`;
export type SkuId = `SKU-${string}`;
export type LocationId = `LOC-${string}`;
export type DataQuality = 'effective' | 'estimated' | 'pending' | 'stale' | 'unknown';
export type FactSource = 'erp' | 'inventory' | 'receipt' | 'purchase' | 'pos' | 'shelf-transfer' | 'owner' | 'missing';
export type View = 'mobile' | 'hub' | 'admin';
export type AuthorizationScope = 'operations' | 'ledger' | 'purchase' | 'onboarding';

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
    safetyUnitsBySku?: Partial<Record<SkuId, number>>;
    leadDaysBySku?: Partial<Record<SkuId, number>>;
    trialBudgetCents: number | null;
    trialBudgetCentsBySku?: Partial<Record<SkuId, number>>;
    trialCapacity: number | null;
    trialCapacityBySku?: Partial<Record<SkuId, number>>;
  };
  authorization: AuthorizationScope[];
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
  minOrderPacks?: number;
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
  lastStockMovement?: { at: number; ledgerVersion: number };
}

export interface InventoryObservation {
  observationId: string;
  skuId: SkuId;
  target: InventoryScope;
  quantity: number | null;
  observedAt: number;
  recordedLedgerVersion: number;
  source: 'manual' | 'text' | 'voice' | 'barcode' | 'photo';
  confirmed: boolean;
}

export type InventoryReading = Omit<InventoryObservation, 'observationId' | 'confirmed' | 'observedAt' | 'recordedLedgerVersion'> & { observedAt?: number };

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
  trialTaskId?: string;
  promotionTaskId?: string;
}

export interface PurchaseLine {
  skuId: SkuId;
  packSize: number;
  units: number;
  packPriceCents: number;
  trial?: boolean;
  planId?: string;
  planRevision?: number;
  trialDays?: number;
}

export type DemandKind = 'daily' | 'holiday' | 'trial';
export type PurchaseSource = DemandKind;
export type PurchaseSelection = { recommendationId: string; revision: number; packs: number };
export type Weather = 'normal' | 'hot' | 'rain';

export interface DemandDay {
  date: string;
  units: number;
  kind: DemandKind;
}

export interface PurchaseCalculation extends PurchaseLine {
  sourcePacks?: Partial<Record<PurchaseSource, number>>;
  demand: DemandDay[];
  startingUnits: number;
  incomingUnits: number;
  reservedUnits: number;
  demandUnits: number;
  safetyUnits: number;
  netUnits: number;
  recommendedPacks: number;
  orderPacks: number;
  amountCents: number;
  saleableUnits: number;
  deliveryDate: string;
  capacity: number | null;
  budgetCents: number | null;
  blockers: string[];
  shortages: { date: string; units: number }[];
  forecast: { date: string; received: number; reserved: number; demand: number; projected: number }[];
}

export interface PurchaseCart {
  cartId: string;
  storeId: StoreId;
  demandWindows: { start: string; end: string }[];
  linkedRecommendationIds: string[];
  lines: PurchaseCalculation[];
  overrides: Partial<Record<SkuId, number>>;
  sourceOverrides?: Partial<Record<PurchaseSource, Partial<Record<SkuId, number>>>>;
  pauseExceptions: SkuId[];
  blockers: string[];
  status: 'editing' | 'confirmed' | 'handed-off' | 'cancelled' | 'expired' | 'review';
  version: number;
  quotedPriceCents: number;
  confirmedDataVersion?: number;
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
  shortageNote?: string;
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
export type RecommendationKind = 'replenish' | 'shelf' | 'pause' | 'expiry' | 'quarantine' | 'trial' | 'holiday' | 'verify' | 'estimate';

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
  type: RecommendationKind;
  subjectKey: string;
  skuId: SkuId;
  title: string;
  priority: Issue['severity'];
  confidence: 'verified' | 'estimated' | 'pending';
  evidenceRefs: string[];
  purchase?: PurchaseCalculation;
  decision?: { at: number; reason?: string; until?: number; originalPacks?: number; selectedPacks?: number };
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
  feedback?: { eventId: string; at: number; note: string }[];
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
  requiresSkuDemand?: boolean;
}

export interface PlatformPlan {
  planId: string;
  resourceId: string;
  skuIds: SkuId[];
  start: string;
  end: string;
  targetStores: StoreId[];
  revision: number;
  origin: 'opportunity' | 'resource';
  matches: PlatformMatch[];
  status: 'draft' | 'published' | 'running' | 'ended' | 'withdrawn' | 'expired';
  responses: { storeId: StoreId; status: 'unseen' | 'viewed' | 'accepted' | 'declined'; occurredAt: number; eventId: string;
    viewedEventId?: string; reason?: string }[];
}

export interface PlatformMatch {
  storeId: StoreId;
  status: 'eligible' | 'pending' | 'excluded';
  reason: string;
  evidenceRefs: string[];
  demandCount?: number;
  median?: number;
  packs?: number;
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
  trial?: TrialMetrics;
  promotion?: PromotionMetrics;
}

export interface TrialMetrics {
  received: number;
  sold: number;
  remaining: number;
  revenueCents: number;
  grossProfitCents: number;
  remainingCostCents: number;
  sellThrough: number | null;
}

export interface PromotionMetrics {
  baselineUnits: number;
  sold: number;
  unitChange: number;
  growthRate: number | null;
  startingUnits: number;
  endingUnits: number;
  inventoryChange: number;
  inventoryDecreaseRate: number | null;
  receivedUnits: number;
  stockAdjustmentUnits: number;
  revenueCents: number;
  costCents: number;
  grossProfitCents: number;
  addedPurchaseCents: number;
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
  skuId?: SkuId;
}

export interface SeasonalForecast {
  forecastId: string;
  storeId: StoreId;
  skuId: SkuId;
  recentDailyUnits?: number;
  days: { date: string; normal: number; hot: number; rain: number }[];
}

export interface ExternalPurchaseReport {
  reportId: string;
  skuId: SkuId;
  packs: number;
  arrived: boolean;
  expectedAt: number;
  status: 'pending' | 'confirmed';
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
  weather: Weather;
  roundBudget?: { day: string; budgetCents: number };
  arrangements?: { recommendationId: string; revision: number }[];
  purchasePauses: { skuId: SkuId; until: number; recommendationId: string }[];
  externalPurchases: ExternalPurchaseReport[];
  salesEstimates: { skuId: SkuId; dailyUnits: number; noIncoming: boolean; eventId: string }[];
}
