import { describe, expect, it } from 'vitest';
import { matchResource, selectPlanFunnel } from '../src/domain/platform';
import { selectTrialAssessment } from '../src/domain/trial';
import { operatorEvidenceRefs, operatorStoreLabel, selectOperatorEvents, selectOperatorFacts } from '../src/selectors/business';
import type { BusinessState } from '../src/domain/types';
import { executeCommand, type BusinessCommand } from '../src/services/businessService';
import { initializeBusinessState } from '../src/services/persistence';

const A = 'STORE-001';
const B = 'STORE-002';
const C = 'STORE-003';
const planId = 'UNSWEET-TEA-DEMO';
const resource = 'RES-003';
const d1 = '2026-09-29T09:00:00+08:00';
const d8 = '2026-10-06T09:00:00+08:00';

function run(state: BusinessState, command: BusinessCommand) {
  const result = executeCommand(state, command);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

function published() {
  let state = initializeBusinessState();
  state = run(state, { type: 'draft_plan', id: 'prepare-plan', planId, resourceId: resource, name: '社区店无糖茶试卖',
    startsOn: '2026-09-29', endsOn: '2026-10-05', launchSource: 'resource', targetStoreIds: [A, B] });
  return run(state, { type: 'publish_plan', id: 'publish-plan', planId, revision: 1, targetStoreIds: [A, B] });
}

function trialReady() {
  let state = published();
  state = run(state, { type: 'view_plan', id: 'a-views', storeId: A, planId, revision: 1 });
  state = run(state, { type: 'view_plan', id: 'b-views', storeId: B, planId, revision: 1 });
  state = run(state, { type: 'respond_plan', id: 'a-accepts', storeId: A, planId, revision: 1, choice: 'accept' });
  state = run(state, { type: 'respond_plan', id: 'b-declines', storeId: B, planId, revision: 1, choice: 'decline', reason: '本周暂不引入新品' });
  const response = state.plans[0].responses[A]!;
  const task = state.stores[A].tasks.find(row => row.id === response.taskId)!;
  const cart = state.stores[A].carts.find(row => row.id === response.cartId)!;
  expect(task).toMatchObject({ planId, status: 'pending', type: 'trial' });
  expect(cart).toMatchObject({ status: 'editing', quoteCents: 6000, lines: [{ skuId: 'SKU-006', units: 15 }] });
  state = run(state, { type: 'confirm_cart', id: 'confirm-trial-cart', storeId: A, cartId: cart.id, version: cart.version });
  const confirmed = state.stores[A].carts.find(row => row.id === cart.id)!;
  state = run(state, { type: 'confirm_order', id: 'confirm-trial-order', storeId: A, cartId: cart.id, version: confirmed.version, expectedAt: d1, orderId: 'TRIAL-ORDER-A' });
  state = run(state, { type: 'advance_clock', id: 'd1-advance', targetTime: d1 });
  const command: BusinessCommand = { type: 'start_trial', id: 'trial-start', storeId: A, taskId: task.id };
  expect(executeCommand(state, command)).toMatchObject({ ok: false, state });
  state = run(state, { type: 'record_receipt', id: 'trial-receipt', storeId: A, orderId: 'TRIAL-ORDER-A', receiptId: 'TRIAL-RECEIPT-A',
    receivedLines: [{ skuId: 'SKU-006', units: 15 }] });
  return { state, command, taskId: task.id };
}

describe('S06–S07 彩华发布、试卖及记忆', () => {
  it('全部操作从同一活动及采购链产生，S06 漏斗按实际事件', () => {
    const baseline = initializeBusinessState();
    const eligible = matchResource(baseline, resource);
    expect(eligible).toHaveLength(3);
    let { state, command } = trialReady();
    const before = selectPlanFunnel(state, planId, 1);
    expect(before).toMatchObject({ eligible: 2, reached: 2, viewed: 2, accepted: 1, declined: 1, started: 0, acceptanceRate: 0.5 });
    state = run(state, command);
    expect(selectPlanFunnel(state, planId, 1)).toMatchObject({ eligible: 2, reached: 2, viewed: 2, accepted: 1, declined: 1, started: 1, acceptanceRate: 0.5 });
    expect(state.plans[0].responses[C]).toBeUndefined();
    expect(state.plans[0].responses[B]).toMatchObject({ status: 'declined', reason: '本周暂不引入新品' });
    expect(state.stores[B].orders.some(order => order.lines.some(line => line.skuId === 'SKU-006'))).toBe(false);
    expect(state.stores[B].issues.some(issue => issue.skuId === 'SKU-006' && issue.type === 'category_opportunity' && issue.status !== 'resolved')).toBe(true);
    expect(state.stores[A].ledger['SKU-006']?.total.quantity).toBe(15);
    expect(state.stores[A].sales.filter(sale => sale.skuId === 'SKU-006')).toEqual([]);
  });

  it('不开始试卖便不触发销售，合法开始后 D8 观察 12/3/80%/72/24', () => {
    let { state, command, taskId } = trialReady();
    const unstarted = run(state, { type: 'advance_clock', id: 'd8-unstarted', targetTime: d8 });
    expect(unstarted.stores[A].sales.some(sale => sale.skuId === 'SKU-006')).toBe(false);
    expect(selectTrialAssessment(unstarted, A, taskId)).toBeNull();
    state = run(state, command);
    expect(selectTrialAssessment(state, A, taskId)).toMatchObject({ status: 'observing', receivedUnits: 15, soldUnits: 0 });
    state = run(state, { type: 'advance_clock', id: 'd8-advance', targetTime: d8 });
    expect(state.stores[A].sales.filter(sale => sale.skuId === 'SKU-006').map(sale => sale.units)).toEqual([2, 1, 2, 1, 2, 2, 2]);
    expect(state.stores[B].sales.some(sale => sale.skuId === 'SKU-006')).toBe(false);
    expect(selectTrialAssessment(state, A, taskId)).toMatchObject({ status: 'evaluated', receivedUnits: 15, soldUnits: 12, remainingUnits: 3,
      sellThroughPercent: 80, revenueCents: 7200, grossProfitCents: 2400, remainingCostCents: 1200, targetPercent: 70 });
    expect(state.plans[0].responses[A]?.status).toBe('complete');
    expect(state.stores[A].memories[0]).toMatchObject({ status: 'candidate', scope: 'first_trial', value: 1 });
  });

  it('明确确认及撤回会改变 SKU-009 2→1→2，候选与他店不自动生效', () => {
    let { state, command } = trialReady();
    state = run(state, command);
    state = run(state, { type: 'advance_clock', id: 'd8', targetTime: d8 });
    state = run(state, { type: 'record_demand_signal', id: 'oolong-request', storeId: A, skuId: 'SKU-009' });
    const pending = (snapshot: BusinessState) => snapshot.stores[A].recommendations.filter(rec => rec.skuId === 'SKU-009' && rec.status === 'pending').at(-1);
    expect(pending(state)?.payload.packs).toBe(2);
    expect(pending(state)?.memoryRefs).toEqual([]);
    state = run(state, { type: 'confirm_memory', id: 'remember-one', storeId: A, memoryId: state.stores[A].memories[0].id, value: 1 });
    const active = state.stores[A].memories.find(row => row.status === 'active')!;
    expect(pending(state)?.payload.packs).toBe(1);
    expect(pending(state)?.memoryRefs).toEqual([`${active.id}@${active.version}`]);
    expect(state.stores[B].memories).toEqual([]);
    expect(state.stores[A].recommendations.filter(rec => rec.type === 'replenish').every(rec => !rec.memoryRefs.length)).toBe(true);
    state = run(state, { type: 'withdraw_memory', id: 'forget-one', storeId: A, memoryId: active.id });
    expect(pending(state)?.payload.packs).toBe(2);
    expect(pending(state)?.memoryRefs).toEqual([]);
    expect(state.stores[A].memories.find(row => row.id === active.id)?.status).toBe('withdrawn');
    expect(state.stores[A].ledger['SKU-006']?.total.quantity).toBe(3);
  });

  it('授权改变只收缩彩华漏斗，保留门店状态和原反馈', () => {
    let { state } = trialReady();
    state = run(state, { type: 'set_authorization', id: 'b-limit', storeId: B,
      authorization: { assets: true, purchasing: true, operationSummary: false, operationDetail: false } });
    expect(selectPlanFunnel(state, planId, 1)).toMatchObject({ reached: 1, viewed: 1, accepted: 1, declined: 0, acceptanceRate: 1 });
    expect(state.plans[0].responses[B]).toMatchObject({ status: 'declined', reason: '本周暂不引入新品' });
    expect(state.peerSamples).toHaveLength(20);
  });

  it('取消未收货试卖草稿保留实际采纳，收尾任务与初次登记', () => {
    let state = published();
    state = run(state, { type: 'view_plan', id: 'a-views-cancel', storeId: A, planId, revision: 1 });
    state = run(state, { type: 'respond_plan', id: 'a-accepts-cancel', storeId: A, planId, revision: 1, choice: 'accept' });
    const response = state.plans[0].responses[A]!;
    const cart = state.stores[A].carts.find(row => row.id === response.cartId)!;
    state = run(state, { type: 'cancel_cart', id: 'cancel-trial-cart', storeId: A, cartId: cart.id, version: cart.version });
    expect(state.plans[0].responses[A]).toMatchObject({ status: 'cancelled', acceptedAt: response.acceptedAt });
    expect(state.stores[A].tasks.find(row => row.id === response.taskId)?.status).toBe('cancelled');
    expect(state.stores[A].assortment.find(row => row.skuId === 'SKU-006')?.status).toBe('inactive');
    expect(matchResource(state, resource).find(match => match.storeId === A)?.status).toBe('eligible');
    expect(selectPlanFunnel(state, planId, 1)).toMatchObject({ accepted: 1, started: 0 });
    expect(state.stores[A].orders.some(order => order.cartId === cart.id)).toBe(false);
  });

  it('保留经营明细但撤销采购/资产后隐藏姓名、采购证据及金额', () => {
    let { state, command, taskId } = trialReady();
    state = run(state, command);
    state = run(state, { type: 'advance_clock', id: 'd8-redaction', targetTime: d8 });
    const assessment = selectTrialAssessment(state, A, taskId)!;
    expect(assessment.evidenceRefs).toContain('event:trial-receipt');
    state = run(state, { type: 'set_authorization', id: 'a-no-purchases', storeId: A,
      authorization: { assets: false, purchasing: false, operationSummary: true, operationDetail: true } });
    const facts = selectOperatorFacts(state, A)!;
    expect(facts.store.name).toBe(A);
    expect(operatorStoreLabel(state.stores[A].store)).toBe(A);
    expect(facts.data.orders).toEqual([]);
    expect(facts.data.tasks.find(task => task.id === taskId)?.orderId).toBeUndefined();
    expect(facts.data.evaluations.some(item => item.metric === 'trial_received_units')).toBe(false);
    expect(facts.data.evaluations.some(item => item.metric === 'trial_sold_units')).toBe(true);
    expect(facts.data.evaluations.flatMap(item => item.evidenceRefs)).not.toContain('event:trial-receipt');
    expect(operatorEvidenceRefs(state, A, assessment.evidenceRefs)).not.toContain('event:trial-receipt');
    expect(selectOperatorEvents(state, A).flatMap(event => event.entityRefs)).not.toContain('TRIAL-ORDER-A');
    const visibleEvents = selectOperatorEvents(state, A);
    expect(visibleEvents.some(event => event.type === 'sale_recorded')).toBe(true);
    expect(visibleEvents.find(event => event.type === 'plan_accepted')?.payload.response).toMatchObject({ status: 'accepted' });
    expect(visibleEvents.find(event => event.type === 'plan_accepted')?.payload.response).not.toHaveProperty('cartId');
    expect(visibleEvents.find(event => event.type === 'trial_started')?.payload).not.toHaveProperty('units');
  });

});
