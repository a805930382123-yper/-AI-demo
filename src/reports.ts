import { items, type Item } from './data';
import { activity, apply, eligible, type Line, type State } from './state';

export interface StoreMemo {
  id: string;
  at: number;
  text: string;
  expiresAt: number;
  expired?: boolean;
  changes: { itemId: string; before: number; after: number }[];
}

const productWords: Record<string, RegExp> = {
  daily1: /农夫|矿泉水|包装水|饮用水|纯净水|(?:^|[，、和跟])水(?:[和、，跟多要少]|$)/,
  daily2: /可乐/, daily3: /啤酒|雪花/, daily4: /红牛/, daily5: /冰红茶/,
  daily6: /方便面|牛肉面/, daily7: /三明治/, daily8: /牛奶/, daily9: /饼干|奥利奥/,
  daily10: /辣条|面筋/, daily11: /脉动/,
};
export function reportProducts(text: string): Item[] {
  const daily = items.filter(i => i.scene === 'daily' && !i.unavailable);
  const named = daily.filter(i => text.includes(i.name) || productWords[i.id]?.test(text));
  if (named.length) return named;
  if (/饮料|水饮|冰柜|冷柜|冰饮/.test(text)) return daily.filter(i => ['daily1', 'daily2', 'daily3', 'daily4', 'daily5', 'daily11'].includes(i.id));
  return [];
}

export function reportEnd(text: string, now = new Date()) {
  const end = new Date(now);
  const count = text.match(/([1-9]\d?|[一二两三四五六七八九十])\s*(天|周|星期)/);
  const numbers: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  if (count) end.setDate(end.getDate() + (numbers[count[1]] ?? Number(count[1])) * (count[2] === '天' ? 1 : 7) - 1);
  else if (/周末|运动会/.test(text)) end.setDate(end.getDate() + (7 - end.getDay()) % 7);
  else if (/明天/.test(text)) end.setDate(end.getDate() + 1);
  end.setHours(23, 59, 59, 999);
  return end;
}

// Saved orders retain their quantities. Only editable recommendations and drafts receive the adjustment.
export function reportChanges(state: State, selected: Item[], delta: number) {
  return items.filter(i => selected.some(product => product.name === i.name && product.spec === i.spec))
    .filter(i => (i.scene === 'daily' || state.lines[i.id].status === 'draft') && eligible(state, i)
      && ['pending', 'draft'].includes(state.lines[i.id].status) && !state.sheet.savedIds.includes(i.id))
    .map(i => ({ itemId: i.id, before: state.lines[i.id].qty, after: Math.max(1, state.lines[i.id].qty + delta) }))
    .filter(change => change.before !== change.after);
}

export function applyReport(state: State, memo: StoreMemo): State {
  const updates: Record<string, Line> = {};
  for (const change of memo.changes) {
    const line = state.lines[change.itemId];
    updates[change.itemId] = { ...line, status: 'draft', qty: change.after,
      reportAdjustments: { ...line.reportAdjustments, [memo.id]: change.after - change.before } };
  }
  const next = apply({ ...state, reports: [memo, ...state.reports] }, updates, [
    activity('daily', 'confirm', '门店临时报备', memo.text),
  ]);
  return { ...next, sheet: { ...next.sheet, generated: { ...next.sheet.generated, daily: true }, skipped: { ...next.sheet.skipped, daily: false } } };
}

export function expireReports(state: State, now = Date.now()): State {
  const expired = state.reports.filter(memo => !memo.expired && memo.expiresAt <= now);
  if (!expired.length) return state;
  const ids = new Set(expired.map(memo => memo.id));
  const lines = { ...state.lines };
  for (const [itemId, line] of Object.entries(lines)) {
    if (!line.reportAdjustments) continue;
    const remaining = { ...line.reportAdjustments };
    let qty = line.qty;
    for (const id of ids) {
      if (['draft', 'pending'].includes(line.status) && !state.sheet.savedIds.includes(itemId)) qty -= remaining[id] ?? 0;
      delete remaining[id];
    }
    lines[itemId] = { ...line, qty: Math.max(1, qty), reportAdjustments: remaining };
  }
  return { ...state, lines, reports: state.reports.map(memo => ids.has(memo.id) ? { ...memo, expired: true } : memo) };
}
