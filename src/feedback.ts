import { items, type Item } from './data';
import { campaignItem, dayString, setCampaignChoice, updateCampaignStore } from './campaign';
import { purchaseEditLimits } from './orders';
import { eligible, ignore, restoreItems, type State } from './state';

export type FeedbackScene = 'daily' | 'pause' | 'clear' | 'introduce' | 'holiday';
export type FeedbackTarget = ({ itemId: string } | { planId: string; shop: number }) & { incident?: string };

export const feedbackSceneNames: Record<FeedbackScene, string> = {
  daily: '日常补货', pause: '暂停进货', clear: '促销清库', introduce: '新品试卖', holiday: '节日备货',
};

const prompts = {
  daily: {
    single: ['已暂不补', '库存还有', '已经买了', '预算有限', '不适合本店'],
    batch: ['已跳过本次补货', '库存够卖', '已从他处补', '预算有限', '今天太忙'],
  },
  pause: {
    single: ['已保留继续卖', '有熟客买', '实际卖得动', '快到旺季', '货架不能缺'],
    batch: ['已跳过本组暂停建议', '有熟客买', '实际卖得动', '快到旺季', '暂不调整'],
  },
  clear: {
    single: ['已暂不促销', '实际库存少', '降价不划算', '还能正常卖', '搞活动麻烦'],
    batch: ['已跳过本组促销建议', '实际库存少', '降价不划算', '搞活动麻烦', '暂不促销'],
  },
  introduce: {
    single: ['已暂不上新', '没地方摆', '已有同类品', '进价偏高', '不适合本店'],
    batch: ['已跳过本组新品建议', '没地方摆', '预算有限', '近期不上新', '暂不需要'],
  },
  holiday: {
    single: ['已暂不备货', '库存还有', '已经买了', '预算有限', '怕节后压货'],
    batch: ['已跳过本次节日备货', '预算还没定', '怕节后压货', '已备部分货', '稍后再看'],
  },
} as const;

export function feedbackPrompt(scene: FeedbackScene, batch: boolean, name: string, count: number) {
  const [label, ...reasons] = prompts[scene][batch ? 'batch' : 'single'];
  return { title: batch ? label + '（' + count + ' 项）' : label + ' · ' + name, reasons };
}

// The same explanation appears in the short-term memory and the store profile.
const calibrationByReason: Record<string, string> = {};
for (const [action, reasons] of [
  ['标记可能存在账实不符，待微盘点核对', ['实际卖得动', '实际库存少', '库存还有', '库存够卖']],
  ['记录门店外采或品类重合信号', ['已经买了', '已从他处补', '已有同类品']],
  ['记录门店毛利与价格敏感度', ['降价不划算', '进价偏高']],
  ['更新门店冷柜/货架排面约束', ['没地方摆', '货架不能缺']],
  ['延长该品复查观察期', ['有熟客买', '快到旺季', '还能正常卖']],
  ['记录采购预算限制', ['预算有限', '预算还没定']],
  ['记录门店选品偏好', ['不适合本店', '近期不上新', '暂不需要']],
  ['记录本店暂缓调整的意愿', ['暂不调整', '暂不促销']],
  ['记录促销执行难度', ['搞活动麻烦']],
  ['记录节后积压顾虑', ['怕节后压货']],
  ['核对已备商品，再估算节前缺口', ['已备部分货']],
  ['记录稍后处理的意愿', ['今天太忙', '稍后再看']],
] as const) for (const reason of reasons) calibrationByReason[reason] = action;

// Older demo data has no incident id. Every new skip receives a fresh id,
// so a delayed response cannot overwrite a later skip of the same product.
export function feedbackIncident(state: State, target: FeedbackTarget) {
  if ('itemId' in target) return state.lines[target.itemId]?.status === 'ignored'
    ? state.feedback[target.itemId]?.incident ?? 'legacy' : undefined;
  const plan = state.campaignBook.plans.find(plan => plan.id === target.planId && !plan.supersededBy && plan.end >= dayString());
  const declined = plan?.shops.find(row => row.index === target.shop)?.declined;
  return declined ? declined.incident ?? 'legacy' : undefined;
}

export function skipFeedback(state: State, targets: FeedbackTarget[], batch: boolean): State {
  const local = items.filter(item => {
    if (!targets.some(target => 'itemId' in target && target.itemId === item.id)) return false;
    const line = state.lines[item.id];
    return (line.status === 'selected' || line.status === 'draft' || (line.status === 'pending' && eligible(state, item)))
      && purchaseEditLimits(state, item).canRemove;
  });
  let next = local.length ? ignore(state, local, batch || local[0].scene === 'diagnosis') : state;
  if (batch && local.length && local[0].scene !== 'diagnosis') {
    next.sheet.skipped = { ...next.sheet.skipped, [local[0].scene]: true };
  }
  for (const target of targets) {
    if ('planId' in target) next = setCampaignChoice(next, [target.planId], 'skip', '', target.shop);
  }
  return next;
}

function matchesSkip(state: State, target: FeedbackTarget) {
  const current = feedbackIncident(state, target);
  return current !== undefined && (target.incident === undefined || target.incident === current);
}

export function writeFeedbackReason(state: State, targets: FeedbackTarget[], reason: string): State {
  let next = state;
  const at = Date.now();
  const feedback = { ...state.feedback };
  let changedLocal = false;
  for (const target of targets) {
    if (!matchesSkip(next, target)) continue;
    if ('itemId' in target) {
      feedback[target.itemId] = { ...feedback[target.itemId], reason, at };
      changedLocal = true;
    } else {
      const plan = next.campaignBook.plans.find(plan => plan.id === target.planId)!;
      const declined = plan.shops.find(row => row.index === target.shop)!.declined!;
      next = updateCampaignStore(next, plan.id, target.shop, { declined: { ...declined, reason, at } });
    }
  }
  return changedLocal ? { ...next, feedback } : next;
}

export function restoreFeedback(state: State, targets: FeedbackTarget[]): State {
  let next = state;
  const local: Item[] = [];
  for (const target of targets) {
    if (!matchesSkip(next, target)) continue;
    if ('itemId' in target) local.push(items.find(item => item.id === target.itemId)!);
    else next = setCampaignChoice(next, [target.planId], 'restore', '', target.shop);
  }
  return local.length ? restoreItems(next, local) : next;
}

export function activeFeedback(state: State, shop = 0) {
  const rows: { key: string; name: string; scene: FeedbackScene; at: number; reason: string; calibration: string }[] = [];
  const local = shop === 0 ? [...state.pastFeedback, ...Object.entries(state.feedback).map(([itemId, entry]) => ({ itemId, ...entry }))] : [];
  for (const feedback of local) {
    if (!feedback.reason) continue;
    const item = items.find(item => item.id === feedback.itemId)!;
    rows.push({ key: item.id + ':' + (feedback.incident ?? feedback.at), name: item.name, scene: item.group ?? (item.scene === 'holiday' ? 'holiday' : 'daily'),
      reason: feedback.reason, at: feedback.at, calibration: calibrationByReason[feedback.reason] ?? '记录门店对该建议的反馈' });
  }
  for (const plan of state.campaignBook.plans) {
    const declined = plan.shops.find(row => row.index === shop)?.declined;
    if (!declined?.reason) continue;
    rows.push({ key: plan.id + ':' + shop, name: campaignItem(plan).name, scene: 'clear', reason: declined.reason,
      at: declined.at, calibration: calibrationByReason[declined.reason] ?? '记录门店对该建议的反馈' });
  }
  return rows.sort((a, b) => b.at - a.at);
}
