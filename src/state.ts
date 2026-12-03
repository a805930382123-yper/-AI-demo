import { newId, budget, money, regionalTrialItems, trialItem, items, groupNames, sceneNames, storeName, type Item, type Scene, type Status } from './data';
import { initialOrderBook, mergedPurchases, outstandingPurchases, purchaseEditLimits, recommendedQuantity, stockId, storeItemFacts, type OrderBook } from './orders';
import { campaignItem, campaignSheetRows, confirmCampaignDrafts, generateCampaignDrafts, initialCampaignBook, type CampaignBook } from './campaign';
import { expireReports, type StoreMemo } from './reports';
import { confirmInventoryCount, type InventorySession, type InventorySnapshot, type PurchaseQuantityOverride } from './storeInventory';
import { activeTrialPlan, type TrialPlan } from './trialPlans';

export const storageKey = 'yuehe-retail-demo-v1';
export const dayKey = () => new Date().toLocaleDateString('sv-SE');
export const dailyPrepareMs = 950;

type HolidaySection = 'in_plan' | 'over_budget' | 'dismissed';

export interface Line {
  qty: number;
  reportAdjustments?: Record<string, number>;
  holidaySection?: HolidaySection;
  status: Status;
  expires?: number;
  restoreStatus?: 'draft' | 'pending' | 'selected';
  restoreHolidaySection?: HolidaySection;
}

type EventKind = 'confirm' | 'adjust' | 'delete' | 'ignore' | 'undo' | 'order' | 'review';

export type ActionRoute = 'cart' | 'pause' | 'clear';

export interface ActionReceipt {
  route: ActionRoute;
  products: { skuId: string; name: string; quantity: number; unit: Item['unit']; unitPrice: number }[];
  advice?: string;
}

export interface Activity {
  id: string;
  scene: Scene;
  at: number;
  title: string;
  detail: string;
  kind: EventKind;
  amount: number;
  count: number;
  origin?: 'admin';
  receipt?: ActionReceipt;
  superseded?: boolean;
  decisions?: { itemId: string; name: string; section: '采购' | '暂停' | '促销'; quantity?: number; unitPrice?: number; advice?: string }[];
}

export interface Rules {
  stock: number;
  confidence: number;
  weighted: boolean;
  cooldown: number;
  trial: string;
  festival: string;
  review: boolean;
  weather: boolean;
}

type SceneFlags = Partial<Record<Scene, boolean>>;
interface Sheet {
  id: string;
  appending?: boolean;
  confirmed: boolean;
  savedIds: string[];
  generated: SceneFlags;
  dirty: SceneFlags;
  skipped: SceneFlags;
  recordIds: string[];
}
const emptySheet = (): Sheet => ({ id: newId(), confirmed: false, savedIds: [], generated: {}, dirty: {}, skipped: {}, recordIds: [] });

export function isEditingSheet(state: State) {
  return !state.sheet.confirmed && !state.sheet.appending && (state.sheet.recordIds.length > 0 ||
    state.campaignBook.plans.some(plan => plan.source === '彩华下发' && plan.shops.some(shop =>
      shop.index === 0 && shop.adoptedAt && shop.sheetId === state.sheet.id)));
}

interface Ops {
  trialActive: boolean;
  trialItemId?: string;
  sampleExcluded?: boolean;
  trialPlans?: TrialPlan[];
  regionalBoost: boolean;
  poolWeights: Record<string, boolean>;
  reviewedChecks?: string[];
  repaired: number[];
}
const initialOps = (): Ops => ({ trialActive: false, regionalBoost: false, poolWeights: {}, repaired: [] });

export interface State {
  inventory: InventorySession | null;
  inventoryHistory: InventorySnapshot[];
  holidayExecutionSelection?: Record<string, number>;
  purchaseQuantityOverrides?: Record<string, PurchaseQuantityOverride>;
  shelfReviews: Record<string, { at: number; decision: string }>;
  orderBook: OrderBook;
  campaignBook: CampaignBook;
  reports: StoreMemo[];
  feedback: Record<string, { reason: string; at: number; incident?: string; inTransit?: number }>;
  pastFeedback: { itemId: string; reason: string; at: number; incident?: string }[];
  ops: Ops;
  sheet: Sheet;
  learnedRules: { eventId: string; title: string; basis: string; effect: string; at: number }[];
  targetBudget: number;
  day: string;
  dailyPrepared: boolean;
  lines: Record<string, Line>;
  activity: Activity[];
  rules: Rules;
  changes: { at: number; text: string }[];
  eligibility: Record<number, boolean>;
}

export function freshLine(item: Item): Line {
  const line: Line = { qty: item.qty, status: 'pending' };
  if (item.scene === 'holiday') line.holidaySection = item.deferred ? 'over_budget' : 'in_plan';
  return line;
}

export function initialState(): State {
  return {
    inventory: null,
    inventoryHistory: [],
    shelfReviews: {},
    orderBook: initialOrderBook(),
    campaignBook: initialCampaignBook(),
    reports: [],
    feedback: {},
    pastFeedback: [],
    ops: initialOps(),
    sheet: emptySheet(),
    learnedRules: [],
    day: dayKey(),
    targetBudget: budget,
    dailyPrepared: false,
    lines: Object.fromEntries(items.map(item => [item.id, freshLine(item)])),
    activity: [],
    rules: { stock: 3, confidence: 70, weighted: true, cooldown: 14, trial: '试销 7 天，达标留采', festival: '国庆 / 春节 / 中秋', review: false, weather: false },
    changes: [],
    eligibility: { 0: true, 1: true, 2: true, 3: false, 4: true, 5: false },
  };
}

export function loadState(raw: string | null): State {
  if (!raw) return initialState();
  try {
    const saved = JSON.parse(raw) as State;
    saved.inventory ??= null;
    saved.inventoryHistory ??= [];
    saved.orderBook ??= initialOrderBook();
    saved.campaignBook ??= initialCampaignBook();
    for (const snapshot of saved.inventoryHistory) {
      for (const decision of snapshot.decisions) {
        if (decision.status !== 'adopted' || !decision.campaignId) continue;
        const row = saved.campaignBook.plans.find(plan => plan.id === decision.campaignId && plan.source === '彩华下发')?.shops.find(shop => shop.index === 0);
        if (!row || row.response || row.adoptedAt || row.declined) continue;
        const at = snapshot.scope ? snapshot.savedAt ?? snapshot.countedAt : snapshot.savedAt;
        row.response = { choice: 'interested', at };
        row.seenAt ??= at;
      }
    }
    saved.reports ??= [];
    saved.feedback ??= {};
    saved.pastFeedback ??= [];
    saved.shelfReviews ??= {};
    saved.ops ??= initialOps();
    if (saved.ops.trialActive && !saved.ops.trialPlans) {
      const item = currentTrial(saved);
      saved.ops.trialPlans = [{ id: 'legacy-trial-' + item.id, itemId: item.id, publishedAt: Date.now(), status: 'active',
        includeSample: true, covered: saved.eligibility[0] && !saved.ops.sampleExcluded }];
    }
    saved.targetBudget ??= budget;
    saved.learnedRules ??= [];
    for (const entry of saved.activity) {
      entry.title = entry.title.replace(/执行单/g, '执行清单').replace(/今日(?=执行清单)/g, '本次');
      entry.detail = entry.detail.replace(/执行单/g, '执行清单').replace(/今日(?=执行清单)/g, '本次');
      if (entry.kind === 'order' && entry.title.includes('推送采购车')) {
        entry.title = '历史采购草稿记录｜' + sceneNames[entry.scene];
      }
      if (/置灰|已恢复悦合集订货页采购/.test(entry.detail)) entry.detail = '历史演示中的进货建议记录';
      if (entry.detail.includes('已提供离线清货建议')) entry.detail = '历史促销建议记录';
      if ((entry.kind === 'ignore' || entry.kind === 'delete') && /^(跳过建议｜|暂缓彩华促销｜)/.test(entry.title)) {
        entry.detail = entry.detail.replace(/^.+? · (?=今日不再推荐此商品|\d+ 天内暂停推荐|已从本期备货清单移除|活动期内不再提醒)/, '');
      }
    }
    for (const item of items) {
      const line: Line & { selected?: boolean } = saved.lines[item.id] ??= freshLine(item);
      // Earlier versions kept a reason even after restoring its product.
      const oldFeedback = saved.feedback[item.id];
      if (oldFeedback && !oldFeedback.incident && line.status !== 'ignored' && saved.activity.some(event =>
        event.at >= oldFeedback.at && event.kind === 'undo' && event.title === '店主已恢复采纳｜' + item.name)) {
        delete saved.feedback[item.id];
      }
      if (item.scene === 'holiday' && !line.holidaySection) {
        // An old checkbox click is neither a budget decision nor an explicit refusal.
        const latestChoice = saved.activity.find(event => event.scene === 'holiday' &&
          (event.title === '调整国庆目标预算' || event.title === '取消勾选｜' + item.name || event.title === '勾选备货｜' + item.name));
        if (line.status === 'ignored') line.holidaySection = 'dismissed';
        else if (line.status === 'pending' && line.selected === false && !latestChoice?.title.startsWith('取消勾选｜')) line.holidaySection = 'over_budget';
        else line.holidaySection = 'in_plan';
      }
      delete line.selected;
    }
    if (!saved.sheet) {
      const sheet = emptySheet();
      const savedItems = new Set<string>();
      for (const entry of saved.activity) {
        if (!['order', 'review'].includes(entry.kind) || new Date(entry.at).toLocaleDateString('sv-SE') !== saved.day) continue;
        sheet.recordIds.push(entry.id);
        const ids = entry.decisions?.map(row => row.itemId) ?? entry.receipt?.products.map(row => row.skuId) ??
          items.filter(item => item.scene === entry.scene && ['done', 'held', 'pushed'].includes(saved.lines[item.id].status)).map(item => item.id);
        ids.filter(id => saved.lines[id]).forEach(id => savedItems.add(id));
      }
      sheet.savedIds = [...savedItems];
      const draft = items.filter(item => saved.lines[item.id].status === 'draft');
      sheet.confirmed = sheet.savedIds.length > 0 && draft.length === 0;
      for (const item of items.filter(item => savedItems.has(item.id) || saved.lines[item.id].status === 'draft')) {
        sheet.generated[item.scene] = true;
        if (!sheet.confirmed && savedItems.has(item.id)) saved.lines[item.id].status = 'draft';
      }
      saved.sheet = sheet;
    }
    saved.sheet.id ??= saved.sheet.recordIds[0] ?? newId();
    const oldSheet: Sheet & { joined?: SceneFlags } = saved.sheet;
    if (!oldSheet.generated) {
      oldSheet.generated = { ...oldSheet.joined };
      for (const item of items) if (saved.lines[item.id].status === 'draft' || oldSheet.savedIds.includes(item.id)) oldSheet.generated[item.scene] = true;
      for (const plan of saved.campaignBook.plans) {
        const row = plan.shops.find(shop => shop.index === 0);
        if (plan.source === '本店清库' && row?.adoptedAt && !row.sheetId && oldSheet.savedIds.includes(plan.itemId)) row.sheetId = oldSheet.id;
        if (plan.source === '彩华下发' && row?.adoptedAt && !row.sheetId && new Date(row.adoptedAt).toLocaleDateString('sv-SE') === saved.day) {
          row.sheetId = oldSheet.id;
          oldSheet.generated.diagnosis = true;
        }
      }
      if (!oldSheet.confirmed && !oldSheet.appending && campaignSheetRows(saved, 'confirmed').length &&
          !Object.values(saved.lines).some(line => line.status === 'draft')) oldSheet.confirmed = true;
      delete oldSheet.joined;
    }
    const currentDay = dayKey();
    if (saved.day !== currentDay) {
      const weekStart = new Date();
      weekStart.setDate(weekStart.getDate() - (weekStart.getDay() + 6) % 7);
      const weeklySkip = saved.sheet.skipped.diagnosis && saved.day >= weekStart.toLocaleDateString('sv-SE');
      const preserve = isEditingSheet(saved) ||
        outstandingPurchases(saved).length > 0 || campaignSheetRows(saved, 'draft').length > 0 ||
        saved.sheet.savedIds.some(id => ['held', 'draft'].includes(saved.lines[id].status));
      if (!preserve) saved.sheet = emptySheet();
      if (weeklySkip) saved.sheet.skipped.diagnosis = true;
      for (const item of items) if (saved.lines[item.id].status === 'draft') saved.sheet.generated[item.scene] = true;
      saved.day = currentDay;
      saved.dailyPrepared = false;
      for (const item of items.filter(item => item.scene === 'daily')) {
        if (saved.lines[item.id].status !== 'draft' && !saved.sheet.savedIds.includes(item.id)) {
          saved.lines[item.id] = freshLine(item);
          saved.lines[item.id].qty = recommendedQuantity(saved, item);
          for (const report of saved.reports.filter(report => !report.expired && report.expiresAt > Date.now())) {
            const change = report.changes.find(change => change.itemId === item.id);
            if (!change) continue;
            const line = saved.lines[item.id];
            const qty = Math.max(1, line.qty + change.after - change.before);
            (line.reportAdjustments ??= {})[report.id] = qty - line.qty;
            line.qty = qty;
          }
        }
      }
    }
    for (const item of items.filter(item => item.scene === 'diagnosis')) {
      const { status, expires } = saved.lines[item.id];
      if (status === 'ignored' && expires && expires <= Date.now()) saved.lines[item.id] = freshLine(item);
    }
    const inventory = saved.inventory;
    return expireReports(inventory?.countedAt && !saved.inventoryHistory.some(record => record.id === inventory.id)
      ? confirmInventoryCount(saved, inventory, inventory.countedAt) : saved);
  } catch {
    return initialState();
  }
}

export function activity(scene: Scene, kind: EventKind, title: string, detail: string, amount = 0, count = 1, origin?: 'admin'): Activity {
  return { id: newId(), scene, kind, title, detail, at: Date.now(), amount, count, origin };
}

export function currentStoreFacts(state: State) {
  const ledger = items.filter(item => item.id === stockId(item)).map(item => storeItemFacts(state, item));
  return [
    { label: '近 28 天销量', value: ledger.reduce((n, row) => n + row.sales28, 0).toLocaleString('zh-CN') + ' 件' },
    { label: '当前库存', value: ledger.reduce((n, row) => n + row.onHand, 0).toLocaleString('zh-CN') + ' 件' },
    { label: '在途采购', value: ledger.reduce((n, row) => n + row.inTransit * row.pack, 0).toLocaleString('zh-CN') + ' 件' },
  ];
}

export function apply(state: State, updates: Record<string, Line>, records: Activity[]): State {
  const dirty = { ...state.sheet.dirty };
  for (const event of records) {
    const edited = ['adjust', 'delete', 'ignore', 'undo'].includes(event.kind) || event.title.startsWith('加入备货｜');
    if (state.sheet.generated[event.scene] && edited) dirty[event.scene] = true;
  }
  const lines = { ...state.lines, ...updates };
  const sheet = { ...state.sheet, dirty };
  if (sheet.confirmed || sheet.appending) {
    sheet.appending = Object.values(lines).some(line => line.status === 'draft') || campaignSheetRows(state, 'draft').length > 0;
    sheet.confirmed = !sheet.appending;
  }
  return { ...state, sheet, lines, activity: [...records, ...state.activity] };
}

export function actionReceipt(state: State, route: ActionRoute, selection: Item[], advice?: string): ActionReceipt {
  return {
    route,
    products: selection.map(item => ({
      skuId: item.id, name: item.name, quantity: state.lines[item.id].qty,
      unit: item.unit, unitPrice: item.price,
    })),
    advice,
  };
}

export function currentTrial(state: State) {
  return regionalTrialItems.find(item => item.id === state.ops.trialItemId) ?? trialItem;
}
export function trialAdopted(state: State, item = currentTrial(state)) {
  const active = activeTrialPlan(state);
  if (active && !active.id.startsWith('legacy-trial-')) return active.itemId === item.id && active.response?.choice === 'saved';
  return state.activity.some(entry => !entry.superseded && entry.kind === 'order' &&
    entry.decisions?.some(row => row.itemId === item.id));
}

export function trialExcluded(state: State, item = currentTrial(state)) {
  const productId = stockId(item);
  const sameProduct = [item.id, productId];
  const cutoff = Date.now() - 14 * 86400000;
  return sameProduct.some(id => {
    const line = state.lines[id];
    return line.status === 'ignored' && (!line.expires || line.expires > Date.now());
  }) || state.orderBook.orders.some(order => order.createdAt >= cutoff &&
    order.lines.some(line => line.itemId === productId)) || state.inventoryHistory.some(record => record.savedAt !== undefined && record.savedAt >= cutoff &&
    record.cartDraft?.some(line => sameProduct.includes(line.skuId))) || !!state.ops.trialPlans?.some(plan => sameProduct.includes(plan.itemId) &&
    plan.response?.choice === 'skipped' && plan.response.at >= cutoff);
}

export function setTrialPlan(state: State, active: boolean, item = currentTrial(state), includeSample = true): State {
  const previous = currentTrial(state);
  const previousPlan = activeTrialPlan(state);
  if (state.ops.trialActive === active && item.id === previous.id && (!active || previousPlan?.includeSample === includeSample)) return state;
  const sampleExcluded = active && (!includeSample || !state.eligibility[0] || trialExcluded(state, item));
  const at = Date.now();
  const history: TrialPlan[] = (state.ops.trialPlans ?? []).map(plan => plan.status === 'active' ?
    { ...plan, status: active ? 'replaced' : 'withdrawn' } : plan);
  const trialPlans: TrialPlan[] = active ? [{ id: newId(), itemId: item.id, publishedAt: at, status: 'active', includeSample, covered: !sampleExcluded }, ...history] : history;
  const oldLine = state.lines[previous.id];
  const resetDraft = (!active || previous.id !== item.id) && (oldLine.status === 'draft' || oldLine.status === 'selected') && !state.sheet.savedIds.includes(previous.id);
  const next = {
    ...state,
    ops: { ...state.ops, trialActive: active, trialItemId: item.id, sampleExcluded, trialPlans },
    lines: resetDraft ? { ...state.lines, [previous.id]: freshLine(previous) } : state.lines,
    changes: [{ at, text: (active ? state.ops.trialActive ? '修订华东无糖茶区域试销计划' : '下发华东无糖茶区域试销计划' : '撤回华东无糖茶区域试销计划') + ' · ' + item.name }, ...state.changes],
  };
  if (active && eligible(next, item) && state.lines[item.id].status === 'pending' && state.sheet.skipped.diagnosis) {
    next.sheet = { ...state.sheet, skipped: { ...state.sheet.skipped, diagnosis: false } };
  }
  return resetDraft && state.sheet.appending ? apply(next, {}, []) : next;
}

export function confidenceOf(state: State, item: Item) {
  const confidence = item.confidence ?? 96;
  const bonus = item.group === 'introduce' && state.rules.weighted && state.ops.poolWeights[item.id] !== false ? 5 : 0;
  return Math.min(100, confidence + bonus);
}

export function confidenceBlocks(state: State, item: Item) {
  if (item.regional && (!state.ops.trialActive || state.ops.sampleExcluded || currentTrial(state).id !== item.id)) return false;
  return !item.unavailable && state.lines[item.id].status === 'pending' && confidenceOf(state, item) < state.rules.confidence;
}

export function eligible(state: State, item: Item) {
  if (state.lines[item.id].status === 'pending' && item.scene === 'daily' && state.lines[item.id].qty <= 0) return false;
  if (item.regional && (!state.ops.trialActive || state.ops.sampleExcluded || currentTrial(state).id !== item.id)) return false;
  return !item.unavailable && state.eligibility[0] && !confidenceBlocks(state, item);
}

export function statusOf(state: State, scene: Scene) {
  if (scene === 'diagnosis') {
    const diagnosis = items.filter(item => item.scene === scene);
    if (diagnosis.some(item => state.lines[item.id].status === 'pending' && eligible(state, item))) return 'pending';
    return diagnosis.some(item => ['draft', 'selected'].includes(state.lines[item.id].status)) ? 'draft' : 'done';
  }
  const candidates = items.filter(item => item.scene === scene && eligible(state, item));
  const holidayOrdered = scene === 'holiday' && candidates.some(item => ['draft', 'held', 'pushed', 'done'].includes(state.lines[item.id].status));
  const statuses = candidates.map(item => {
    const line = state.lines[item.id];
    return holidayOrdered && line.status === 'pending' && line.holidaySection === 'over_budget' ? 'ignored' : line.status;
  });
  if (statuses.includes('held')) return 'held';
  if (statuses.includes('draft')) return 'draft';
  return statuses.includes('pending') ? 'pending' : 'done';
}

export function confirm(state: State, selection: Item[], scene?: Scene) {
  const updates: Record<string, Line> = {};
  const records = selection.filter(item => state.lines[item.id].status === 'pending').map(item => {
    const line = state.lines[item.id];
    updates[item.id] = { ...line, status: item.scene === 'diagnosis' ? 'selected' : 'draft', expires: undefined, restoreStatus: undefined };
    const section = item.group === 'pause' ? '暂停进货清单' : item.group === 'clear' ? '促销清库清单' : '进货采购清单';
    const title = item.group === 'clear' ? '采纳促销方案' : '采纳' + (item.group ? groupNames[item.group] : sceneNames[item.scene]);
    const record = activity(item.scene, 'confirm', title + '｜' + item.name,
      item.scene === 'diagnosis' ? '店主已采纳，待生成货盘调整清单' : '已加入本次执行清单草稿 · ' + section);
    record.receipt = actionReceipt(state, item.group === 'pause' || item.group === 'clear' ? item.group : 'cart', [item], item.advice);
    return record;
  });
  const next = apply(state, updates, records);
  for (const key of new Set([...selection.map(item => item.scene), ...(scene ? [scene] : [])])) {
    if (key !== 'diagnosis') {
      next.sheet.generated = { ...next.sheet.generated, [key]: true };
      next.sheet.dirty[key] = false;
    } else if (next.sheet.generated.diagnosis && records.length) next.sheet.dirty.diagnosis = true;
    next.sheet.skipped = { ...next.sheet.skipped, [key]: false };
  }
  return next;
}

export function generateSuborder(state: State, scene: Scene, selection: Item[]) {
  if (scene !== 'diagnosis') return confirm(state, selection.filter(item => item.scene === scene &&
    (scene !== 'holiday' || state.lines[item.id].holidaySection === 'in_plan')), scene);
  const selected = items.filter(item => item.scene === 'diagnosis' && state.lines[item.id].status === 'selected');
  const updates = Object.fromEntries(selected.map(item => [item.id, { ...state.lines[item.id], status: 'draft' as const }]));
  const next = apply(generateCampaignDrafts(state), updates, []);
  return { ...next, sheet: { ...next.sheet, generated: { ...next.sheet.generated, diagnosis: true },
    dirty: { ...next.sheet.dirty, diagnosis: false }, skipped: { ...next.sheet.skipped, diagnosis: false } } };
}

export function restoreItems(state: State, selection: Item[]) {
  const updates: Record<string, Line> = {};
  const records: Activity[] = [];
  const skipped = { ...state.sheet.skipped };
  const feedback = { ...state.feedback };
  for (const item of selection) {
    const line = state.lines[item.id];
    if (line.status !== 'ignored') continue;
    const { restoreStatus, restoreHolidaySection, expires, ...previous } = line;
    updates[item.id] = { ...previous, ...(item.scene === 'holiday' && { holidaySection: restoreHolidaySection ?? 'in_plan' }), status: restoreStatus ?? 'pending' };
    delete feedback[item.id];
    skipped[item.scene] = false;
    records.push(activity(item.scene, 'undo', '店主已恢复采纳｜' + item.name, '已解除防打扰，恢复到当前清单'));
  }
  return records.length ? apply({ ...state, feedback, sheet: { ...state.sheet, skipped } }, updates, records) : state;
}

export function reopenSheet(state: State) {
  const lines = { ...state.lines };
  for (const id of state.sheet.savedIds) lines[id] = { ...lines[id], status: 'draft' };
  return { ...state, sheet: { ...state.sheet, confirmed: false, appending: false }, lines };
}

export function ignore(state: State, selection: Item[], whole: boolean, reason?: string, inTransit?: number) {
  const updates: Record<string, Line> = {};
  const feedback = { ...state.feedback };
  const pastFeedback = [...state.pastFeedback];
  for (const item of selection) {
    const previous = feedback[item.id];
    if (previous?.reason) pastFeedback.push({ itemId: item.id, reason: previous.reason, at: previous.at, incident: previous.incident });
    feedback[item.id] = { reason: reason ?? '', at: Date.now(), incident: newId(), inTransit };
    const endOfDay = new Date();
    endOfDay.setHours(24, 0, 0, 0);
    const expires = item.scene === 'daily' ? endOfDay.getTime() :
      item.scene === 'diagnosis' ? Date.now() + state.rules.cooldown * 86400000 : undefined;
    const status = state.lines[item.id].status;
    updates[item.id] = { ...state.lines[item.id], ...(item.scene === 'holiday' && { holidaySection: 'dismissed', restoreHolidaySection: state.lines[item.id].holidaySection }), status: 'ignored',
      expires, restoreStatus: status === 'draft' || status === 'selected' ? status : 'pending' };
  }
  const records = selection.map(item => activity(item.scene, whole ? 'ignore' : 'delete',
    `跳过建议｜${item.name}`,
    item.scene === 'daily' ? '今日不再推荐此商品' : item.scene === 'diagnosis' ? `${state.rules.cooldown} 天内暂停推荐` : '已从本期备货清单移除'));
  return apply({ ...state, feedback, pastFeedback }, updates, records);
}

export function saveExecutionSheet(state: State) {
  const selection = items.filter(item => state.lines[item.id].status === 'draft');
  const externalDrafts = campaignSheetRows(state, 'draft');
  if (!selection.length && !externalDrafts.length && !isEditingSheet(state)) return state;
  const external = state.sheet.appending ? externalDrafts : [...campaignSheetRows(state, 'confirmed'), ...externalDrafts];
  const updates: Record<string, Line> = {};
  const records: Activity[] = [];
  const sheetItems = items.filter(item => selection.includes(item) || (state.sheet.appending && state.sheet.savedIds.includes(item.id)));
  const allocated = new Map(mergedPurchases(state, sheetItems).flatMap(row => row.parts.map(part => [part.item.id, part.qty] as const)));
  const scenes = new Set(selection.map(item => item.scene));
  if (external.length) scenes.add('diagnosis');
  for (const scene of scenes) {
    const scoped = selection.filter(item => item.scene === scene);
    const plans = scene === 'diagnosis' ? external : [];
    const purchases = scoped.filter(item => item.group !== 'pause' && item.group !== 'clear');
    const amount = purchases.reduce((sum, item) => sum + (allocated.get(item.id) ?? 0) * item.price, 0);
    const held = scene === 'holiday' && state.rules.review && amount >= 5000;
    for (const item of scoped) updates[item.id] = { ...state.lines[item.id], status: held ? 'held' : 'done' };
    const detail = [...scoped.map(item => item.name), ...plans.map(plan => campaignItem(plan).name)].join('、');
    const record = activity(scene, held ? 'review' : 'order', '确认本次执行清单｜' + sceneNames[scene],
      (held ? '已保存，待内部复核：' : '已保存：') + detail, amount, scoped.length + plans.length);
    record.decisions = scoped.map(item => {
      const product = { itemId: item.id, name: item.name };
      if (item.group === 'clear') return { ...product, section: '促销', advice: item.advice };
      if (item.group === 'pause') return { ...product, section: '暂停', advice: item.reason };
      return { ...product, section: '采购', quantity: allocated.get(item.id) ?? 0, unitPrice: item.price };
    });
    for (const plan of plans) record.decisions.push({
      itemId: plan.id, name: campaignItem(plan).name, section: '促销',
      advice: '贴签价 ' + money(plan.price) + '/件 · ' + plan.placement + ' · ' + plan.start + ' 至 ' + plan.end,
    });
    records.push(record);
  }
  // Keep the previous version in the activity history, while counting only its replacement.
  const previous = new Set(state.sheet.appending ? [] : state.sheet.recordIds);
  const history = state.activity.map(event => {
    if (previous.has(event.id)) return { ...event, superseded: true };
    if (!state.sheet.appending || !state.sheet.recordIds.includes(event.id) || !event.decisions || event.superseded) return event;
    const decisions = event.decisions.map(row => row.section === '采购' ? { ...row, quantity: allocated.get(row.itemId) ?? 0 } : row);
    const amount = decisions.reduce((total, row) => total + (row.quantity ?? 0) * (row.unitPrice ?? 0), 0);
    return { ...event, decisions, amount };
  });
  return apply({ ...confirmCampaignDrafts(state), activity: history, sheet: {
    ...state.sheet, confirmed: true, appending: false,
    savedIds: [...(state.sheet.appending ? state.sheet.savedIds : []), ...selection.map(item => item.id)], dirty: {},
    recordIds: [...(state.sheet.appending ? state.sheet.recordIds : []), ...records.map(event => event.id)],
  } }, updates, records);
}

// Both views count exactly the same eligible recommendations, drafts and saved rows.
export function holidaySections(state: State) {
  const sections: Record<HolidaySection, Item[]> = { in_plan: [], over_budget: [], dismissed: [] };
  for (const item of items) {
    if (item.scene !== 'holiday') continue;
    const line = state.lines[item.id];
    if (line.holidaySection && (line.holidaySection === 'dismissed' || line.status === 'draft' ||
        (line.status === 'pending' && eligible(state, item)) || ((state.sheet.confirmed || state.sheet.appending) && state.sheet.savedIds.includes(item.id)))) {
      sections[line.holidaySection].push(item);
    }
  }
  return sections;
}

export function allocateBudget(state: State, targetBudget: number): State {
  const pending = items.filter(item => {
    const line = state.lines[item.id];
    return item.scene === 'holiday' && line.holidaySection !== 'dismissed' &&
      ['pending', 'draft'].includes(line.status) && eligible(state, item);
  });
  const updates: Record<string, Line> = {};
  const reserved = new Map(pending.map(item => {
    const limits = purchaseEditLimits(state, item);
    return [item.id, limits.canRemove ? 0 : limits.minimum] as const;
  }));
  const lockedAmount = items.filter(item => item.scene === 'holiday' && state.sheet.savedIds.includes(item.id) &&
    ['done', 'held', 'pushed'].includes(state.lines[item.id].status)).reduce((sum, item) => sum + item.price * state.lines[item.id].qty, 0);
  let remaining = Math.max(0, targetBudget - lockedAmount - pending.reduce((sum, item) => sum + reserved.get(item.id)! * item.price, 0));
  for (const item of pending) {
    const regionalWater = state.ops.regionalBoost && ['holiday1', 'holiday2', 'holiday5', 'holiday7', 'holiday10'].includes(item.id);
    const demand = regionalWater ? Math.ceil(item.qty * 1.1) : item.qty;
    const floor = reserved.get(item.id)!;
    const extra = Math.min(Math.max(0, demand - floor), Math.floor(remaining / item.price));
    const qty = floor + extra;
    updates[item.id] = { ...state.lines[item.id], qty: qty || item.qty, holidaySection: qty > 0 ? 'in_plan' : 'over_budget', status: qty ? state.lines[item.id].status : 'pending' };
    remaining -= extra * item.price;
  }
  // 满足各项建议量之后，余款优先补在前面的高周转商品上。
  for (const item of pending) {
    const extra = Math.floor(remaining / item.price);
    if (!extra || updates[item.id].holidaySection !== 'in_plan') continue;
    updates[item.id].qty += extra;
    remaining -= extra * item.price;
  }
  const entry = activity('holiday', 'adjust', '调整国庆目标预算', '店主将目标预算由 ' + money(state.targetBudget) + ' 调为 ' + money(targetBudget));
  return apply({ ...state, targetBudget }, updates, [entry]);
}

export function releaseHolidayReview(state: State) {
  const held = items.filter(item => item.scene === 'holiday' && state.lines[item.id].status === 'held');
  if (!held.length) return state;
  const allocated = mergedPurchases(state, items.filter(item => state.sheet.savedIds.includes(item.id))).flatMap(row => row.parts);
  const amount = allocated.filter(part => held.includes(part.item)).reduce((sum, part) => sum + part.qty * part.item.price, 0);
  const entry = activity('holiday', 'order', '内部复核通过｜国庆备货执行清单', storeName + ' · ' + held.length + ' 项商品', amount, held.length, 'admin');
  entry.receipt = actionReceipt(state, 'cart', held);
  entry.decisions = allocated.filter(part => held.includes(part.item)).map(({ item, qty }) => ({
    itemId: item.id, name: item.name, section: '采购', quantity: qty, unitPrice: item.price,
  }));
  const history = state.activity.map(event => event.scene === 'holiday' && event.kind === 'review' &&
    state.sheet.recordIds.includes(event.id) ? { ...event, superseded: true } : event);
  const updates = Object.fromEntries(held.map(item => [item.id, { ...state.lines[item.id], status: 'done' as const }]));
  const next = apply({ ...state, activity: history }, updates, [entry]);
  return { ...next, sheet: { ...next.sheet, recordIds: [...next.sheet.recordIds, entry.id] } };
}
