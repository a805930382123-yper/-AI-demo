import type { BusinessState } from './businessState';
import { simulationDay } from './dates.ts';
import type { LearningCommand } from './events';
import { dateAfter } from './purchasePlanning.ts';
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

export function promotionEvaluation(ledger: StoreLedger, task: Task, now: number): Evaluation {
  const saved = ledger.evaluations.find(row => row.taskId === task.taskId);
  if (saved) return saved;
  const { skuId, startedAt, completedAt, startingUnits, baselineUnits, endingUnits: snapshot } = task.payload;
  const start = typeof startedAt === 'number' ? startedAt : null;
  const completed = task.status === 'completed' && typeof completedAt === 'number';
  const end = completed ? completedAt : now;
  const during = (time: number) => start !== null && time >= start && time <= end;
  const stock = ledger.inventory.find(row => row.skuId === skuId)?.total;
  const endingUnits = completed ? snapshot : stock?.quality === 'effective' || stock?.quality === 'estimated' ? stock.quantity : null;
  const sales = ledger.sales.filter(row => row.promotionTaskId === task.taskId);
  const startDay = start === null ? undefined : simulationDay(start);
  const baselineStart = startDay && dateAfter(startDay, -7);
  const baseline = startDay && baselineStart ? ledger.sales.filter(row => row.skuId === skuId && row.date >= baselineStart && row.date < startDay) : [];
  const receipts = ledger.receipts.filter(row => during(row.receivedAt) && row.lines.some(line => line.skuId === skuId));
  const orders = ledger.orders.filter(row => row.status !== 'cancelled' && during(row.confirmedAt) && row.lines.some(line => line.skuId === skuId));
  const receivedUnits = receipts.reduce((total, row) => total + row.lines.filter(line => line.skuId === skuId).reduce((sum, line) => sum + line.units, 0), 0);
  const addedPurchaseCents = orders.flatMap(row => row.lines).filter(line => line.skuId === skuId)
    .reduce((total, line) => total + Math.round((line.units - line.cancelledUnits) * line.packPriceCents / line.packSize), 0);
  const sold = sales.reduce((sum, row) => sum + row.units, 0);
  const revenueCents = sales.reduce((sum, row) => sum + row.revenueCents, 0);
  const costCents = sales.reduce((sum, row) => sum + (row.costCents ?? 0), 0);
  const promotion = start !== null && typeof baselineUnits === 'number' && typeof startingUnits === 'number' && typeof endingUnits === 'number' &&
    sold > 0 && sales.every(row => row.costCents !== undefined) ? {
      baselineUnits, sold, unitChange: sold - baselineUnits, growthRate: baselineUnits > 0 ? (sold - baselineUnits) / baselineUnits : null,
      startingUnits, endingUnits, inventoryChange: endingUnits - startingUnits,
      inventoryDecreaseRate: startingUnits > 0 ? (startingUnits - endingUnits) / startingUnits : null,
      receivedUnits, stockAdjustmentUnits: endingUnits - startingUnits + sold - receivedUnits,
      revenueCents, costCents, grossProfitCents: revenueCents - costCents, addedPurchaseCents,
    } : undefined;
  const status = start === null ? 'insufficient' : !completed || now < task.dueAt ? 'observing' :
    completedAt >= task.dueAt && promotion ? 'ready' : 'insufficient';
  return { evaluationId: `evaluation-${task.taskId}`, storeId: task.storeId, taskId: task.taskId,
    planId: typeof task.payload.planId === 'string' ? task.payload.planId : undefined,
    metricDefinition: '促销效果按开始前 7 个自然日的销量、活动期间实际成交和已售商品成本计算',
    observationWindow: { startsAt: start ?? task.createdAt, endsAt: completed ? completedAt : task.dueAt }, actual: promotion?.growthRate ?? null, status,
    evidenceRefs: [task.taskId, ...task.resultRefs, ...baseline.map(row => row.eventId), ...sales.map(row => row.eventId),
      ...receipts.map(row => row.receiptId), ...orders.map(row => row.orderId)],
    promotion };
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
  if (command.type === 'review-trial' || command.type === 'review-promotion') {
    const trial = command.type === 'review-trial';
    const label = trial ? '试卖' : '促销';
    const task = ledger.tasks.find(row => row.taskId === command.taskId && row.type === (trial ? 'trial' : 'promotion'));
    if (!task) return { reason: `请选择本店的${label}任务。` };
    const evaluation = (trial ? trialEvaluation : promotionEvaluation)(ledger, task, now);
    if (evaluation.status !== 'ready') return { reason: `${label}数据尚未满足复盘条件，或该任务已复盘。` };
    const plan = state.plans.find(row => row.planId === task.payload.planId && row.revision === task.payload.planRevision);
    const resource = state.resources.find(row => row.resourceId === plan?.resourceId);
    return apply({ evaluations: [...ledger.evaluations, { ...evaluation, status: 'evaluated', ...(trial && { expected: resource?.sellThroughTarget }),
      evidenceRefs: [...evaluation.evidenceRefs, eventId] }] }, task.taskId, evaluation.evaluationId);
  }
  const maxPacks = command.maxPacks;
  if ((command.type === 'propose-trial-memory' || command.action === 'correct') &&
    (maxPacks === undefined || !Number.isSafeInteger(maxPacks) || maxPacks < 0 || maxPacks > 9999)) {
    return { reason: '请填写首次新品试卖的整数箱数上限。' };
  }
  if (command.type === 'propose-trial-memory') {
    if (command.evaluationId && !ledger.evaluations.some(row => row.evaluationId === command.evaluationId && row.trial)) return { reason: '找不到该门店试卖复盘。' };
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
