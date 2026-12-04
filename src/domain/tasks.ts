import { businessDate } from './time';
import { usableFact } from './storeLedger';
import type { BusinessState, InventoryBatch, InventoryFact, InventoryLedger, LocationId, PurchaseCart, Recommendation, StoreData, StoreId, Task } from './types';

export type TaskCommand = { id: string; storeId: StoreId; taskId: string } & (
  | { type: 'complete_shelf_transfer'; units?: number }
  | { type: 'complete_task'; note?: string }
  | { type: 'start_task' }
);

type TaskResult = { data: StoreData; eventType: string; payload: Record<string, unknown>; refs: string[] } | { error: string };

export function createRecommendationTask(rec: Recommendation, at: string): Task {
  return {
    id: `TASK-${rec.id}`, storeId: rec.storeId, type: rec.type,
    recommendationIds: [rec.id], issueIds: rec.issueIds, owner: 'owner', status: 'pending',
    skuId: rec.skuId, units: rec.payload.units,
    locationId: rec.payload.locationId, fromLocationId: rec.payload.fromLocationId,
    createdAt: at, dueAt: rec.validUntil, dependencies: [], resultRefs: [],
  };
}

export function reconcileCartTasks(data: StoreData, cart: PurchaseCart, now: string): Task[] {
  const selected = data.recommendations.filter(rec => cart.recommendationIds.includes(rec.id));
  const replacements = new Map(cart.lines.map(line => {
    const source = selected.filter(rec => rec.skuId === line.skuId);
    const principal = source.find(rec => rec.type === 'seasonal') ?? source[0];
    const id = `TASK-${cart.id}-${line.skuId}`;
    const prior = data.tasks.find(task => task.id === id);
    const task: Task = {
      ...prior, id, storeId: cart.storeId, skuId: line.skuId, cartId: cart.id, units: line.units,
      type: principal.type, owner: 'owner', planId: principal.planId,
      status: cart.status === 'confirmed' && principal.type !== 'trial' ? 'active' : prior?.status ?? 'pending',
      recommendationIds: source.map(rec => rec.id), issueIds: [...new Set(source.flatMap(rec => rec.issueIds))],
      createdAt: prior?.createdAt ?? now, dueAt: principal.validUntil, dependencies: prior?.dependencies ?? [], resultRefs: prior?.resultRefs ?? [],
    };
    return [id, task];
  }));
  const list = data.tasks.map(task => {
    const update = replacements.get(task.id);
    if (update) {
      replacements.delete(task.id);
      return update;
    }
    return task.cartId === cart.id && task.type !== 'receiving' && ['pending', 'active', 'waiting'].includes(task.status)
      ? { ...task, status: 'cancelled' as const } : task;
  });
  return [...list, ...replacements.values()];
}

function updateTask(data: StoreData, replacement: Task): StoreData {
  return { ...data, tasks: data.tasks.map(task => task.id === replacement.id ? replacement : task) };
}

function transferBatches(
  ledger: InventoryLedger, from: LocationId, to: LocationId, units: number, eventId: string, today: string,
): InventoryBatch[] {
  const candidates = ledger.batches.filter(batch => batch.locationId === from && batch.status === 'sellable' && batch.expiresOn >= today)
    .sort((left, right) => left.expiresOn.localeCompare(right.expiresOn));
  let left = units;
  const moved = new Map<string, number>();
  for (const batch of candidates) {
    if (!left) break;
    const amount = Math.min(left, batch.quantity);
    moved.set(batch.id, amount);
    left -= amount;
  }
  return ledger.batches.flatMap(batch => {
    const amount = moved.get(batch.id);
    if (!amount) return [batch];
    const transferred: InventoryBatch = { ...batch, id: `${batch.id}:${eventId}`, locationId: to, source: 'transfer', quantity: amount };
    return batch.quantity === amount ? [transferred] : [{ ...batch, quantity: batch.quantity - amount }, transferred];
  });
}

function executeTransfer(state: BusinessState, data: StoreData, task: Task, command: Extract<TaskCommand, { type: 'complete_shelf_transfer' }>): TaskResult {
  if (task.type !== 'shelf_transfer' || !task.skuId || !task.locationId || !task.fromLocationId || task.locationId === task.fromLocationId) {
    return { error: '该任务不是有效的店内补架。' };
  }
  const ledger = data.ledger[task.skuId];
  const from = ledger?.positions[task.fromLocationId];
  const to = ledger?.positions[task.locationId];
  if (!ledger || !usableFact(from) || from.quality !== 'verified' || !usableFact(to) || to.quality !== 'verified') {
    return { error: '两个位置需有最新的核验数量，才能确认补架。' };
  }
  const units = command.units ?? task.units ?? 0;
  const today = businessDate(state.clock.now);
  const unavailable = ledger.batches.filter(batch => batch.locationId === task.fromLocationId &&
    (batch.status !== 'sellable' || batch.expiresOn < today)).reduce((sum, batch) => sum + batch.quantity, 0);
  if (!Number.isSafeInteger(units) || units <= 0 || units > from.quantity - unavailable || !Number.isSafeInteger(to.quantity + units)) {
    return { error: '补架数量须为正整数，且不能超过来源位置的可售数量。' };
  }
  const now = state.clock.now;
  const eventId = `event:${command.id}`;
  const version = data.ledgerVersion + 1;
  const fact = (quantity: number): InventoryFact => ({
    quantity, source: 'transfer', quality: 'verified', observedAt: now, updatedAt: now, eventId, version,
  });
  const nextLedger = { ...ledger, positions: { ...ledger.positions,
    [task.fromLocationId]: fact(from.quantity - units), [task.locationId]: fact(to.quantity + units),
  }, batches: transferBatches(ledger, task.fromLocationId, task.locationId, units, eventId, today) };
  const next = updateTask({ ...data, ledgerVersion: version, ledger: { ...data.ledger, [task.skuId]: nextLedger },
    issues: data.issues.map(issue => task.issueIds.includes(issue.id) && issue.status !== 'resolved' && issue.status !== 'dismissed'
      ? { ...issue, status: 'review', updatedAt: now } : issue),
  }, { ...task, status: 'complete', completedAt: now, resultRefs: [...task.resultRefs, eventId] });
  return { data: next, eventType: 'shelf_transfer_completed', refs: [task.id, task.skuId], payload: {
    taskId: task.id, skuId: task.skuId, fromLocationId: task.fromLocationId, toLocationId: task.locationId,
    units, fromAfter: from.quantity - units, toAfter: to.quantity + units, total: ledger.total.quantity,
  } };
}

export function applyTaskCommand(state: BusinessState, command: TaskCommand): TaskResult {
  const data = state.stores[command.storeId];
  const task = data?.tasks.find(item => item.id === command.taskId);
  if (!task || !data) return { error: '本门店没有此任务。' };
  if (command.type === 'start_task') {
    if (task.status !== 'pending') return { error: '该任务当前不能启动。' };
    if (task.type === 'campaign') {
      const plan = state.plans.find(row => row.id === task.planId);
      const response = plan?.responses[command.storeId];
      const today = businessDate(state.clock.now);
      if (!plan || response?.status !== 'accepted' || !['published', 'active', 'withdrawn'].includes(plan.status) ||
        today < plan.startsOn || today > plan.endsOn) return { error: '请在已采纳活动的有效日期内开始。' };
    }
    if (task.type === 'trial' || task.type === 'receiving') return { error: '请进入此任务对应的专项流程。' };
    return { data: updateTask(data, { ...task, status: 'active' }), eventType: 'task_started', refs: [task.id], payload: { taskId: task.id } };
  }
  if (!['pending', 'active', 'waiting'].includes(task.status)) return { error: '该任务已经结束，无法重复确认。' };
  if (command.type === 'complete_shelf_transfer') return executeTransfer(state, data, task, command);
  if (task.cartId || task.type === 'receiving' || task.type === 'shelf_transfer' || task.type === 'verify' || task.type === 'trial') {
    return { error: '请先完成该任务对应的采购、收货、核验、补架或活动操作。' };
  }
  if (task.type === 'campaign' && task.status !== 'active') return { error: '请先开始活动任务。' };
  if (task.type === 'follow_up' && Date.parse(state.clock.now) < Date.parse(task.dueAt)) {
    return { error: '复核日期尚未到达，可先查看当前事实。' };
  }
  const eventId = `event:${command.id}`;
  return { data: updateTask(data, { ...task, status: 'complete', completedAt: state.clock.now, resultRefs: [...task.resultRefs, eventId] }),
    eventType: 'task_completed', refs: [task.id], payload: { taskId: task.id, note: command.note?.trim() } };
}

export function completeVerifiedTasks(data: StoreData, skuIds: Set<string>, eventId: string, confirmedAt: string): StoreData {
  const tasks = data.tasks.map(task => task.type === 'verify' && task.skuId && skuIds.has(task.skuId) &&
    ['pending', 'active', 'waiting'].includes(task.status) && data.ledger[task.skuId]?.total.quality === 'verified'
    ? { ...task, status: 'complete' as const, completedAt: confirmedAt, resultRefs: [...task.resultRefs, eventId] }
    : task);
  return { ...data, tasks };
}

export function syncCampaignTask(state: BusinessState, storeId: StoreId, taskId: string): BusinessState {
  const data = state.stores[storeId];
  const task = data.tasks.find(row => row.id === taskId);
  if (task?.type !== 'campaign' || !task.planId || (task.status !== 'active' && task.status !== 'complete')) return state;
  const at = state.clock.now;
  const plans = state.plans.map(plan => {
    const response = plan.responses[storeId];
    if (plan.id !== task.planId || !response || response.taskId !== taskId) return plan;
    const responses = { ...plan.responses, [storeId]: { ...response,
      status: task.status === 'active' ? 'active' as const : 'complete' as const,
      ...(task.status === 'active' ? { startedAt: at } : { completedAt: at }),
    } };
    const finished = plan.targetStoreIds.every(id => id === storeId ? task.status === 'complete' :
      ['complete', 'declined', 'cancelled'].includes(plan.responses[id]?.status ?? 'unseen'));
    return { ...plan, status: plan.status === 'withdrawn' ? plan.status : finished ? 'complete' as const : 'active' as const, responses };
  });
  if (task.status === 'active') return { ...state, plans };
  return { ...state, plans, stores: { ...state.stores, [storeId]: { ...data, evaluations: [...data.evaluations, {
    id: `EVAL-${task.id}-CAMPAIGN`, storeId, taskId: task.id, planId: task.planId, metric: 'campaign_effect',
    from: task.createdAt, to: at, actual: null, status: 'insufficient', evidenceRefs: task.resultRefs,
  }] } } };
}
