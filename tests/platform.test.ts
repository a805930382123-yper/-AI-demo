import { describe, expect, it } from 'vitest';
import { matchResource, selectOperatorPlan, selectPlanFunnel, selectStorePlans, type PlatformCommand } from '../src/domain/platform';
import type { BusinessState } from '../src/domain/types';
import { executeCommand, type BusinessCommand } from '../src/services/businessService';
import { initializeBusinessState } from '../src/services/persistence';

const A = 'STORE-001';
const B = 'STORE-002';
const C = 'STORE-003';
const teaPlan = 'PLAN-MATCH-TEA';
const tea = 'SKU-006';

const draft: Extract<PlatformCommand, { type: 'draft_plan' }> = {
  type: 'draft_plan', id: 'draft', planId: teaPlan, resourceId: 'RES-003', name: '社区店无糖茶试卖',
  startsOn: '2026-09-29', endsOn: '2026-10-05', launchSource: 'demand',
};

function run(state: BusinessState, command: BusinessCommand): BusinessState {
  const result = executeCommand(state, command);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

function publish(state = initializeBusinessState()) {
  state = run(state, draft);
  return run(state, { id: 'publish', type: 'publish_plan', planId: teaPlan, revision: 1, targetStoreIds: [A, B] });
}

describe('平台匹配、计划和授权漏斗', () => {
  it('需求入口和资源入口共享匹配证据，C 待核验不触达', () => {
    const fresh = initializeBusinessState();
    const matches = matchResource(fresh, 'RES-003');
    expect(matches.map(row => [row.storeId, row.status])).toEqual([[A, 'eligible'], [B, 'eligible'], [C, 'verify']]);
    expect(matches[0]).toMatchObject({ skuId: tea, packs: 1, units: 15, amountCents: 6000, medianWeeklyUnits: 12 });
    expect(matches[0].evidenceRefs.filter(ref => ref.startsWith('PEER-'))).toHaveLength(12);
    expect(matches[0].evidenceRefs.filter(ref => ref.startsWith('DEMAND-'))).toHaveLength(3);
    expect(matches[2]).toMatchObject({ evidence: [], evidenceRefs: [], reasons: expect.any(Array) });
    expect(matches[2].reasons[0]).toMatch(/未授权/);

    const demand = run(fresh, draft);
    const resource = run(fresh, { ...draft, launchSource: 'resource' });
    expect(demand.plans[0].targetStoreIds).toEqual(resource.plans[0].targetStoreIds);
    expect(demand.plans[0].targetStoreIds).toEqual([A, B]);
    expect(resource.plans[0].launchSource).toBe('resource');
    expect(selectStorePlans(demand, A)).toEqual([]);
    expect(selectPlanFunnel(demand, teaPlan)).toMatchObject({ eligible: 2, reached: 0, viewed: 0, acceptanceRate: null });
    expect(executeCommand(demand, { id: 'bad-target', type: 'publish_plan', planId: teaPlan, revision: 1,
      targetStoreIds: [A, C] })).toMatchObject({ ok: false, state: demand });
  });

  it('修订草稿须指定当前版本，重复发布不增加任何触达', () => {
    const baseline = initializeBusinessState();
    const tooShort = executeCommand(baseline, { ...draft, endsOn: '2026-10-04' });
    expect(tooShort).toMatchObject({ ok: false, state: baseline });
    let state = run(baseline, draft);
    state = run(state, { ...draft, id: 'revision-2', revision: 1, name: '第二版无糖茶试卖' });
    expect(state.plans[0]).toMatchObject({ revision: 2, name: '第二版无糖茶试卖' });
    expect(executeCommand(state, { id: 'publish-v1', type: 'publish_plan', planId: teaPlan, revision: 1, targetStoreIds: [A] })).toMatchObject({ ok: false, state });
    state = run(state, { id: 'publish-v2', type: 'publish_plan', planId: teaPlan, revision: 2, targetStoreIds: [A, A, B] });
    expect(state.plans[0].revision).toBe(2);
    expect(Object.keys(state.plans[0].responses)).toEqual([A, B]);
    expect(selectPlanFunnel(state, teaPlan, 2)).toMatchObject({ eligible: 2, reached: 2, viewed: 0, acceptanceRate: null });
    expect(executeCommand(state, { id: 'retry-with-new-command', type: 'publish_plan', planId: teaPlan, revision: 2,
      targetStoreIds: [B, A] })).toMatchObject({ ok: true, duplicate: true, state, events: [] });
  });

  it('查看为本店显式事件，暂缓可再拒绝但不会生成采购', () => {
    let state = publish();
    const accept = { type: 'respond_plan', id: 'without-view', storeId: A, planId: teaPlan, revision: 1,
      choice: 'accept' } satisfies PlatformCommand;
    expect(executeCommand(state, accept)).toMatchObject({ ok: false, state });
    expect(executeCommand(state, { type: 'view_plan', id: 'non-target', storeId: C, planId: teaPlan, revision: 1 }))
      .toMatchObject({ ok: false, state });
    state = run(state, { type: 'view_plan', id: 'a-view', storeId: A, planId: teaPlan, revision: 1 });
    state = run(state, { ...accept, id: 'defer', choice: 'defer', reason: '稍后核对预算' });
    expect(selectStorePlans(state, A)[0]).toMatchObject({ response: { status: 'deferred', reason: '稍后核对预算' } });
    expect(selectStorePlans(state, A)[0]).not.toHaveProperty('responses');
    expect(selectStorePlans(state, A)[0]).not.toHaveProperty('targetStoreIds');
    state = run(state, { ...accept, id: 'decline', choice: 'decline', reason: '本周暂不引入' });
    expect(selectPlanFunnel(state, teaPlan)).toMatchObject({ viewed: 1, accepted: 0, deferred: 1, declined: 1, acceptanceRate: 0 });
    expect(state.stores[A].carts).toHaveLength(0);
    expect(state.stores[A].issues.find(issue => issue.type === 'category_opportunity' && issue.skuId === tea)?.status).toBe('confirmed');
    expect(executeCommand(state, { ...accept, id: 'try-other-choice' })).toMatchObject({ ok: false, state });
  });

  it('跨过计划截止后显示过期，保留历史触达且拒绝新增响应', () => {
    const initial = publish();
    const late = run(initial, { type: 'advance_clock', id: 'after-plan', targetTime: '2026-10-06T09:00:00+08:00' });
    expect(selectStorePlans(late, A)[0]).toMatchObject({ status: 'expired', response: { status: 'unseen' } });
    expect(selectOperatorPlan(late, teaPlan)?.status).toBe('expired');
    expect(selectPlanFunnel(late, teaPlan)).toMatchObject({ eligible: 2, reached: 2, viewed: 0, acceptanceRate: null });
    expect(executeCommand(late, { type: 'view_plan', id: 'too-late', storeId: A, planId: teaPlan, revision: 1 }))
      .toMatchObject({ ok: false, state: late });
  });

  it('只按授权披露响应详情，撤回保留已采纳和对应的真实采购', () => {
    let state = publish();
    state = run(state, { type: 'view_plan', id: 'a-views', storeId: A, planId: teaPlan, revision: 1 });
    state = run(state, { type: 'respond_plan', id: 'a-accept', storeId: A, planId: teaPlan, revision: 1, choice: 'accept', reason: '确认空间' });
    const accepted = state.plans[0].responses[A]!;
    expect(accepted.cartId).toBeDefined();
    expect(accepted.taskId).toBeDefined();
    expect(selectPlanFunnel(state, teaPlan)).toMatchObject({ draftAmountCents: 6000, orderAmountCents: 0, receivedAmountCents: 0 });
    state = run(state, { type: 'set_authorization', id: 'a-summary', storeId: A,
      authorization: { assets: true, operationSummary: true, operationDetail: false, purchasing: false } });
    expect(selectOperatorPlan(state, teaPlan)?.responses[A]).toEqual({ status: 'accepted' });
    expect(selectPlanFunnel(state, teaPlan)).toMatchObject({ accepted: 1, draftAmountCents: 0 });
    state = run(state, { type: 'set_authorization', id: 'b-no-summary', storeId: B,
      authorization: { assets: true, operationSummary: false, operationDetail: false, purchasing: true } });
    expect(selectOperatorPlan(state, teaPlan)?.targetStoreIds).toEqual([A]);
    expect(selectOperatorPlan(state, teaPlan)?.responses[B]).toBeUndefined();
    expect(selectPlanFunnel(state, teaPlan)).toMatchObject({ reached: 1, eligible: 1, orderAmountCents: null });

    state = run(state, { type: 'withdraw_plan', id: 'withdraw', planId: teaPlan, revision: 1 });
    expect(selectStorePlans(state, A)[0]).toMatchObject({ status: 'withdrawn', response: { status: 'accepted', cartId: accepted.cartId } });
    expect(selectStorePlans(state, B)[0].response.status).toBe('cancelled');
    expect(state.stores[A].carts.find(cart => cart.id === accepted.cartId)?.status).toBe('editing');
    expect(state.stores[A].tasks.find(task => task.id === accepted.taskId)?.status).toBe('pending');
  });

  it('采购金额按草稿、确认和实收三个阶段读真实关联对象', () => {
    let state = publish();
    state = run(state, { type: 'view_plan', id: 'money-view', storeId: A, planId: teaPlan, revision: 1 });
    state = run(state, { type: 'respond_plan', id: 'money-accept', storeId: A, planId: teaPlan, revision: 1, choice: 'accept' });
    const cartId = state.plans[0].responses[A]?.cartId;
    const cart = state.stores[A].carts.find(item => item.id === cartId)!;
    state = run(state, { type: 'confirm_cart', id: 'money-confirm', storeId: A, cartId: cart.id, version: cart.version });
    expect(selectPlanFunnel(state, teaPlan)).toMatchObject({ draftAmountCents: 0, confirmedCartAmountCents: 6000, orderAmountCents: 0 });
    const orderedCart = state.stores[A].carts.find(item => item.id === cart.id)!;
    state = run(state, { type: 'confirm_order', id: 'money-order', storeId: A, cartId: cart.id, version: orderedCart.version, orderId: 'TRIAL-ORDER-MONEY' });
    expect(selectPlanFunnel(state, teaPlan)).toMatchObject({ confirmedCartAmountCents: 0, orderAmountCents: 6000, receivedAmountCents: 0 });
    state = run(state, { type: 'record_receipt', id: 'money-receipt', storeId: A, orderId: 'TRIAL-ORDER-MONEY',
      receiptId: 'TRIAL-MONEY-SLIP', receivedLines: [{ skuId: tea, units: 5 }] });
    expect(selectPlanFunnel(state, teaPlan)).toMatchObject({ orderAmountCents: 6000, receivedAmountCents: 2000, started: 0 });
  });

  it('促销资源匹配可售库存和毛利，采纳只建立活动任务', () => {
    let state = initializeBusinessState();
    expect(matchResource(state, 'RES-004').find(row => row.storeId === A)).toMatchObject({ status: 'eligible' });
    const id = 'PLAN-PEAR-WATCH';
    state = run(state, { ...draft, id: 'promo-draft', planId: id, resourceId: 'RES-004', launchSource: 'resource' });
    state = run(state, { type: 'publish_plan', id: 'promo-publish', planId: id, revision: 1, targetStoreIds: [A] });
    state = run(state, { type: 'view_plan', id: 'promo-view', planId: id, storeId: A, revision: 1 });
    const ledger = state.stores[A].ledger;
    state = run(state, { type: 'respond_plan', id: 'promo-accept', planId: id, storeId: A, revision: 1, choice: 'accept' });
    const response = state.plans[0].responses[A]!;
    expect(state.stores[A].tasks.find(task => task.id === response.taskId)).toMatchObject({ planId: id, type: 'campaign', status: 'pending' });
    expect(state.stores[A].ledger).toBe(ledger);
    expect(state.stores[A].carts).toEqual([]);
  });

  it('后续乌龙茶要求独立的 SKU 需求，并应用可追溯的首次试卖记忆', () => {
    let state = initializeBusinessState();
    const findA = (snapshot: BusinessState) => matchResource(snapshot, 'RES-005').find(match => match.storeId === A);
    expect(findA(state)).toMatchObject({ status: 'verify' });
    state = run(state, { type: 'record_demand_signal', id: 'oolong-shop-request', storeId: A, skuId: 'SKU-009' });
    expect(findA(state)).toMatchObject({ status: 'eligible', basisPacks: 2, packs: 2, amountCents: 12_000 });
    state.stores[A].memories.push({ id: 'memory-one', storeId: A, scope: 'first_trial', key: 'max_packs', value: 1,
      status: 'active', version: 1, sourceRefs: [], confirmedAt: state.clock.now });
    expect(findA(state)).toMatchObject({ status: 'eligible', basisPacks: 2, packs: 1, amountCents: 6000, memoryRefs: ['memory-one@1'] });
  });
});
