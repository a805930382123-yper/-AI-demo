import { regionalTrialItems } from './data';
import type { State } from './state';

export interface TrialPlan {
  id: string;
  itemId: string;
  publishedAt: number;
  status: 'active' | 'replaced' | 'withdrawn';
  includeSample: boolean;
  covered: boolean;
  response?: { choice?: 'selected' | 'skipped' | 'saved'; quantity: number; at: number; recordId?: string };
}

export const trialPlanItem = (plan: TrialPlan) => regionalTrialItems.find(item => item.id === plan.itemId)!;
export const activeTrialPlan = (state: State) => state.ops.trialPlans?.find(plan => plan.status === 'active');

export function visibleTrialPlan(state: State) {
  const plan = activeTrialPlan(state);
  return plan?.covered && state.eligibility[0] ? plan : undefined;
}

export function trialPlanFeedback(plan: TrialPlan) {
  if (!plan.covered) return plan.includeSample ? '样板店本次排除' : '未覆盖样板店';
  const response = plan.response;
  if (!response) return '待店主反馈';
  const item = trialPlanItem(plan);
  const quantity = `${response.quantity} ${item.unit}`;
  if (response.choice === 'saved') return `已加入并保存执行清单 · ${quantity}`;
  if (response.choice === 'skipped') return response.quantity === item.qty ? '店主已跳过' : `店主已跳过 · 此前改为 ${quantity}`;
  if (response.choice === 'selected') return `已选入待保存 · ${quantity}`;
  return `数量改为 ${quantity} · 待选择`;
}

export function updateTrialResponse(state: State, planId: string, patch: Pick<NonNullable<TrialPlan['response']>, 'choice' | 'quantity'>) {
  const plan = visibleTrialPlan(state);
  if (!plan || plan.id !== planId || plan.response?.choice === 'saved') return state;
  const response = { ...patch, at: Date.now() };
  return { ...state, ops: { ...state.ops, trialPlans: state.ops.trialPlans?.map(row => row.id === planId ? { ...row, response } : row) } };
}

export function completeTrialResponse(state: State, planId: string, recordId: string) {
  const plan = visibleTrialPlan(state);
  if (!plan || plan.id !== planId || plan.response?.choice !== 'selected') return state;
  const response = { ...plan.response, choice: 'saved' as const, at: Date.now(), recordId };
  return { ...state, ops: { ...state.ops, trialPlans: state.ops.trialPlans?.map(row => row.id === planId ? { ...row, response } : row) } };
}
