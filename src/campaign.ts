import { newId, itemFacts, items, type Item } from './data';
import { stockId, storeItemFacts } from './orders';
import { activity, apply, isEditingSheet, type State } from './state';

export const clearanceItems = items.filter(item => item.group === 'clear');
export const dayString = (offset = 0) => {
  const day = new Date();
  day.setDate(day.getDate() + offset);
  return day.toLocaleDateString('sv-SE');
};

export interface CampaignStore {
  index: number;
  seenAt?: number;
  response?: { choice: 'interested' | 'skipped'; at: number };
  preparation?: 'selected' | 'draft';
  removeOnSave?: boolean;
  sheetId?: string;
  adoptedAt?: number;
  executedAt?: number;
  recheckedAt?: number;
  declined?: { reason: string; at: number; incident?: string };
  // Sales are imported once from the demo sales replay, only after a display confirmation.
  result?: { at: number; priorSold: number; dailySold: number[]; opening: number; closing: number };
}
export interface Campaign {
  id: string;
  version?: number;
  supersededBy?: string;
  source: '彩华下发' | '本店清库';
  itemId: string;
  price: number;
  placement: string;
  start: string;
  end: string;
  shops: CampaignStore[];
}
export interface CampaignBook { plans: Campaign[] }
export const initialCampaignBook = (): CampaignBook => ({ plans: [] });

export const campaignItem = (plan: Campaign) => clearanceItems.find(item => item.id === plan.itemId)!;
export const soldUnits = (row: CampaignStore) => row.result?.dailySold.reduce((sum, qty) => sum + qty, 0) ?? 0;
export const campaignStatus = (row: CampaignStore) => row.result ? '已复盘' : row.executedAt ? '已摆货' : row.adoptedAt ? '已确认 · 待摆货' :
  row.response?.choice === 'interested' ? '有意报名' : row.response?.choice === 'skipped' ? '已跳过' :
  row.preparation === 'draft' ? '已生成货盘调整清单' : row.preparation === 'selected' ? '已采纳 · 待生成' : row.declined ? '暂不采纳' : row.seenAt ? '已看待决定' : '待查看';

export function storeCampaigns(state: State, shop = 0) {
  const today = dayString();
  return state.campaignBook.plans.flatMap(plan => {
    if (plan.source !== '彩华下发' || plan.supersededBy || plan.end < today) return [];
    const row = plan.shops.find(recipient => recipient.index === shop);
    return row ? [{ plan, row }] : [];
  });
}

export const canRespondToCampaign = (row: CampaignStore) => !row.response && !row.preparation && !row.adoptedAt && !row.declined;

export function hasStoreCampaign(state: State, itemId: string) {
  return storeCampaigns(state).some(({ plan }) => plan.itemId === itemId);
}
export function pendingCampaigns(state: State, shop = 0): Campaign[] {
  return storeCampaigns(state, shop).filter(({ row }) => canRespondToCampaign(row)).map(({ plan }) => plan);
}

export function recordCampaignResponse(state: State, id: string, choice: NonNullable<CampaignStore['response']>['choice']) {
  const recipient = storeCampaigns(state).find(({ plan, row }) => plan.id === id && canRespondToCampaign(row));
  if (!recipient) return state;
  const at = Date.now();
  return updateCampaignStore(state, id, recipient.row.index, { seenAt: recipient.row.seenAt ?? at, response: { choice, at } });
}
export function declinedCampaigns(state: State): Campaign[] {
  return state.campaignBook.plans.filter(plan => plan.source === '彩华下发' && !plan.supersededBy && plan.end >= dayString() &&
    plan.shops.some(row => row.index === 0 && row.declined));
}

export function campaignSheetRows(state: State, phase: 'selected' | 'draft' | 'confirmed' | 'editable' | 'removed'): Campaign[] {
  const editing = isEditingSheet(state);
  return state.campaignBook.plans.filter(plan => plan.source === '彩华下发' && plan.shops.some(row => {
    if (row.index !== 0) return false;
    if (phase === 'selected' || phase === 'draft') return !plan.supersededBy && plan.end >= dayString() && row.preparation === phase;
    if (!row.adoptedAt || row.sheetId !== state.sheet.id) return false;
    if (phase === 'confirmed') return !row.removeOnSave;
    return editing && !row.executedAt && !row.result && (phase === 'removed' ? !!row.removeOnSave : !row.removeOnSave);
  }));
}

// A product has one shelf tag in a store. A confirmed platform price takes precedence
// over a local suggestion for the same period, then the most recently confirmed version.
export function displayReplacement(state: State, plan: Campaign, row: CampaignStore) {
  if (!row.adoptedAt) return undefined;
  return state.campaignBook.plans.find(other => {
    if (other.id === plan.id || other.itemId !== plan.itemId || other.start > plan.end || other.end < plan.start) return false;
    if (other.start > dayString() && other.start > plan.start) return false;
    const accepted = other.shops.find(shop => shop.index === row.index)?.adoptedAt;
    if (!accepted) return false;
    if (other.source !== plan.source) return other.source === '彩华下发';
    return accepted > row.adoptedAt! || (accepted === row.adoptedAt && (other.version ?? 1) > (plan.version ?? 1));
  });
}

export function setCampaignChoice(state: State, ids: string[], choice: 'adopt' | 'skip' | 'restore', reason = '', shop = 0): State {
  let next = state;
  const at = Date.now();
  for (const plan of state.campaignBook.plans) {
    if (plan.source !== '彩华下发' || plan.supersededBy || plan.end < dayString() || !ids.includes(plan.id)) continue;
    const row = plan.shops.find(row => row.index === shop);
    if (!row || row.adoptedAt || row.preparation === 'draft') continue;
    if (choice === 'restore' ? !row.declined && !row.preparation : row.declined || row.preparation) continue;
    next = updateCampaignStore(next, plan.id, shop, { seenAt: row.seenAt ?? at,
      preparation: choice === 'adopt' && shop === 0 ? 'selected' : undefined, ...(choice === 'adopt' && shop !== 0 && { adoptedAt: at }),
      declined: choice === 'skip' ? { at, reason, incident: newId() } : undefined });
    if (shop !== 0) continue;
    const kind = choice === 'adopt' ? 'confirm' : choice === 'skip' ? 'ignore' : 'undo';
    const title = (choice === 'adopt' ? '选择彩华促销' : choice === 'skip' ? '暂缓彩华促销' : '恢复待选促销') + '｜' + campaignItem(plan).name;
    const detail = choice === 'adopt' ? '已选择，待生成货盘调整清单' : choice === 'skip' ? '活动期内不再提醒' : '已恢复为待处理方案';
    next = apply(next, {}, [activity('diagnosis', kind, title, detail)]);
    next = { ...next, sheet: { ...next.sheet, skipped: { ...next.sheet.skipped, diagnosis: false },
      dirty: next.sheet.generated.diagnosis ? { ...next.sheet.dirty, diagnosis: true } : next.sheet.dirty } };
  }
  return next;
}

export function generateCampaignDrafts(state: State): State {
  return campaignSheetRows(state, 'selected').reduce((next, plan) => updateCampaignStore(next, plan.id, 0,
    { preparation: 'draft', sheetId: state.sheet.id }), state);
}

export function confirmCampaignDrafts(state: State): State {
  const next = campaignSheetRows(state, 'draft').reduce((next, plan) => updateCampaignStore(next, plan.id, 0,
    { preparation: undefined, adoptedAt: Date.now(), sheetId: state.sheet.id }), state);
  return campaignSheetRows(state, 'removed').reduce((updated, plan) => updateCampaignStore(updated, plan.id, 0,
    { adoptedAt: undefined, sheetId: undefined, removeOnSave: undefined }), next);
}

export function removeCampaignDraft(state: State, id: string): State {
  const saved = campaignSheetRows(state, 'editable').find(plan => plan.id === id);
  const plan = saved ?? campaignSheetRows(state, 'draft').find(plan => plan.id === id);
  if (!plan) return state;
  const next = updateCampaignStore(state, id, 0, saved ? { removeOnSave: true } : { preparation: undefined, sheetId: undefined });
  return apply(next, {}, [activity('diagnosis', 'undo', '移出货盘调整清单｜' + campaignItem(plan).name,
    saved ? '已从重编草稿移出，重新确认后生效' : '彩华方案已恢复待处理')]);
}

export const defaultPromoPrice = (item: Item) => Math.ceil(item.price / itemFacts(item).pack * 1.1 * 10) / 10;
export function syncLocalClearance(state: State): State {
  if (!state.sheet.confirmed) return state;
  const plans = state.campaignBook.plans.filter(plan => {
    const row = plan.shops.find(shop => shop.index === 0);
    return plan.source !== '本店清库' || row?.sheetId !== state.sheet.id || row.executedAt || state.sheet.savedIds.includes(plan.itemId);
  });
  const removed = plans.length !== state.campaignBook.plans.length;
  for (const item of clearanceItems) {
    if (!state.sheet.savedIds.includes(item.id) || state.lines[item.id].status !== 'done' ||
        plans.some(plan => plan.itemId === item.id && plan.source === '本店清库' && plan.shops.some(row => row.index === 0))) continue;
    const now = Date.now();
    plans.unshift({ id: newId(), source: '本店清库', itemId: item.id, price: defaultPromoPrice(item),
      placement: item.advice ?? '移到货架前排，核对价签', start: dayString(), end: dayString(6),
      shops: [{ index: 0, seenAt: now, adoptedAt: now, sheetId: state.sheet.id }] });
  }
  return !removed && plans.length === state.campaignBook.plans.length ? state : { ...state, campaignBook: { plans } };
}

export function updateCampaignStore(state: State, id: string, index: number, update: Partial<CampaignStore>): State {
  return { ...state, campaignBook: { plans: state.campaignBook.plans.map(plan => plan.id !== id ? plan : {
    ...plan, shops: plan.shops.map(row => row.index === index ? { ...row, ...update } : row),
  }) } };
}

export function importCampaignSales(state: State, plan: Campaign, row: CampaignStore, flat: boolean): State {
  const recipient = state.campaignBook.plans.find(other => other.id === plan.id)?.shops.find(other => other.index === row.index);
  if (!recipient?.executedAt || recipient.result) return state;
  const item = campaignItem(plan);
  const facts = itemFacts(item);
  const previousSales = state.campaignBook.plans.filter(other => other.itemId === plan.itemId)
    .reduce((sum, other) => sum + soldUnits(other.shops.find(shop => shop.index === row.index) ?? { index: row.index }), 0);
  const opening = row.index === 0 ? storeItemFacts(state, item).onHand : Math.max(0, facts.onHand - previousSales);
  let closing = opening;
  const startOfExecution = new Date(recipient.executedAt);
  startOfExecution.setHours(0, 0, 0, 0);
  const activeDays = Math.min(3, Math.max(1, Math.round((new Date(plan.end + 'T00:00:00').getTime() - startOfExecution.getTime()) / 86400000) + 1));
  // Matched before/after POS samples use the same number of trading days.
  const previousDays = (row.index === 0 ? [0, 1, 1] : [1, 0, 1]).slice(0, activeDays);
  const priorSold = previousDays.reduce((sum, qty) => sum + qty, 0);
  const dailySold = (flat ? previousDays : [4, 6, 8].slice(0, activeDays)).map(qty => {
      const sold = Math.min(closing, qty);
      closing -= sold;
      return sold;
    });
  const next = updateCampaignStore(state, plan.id, row.index, { result: { at: Date.now(), priorSold, dailySold, opening, closing } });
  if (row.index === 0) next.orderBook = { ...state.orderBook, stock: { ...state.orderBook.stock, [stockId(item)]: closing } };
  return next;
}
