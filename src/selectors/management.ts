import { selectPlanFunnel } from '../domain/platform';
import { addDays } from '../domain/time';
import type { BusinessState, IssueType, StoreId } from '../domain/types';
import { operatorStoreLabel, selectOperatorEvents, selectOperatorFacts, selectStoreFacts } from './business';

export function selectOperatorOverview(state: BusinessState) {
  const weekStart = Date.parse(addDays(state.clock.now, -7));
  const activeStores = new Set(state.events.filter(event => event.storeId && event.actor === 'owner' && Date.parse(event.occurredAt) >= weekStart)
    .map(event => event.storeId));
  const issueCounts = new Map<IssueType, number>();
  const stores = Object.values(state.stores).flatMap(data => {
    const { store } = data;
    if (!store.authorization.assets && !store.authorization.operationSummary && !store.authorization.purchasing) return [];
    const facts = selectStoreFacts(state, store.id)!;
    const summary = store.authorization.operationSummary;
    const issues = summary ? data.issues.filter(issue => issue.status !== 'resolved' && issue.status !== 'dismissed') : [];
    for (const issue of issues) issueCounts.set(issue.type, (issueCounts.get(issue.type) ?? 0) + 1);
    const healthy = summary && facts.coverage.total !== null ? facts.coverage.known / (facts.coverage.total || 1) : null;
    const group = !summary ? '汇总未授权' : healthy === null ? '逐步建档' : healthy >= .8 ? '数据完整' : '库存待完善';
    return [{ id: store.id, name: operatorStoreLabel(store), active: summary && activeStores.has(store.id), group,
      issueCount: summary ? issues.length : null, coverage: summary ? facts.coverage : null,
      followUps: store.authorization.assets ? data.operatorFollowUps ?? [] : [],
      procurement: store.authorization.purchasing ? Array.from(new Set(data.recommendations.filter(rec => rec.status === 'pending' &&
        (rec.type === 'replenish' || rec.type === 'seasonal') && !rec.payload.estimateOnly).map(rec => rec.skuId))).length : null,
    }];
  });
  const funnels = state.plans.flatMap(plan => {
    const record = selectPlanFunnel(state, plan.id, plan.revision);
    return record && plan.publishedAt ? [record] : [];
  });
  const viewed = funnels.reduce((total, record) => total + record.viewed, 0);
  const accepted = funnels.reduce((total, record) => total + record.accepted, 0);
  return {
    stores, connectedCount: stores.length, activeCount: stores.filter(row => row.active).length,
    healthyCount: stores.filter(row => row.group === '数据完整').length,
    inventoryGapCount: stores.filter(row => row.group === '逐步建档' || row.group === '库存待完善').length,
    purchaseDemandCount: stores.reduce((total, row) => total + (row.procurement ?? 0), 0),
    issueCounts: [...issueCounts].sort((left, right) => right[1] - left[1]).map(([type, count]) => ({ type, count })),
    plansCount: funnels.length, reached: funnels.reduce((total, record) => total + record.reached, 0),
    viewed, accepted, declined: funnels.reduce((total, record) => total + record.declined, 0),
    acceptanceRate: viewed ? accepted / viewed : null,
  };
}

export function selectDecisionMetrics(state: BusinessState, storeId: StoreId, operator = false) {
  const facts = operator ? selectOperatorFacts(state, storeId) : selectStoreFacts(state, storeId);
  if (!facts || operator && !facts.store.authorization.operationDetail) return null;
  const events = operator ? selectOperatorEvents(state, storeId) : state.events.filter(item => item.storeId === storeId);
  const adopted = facts.data.recommendations.filter(item => item.decision && (item.status === 'accepted' || item.status === 'task' ||
    item.status === 'superseded' && (item.decision.packs !== undefined || item.decision.at))).length;
  const edited = events.filter(event => event.type === 'cart_quantity_set' || event.type === 'recommendation_accepted' &&
    event.payload.packs !== undefined && event.payload.packs !== event.payload.offeredPacks).length;
  const evaluatedTasks = facts.data.tasks.filter(task => task.status !== 'cancelled');
  const complete = evaluatedTasks.filter(task => task.status === 'complete').length;
  const ruleEvents = [...events, ...state.events.filter(item => item.type === 'weather_set' && item.storeId === undefined)]
    .filter(event => ['weather_set', 'purchase_budget_set', 'operating_constraints_set', 'purchase_paused', 'memory_confirmed',
      'memory_corrected', 'memory_withdrawn'].includes(event.type)).sort((left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt));
  return { adopted, edited: !operator || facts.store.authorization.purchasing ? edited : null,
    completed: complete, tasks: evaluatedTasks.length, executionRate: evaluatedTasks.length ? complete / evaluatedTasks.length : null, ruleEvents };
}
