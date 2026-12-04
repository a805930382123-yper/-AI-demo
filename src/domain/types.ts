import type { PurchaseDecision } from './decisionEngine';

export type StoreId = `STORE-${string}`;
export type SkuId = `SKU-${string}`;
export type LocationId = `LOC-${string}`;
export type Actor = 'owner' | 'operator' | 'system';
export type Quality = 'verified' | 'estimated' | 'needs_check' | 'stale' | 'unknown';
export type FactSource = 'ERP' | 'POS' | 'inventory' | 'receipt' | 'transfer' | 'owner' | 'seed';

export interface Store {
  id: StoreId;
  name: string;
  region: string;
  format: string;
  areaM2: number;
  businessHours: string;
  dataSources: ('POS' | 'ERP' | 'purchase')[];
  purchaseCoverage: 'verified' | 'unknown';
  constraints: {
    coverageDays: number;
    coverageBySku?: Partial<Record<SkuId, number>>;
    purchaseBudgetCents: number | null;
    storageBySku: Partial<Record<SkuId, number>>;
    trialBudgetCents: number | null;
    trialCapacity: number | null;
    trialBudgetBySku?: Partial<Record<SkuId, number>>;
    trialCapacityBySku?: Partial<Record<SkuId, number>>;
  };
  authorization: { assets: boolean; purchasing: boolean; operationSummary: boolean; operationDetail: boolean };
  assortmentComplete: boolean;
}

export interface Product {
  id: SkuId;
  barcode: string;
  name: string;
  categoryId: string;
  retailUnit: string;
  packSize: number;
  purchaseUnit: '箱';
  costPerPackCents: number;
  retailPriceCents: number;
  aliases?: string[];
}

export interface Location {
  id: LocationId;
  name: string;
  type: 'display' | 'stockroom';
  parentId?: LocationId;
  capacity?: number;
}

export interface StoreAssortment {
  skuId: SkuId;
  status: 'historical' | 'active' | 'trial' | 'inactive' | 'unknown';
  source: FactSource | 'purchase';
  updatedAt: string;
}

export interface InventoryFact {
  quantity: number | null;
  quality: Quality;
  source: FactSource;
  observedAt: string;
  updatedAt: string;
  eventId: string;
  version: number;
}

export interface InventoryBatch {
  id: string;
  skuId: SkuId;
  locationId?: LocationId;
  quantity: number;
  expiresOn: string;
  status: 'sellable' | 'isolated' | 'expired';
  source: FactSource;
}

export interface InventoryLedger {
  skuId: SkuId;
  erp: InventoryFact;
  total: InventoryFact;
  positions: Partial<Record<LocationId, InventoryFact>>;
  positionsComplete: boolean;
  batches: InventoryBatch[];
}

export interface SalesRecord {
  eventId: string;
  skuId: SkuId;
  date: string;
  units: number;
  revenueCents: number;
  unitCostCents: number;
  source: 'POS' | 'simulation';
  locationId?: LocationId;
  excludedFromForecast?: string;
}

export interface PurchaseHistory {
  id: string;
  skuId: SkuId;
  units: number;
  purchasedOn: string;
}

export interface DemandSignal {
  id: string;
  subject: string;
  occurredAt: string;
  confirmed: boolean;
}

export interface OrderLine {
  skuId: SkuId;
  packSize: number;
  units: number;
  costPerPackCents: number;
  receivedUnits: number;
  cancelledUnits: number;
}

export interface OrderReceipt {
  id: string;
  receivedAt: string;
  lines: { skuId: SkuId; units: number }[];
  eventId: string;
}

export interface Order {
  id: string;
  storeId: StoreId;
  channel: 'platform' | 'external';
  cartId?: string;
  status: 'confirmed' | 'shipping' | 'partial' | 'complete' | 'cancelled' | 'exception';
  expectedAt: string;
  confirmedAt: string;
  lines: OrderLine[];
  dispatchedAt?: string;
  receipts?: OrderReceipt[];
  shortageReason?: string;
}

export type InventoryScope = 'focus' | 'area' | 'full';
export interface InventoryObservation {
  skuId: SkuId;
  locationId?: LocationId;
  quantity: number | null;
  source: 'manual' | 'text' | 'photo' | 'voice' | 'scan';
  observedAt: string;
  confirmedAt?: string;
}

export interface InventorySession {
  id: string;
  storeId: StoreId;
  scope: InventoryScope;
  targetIds: SkuId[];
  locationId?: LocationId;
  observations: InventoryObservation[];
  completeSkuIds?: SkuId[];
  status: 'draft' | 'partial' | 'confirmed';
  startedAt: string;
  confirmedAt?: string;
}

export type IssueType = 'stock_discrepancy' | 'empty_shelf' | 'stock_shortage' | 'waiting_arrival'
  | 'slow_sales' | 'near_expiry' | 'expired' | 'category_opportunity' | 'seasonal_demand' | 'platform_opportunity' | 'missing_data';
export interface Issue {
  id: string;
  storeId: StoreId;
  type: IssueType;
  subjectKey: string;
  skuId?: SkuId;
  evidenceRefs: string[];
  scopes: InventoryScope[];
  locationIds: LocationId[];
  severity: 'urgent' | 'today' | 'planned' | 'opportunity';
  status: 'verify' | 'confirmed' | 'in_progress' | 'review' | 'resolved' | 'dismissed';
  openedAt: string;
  updatedAt: string;
}

export interface PauseConstraint {
  id: string;
  skuId: SkuId;
  recommendationId: string;
  from: string;
  until: string;
}

export interface SalesEstimate {
  dailyUnits: number;
  noInTransit: boolean;
  statedAt: string;
}

export interface ExternalPurchaseReport {
  id: string;
  skuId: SkuId;
  units: number;
  arrived: boolean;
  expectedAt: string;
  status: 'pending' | 'confirmed';
  recordedAt: string;
  orderId?: string;
}

export type RecommendationType = 'verify' | 'replenish' | 'shelf_transfer' | 'pause' | 'expiry' | 'trial' | 'seasonal' | 'campaign';
export interface DemandWindow { from: string; to: string; source: 'daily' | 'seasonal' | 'trial'; skuId?: SkuId; unitsPerDay?: number }
export interface Recommendation {
  id: string;
  storeId: StoreId;
  source?: 'ai' | 'platform';
  planId?: string;
  issueIds: string[];
  skuId: SkuId;
  type: RecommendationType;
  payload: {
    units?: number; packs?: number; amountCents?: number; days?: number; window?: DemandWindow; windows?: DemandWindow[]; locationId?: LocationId;
    resourceId?: string; pricePerPackCents?: number; p2?: true; warnings?: string[]; estimateOnly?: true; pauseExceptionRequired?: true; fromLocationId?: LocationId;
  };
  rationale: string[];
  dataVersion: number;
  ruleVersion: string;
  memoryRefs: string[];
  status: 'pending' | 'accepted' | 'task' | 'declined' | 'deferred' | 'superseded';
  revision: number;
  validUntil: string;
  supersedes?: string;
  decision?: { at: string; packs?: number; reason?: string; deferUntil?: string };
  trace?: PurchaseDecision;
}

export interface Task {
  id: string;
  storeId: StoreId;
  type: RecommendationType | 'receiving' | 'follow_up';
  recommendationIds: string[];
  issueIds: string[];
  status: 'pending' | 'active' | 'complete' | 'waiting' | 'failed' | 'cancelled';
  owner: Actor;
  skuId?: SkuId;
  units?: number;
  fromLocationId?: LocationId;
  locationId?: LocationId;
  orderId?: string;
  cartId?: string;
  planId?: string;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  dueAt: string;
  dependencies: string[];
  resultRefs: string[];
}

export interface PurchaseCart {
  id: string;
  storeId: StoreId;
  demandWindows: DemandWindow[];
  recommendationIds: string[];
  lines: Omit<OrderLine, 'receivedUnits' | 'cancelledUnits'>[];
  status: 'editing' | 'confirmed' | 'ordered' | 'cancelled' | 'expired' | 'review';
  version: number;
  quoteCents: number;
  overrides?: Partial<Record<SkuId, number>>;
  alerts?: string[];
  pauseExceptions?: SkuId[];
  lineWindows?: Partial<Record<SkuId, DemandWindow[]>>;
  confirmedAt?: string;
  expectedAt?: string;
}

export interface PeerSample {
  id: string;
  source: '彩华内部' | '外部参照';
  format: string;
  region: string;
  size: string;
  products: Partial<Record<SkuId, { carries: boolean; weeklyUnits: number | null; quality: Quality }>>;
}

export interface PlatformResource {
  id: string;
  name: string;
  type: 'regular' | 'seasonal' | 'trial' | 'promotion';
  skuIds: SkuId[];
  startsOn?: string;
  endsOn?: string;
  costPerPackCents?: number;
  conditions?: string[];
  trialDays?: number;
  firstTrialPacks?: number;
  salesTargetPercent?: number;
  p2?: true;
}

export interface PlanResponse {
  status: 'unseen' | 'seen' | 'accepted' | 'active' | 'complete' | 'declined' | 'deferred' | 'cancelled';
  reason?: string;
  seenAt?: string;
  acceptedAt?: string;
  declinedAt?: string;
  deferredAt?: string;
  startedAt?: string;
  completedAt?: string;
  cartId?: string;
  taskId?: string;
}

export interface PlatformPlanTerms {
  skuId?: SkuId;
  boxPriceCents?: number;
  promoPriceCents?: number;
  requiredBudgetCents?: number;
  requiredSpaceUnits?: number;
  targetPercent?: number;
  participationNotes?: string;
  feedbackMetric?: string;
}

export interface PlatformPlan {
  id: string;
  resourceId: string;
  name: string;
  launchSource: 'demand' | 'resource';
  revision: number;
  status: 'draft' | 'published' | 'active' | 'complete' | 'withdrawn' | 'expired';
  startsOn: string;
  endsOn: string;
  targetStoreIds: StoreId[];
  createdAt: string;
  eligibleStoreIds?: StoreId[];
  terms?: PlatformPlanTerms;
  publishedAt?: string;
  responses: Partial<Record<StoreId, PlanResponse>>;
}

export interface Memory {
  id: string;
  storeId: StoreId;
  scope: 'first_trial' | 'all';
  key: string;
  value: string | number | boolean;
  sourceRefs: string[];
  status: 'candidate' | 'active' | 'corrected' | 'expired' | 'withdrawn';
  confirmedAt?: string;
  expiresAt?: string;
  version: number;
}

export interface Evaluation {
  id: string;
  storeId: StoreId;
  taskId?: string;
  planId?: string;
  metric: string;
  from: string;
  to: string;
  actual: number | null;
  expected?: number;
  status: 'observing' | 'ready' | 'evaluated' | 'insufficient' | 'inconclusive';
  evidenceRefs: string[];
}

export interface BusinessEvent {
  id: string;
  type: string;
  storeId?: StoreId;
  actor: Actor;
  occurredAt: string;
  recordedAt: string;
  payload: Record<string, unknown>;
  entityRefs: string[];
  correlationId: string;
}

export interface ScheduledEvent {
  id: string;
  type: string;
  storeId: StoreId;
  dueAt: string;
  payload: Record<string, unknown>;
  condition?: { orderId?: string; taskId?: string; taskStatus?: Task['status'] };
}

export type Weather = 'normal' | 'heat' | 'rain';

export interface SimulationClock {
  now: string;
  scenarioId: string;
  seedVersion: number;
  pendingEvents: ScheduledEvent[];
  processedEventIds: string[];
  weather?: Weather;
}

export interface StoreData {
  store: Store;
  locations: Location[];
  assortment: StoreAssortment[];
  ledger: Partial<Record<SkuId, InventoryLedger>>;
  history: PurchaseHistory[];
  sales: SalesRecord[];
  demandSignals: DemandSignal[];
  orders: Order[];
  sessions: InventorySession[];
  issues: Issue[];
  recommendations: Recommendation[];
  tasks: Task[];
  carts: PurchaseCart[];
  memories: Memory[];
  evaluations: Evaluation[];
  ledgerVersion: number;
  pauses?: PauseConstraint[];
  salesEstimates?: Partial<Record<SkuId, SalesEstimate>>;
  externalPurchases?: ExternalPurchaseReport[];
  operatorFollowUps?: { id: string; note: string; at: string }[];
}

export interface BusinessState {
  schemaVersion: 2;
  revision: number;
  products: Record<SkuId, Product>;
  stores: Record<StoreId, StoreData>;
  peerSamples: PeerSample[];
  resources: PlatformResource[];
  plans: PlatformPlan[];
  events: BusinessEvent[];
  commandIds: string[];
  clock: SimulationClock;
}
