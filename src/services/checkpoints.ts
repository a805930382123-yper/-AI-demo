import type { BusinessState } from '../domain/types';
import { executeCommand, type BusinessCommand } from './businessService';
import { initializeBusinessState } from './persistence';

export const demoCheckpoints = [
  { id: 'baseline', label: '完整基线', description: '9 月 28 日 09:00，从三家样板门店的初始数据开始。', storeId: 'STORE-001', view: 'mobile' },
  { id: 'b-verification', label: 'B 异常核验', description: '冰红茶实盘草稿已保存，货架 0 瓶、后仓 25 瓶，待店主提交核验。', storeId: 'STORE-002', view: 'mobile' },
  { id: 'a-procurement', label: 'A 采购协调', description: '饮用水日常 3 箱已下单，节日待追加 11 箱。', storeId: 'STORE-001', view: 'mobile' },
  { id: 'platform-trial', label: '彩华试卖', description: '彩华已拟好无糖茶试卖计划，等待确认目标并发布。', storeId: 'STORE-001', view: 'admin' },
  { id: 'trial-review', label: '试卖复盘', description: '10 月 6 日已形成试卖复盘，首次试卖记忆候选待店主确认。', storeId: 'STORE-001', view: 'mobile' },
] as const;

export type CheckpointId = typeof demoCheckpoints[number]['id'];

const A = 'STORE-001';
const B = 'STORE-002';
const verificationSession = 'CHECKPOINT-B-TEA';
const trialPlanId = 'CHECKPOINT-PLAN-TEA';
const trialOrderId = 'CHECKPOINT-ORDER-TEA';
const trialDelivery = '2026-09-29T09:00:00+08:00';

function apply(state: BusinessState, command: BusinessCommand): BusinessState {
  const result = executeCommand(state, command);
  if (!result.ok) throw new Error(`无法重放演示操作 ${command.type}（${command.id}）。${result.error}`);
  return result.state;
}

function placeCartOrder(state: BusinessState, cartId: string, orderId: string, expectedAt: string) {
  const editing = state.stores[A].carts.find(cart => cart.id === cartId && cart.status === 'editing');
  if (!editing) throw new Error('检查点未生成可编辑的采购草稿。');
  const reviewed = apply(state, { type: 'confirm_cart', id: `checkpoint-confirm-${cartId}`, storeId: A, cartId, version: editing.version });
  const confirmed = reviewed.stores[A].carts.find(cart => cart.id === cartId && cart.status === 'confirmed');
  if (!confirmed) throw new Error('检查点未确认采购草稿。');
  return apply(reviewed, { type: 'confirm_order', id: `checkpoint-order-${cartId}`, storeId: A, cartId,
    version: confirmed.version, orderId, expectedAt });
}

function verifyTea(state: BusinessState) {
  const launched = apply(state, { type: 'start_inventory', id: 'checkpoint-start-inventory', storeId: B,
    sessionId: verificationSession, scope: 'focus', targetIds: ['SKU-002'] });
  return apply(launched, { type: 'save_observations', id: 'checkpoint-save-inventory', storeId: B, sessionId: verificationSession,
    observations: [
      { skuId: 'SKU-002', locationId: 'LOC-001', quantity: 0, source: 'manual' },
      { skuId: 'SKU-002', locationId: 'LOC-005', quantity: 25, source: 'manual' },
    ] });
}

function purchaseWater(state: BusinessState) {
  const recommendation = state.stores[A].recommendations.find(rec => rec.skuId === 'SKU-001' &&
    rec.type === 'replenish' && rec.status === 'pending');
  if (!recommendation) throw new Error('检查点未生成饮用水日常采购建议。');
  const accepted = apply(state, { type: 'accept_recommendation', id: 'checkpoint-water', storeId: A,
    recommendationId: recommendation.id, revision: recommendation.revision });
  const cart = accepted.stores[A].carts.find(item => item.recommendationIds.includes(recommendation.id));
  if (!cart) throw new Error('检查点未找到日常采购草稿。');
  return placeCartOrder(accepted, cart.id, 'CHECKPOINT-ORDER-WATER', '2026-09-28T09:30:00+08:00');
}

function draftTrial(state: BusinessState) {
  return apply(state, { type: 'draft_plan', id: 'checkpoint-draft-trial', planId: trialPlanId, resourceId: 'RES-003',
    name: '社区店无糖茶试卖', startsOn: '2026-09-29', endsOn: '2026-10-05', launchSource: 'demand', targetStoreIds: [A, B] });
}

function reviewTrial(initial: BusinessState) {
  let state = draftTrial(initial);
  const plan = state.plans.find(item => item.id === trialPlanId);
  if (!plan) throw new Error('检查点未生成彩华试卖草稿。');
  const { revision } = plan;
  const prepare: BusinessCommand[] = [
    { type: 'publish_plan', id: 'checkpoint-publish-trial', planId: trialPlanId, revision, targetStoreIds: [A, B] },
    { type: 'view_plan', id: 'checkpoint-view-a', storeId: A, planId: trialPlanId, revision },
    { type: 'view_plan', id: 'checkpoint-view-b', storeId: B, planId: trialPlanId, revision },
    { type: 'respond_plan', id: 'checkpoint-accept-a', storeId: A, planId: trialPlanId, revision, choice: 'accept' },
    { type: 'respond_plan', id: 'checkpoint-decline-b', storeId: B, planId: trialPlanId, revision, choice: 'decline', reason: '本周暂不引入新品' },
  ];
  state = prepare.reduce(apply, state);
  const response = state.plans.find(item => item.id === trialPlanId)?.responses[A];
  if (!response?.cartId || !response.taskId) throw new Error('检查点未找到真实的试卖采购及任务。');
  state = placeCartOrder(state, response.cartId, trialOrderId, trialDelivery);
  const observe: BusinessCommand[] = [
    { type: 'advance_clock', id: 'checkpoint-advance-d1', targetTime: trialDelivery },
    { type: 'record_receipt', id: 'checkpoint-receive-trial', storeId: A, orderId: trialOrderId, receiptId: 'CHECKPOINT-TEA-RECEIPT',
      receivedLines: [{ skuId: 'SKU-006', units: 15 }] },
    { type: 'start_trial', id: 'checkpoint-start-trial', storeId: A, taskId: response.taskId },
    { type: 'advance_clock', id: 'checkpoint-advance-d8', targetTime: '2026-10-06T09:00:00+08:00' },
    { type: 'record_demand_signal', id: 'checkpoint-oolong-demand', storeId: A, skuId: 'SKU-009' },
  ];
  return observe.reduce(apply, state);
}

export function createCheckpoint(id: CheckpointId): BusinessState {
  const baseline = initializeBusinessState();
  switch (id) {
    case 'baseline': return baseline;
    case 'b-verification': return verifyTea(baseline);
    case 'a-procurement': return purchaseWater(baseline);
    case 'platform-trial': return draftTrial(baseline);
    case 'trial-review': return reviewTrial(baseline);
  }
}
