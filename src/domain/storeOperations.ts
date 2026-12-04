import { usableFact } from './storeLedger';
import { businessDate } from './time';
import type { BusinessState, InventoryFact, SkuId, StoreData, StoreId } from './types';

export type StoreOperation = { id: string; storeId: StoreId } & (
  | { type: 'record_operator_followup'; note: string }
  | { type: 'isolate_expired_batch' | 'remove_expired_batch'; skuId: SkuId; batchId: string }
  | { type: 'set_operating_constraints'; coverageDays?: number; trialBudgetCents?: number | null; trialCapacity?: number | null }
);

type Outcome = { data: StoreData; eventType: string; refs: string[]; payload: Record<string, unknown> } | { error: string };
const nonNegative = (value: number | null | undefined) => value == null || Number.isSafeInteger(value) && value >= 0;

export function applyStoreOperation(state: BusinessState, command: StoreOperation): Outcome {
  const data = state.stores[command.storeId];
  if (!data) return { error: '此门店不可用。' };
  if (command.type === 'record_operator_followup') {
    const note = command.note.trim();
    if (!data.store.authorization.assets || !note || note.length > 300) return { error: '请在资产授权范围填写 1 到 300 字的跟进记录。' };
    const item = { id: `FOLLOWUP-${command.id}`, note, at: state.clock.now };
    return { data: { ...data, operatorFollowUps: [...(data.operatorFollowUps ?? []), item] },
      eventType: 'operator_followup_recorded', refs: [command.storeId, item.id], payload: { note, followUpId: item.id } };
  }
  if (command.type === 'set_operating_constraints') {
    const { coverageDays, trialBudgetCents, trialCapacity } = command;
    if (coverageDays !== undefined && (!Number.isInteger(coverageDays) || coverageDays < 1 || coverageDays > 30) ||
      !nonNegative(trialBudgetCents) || !nonNegative(trialCapacity)) return { error: '请填写有效的覆盖天数、预算和货架容量。' };
    const constraints = { ...data.store.constraints, ...(coverageDays !== undefined && { coverageDays }),
      ...(trialBudgetCents !== undefined && { trialBudgetCents }), ...(trialCapacity !== undefined && { trialCapacity }) };
    return { data: { ...data, store: { ...data.store, constraints } }, eventType: 'operating_constraints_set',
      refs: [command.storeId], payload: { coverageDays, trialBudgetCents, trialCapacity } };
  }
  const { skuId, batchId } = command;
  const ledger = data.ledger[skuId];
  const batch = ledger?.batches.find(item => item.id === batchId);
  const at = state.clock.now;
  if (!ledger || !batch || batch.quantity <= 0 || batch.expiresOn >= businessDate(at) && batch.status !== 'expired') {
    return { error: '该批次不存在、已处理或没有过期。' };
  }
  const isolate = command.type === 'isolate_expired_batch';
  if (isolate ? batch.status === 'isolated' : batch.status !== 'isolated') {
    return { error: isolate ? '该批次已经隔离。' : '请先确认隔离，再登记实际损耗。' };
  }
  const version = data.ledgerVersion + 1;
  const eventId = `event:${command.id}`;
  const update = (fact: InventoryFact): InventoryFact => {
    if (!usableFact(fact)) return fact;
    return fact.quantity >= batch.quantity ? { ...fact, quantity: fact.quantity - batch.quantity,
      source: 'owner', observedAt: at, updatedAt: at, eventId, version } : { ...fact, quality: 'needs_check', updatedAt: at, eventId, version };
  };
  if (!isolate && usableFact(ledger.total) && ledger.total.quantity < batch.quantity) {
    return { error: '损耗件数超过有效库存，请先复核商品和批次。' };
  }
  const positions = { ...ledger.positions };
  const location = batch.locationId && positions[batch.locationId];
  if (!isolate && batch.locationId && location) positions[batch.locationId] = update(location);
  const batches = ledger.batches.map(item => item.id === batchId ?
    { ...item, status: 'isolated' as const, quantity: isolate ? item.quantity : 0 } : item);
  const next = { ...ledger, batches, positions, total: isolate ? ledger.total : update(ledger.total),
    positionsComplete: ledger.positionsComplete && (isolate || !!batch.locationId && usableFact(positions[batch.locationId])),
  };
  const hasExpired = batches.some(item => item.quantity > 0 && item.status !== 'isolated' && item.expiresOn < businessDate(at));
  const tasks = isolate && !hasExpired ? data.tasks.map(task => task.type === 'expiry' && task.skuId === skuId &&
    ['pending', 'active'].includes(task.status) ? { ...task, status: 'complete' as const, completedAt: at, resultRefs: [...task.resultRefs, eventId] } : task) : data.tasks;
  return { data: { ...data, ledgerVersion: version, ledger: { ...data.ledger, [skuId]: next }, tasks },
    eventType: isolate ? 'expired_batch_isolated' : 'expired_batch_removed', refs: [skuId, batchId],
    payload: { skuId, batchId, units: batch.quantity, effectiveQuantity: next.total.quantity } };
}
