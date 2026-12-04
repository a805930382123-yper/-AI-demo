import { applyDecisionCommand } from './decisions';
import { calculateTrialQuote } from './recommendations';
import { addDays, businessDate } from './time';
import { currentSellable } from './storeLedger';
import type { BusinessState, Evaluation, Memory, PlatformPlan, Recommendation, ScheduledEvent, SkuId, Store, StoreId, Task } from './types';

const trialResource = 'RES-003';
const sampleUnits = [2, 1, 2, 1, 2, 2, 2];

export type LearningCommand =
  | { type: 'start_trial'; id: string; storeId: StoreId; taskId: string }
  | { type: 'confirm_memory' | 'correct_memory'; id: string; storeId: StoreId; memoryId: string; value: number }
  | { type: 'withdraw_memory'; id: string; storeId: StoreId; memoryId: string }
  | { type: 'record_demand_signal'; id: string; storeId: StoreId; skuId: SkuId }
  | { type: 'set_authorization'; id: string; storeId: StoreId; authorization: Store['authorization'] };

type LearningResult = { state: BusinessState; eventType: string; payload: Record<string, unknown>; refs: string[] } | { error: string };

export function acceptPlatformTrial(state: BusinessState, storeId: StoreId, plan: PlatformPlan, commandId: string):
  { state: BusinessState; cartId: string; taskId: string } | { error: string } {
  const data = state.stores[storeId];
  const resource = state.resources.find(item => item.id === plan.resourceId);
  const skuId = plan.terms?.skuId ?? resource?.skuIds[0];
  if (!data || !resource || resource.type !== 'trial' || !skuId || !resource.skuIds.includes(skuId)) {
    return { error: '该计划暂无可登记的单品试卖采购。' };
  }
  const product = state.products[skuId];
  const shopSuggestion = data.recommendations.filter(rec => rec.type === 'trial' && rec.skuId === skuId && rec.source !== 'platform' && rec.status !== 'superseded').at(-1);
  const quote = calculateTrialQuote(state, storeId, skuId, plan.terms?.boxPriceCents);
  const packs = Math.min(resource.firstTrialPacks ?? 1, quote?.packs ?? 0);
  if (packs < 1) return { error: '当前门店的试卖数量、预算或空间待核实。' };
  const at = state.clock.now;
  const pricePerPackCents = quote?.costPerPackCents ?? product.costPerPackCents;
  const rec: Recommendation = {
    id: `REC-PLAN-${plan.id}-${plan.revision}-${storeId}`, storeId, issueIds: shopSuggestion?.issueIds ?? [],
    skuId, type: 'trial', source: 'platform', planId: plan.id,
    payload: { packs, units: packs * product.packSize, amountCents: packs * pricePerPackCents, pricePerPackCents,
      resourceId: resource.id, window: { from: plan.startsOn, to: plan.endsOn, source: 'trial', skuId } },
    rationale: [`彩华运营推广 · ${plan.name}`, ...resource.conditions ?? [], `方案期限 ${plan.startsOn} 至 ${plan.endsOn}。`],
    dataVersion: data.ledgerVersion, ruleVersion: 'platform-trial-v1', memoryRefs: quote?.memoryRefs ?? [],
    status: 'pending', revision: plan.revision, validUntil: addDays(`${plan.endsOn}T00:00:00+08:00`, 1),
  };
  const proposed = { ...state, stores: { ...state.stores, [storeId]: { ...data, recommendations: [...data.recommendations, rec] } } };
  if (Date.parse(at) >= Date.parse(rec.validUntil)) return { error: '该试卖计划已过期。' };
  const decision = applyDecisionCommand(proposed, { type: 'accept_recommendation', id: commandId, storeId, recommendationId: rec.id, revision: rec.revision });
  if ('error' in decision) return decision;
  const { cartId, taskId } = decision.payload;
  if (typeof cartId !== 'string' || typeof taskId !== 'string') return { error: '无法链接已采纳计划的采购及试卖任务。' };
  return { state: { ...state, stores: { ...state.stores, [storeId]: decision.data } }, cartId, taskId };
}

function startTrial(state: BusinessState, command: Extract<LearningCommand, { type: 'start_trial' }>): LearningResult {
  const data = state.stores[command.storeId];
  const task = data.tasks.find(row => row.id === command.taskId && row.type === 'trial');
  if (!task?.skuId || !task.orderId || task.startedAt || task.status !== 'pending' && task.status !== 'active') {
    return { error: '请从尚未开始且已下单的试卖任务进入。' };
  }
  const order = data.orders.find(row => row.id === task.orderId);
  const line = order?.lines.find(row => row.skuId === task.skuId);
  const plan = state.plans.find(row => row.id === task.planId);
  const response = plan?.responses[command.storeId];
  if (!line || !line.receivedUnits || line.receivedUnits !== line.units - line.cancelledUnits ||
    currentSellable(data.ledger[task.skuId], businessDate(state.clock.now)) === null) {
    return { error: '请先确认该试卖商品已实际到齐。' };
  }
  if (plan && (response?.status !== 'accepted' || !['published', 'active', 'withdrawn'].includes(plan.status) ||
    businessDate(state.clock.now) < plan.startsOn || businessDate(state.clock.now) > plan.endsOn)) {
    return { error: '试卖须在已采纳的计划日期内开始。' };
  }
  const rec = data.recommendations.find(row => task.recommendationIds.includes(row.id) && row.type === 'trial');
  const resourceId = plan?.resourceId ?? rec?.payload.resourceId;
  const resource = state.resources.find(item => item.id === resourceId);
  const days = resource?.trialDays ?? 7;
  const at = state.clock.now;
  if (plan && businessDate(addDays(at, days - 1)) > plan.endsOn) return { error: '计划剩余天数不足以完成完整试卖。' };
  const active: Task = { ...task, status: 'active', startedAt: at, dueAt: addDays(at, days), resultRefs: [...task.resultRefs, `event:${command.id}`] };
  const dayZero = businessDate(at);
  const trialEventDay = Date.parse(`${dayZero}T18:00:00+08:00`) >= Date.parse(at) ? dayZero : businessDate(addDays(at, 1));
  const saleEvents = resourceId === trialResource ? sampleUnits.map((units, day): ScheduledEvent => ({
    id: `TRIAL-${task.id}-D${day + 1}`, type: 'sale', storeId: command.storeId,
    dueAt: addDays(`${trialEventDay}T18:00:00+08:00`, day), condition: { taskId: task.id, taskStatus: 'active', orderId: order!.id },
    payload: { skuId: task.skuId, units },
  })) : [];
  const review: ScheduledEvent = {
    id: `TRIAL-${task.id}-REVIEW`, type: 'trial_review', storeId: command.storeId, dueAt: addDays(at, days),
    condition: { taskId: task.id, taskStatus: 'active', orderId: order!.id }, payload: { taskId: task.id },
  };
  if (saleEvents.some(sale => Date.parse(sale.dueAt) >= Date.parse(review.dueAt))) {
    review.dueAt = addDays(`${trialEventDay}T09:00:00+08:00`, days);
    active.dueAt = review.dueAt;
  }
  const nextPlans = response && plan ? state.plans.map(row => row.id === plan.id ? { ...row, status: row.status === 'withdrawn' ? row.status : 'active' as const,
    responses: { ...row.responses, [command.storeId]: { ...response, status: 'active' as const, startedAt: at } } } : row) : state.plans;
  return {
    state: { ...state, plans: nextPlans,
      stores: { ...state.stores, [command.storeId]: { ...data, tasks: data.tasks.map(row => row.id === task.id ? active : row) } },
      clock: { ...state.clock, pendingEvents: [...state.clock.pendingEvents, ...saleEvents, review] },
    }, eventType: 'trial_started', payload: { taskId: task.id, orderId: order!.id, planId: plan?.id, days, units: line.receivedUnits, reviewAt: review.dueAt },
    refs: [task.id, order!.id, ...plan ? [plan.id] : []],
  };
}

export interface TrialAssessment {
  taskId: string;
  planId?: string;
  skuId: SkuId;
  status: 'observing' | 'evaluated' | 'insufficient';
  receivedUnits: number;
  soldUnits: number;
  remainingUnits: number | null;
  sellThroughPercent: number | null;
  revenueCents: number;
  grossProfitCents: number;
  remainingCostCents: number | null;
  targetPercent: number | null;
  evidenceRefs: string[];
}

export function selectTrialAssessment(state: BusinessState, storeId: StoreId, taskId: string): TrialAssessment | null {
  const data = state.stores[storeId];
  const task = data?.tasks.find(row => row.id === taskId && row.type === 'trial');
  if (!task?.skuId || !task.startedAt) return null;
  const order = data.orders.find(row => row.id === task.orderId);
  const line = order?.lines.find(row => row.skuId === task.skuId);
  const plan = state.plans.find(row => row.id === task.planId);
  const rec = data.recommendations.find(row => task.recommendationIds.includes(row.id));
  const resource = state.resources.find(row => row.id === (plan?.resourceId ?? rec?.payload.resourceId));
  const stored = data.evaluations.filter(row => row.taskId === taskId);
  const measure = (metric: string) => stored.find(item => item.metric === metric)?.actual;
  const saleEvents = new Map(state.events.filter(event => event.storeId === storeId && event.type === 'sale_recorded')
    .map(event => [event.payload.saleId, event.occurredAt]));
  const sales = data.sales.filter(row => {
    const time = saleEvents.get(row.eventId);
    return row.skuId === task.skuId && typeof time === 'string' && Date.parse(time) >= Date.parse(task.startedAt!) && Date.parse(time) < Date.parse(task.dueAt);
  });
  const receivedUnits = measure('trial_received_units') ?? line?.receivedUnits ?? 0;
  const soldUnits = measure('trial_sold_units') ?? sales.reduce((sum, sale) => sum + sale.units, 0);
  const revenueCents = measure('trial_revenue_cents') ?? sales.reduce((sum, sale) => sum + sale.revenueCents, 0);
  const grossProfitCents = measure('trial_profit_cents') ?? sales.reduce((sum, sale) => sum + sale.revenueCents - Math.round(sale.units * sale.unitCostCents), 0);
  const rawStock = stored.length ? measure('trial_remaining_units') ?? null : data.ledger[task.skuId]?.total.quantity ?? null;
  const targetPercent = plan?.terms?.targetPercent ?? resource?.salesTargetPercent ?? null;
  return {
    taskId, planId: plan?.id, skuId: task.skuId, status: stored.length ? stored.every(item => item.status === 'evaluated') ? 'evaluated' : 'insufficient' : 'observing',
    receivedUnits, soldUnits, remainingUnits: rawStock, sellThroughPercent: receivedUnits ? soldUnits / receivedUnits * 100 : null,
    revenueCents, grossProfitCents, remainingCostCents: rawStock !== null && line ? Math.round(rawStock * line.costPerPackCents / line.packSize) : null,
    targetPercent, evidenceRefs: stored.length ? stored[0].evidenceRefs : [...(order?.receipts ?? []).map(receipt => receipt.eventId), ...sales.map(sale => sale.eventId)],
  };
}

export function reviewTrial(state: BusinessState, storeId: StoreId, taskId: string, eventId: string): LearningResult {
  const assessment = selectTrialAssessment(state, storeId, taskId);
  const data = state.stores[storeId];
  const task = data?.tasks.find(row => row.id === taskId);
  if (!assessment || !task?.startedAt || task.status !== 'active' || Date.parse(task.dueAt) > Date.parse(state.clock.now)) {
    return { error: '试卖尚未达到可复盘时点。' };
  }
  const metrics = {
    trial_received_units: assessment.receivedUnits, trial_sold_units: assessment.soldUnits,
    trial_remaining_units: assessment.remainingUnits, trial_sell_through: assessment.sellThroughPercent,
    trial_revenue_cents: assessment.revenueCents, trial_profit_cents: assessment.grossProfitCents,
    trial_remaining_cost_cents: assessment.remainingCostCents,
  };
  const observationDays = new Set(data.sales.filter(sale => assessment.evidenceRefs.includes(sale.eventId)).map(sale => sale.date));
  const observed = observationDays.size >= 7;
  const evaluations: Evaluation[] = Object.entries(metrics).map(([metric, actual]) => ({
    id: `EVAL-${taskId}-${metric}`, storeId, taskId, planId: task.planId, metric,
    from: task.startedAt!, to: task.dueAt, actual,
    status: actual === null || !observed ? 'insufficient' : 'evaluated', evidenceRefs: assessment.evidenceRefs,
    ...(metric === 'trial_sell_through' && assessment.targetPercent !== null && { expected: assessment.targetPercent }),
  }));
  const memory: Memory = {
    id: `MEM-${taskId}-FIRST-TRIAL`, storeId, key: 'max_packs', scope: 'first_trial', value: 1,
    sourceRefs: [task.id, ...evaluations.map(item => item.id)], status: 'candidate', version: 1,
  };
  const completed = { ...task, status: 'complete' as const, completedAt: state.clock.now, resultRefs: [...task.resultRefs, eventId] };
  const plans = state.plans.map(plan => {
    const response = plan.responses[storeId];
    if (!response || plan.id !== task.planId) return plan;
    const responses: PlatformPlan['responses'] = { ...plan.responses, [storeId]: { ...response, completedAt: state.clock.now, status: 'complete' as const } };
    const finished = Object.values(responses).every(row => row && (row.status === 'complete' || row.status === 'declined' || row.status === 'cancelled'));
    return { ...plan, status: finished && plan.status !== 'withdrawn' ? 'complete' as const : plan.status, responses };
  });
  return { state: { ...state, plans, stores: { ...state.stores, [storeId]: {
      ...data, tasks: data.tasks.map(row => row.id === taskId ? completed : row), evaluations: [...data.evaluations, ...evaluations],
      memories: observed && assessment.receivedUnits > 0 ? [...data.memories, memory] : data.memories,
    } } },
    eventType: 'trial_reviewed', payload: { taskId, planId: task.planId, ...metrics, observationDays: observationDays.size },
    refs: [taskId, ...evaluations.map(item => item.id), ...observed ? [memory.id] : []],
  };
}

export function applyLearningCommand(state: BusinessState, command: LearningCommand): LearningResult {
  const storeId = command.storeId;
  const data = state.stores[storeId];
  if (!data) return { error: '该样板门店不存在。' };
  if (command.type === 'start_trial') return startTrial(state, command);
  if (command.type === 'set_authorization') {
    const auth = command.authorization;
    if (!['assets', 'purchasing', 'operationSummary', 'operationDetail'].every(key => typeof auth[key as keyof typeof auth] === 'boolean')) {
      return { error: '请确认各项模拟授权。' };
    }
    return { state: { ...state, stores: { ...state.stores, [storeId]: { ...data, store: { ...data.store, authorization: { ...auth } } } } },
      eventType: 'authorization_set', payload: { authorization: auth }, refs: [storeId] };
  }
  if (command.type === 'record_demand_signal') {
    if (!state.products[command.skuId]) return { error: '该产品不存在。' };
    const signal = { id: `DEMAND-${command.id}`, subject: command.skuId, occurredAt: state.clock.now, confirmed: true };
    return { state: { ...state, stores: { ...state.stores, [storeId]: { ...data, demandSignals: [...data.demandSignals, signal] } } },
      eventType: 'demand_signal_recorded', payload: { skuId: command.skuId, signalId: signal.id }, refs: [command.skuId, signal.id] };
  }
  const memory = data.memories.find(item => item.id === command.memoryId);
  if (!memory || memory.status !== (command.type === 'confirm_memory' ? 'candidate' : 'active')) {
    return { error: '该记忆不存在或状态已更新。' };
  }
  const at = state.clock.now;
  let memories: Memory[];
  if (command.type === 'withdraw_memory') {
    memories = data.memories.map(item => item.id === memory.id ? { ...item, status: 'withdrawn', expiresAt: at } : item);
  } else {
    if (!Number.isSafeInteger(command.value) || command.value < 1 || command.value > 20) return { error: '首次试卖箱数上限须为 1 到 20 的整数。' };
    const revision = memory.version + 1;
    const updated: Memory = { ...memory, id: `${memory.id}-V${revision}`, version: revision, value: command.value, status: 'active', confirmedAt: at,
      sourceRefs: [...memory.sourceRefs, `event:${command.id}`] };
    memories = [...data.memories.map(item => (item.status === 'active' && item.key === memory.key && item.scope === memory.scope) || item.id === memory.id
      ? { ...item, status: 'corrected' as const, expiresAt: at } : item), updated];
  }
  return { state: { ...state, stores: { ...state.stores, [storeId]: { ...data, memories } } },
    eventType: command.type === 'withdraw_memory' ? 'memory_withdrawn' : command.type === 'correct_memory' ? 'memory_corrected' : 'memory_confirmed',
    payload: { memoryId: memory.id, scope: memory.scope, ...('value' in command && { value: command.value }) }, refs: [memory.id] };
}

export function cancelUnfulfilledTrial(state: BusinessState, storeId: StoreId, cartId?: string): BusinessState {
  if (!cartId) return state;
  const data = state.stores[storeId];
  const task = data.tasks.find(row => row.cartId === cartId && row.type === 'trial' && !row.startedAt);
  if (!task?.skuId || data.orders.some(order => order.cartId === cartId && order.lines.some(line => line.receivedUnits > 0))) return state;
  const plans = state.plans.map(plan => {
    const response = plan.responses[storeId];
    if (response?.taskId !== task.id || response.status !== 'accepted') return plan;
    const responses: PlatformPlan['responses'] = { ...plan.responses, [storeId]: { ...response, status: 'cancelled' } };
    const done = Object.values(responses).every(row => row && ['cancelled', 'declined', 'complete'].includes(row.status));
    return { ...plan, status: done && plan.status !== 'withdrawn' ? 'complete' as const : plan.status, responses };
  });
  const stock = data.ledger[task.skuId];
  const assortment = stock?.total.quantity === 0 ? data.assortment.map(row => row.skuId === task.skuId && row.status === 'trial'
    ? { ...row, status: 'inactive' as const, updatedAt: state.clock.now } : row) : data.assortment;
  const tasks = data.tasks.map(row => row.id === task.id ? { ...row, status: 'cancelled' as const } : row);
  return { ...state, plans, stores: { ...state.stores, [storeId]: { ...data, assortment, tasks } } };
}
