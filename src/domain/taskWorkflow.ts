import { dayMs } from './dates.ts';
import type { InventorySession, StoreLedger, Task } from './types';

export function startInventoryTask(ledger: StoreLedger, session: InventorySession, eventId: string, now: number): StoreLedger {
  if (session.scope !== 'focus' || session.targetIds.length !== 1) return ledger;
  const skuId = session.targetIds[0];
  const current = ledger.tasks.find(row => row.type === 'verification' && row.payload.skuId === skuId &&
    (row.status === 'pending' || row.status === 'working'));
  if (current) return { ...ledger, tasks: ledger.tasks.map(row => row === current ?
    { ...row, status: 'working', payload: { ...row.payload, sessionId: session.sessionId } } : row) };
  const rec = ledger.recommendations.find(row => row.type === 'verify' && row.status === 'pending' && row.skuId === skuId);
  if (!rec) return ledger;
  const task: Task = {
    taskId: 'verify-' + eventId, storeId: ledger.store.storeId, type: 'verification', status: 'working', ownerRole: 'owner',
    evidenceRefs: rec.evidenceRefs, linkedIssueIds: rec.linkedIssueIds, linkedRecommendationIds: [rec.recommendationId],
    payload: { skuId: rec.skuId, sessionId: session.sessionId }, dependencies: [], createdAt: now, dueAt: now + dayMs, resultRefs: [],
  };
  return { ...ledger, tasks: [...ledger.tasks, task],
    recommendations: ledger.recommendations.map(row => row === rec ? { ...row, status: 'task-created', decision: { at: now } } : row) };
}

export function recordVerificationResult(ledger: StoreLedger, sessionId: string, eventId: string) {
  const tasks = ledger.tasks.map<Task>(task => {
    if (task.type !== 'verification' || task.status !== 'working' || task.payload.sessionId !== sessionId) return task;
    const item = ledger.inventory.find(row => row.skuId === task.payload.skuId);
    return { ...task, status: item?.total.quality === 'effective' && item.total.quantity !== null ? 'completed' : 'working',
      resultRefs: [...task.resultRefs, eventId] };
  });
  return { ...ledger, tasks };
}
