import type { Campaign } from './campaign';
import { items, newId, peerSamples, type InventoryActionKind, type Item } from './data';
import { stockId, storeItemFacts } from './orders';
import { completeTrialResponse, trialPlanItem, visibleTrialPlan, type TrialPlan } from './trialPlans';
import type { State } from './state';

export const inventoryAreas = {
  drinks: '冰饮柜与饮品架',
  food: '鲜食与冷藏柜',
  snacks: '常温食品货架',
} as const;

type Area = keyof typeof inventoryAreas;
export type InventoryScope = { kind: 'focus' } | { kind: 'full' } | { kind: 'area'; area: Area };

export interface InventoryEntry {
  shelf?: number;
  backroom?: number;
  expiresOn?: string;
}

export interface InventorySession {
  id: string;
  scope: InventoryScope;
  startedAt: number;
  entries: Partial<Record<string, InventoryEntry>>;
  priorities?: Record<string, string>;
  countedAt?: number;
  savedAt?: number;
  decisions?: Partial<Record<string, InventoryDecision>>;
}

export const inventoryDecisionLabels = { adopted: '已采纳', deferred: '已暂缓', skipped: '已跳过' } as const;
export type InventoryDecision = { status?: keyof typeof inventoryDecisionLabels; qty?: number; campaignId?: string };
export const isAdoptedDecision = (row: InventoryDecision) => row.status === 'adopted' && !row.campaignId;

export interface InventorySuggestion {
  id: string;
  skuId?: string;
  trialPlanId?: string;
  purchaseSource?: 'holiday';
  kind: InventoryActionKind;
  name: string;
  proposal: string;
  reason?: string;
  evidence: string;
  purchase?: { qty: number; unit: Item['unit']; price: number };
  campaign?: Pick<Campaign, 'id' | 'price' | 'placement' | 'start' | 'end'>;
}

export type InventorySnapshot = {
  id: string;
  records: ReturnType<typeof inventoryRecords>;
  decisions: (InventorySuggestion & InventoryDecision)[];
  cartDraft?: InventoryCartLine[];
} & ({ scope: InventoryScope; countedAt: number; savedAt?: number } | { scope?: undefined; countedAt?: undefined; savedAt: number });

export interface InventoryCartLine {
  skuId: string;
  name: string;
  quantity: number;
  unit: Item['unit'];
  unitPrice: number;
  amount: number;
  source: 'replenish' | 'introduce' | 'holiday';
  sources?: InventoryPurchaseSource[];
}

type InventoryPurchaseSource = Pick<InventoryCartLine, 'skuId' | 'source' | 'quantity' | 'unitPrice'>;
export type PurchaseQuantityOverride = { signature: string; quantity: number };
export type MergedPurchaseLine = InventoryCartLine & { sources: InventoryPurchaseSource[]; signature: string };

export const purchaseSourceLabels = { replenish: '日常进货', introduce: '新品试卖', holiday: '节日备货' } as const;

export const inventorySkuId = (row: InventorySuggestion) => row.skuId ?? row.id.slice(row.id.indexOf('-') + 1);

export function inventoryPurchaseLines(decisions: InventorySnapshot['decisions']): InventoryCartLine[] {
  return decisions.flatMap(row => {
    if (!isAdoptedDecision(row) || !row.purchase || (row.kind !== 'replenish' && row.kind !== 'introduce')) return [];
    const quantity = row.qty ?? row.purchase.qty;
    return [{ skuId: inventorySkuId(row), name: row.name, quantity, unit: row.purchase.unit,
      unitPrice: row.purchase.price, amount: quantity * row.purchase.price, source: row.purchaseSource ?? row.kind }];
  });
}

export function mergeInventoryPurchases(decisions: InventorySnapshot['decisions'], overrides?: State['purchaseQuantityOverrides']): MergedPurchaseLine[] {
  const groups = new Map<string, InventoryCartLine[]>();
  for (const line of inventoryPurchaseLines(decisions)) {
    const item = items.find(item => item.id === line.skuId);
    const skuId = item ? stockId(item) : line.skuId;
    const group = groups.get(skuId) ?? [];
    group.push(line);
    groups.set(skuId, group);
  }
  return [...groups].map(([skuId, group]) => {
    const priced = group.find(line => line.source === 'replenish') ?? group.find(line => line.source === 'introduce') ?? group[0];
    const sources = group.map(({ skuId, source, quantity, unitPrice }) => ({ skuId, source, quantity, unitPrice }));
    const signature = JSON.stringify([...sources].sort((a, b) => a.skuId.localeCompare(b.skuId)));
    const override = overrides?.[skuId];
    const quantity = override?.signature === signature ? override.quantity : group.reduce((sum, line) => sum + line.quantity, 0);
    return { skuId, name: priced.name, quantity, unit: priced.unit, source: priced.source, sources, signature,
      unitPrice: priced.unitPrice, amount: quantity * priced.unitPrice };
  });
}

export function withoutPurchaseOverride(state: State, item: Item) {
  const skuId = stockId(item);
  if (!state.purchaseQuantityOverrides?.[skuId]) return state;
  const purchaseQuantityOverrides = { ...state.purchaseQuantityOverrides };
  delete purchaseQuantityOverrides[skuId];
  return { ...state, purchaseQuantityOverrides };
}

export function updateHolidayExecutionSelection(state: State, item: Item, quantity?: number) {
  if (state.holidayExecutionSelection?.[item.id] === quantity) return state;
  const holidayExecutionSelection = { ...state.holidayExecutionSelection };
  if (quantity !== undefined) holidayExecutionSelection[item.id] = quantity;
  else delete holidayExecutionSelection[item.id];
  return withoutPurchaseOverride({ ...state, holidayExecutionSelection }, item);
}

export function replaceHolidayExecutionSelection(state: State, selection: Item[]) {
  const quantities = new Map(selection.map(item => [item.id, state.lines[item.id].qty]));
  let next = state;
  for (const item of items) {
    if (item.scene !== 'holiday') continue;
    next = updateHolidayExecutionSelection(next, item, quantities.get(item.id));
  }
  return next;
}

export function reconcileHolidayExecution(state: State) {
  let next = state;
  for (const [id, quantity] of Object.entries(state.holidayExecutionSelection ?? {})) {
    const line = state.lines[id];
    if (line.holidaySection === 'in_plan' && line.qty === quantity) continue;
    const item = items.find(item => item.id === id)!;
    next = updateHolidayExecutionSelection(next, item);
  }
  return next;
}

const storeProducts = items.filter(item => !item.regional && item.group !== 'introduce' && stockId(item) === item.id);
// 旧版进行中的重点盘点沿用开始时的范围。
const legacyFocusIds = ['daily5', 'diagnosis1', 'diagnosis10'];
const drinkIds = new Set(['daily1', 'daily2', 'daily3', 'daily4', 'daily5', 'daily11', 'daily12',
  'diagnosis1', 'diagnosis3', 'diagnosis7', 'holiday5', 'holiday6', 'holiday7', 'holiday10']);
const chilledIds = new Set(['daily7', 'daily8', 'diagnosis5', 'diagnosis10']);

export function inventoryProducts(scope: InventoryScope, priorities?: InventorySession['priorities']) {
  if (scope.kind === 'focus') return (priorities ? Object.keys(priorities) : legacyFocusIds).map(id => storeProducts.find(item => item.id === id)!);
  if (scope.kind === 'full') return storeProducts;
  return storeProducts.filter(item => scope.area === (drinkIds.has(item.id) ? 'drinks' : chilledIds.has(item.id) ? 'food' : 'snacks'));
}

export function inventoryPriorities(state: State) {
  const lastVerified = new Map<string, InventorySnapshot['records'][number]>();
  for (const snapshot of state.inventoryHistory) {
    for (const row of snapshot.records) {
      if (row.actual !== undefined && !lastVerified.has(row.item.id)) lastVerified.set(row.item.id, row);
    }
  }
  const today = Date.parse(new Date().toLocaleDateString('sv-SE'));
  return storeProducts.flatMap(item => {
    const { onHand, sales28, inTransit, pack, unsoldDays } = storeItemFacts(state, item);
    const unit = retailUnit(item);
    const prior = lastVerified.get(item.id);
    const remaining = prior?.expiresOn ? (Date.parse(prior.expiresOn) - today) / 86_400_000 : undefined;
    const shortage = Math.ceil(sales28 / 14) - onHand - inTransit * pack;
    let priority: { score: number; reason: string } | undefined;
    if (unsoldDays && onHand > 0 && sales28 >= 28) {
      priority = { score: 120 + unsoldDays, reason: `账面还有 ${onHand} ${unit}，近 ${unsoldDays} 天无销量。先查货架和后仓。` };
    } else if (remaining !== undefined && remaining <= 14 && onHand > 0) {
      priority = { score: 110 - Math.max(0, remaining), reason: `上次记录到期日 ${prior?.expiresOn}，请核对该批次还在不在。` };
    } else if (prior?.actual !== undefined && prior.actual !== onHand && prior.difference) {
      priority = { score: 94 + Math.min(Math.abs(prior.actual - onHand), 10), reason: `上次实盘 ${prior.actual} ${unit}，本次账面 ${onHand} ${unit}。先核清差异。` };
    } else if (item.expiryWatch && onHand > 0 && remaining === undefined) {
      priority = { score: 89, reason: `账面还有 ${onHand} ${unit}，样例记录提示有较早批次。请确认到期日。` };
    } else if (sales28 <= 7 && onHand >= Math.max(1, sales28 * 2)) {
      priority = { score: 84 - sales28, reason: `近 28 天只卖 ${sales28} ${unit}，账面还有 ${onHand} ${unit}。先核对积压。` };
    } else if (item.scene === 'daily' && !item.unavailable && shortage > 0) {
      priority = { score: 60 + Math.min(shortage, 15), reason: `账面 ${onHand} ${unit}、在途 ${inTransit * pack} ${unit}，预计两天还差 ${shortage} ${unit}。` };
    }
    return priority ? [{ item, ...priority }] : [];
  }).sort((a, b) => b.score - a.score);
}

export function inventoryScopeLabel(scope: InventoryScope) {
  return scope.kind === 'focus' ? '重点盘点' : scope.kind === 'area' ? `区域盘点 · ${inventoryAreas[scope.area]}` : '全店盘点';
}

export function inventoryStatus(session: InventorySession | null) {
  if (session?.savedAt) return '已保存';
  if (session?.countedAt) return '已盘点';
  return session ? '盘点进行中' : '尚未开始';
}

export function startInventory(state: State, scope: InventoryScope): InventorySession {
  const ranked = inventoryPriorities(state);
  const candidates = scope.kind === 'focus' ? ranked.slice(0, 3) : ranked.filter(row => inventoryProducts(scope).includes(row.item));
  const priorities = Object.fromEntries(candidates.map(row => [row.item.id, row.reason]));
  return { id: newId(), scope, startedAt: Date.now(), entries: {}, priorities };
}

export function inventoryRecords(state: State, session: InventorySession) {
  return inventoryProducts(session.scope, session.priorities).map(item => {
    const { shelf, backroom, expiresOn } = session.entries[item.id] ?? {};
    const facts = storeItemFacts(state, item);
    const actual = shelf === undefined || backroom === undefined ? undefined : shelf + backroom;
    return { item, shelf, backroom, expiresOn, actual, facts, difference: actual === undefined ? undefined : actual - facts.onHand };
  });
}

export function confirmInventoryCount(state: State, session: InventorySession, countedAt = Date.now()): State {
  const snapshot: InventorySnapshot = { id: session.id, scope: session.scope, countedAt, records: inventoryRecords(state, session), decisions: [] };
  return { ...state, inventory: { ...session, countedAt }, inventoryHistory: [snapshot, ...state.inventoryHistory.filter(record => record.id !== session.id)] };
}

export function inventoryPurchaseNeed(row: ReturnType<typeof inventoryRecords>[number]) {
  if (row.actual === undefined) return;
  const expected = Math.ceil(row.facts.sales28 * 2 / 28);
  const incoming = row.facts.inTransit * row.facts.pack;
  const qty = Math.max(0, Math.ceil((expected - row.actual - incoming) / row.facts.pack));
  return { expected, incoming, qty };
}

export const retailUnit = (item: Item) => item.spec.split(' ').at(-1) ?? '件';

export function inventorySuggestions(state: State, session: InventorySession): InventorySuggestion[] {
  if (!session.countedAt) return [];
  const countedDay = new Date(session.countedAt).toLocaleDateString('sv-SE');
  const suggestions: InventorySuggestion[] = [];
  const rows = inventoryRecords(state, session);
  for (const row of rows) {
    const { item, actual, shelf, backroom, expiresOn, facts } = row;
    if (actual === undefined) continue;
    const { name, id, unit, price } = item;
    const retail = retailUnit(item);
    const daysLeft = expiresOn ? (Date.parse(expiresOn) - Date.parse(countedDay)) / 86_400_000 : undefined;
    const stockEvidence = `货架 ${shelf} ${retail} · 后仓 ${backroom} ${retail}`;
    const salesEvidence = `近 28 天售出 ${facts.sales28} ${retail}`;
    if (daysLeft !== undefined && daysLeft < 0) continue;
    if (item.scene === 'daily') {
      if (shelf === 0 && backroom) suggestions.push({ id: 'shelf-' + id, skuId: id, kind: 'replenish', name,
        proposal: '先从后仓补到货架', evidence: stockEvidence });
      const need = inventoryPurchaseNeed(row);
      if (need?.qty && !item.unavailable) suggestions.push({ id: 'purchase-' + id, skuId: id, kind: 'replenish', name,
        proposal: `建议订 ${need.qty} ${unit}`, purchase: { qty: need.qty, unit, price },
        evidence: `${stockEvidence} · 在途 ${need.incoming} ${retail}。${salesEvidence}，未来 2 天预计需要 ${need.expected} ${retail}。` });
    }
    const slow = facts.sales28 <= 7 && actual >= Math.max(1, facts.sales28);
    if (item.group === 'pause' && slow) suggestions.push({ id: 'pause-' + id, skuId: id, kind: 'pause', name,
      proposal: '暂停进货 14 天，到期复核', reason: `现货 ${actual} ${retail}，近 28 天仅售 ${facts.sales28} ${retail}。`,
      evidence: `${stockEvidence}。${salesEvidence}。先消化现货，14 天后核对剩余库存和这段时间的销量，再决定是否恢复进货。` });
    const nearExpiry = daysLeft !== undefined && daysLeft <= 14;
    if (actual && (nearExpiry || (item.group === 'clear' && actual >= Math.max(1, facts.sales28 * 2)))) {
      const proposal = nearExpiry ? (daysLeft === 0 ? '当天到期批次单独陈列，价签标明到期日。收店时清点余货。' :
        '较早到期批次移到货架前排，标明到期日，建议 8 折至到期前一天。') :
        item.expiryWatch ? '先核对批次效期，再把可售批次集中放在前排，做 3 天 8 折促销。' :
        item.advice ?? '将现货集中陈列，设置两件组合优惠，3 天后核对余货。';
      suggestions.push({ id: 'clear-' + id, skuId: id, kind: 'clear', name, proposal,
        reason: nearExpiry ? `最近到期日 ${expiresOn}，现货 ${actual} ${retail}。` : `现货 ${actual} ${retail}，近 28 天售出 ${facts.sales28} ${retail}。`,
        evidence: `${stockEvidence}。${nearExpiry ? `盘点记录最近到期日 ${expiresOn}，还剩 ${daysLeft} 天。` : `${salesEvidence}，实盘余货至少是同期销量的两倍。`}` });
    }
  }
  const slowDrink = suggestions.find(action => action.kind === 'pause' && drinkIds.has(inventorySkuId(action)));
  if (slowDrink) {
    const trial = items.find(item => item.id === 'diagnosis12')!;
    const sample = peerSamples.find(row => row.name === trial.name)!;
    suggestions.push({ id: 'trial-' + trial.id, skuId: trial.id, kind: 'introduce', name: trial.name, proposal: '先试卖 1 箱，观察门店销量',
      purchase: { qty: 1, unit: trial.unit, price: trial.price },
      reason: `${slowDrink.name}动销慢。同商圈 ${sample.shops} 家试卖店平均周销 ${sample.weeklyUnits} 件，可先试一箱无糖茶。`,
      evidence: `${slowDrink.name}已有实盘并符合暂停进货条件，可将部分饮品进货额度用于试卖。同商圈 ${sample.shops} 家门店试卖，店均周销 ${sample.weeklyUnits} 件。` });
  }
  return suggestions;
}

export function inventoryDecisions(state: State, session: InventorySession): InventorySnapshot['decisions'] {
  const decisions = inventorySuggestions(state, session).map(suggestion => {
    const decision = session.decisions?.[suggestion.id];
    if (decision?.campaignId && decision.campaignId !== suggestion.campaign?.id) return suggestion;
    return { ...suggestion, ...decision };
  });
  const trial = visibleTrialPlan(state);
  if (session.countedAt && !session.savedAt && trial?.response?.choice === 'selected') decisions.push(platformTrialDecision(trial));
  return decisions;
}

function platformTrialDecision(plan: TrialPlan): InventorySnapshot['decisions'][number] {
  const item = trialPlanItem(plan);
  return { id: `platform-trial-${plan.id}`, trialPlanId: plan.id, skuId: item.id, kind: 'introduce', name: item.name,
    proposal: '彩华下发 · 华东社区店试卖', reason: item.reason, evidence: item.reason,
    purchase: { qty: item.qty, unit: item.unit, price: item.price }, status: 'adopted', qty: plan.response?.quantity ?? item.qty };
}

export function executionDraft(state: State) {
  const session = state.inventory?.countedAt && !state.inventory.savedAt ? state.inventory : null;
  const plan = visibleTrialPlan(state);
  const decisions = session ? inventoryDecisions(state, session) : plan?.response?.choice === 'selected' ? [platformTrialDecision(plan)] : [];
  for (const item of items) {
    if (item.scene !== 'holiday') continue;
    const qty = state.holidayExecutionSelection?.[item.id];
    if (!qty || state.lines[item.id].holidaySection !== 'in_plan' || state.lines[item.id].qty !== qty) continue;
    decisions.push({ id: 'festival-' + item.id, skuId: item.id, kind: 'replenish', purchaseSource: 'holiday', name: item.name,
      proposal: '国庆节日备货', evidence: item.reason, status: 'adopted', qty, purchase: { qty, unit: item.unit, price: item.price } });
  }
  const records = session ? state.inventoryHistory.find(record => record.id === session.id)?.records ?? inventoryRecords(state, session) : [];
  return { session, scope: session?.scope, records, decisions };
}

export function executionSourceLabel(decisions: InventorySnapshot['decisions']) {
  const holiday = decisions.some(row => row.purchaseSource === 'holiday');
  const trial = decisions.some(row => row.trialPlanId);
  return holiday ? (trial ? '节日备货与彩华新品试卖' : '节日备货') : '彩华新品试卖';
}

export function saveExecutionDecisions(state: State): State {
  const { session, records, decisions } = executionDraft(state);
  if (!decisions.some(isAdoptedDecision)) return state;
  const cartDraft = mergeInventoryPurchases(decisions, state.purchaseQuantityOverrides).map(({ signature, ...line }) => line);
  const savedAt = Date.now();
  const common = { records, decisions, ...(cartDraft.length > 0 && { cartDraft }), savedAt };
  const snapshot: InventorySnapshot = session?.countedAt ? { ...common, id: session.id, scope: session.scope, countedAt: session.countedAt } :
    { ...common, id: newId() };
  const next = { ...state, inventory: session ? { ...session, savedAt } : state.inventory,
    holidayExecutionSelection: {}, purchaseQuantityOverrides: {},
    inventoryHistory: [snapshot, ...state.inventoryHistory.filter(record => record.id !== snapshot.id)] };
  const trial = decisions.find(row => row.trialPlanId && isAdoptedDecision(row));
  return trial?.trialPlanId ? completeTrialResponse(next, trial.trialPlanId, snapshot.id) : next;
}
