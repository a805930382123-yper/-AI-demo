import type { BusinessState } from '../domain/businessState';
import { simulationDay } from '../domain/dates.ts';
import { canReconsiderPlatformPlan, latestResourcePlan } from '../domain/platform.ts';
import type { PlatformMatch, PlatformPlan, PlatformResource, PurchaseLine, StoreLedger } from '../domain/types';

export function platformStorePlans(state: BusinessState, ledger: StoreLedger) {
  if (!ledger.store.authorization.includes('operations')) return [];
  return state.plans.flatMap(plan => {
    const response = plan.responses.find(row => row.storeId === ledger.store.storeId);
    const { planId, revision, resourceId, start, end, status } = plan;
    const current = latestResourcePlan(state.plans, resourceId);
    if (current?.planId !== planId && response?.status === 'unseen') return [];
    return response ? [{ plan: { planId, revision, resourceId, start, end, status }, response,
      open: plan === current && status === 'published' && simulationDay(state.clock.now) <= end,
      canReconsider: response.status === 'declined' && canReconsiderPlatformPlan(state, plan, ledger.store.storeId) }] : [];
  });
}

export function platformMatchDetails(state: BusinessState, resource: PlatformResource, matches: PlatformMatch[]) {
  return matches.map(row => {
    const store = state.stores.find(entry => entry.store.storeId === row.storeId)!.store;
    const { authorization } = store;
    const storeName = authorization.length ? store.name : '未授权门店';
    const canSeeFacts = authorization.includes('operations') && authorization.includes('ledger');
    if (canSeeFacts && (!resource.initialPacks || authorization.includes('purchase'))) return { ...row, storeName };
    const showPending = row.status === 'pending' && authorization.includes('onboarding');
    const redacted: PlatformMatch = { storeId: row.storeId, status: showPending ? 'pending' : 'excluded', evidenceRefs: [],
      reason: showPending ? '建档条件待核验。' : canSeeFacts ? '门店未授权采购明细。' : '门店未授权经营明细。' };
    return { ...redacted, storeName };
  });
}

export function planFunnel(state: BusinessState, plan: PlatformPlan) {
  const ledgers = state.stores.filter(row => row.store.authorization.includes('operations') && row.store.authorization.includes('ledger'));
  const requiresPurchase = state.resources.some(resource => resource.resourceId === plan.resourceId && resource.initialPacks);
  const matches = plan.matches.filter(row => row.status === 'eligible' && ledgers.some(ledger => ledger.store.storeId === row.storeId &&
    (!requiresPurchase || ledger.store.authorization.includes('purchase'))));
  const responses = plan.responses.filter(row => ledgers.some(ledger => ledger.store.storeId === row.storeId));
  const viewed = responses.filter(row => row.viewedEventId).length;
  const accepted = responses.filter(row => row.status === 'accepted').length;
  const declined = responses.filter(row => row.status === 'declined').length;
  const pendingDecision = responses.filter(row => row.status === 'viewed').length;
  const isLinked = (line: PurchaseLine) => line.planId === plan.planId && line.planRevision === plan.revision;
  const details = ledgers.filter(ledger => responses.some(response => response.storeId === ledger.store.storeId)).map(ledger => {
    const canSeePurchase = ledger.store.authorization.includes('purchase');
    const tasks = ledger.tasks.filter(task => (canSeePurchase || task.type !== 'trial') && task.payload.planId === plan.planId && task.payload.planRevision === plan.revision);
    const cartLines = canSeePurchase ? ledger.carts.filter(row => ['editing', 'review', 'confirmed'].includes(row.status)).flatMap(row => row.lines.filter(isLinked)) : [];
    const orders = canSeePurchase ? ledger.orders.filter(row => row.lines.some(isLinked)) : [];
    const settled = orders.flatMap(row => row.lines.filter(isLinked));
    return { storeId: ledger.store.storeId, tasks, orders,
      evaluations: ledger.evaluations.filter(row => tasks.some(task => task.taskId === row.taskId)),
      draftCents: cartLines.reduce((sum, row) => sum + row.amountCents, 0),
      confirmedCents: settled.reduce((sum, row) => sum + Math.round(row.packPriceCents * (row.units - row.cancelledUnits) / row.packSize), 0),
      receivedCents: settled.reduce((sum, row) => sum + Math.round(row.packPriceCents * row.receivedUnits / row.packSize), 0),
    };
  });
  return { eligible: matches.length, reached: responses.length, viewed, accepted, declined, pendingDecision,
    started: details.filter(row => row.tasks.some(task => task.status === 'working' || task.status === 'completed')).length,
    reviewed: details.filter(row => row.evaluations.some(evaluation => evaluation.status === 'evaluated')).length,
    acceptanceRate: viewed ? accepted / viewed : null, details, responses,
    draftCents: details.reduce((sum, row) => sum + row.draftCents, 0),
    confirmedCents: details.reduce((sum, row) => sum + row.confirmedCents, 0),
    receivedCents: details.reduce((sum, row) => sum + row.receivedCents, 0),
  };
}

export function platformOverview(state: BusinessState) {
  const authorized = state.stores.filter(row => row.store.authorization.length);
  const active = authorized.filter(row => row.store.authorization.includes('operations') && state.events.some(event =>
    'storeId' in event && event.storeId === row.store.storeId && event.actor === 'owner'));
  const problems = authorized.filter(row => row.store.authorization.includes('ledger')).flatMap(row => row.issues).filter(row => row.status !== 'resolved' && row.status !== 'excluded');
  return { connected: authorized.length, active: active.length, problems, samples: state.peerSamples.length,
    ready: authorized.filter(row => row.store.authorization.includes('ledger') && row.assortmentComplete && row.inventory.some(item => item.total.quality === 'effective')).length,
    purchaseDemand: authorized.filter(row => row.store.authorization.includes('purchase') && row.store.authorization.includes('ledger'))
      .flatMap(row => row.recommendations).filter(row => row.status === 'pending' && row.purchase && !row.payload.planId),
  };
}
