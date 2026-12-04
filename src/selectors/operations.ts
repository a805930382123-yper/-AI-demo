import type { BusinessState } from '../domain/businessState';
import { simulationDay } from '../domain/dates.ts';
import type { PlatformPlan, PurchaseLine, StoreLedger } from '../domain/types';

export function platformStorePlans(state: BusinessState, ledger: StoreLedger) {
  if (!ledger.store.authorization.includes('operations')) return [];
  return state.plans.flatMap(plan => {
    const response = plan.responses.find(row => row.storeId === ledger.store.storeId);
    const { planId, revision, resourceId, start, end, status } = plan;
    return response ? [{ plan: { planId, revision, resourceId, start, end, status }, response,
      open: status === 'published' && simulationDay(state.clock.now) <= end }] : [];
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
  return { eligible: matches.length, reached: responses.length, viewed, accepted, declined,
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
