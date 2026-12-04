import type { BusinessState } from './businessState';
import type { LearningCommand } from './events';
import type { Evaluation, Memory, StoreLedger, Task } from './types';

export function trialEvaluation(ledger: StoreLedger, task: Task, now: number): Evaluation {
  const saved = ledger.evaluations.find(row => row.taskId === task.taskId);
  if (saved) return saved;
  const start = typeof task.payload.startedAt === 'number' ? task.payload.startedAt : null;
  const line = ledger.orders.find(row => row.orderId === task.payload.orderId)?.lines.find(row => row.skuId === task.payload.skuId);
  const receipts = ledger.receipts.filter(row => row.orderId === task.payload.orderId && row.receivedAt <= (start ?? now));
  const received = receipts.flatMap(row => row.lines).filter(row => row.skuId === task.payload.skuId).reduce((sum, row) => sum + row.units, 0);
  const sales = ledger.sales.filter(row => row.source === 'simulation' && row.trialTaskId === task.taskId);
  const sold = sales.reduce((sum, row) => sum + row.units, 0);
  const revenueCents = sales.reduce((sum, row) => sum + row.revenueCents, 0);
  const unitCostCents = line ? line.packPriceCents / line.packSize : 0;
  const valid = start !== null && !!line && received > 0 && sold <= received;
  const sellThrough = valid ? sold / received : null;
  const ready = task.status === 'completed' && now >= task.dueAt;
  return { evaluationId: `evaluation-${task.taskId}`, storeId: task.storeId, taskId: task.taskId,
    planId: typeof task.payload.planId === 'string' ? task.payload.planId : undefined, metricDefinition: '试卖售罄率＝已登记销量／对应订单实收，毛利按试卖采购成本计算',
    observationWindow: { startsAt: start ?? task.createdAt, endsAt: task.dueAt }, actual: sellThrough,
    status: ready ? valid ? 'ready' : 'insufficient' : start !== null ? 'observing' : 'insufficient',
    evidenceRefs: [task.taskId, ...receipts.map(row => row.receiptId), ...sales.map(row => row.eventId)],
    trial: valid ? { received, sold, remaining: received - sold, revenueCents, grossProfitCents: revenueCents - Math.round(sold * unitCostCents),
      remainingCostCents: Math.round((received - sold) * unitCostCents), sellThrough } : undefined };
}

export function changeLearning(ledger: StoreLedger, state: BusinessState, command: LearningCommand, eventId: string):
  { reason: string } | { ledger: StoreLedger; entityRefs: string[] } {
  const now = state.clock.now;
  const apply = (changes: Partial<StoreLedger>, ...entityRefs: string[]) => ({
    ledger: { ...ledger, ...changes, ledgerVersion: ledger.ledgerVersion + 1 }, entityRefs,
  });
  if (command.type === 'set-authorization') {
    const authorization = [...new Set(command.scopes)];
    if (authorization.length === ledger.store.authorization.length && authorization.every(value => ledger.store.authorization.includes(value))) {
      return { reason: '授权范围没有变化。' };
    }
    return apply({ store: { ...ledger.store, authorization } });
  }
  if (command.type === 'record-trial-demand') {
    const product = state.products.find(row => row.skuId === command.skuId);
    if (!product || !state.resources.some(row => row.initialPacks && row.skuIds.includes(product.skuId)) ||
      !Number.isSafeInteger(command.capacity) || command.capacity < 0 || !Number.isSafeInteger(command.budgetCents) || command.budgetCents < 0) {
      return { reason: '请选择试卖商品，确认该商品的独立货架空间及试卖预算。' };
    }
    if (ledger.demandSignals.some(row => row.skuId === product.skuId && row.confirmed)) return { reason: '该商品已有已确认的顾客需求。' };
    const signalId = 'demand-' + eventId;
    return apply({ demandSignals: [...ledger.demandSignals, { signalId, storeId: command.storeId, skuId: product.skuId,
      categoryId: product.categoryId, observedAt: now, confirmed: true }], store: { ...ledger.store, constraints: { ...ledger.store.constraints,
      trialCapacityBySku: { ...ledger.store.constraints.trialCapacityBySku, [product.skuId]: command.capacity },
      trialBudgetCentsBySku: { ...ledger.store.constraints.trialBudgetCentsBySku, [product.skuId]: command.budgetCents } } } }, signalId);
  }
  if (command.type === 'review-trial') {
    const task = ledger.tasks.find(row => row.taskId === command.taskId && row.type === 'trial');
    if (!task) return { reason: '请选择本店的试卖任务。' };
    const evaluation = trialEvaluation(ledger, task, now);
    if (evaluation.status !== 'ready') return { reason: '试卖数据尚未满足复盘条件，或该任务已复盘。' };
    const plan = state.plans.find(row => row.planId === task.payload.planId && row.revision === task.payload.planRevision);
    const resource = state.resources.find(row => row.resourceId === plan?.resourceId);
    return apply({ evaluations: [...ledger.evaluations, { ...evaluation, status: 'evaluated', expected: resource?.sellThroughTarget,
      evidenceRefs: [...evaluation.evidenceRefs, eventId] }] }, task.taskId, evaluation.evaluationId);
  }
  const maxPacks = command.maxPacks;
  if ((command.type === 'propose-trial-memory' || command.action === 'correct') &&
    (maxPacks === undefined || !Number.isSafeInteger(maxPacks) || maxPacks < 0 || maxPacks > 9999)) {
    return { reason: '请填写首次新品试卖的整数箱数上限。' };
  }
  if (command.type === 'propose-trial-memory') {
    if (command.evaluationId && !ledger.evaluations.some(row => row.evaluationId === command.evaluationId)) return { reason: '找不到该门店复盘。' };
    const memory: Memory = { memoryId: 'memory-' + eventId, storeId: command.storeId, scope: 'first_trial', key: 'max_packs',
      value: maxPacks!, sourceRefs: [eventId, ...(command.evaluationId ? [command.evaluationId] : [])], status: 'candidate', priority: 1, version: 1 };
    return apply({ memories: [...ledger.memories, memory] }, memory.memoryId);
  }
  const current = [...ledger.memories].reverse().find(row => row.memoryId === command.memoryId);
  if (!current || current.version !== command.version || (command.action === 'confirm' ? current.status !== 'candidate' :
    command.action === 'correct' ? current.status !== 'active' : !['active', 'candidate'].includes(current.status))) return { reason: '该记忆版本不可执行此操作。' };
  const status = command.action === 'withdraw' ? 'withdrawn' : 'active';
  const memory: Memory = { ...current, value: command.action === 'correct' ? maxPacks! : current.value, status, version: current.version + 1,
    sourceRefs: [...current.sourceRefs, eventId], confirmedAt: status === 'active' ? now : current.confirmedAt };
  const history = ledger.memories.map(row => row === current || (status === 'active' && row.status === 'active' && row.key === current.key && row.scope === current.scope)
    ? { ...row, status: 'corrected' as const } : row);
  return apply({ memories: [...history, memory] }, memory.memoryId);
}
