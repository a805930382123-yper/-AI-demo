import type { BusinessState } from '../domain/businessState';
import { resolveUpcomingHoliday, simulationDay } from '../domain/dates.ts';
import { canReconsiderPlatformPlan, latestResourcePlan, matchResource } from '../domain/platform.ts';
import { coordinatePurchase, dateAfter } from '../domain/purchasePlanning.ts';
import { peerBenchmark } from '../domain/trialContext.ts';
import type { Evaluation, Issue, PlatformMatch, PlatformPlan, PlatformResource, Product, PromotionMetrics, PurchaseCalculation, PurchaseLine, Recommendation, StoreId, StoreLedger } from '../domain/types';
import { selectStoreFacts } from './storeFacts.ts';

const problemLabels: Record<string, string> = {
  'stock-shortage': '缺货风险', 'stock-anomaly': '账实异常', 'stock-difference': '账实差异', 'verify-stock': '库存待核验',
  'missing-data': '数据待补全', 'shelf-gap': '货架缺货', 'expiring-batch': '临期批次', 'expired-batch': '已过期批次',
  'slow-stock': '慢销积压', 'task-due': '到期跟进',
};
const urgencyOrder: Record<Issue['severity'], number> = { urgent: 0, today: 1, plan: 2, opportunity: 3 };
type PlatformAlert = {
  storeId: StoreId; kind: string; title: string; detail: string; urgency: Issue['severity']; issueId?: string; taskId?: string;
};
type PrivatePromotionMetrics = 'costCents' | 'grossProfitCents' | 'addedPurchaseCents' | 'receivedUnits' | 'stockAdjustmentUnits';
type PlatformEvaluation = Omit<Evaluation, 'promotion' | 'evidenceRefs'> & {
  promotion?: Omit<PromotionMetrics, PrivatePromotionMetrics> & Partial<Pick<PromotionMetrics, PrivatePromotionMetrics>>;
};
export type OperatingSegment = 'onboarding' | 'risk' | 'active' | 'dormant';
export type OperationsWindow = 7 | 28;
export type OperatingOpportunityKind = 'inventory' | 'new-product' | 'holiday' | 'replenish';

type OpportunityStore = { storeId: StoreId; name: string; detail: string; issueId?: string };
export type OperatingOpportunity = {
  kind: OperatingOpportunityKind;
  product: Product;
  stores: OpportunityStore[];
  resource?: PlatformResource;
  eligibleStores: StoreId[];
  plan?: PlatformPlan;
};

export function selectOperatingOpportunities(state: BusinessState): OperatingOpportunity[] {
  const now = state.clock.now;
  const today = simulationDay(now);
  const holiday = resolveUpcomingHoliday(now);
  const stores = state.stores.filter(({ store }) => store.authorization.includes('operations') && store.authorization.includes('ledger'));
  const available = (resource: PlatformResource) => resource.status === 'available' &&
    (!resource.start || resource.start <= today) && (!resource.end || resource.end >= today);
  const results: OperatingOpportunity[] = [];

  for (const product of state.products) {
    const { skuId, categoryId, retailUnit } = product;
    const resources = state.resources.filter(row => row.skuIds.includes(skuId));
    const supply = resources.filter(row => !row.initialPacks && !row.expansion && available(row));
    const trialResources = resources.filter(row => row.initialPacks && row.skuIds[0] === skuId);
    const trial = trialResources.find(available) ?? trialResources[0];
    const resourceByKind = {
      inventory: resources.find(row => row.expansion === 'P2' && row.skuIds[0] === skuId && available(row)),
      'new-product': trial && available(trial) ? trial : undefined,
      holiday: supply.find(row => row.start && row.end && holiday && row.start <= holiday.end && row.end >= holiday.start),
      replenish: supply.find(row => !row.start && !row.end),
    };
    const byKind: Record<OperatingOpportunityKind, OpportunityStore[]> = {
      inventory: [], 'new-product': [], holiday: [], replenish: [],
    };

    for (const ledger of stores) {
      const { storeId, name, format, authorization } = ledger.store;
      const issues = ledger.issues.filter(row => row.skuId === skuId && row.status !== 'resolved' && row.status !== 'excluded');
      const slow = issues.find(row => row.type === 'slow-stock');
      if (slow) byKind.inventory.push({ storeId, name, detail: slow.detail, issueId: slow.issueId });
      if (!authorization.includes('purchase')) continue;

      const demand = ledger.recommendations.filter(row => row.skuId === skuId && row.status === 'pending' &&
        row.validUntil > now && row.confidence !== 'pending' && (row.purchase?.netUnits ?? 0) > 0);
      const daily = demand.find(row => row.type === 'replenish');
      const shortage = issues.find(row => row.type === 'stock-shortage');
      if (daily || shortage) byKind.replenish.push({ storeId, name, issueId: shortage?.issueId, detail: daily ?
        `日常补货还缺 ${daily.purchase!.netUnits} ${retailUnit}` : shortage!.detail });

      const seasonal = holiday && state.seasonalForecasts.find(row => row.storeId === storeId && row.skuId === skuId &&
        row.days[0]?.date === holiday.start && row.days.at(-1)?.date === holiday.end && row.days.some(day => day.date >= today));
      const holidayDemand = seasonal && demand.find(row => row.type === 'holiday' && row.payload.forecastId === seasonal.forecastId);
      if (holidayDemand) byKind.holiday.push({ storeId, name, issueId: shortage?.issueId,
        detail: `${holiday.name}备货还缺 ${holidayDemand.purchase!.netUnits} ${retailUnit}` });

      const assortment = ledger.assortment.find(row => row.skuId === skuId)?.status;
      if (!ledger.assortmentComplete || assortment === 'active' || assortment === 'trial' || assortment === 'historical') continue;
      const signals = ledger.demandSignals.filter(row => row.confirmed && row.observedAt <= now && row.categoryId === categoryId &&
        (row.skuId === skuId || (!row.skuId && trial && !trial.requiresSkuDemand)));
      if (!signals.length) continue;
      const benchmark = peerBenchmark(state, skuId, format);
      if (benchmark.median !== null && benchmark.median > 0) byKind['new-product'].push({ storeId, name,
        detail: `${signals.length} 次顾客需求 · ${benchmark.operated.length}/${benchmark.total} 家同业参照样本经营，周销中位数 ${benchmark.median} ${retailUnit}` });
    }

    for (const kind of Object.keys(byKind) as OperatingOpportunityKind[]) {
      const demand = byKind[kind];
      if (!demand.length) continue;
      const resource = resourceByKind[kind];
      const campaign = resource && (kind === 'inventory' || kind === 'new-product');
      const eligibleStores = campaign ? matchResource(state, resource).filter(row => row.status === 'eligible' &&
        demand.some(store => store.storeId === row.storeId)).map(row => row.storeId) : [];
      results.push({ kind, product, stores: demand, resource, eligibleStores,
        plan: campaign ? latestResourcePlan(state.plans, resource.resourceId) : undefined });
    }
  }
  return results;
}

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
    if (canSeeFacts && (!resource.initialPacks || authorization.includes('purchase'))) return { ...row, storeName,
      reason: row.reason.replace('可预览 P2 促销与陈列活动。', '可安排促销与陈列活动。') };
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
  const latestResponses = new Map<StoreId, PlatformPlan['responses'][number]>();
  for (const response of plan.responses) {
    const previous = latestResponses.get(response.storeId);
    if (!previous || response.occurredAt >= previous.occurredAt) latestResponses.set(response.storeId, response);
  }
  const responses = [...latestResponses.values()].filter(row => ledgers.some(ledger => ledger.store.storeId === row.storeId));
  const viewed = responses.filter(row => row.status !== 'unseen').length;
  const accepted = responses.filter(row => row.status === 'accepted').length;
  const declined = responses.filter(row => row.status === 'declined').length;
  const pendingDecision = responses.filter(row => row.status === 'viewed').length;
  const isLinked = (line: PurchaseLine) => line.planId === plan.planId && line.planRevision === plan.revision;
  const details = ledgers.filter(ledger => responses.some(response => response.storeId === ledger.store.storeId)).map(ledger => {
    const canSeePurchase = ledger.store.authorization.includes('purchase');
    const tasks = ledger.tasks.filter(task => (canSeePurchase || task.type !== 'trial') && task.payload.planId === plan.planId && task.payload.planRevision === plan.revision);
    const cartLines = canSeePurchase ? ledger.carts.filter(row => ['editing', 'review', 'confirmed'].includes(row.status)).flatMap(row => row.lines.filter(isLinked)) : [];
    const orders = canSeePurchase ? ledger.orders.flatMap(row => {
      const lines = row.lines.filter(isLinked);
      return lines.length ? [{ ...row, lines }] : [];
    }) : [];
    const settled = orders.flatMap(row => row.lines);
    return { storeId: ledger.store.storeId, tasks, orders,
      evaluations: ledger.evaluations.filter(row => tasks.some(task => task.taskId === row.taskId)).map<PlatformEvaluation>(
        ({ evidenceRefs: _, promotion, ...evaluation }) => {
          if (!promotion || canSeePurchase) return { ...evaluation, ...(promotion && { promotion }) };
          const { costCents, grossProfitCents, addedPurchaseCents, receivedUnits, stockAdjustmentUnits, ...shared } = promotion;
          return { ...evaluation, promotion: shared };
        }),
      draftCents: cartLines.reduce((sum, row) => sum + row.amountCents, 0),
      confirmedCents: settled.reduce((sum, row) => sum + Math.round(row.packPriceCents * (row.units - row.cancelledUnits) / row.packSize), 0),
      receivedCents: settled.reduce((sum, row) => sum + Math.round(row.packPriceCents * row.receivedUnits / row.packSize), 0),
    };
  });
  return { eligible: matches.length, reached: responses.length, viewed, accepted, declined, pendingDecision,
    started: details.filter(row => row.tasks.some(task => task.status === 'working' || task.status === 'completed')).length,
    completed: details.filter(row => row.tasks.some(task => task.status === 'completed')).length,
    reviewed: details.filter(row => row.evaluations.some(evaluation => evaluation.status === 'evaluated')).length,
    acceptanceRate: viewed ? accepted / viewed : null, details, responses,
    draftCents: details.reduce((sum, row) => sum + row.draftCents, 0),
    confirmedCents: details.reduce((sum, row) => sum + row.confirmedCents, 0),
    receivedCents: details.reduce((sum, row) => sum + row.receivedCents, 0),
  };
}

export function platformOverview(state: BusinessState, windowDays: OperationsWindow = 7) {
  const now = state.clock.now;
  const today = simulationDay(now);
  const firstDay = dateAfter(today, 1 - windowDays);
  const inWindow = (time: number) => time <= now && simulationDay(time) >= firstDay;
  const authorized = state.stores.filter(row => row.store.authorization.length);
  const ledgerAuthorized = authorized.filter(row => row.store.authorization.includes('ledger'));
  const problems = ledgerAuthorized.flatMap(row => row.issues).filter(issue =>
    issue.status !== 'resolved' && issue.status !== 'excluded' && issue.severity !== 'opportunity');
  const alerts: PlatformAlert[] = problems.map(({ storeId, type, title, detail, severity, issueId }) =>
    ({ storeId, kind: type, title, detail, urgency: severity, issueId }));
  for (const ledger of authorized) {
    const { storeId, authorization } = ledger.store;
    if (!authorization.includes('operations')) continue;
    for (const task of ledger.tasks) {
      if (!['pending', 'working', 'waiting'].includes(task.status) || task.dueAt > now ||
        (['purchase', 'trial'].includes(task.type) ? !authorization.includes('purchase') : !authorization.includes('ledger')) ||
        task.linkedIssueIds.some(issueId => problems.some(issue => issue.issueId === issueId))) continue;
      const product = state.products.find(row => row.skuId === task.payload.skuId);
      alerts.push({ storeId, kind: 'task-due', title: product ? `${product.name}待跟进` : '门店任务待跟进',
        detail: `已到跟进日期 ${simulationDay(task.dueAt)}`, urgency: 'today', taskId: task.taskId });
    }
  }
  alerts.sort((a, b) => urgencyOrder[a.urgency] - urgencyOrder[b.urgency]);
  const problemDistribution = [...new Set(alerts.map(row => row.kind))].map(type => {
    const entries = alerts.filter(row => row.kind === type);
    return { type, label: problemLabels[type] ?? '其他经营问题', items: entries.length,
      stores: new Set(entries.map(row => row.storeId)).size };
  }).sort((a, b) => b.items - a.items);

  const ready = ledgerAuthorized.filter(row => row.assortmentComplete && row.inventory.some(item => item.total.quality === 'effective'));
  const latest = state.resources.flatMap(resource => {
    const plan = latestResourcePlan(state.plans, resource.resourceId);
    return plan ? [plan] : [];
  });
  const plans = latest.filter(plan => ['published', 'running', 'ended', 'expired'].includes(plan.status) &&
    plan.start <= today && (plan.start >= firstDay || plan.end >= today));
  const latestPlan = [...state.plans].reverse().find(plan => latest.includes(plan));
  const planHistory = [...state.plans].reverse().filter(plan => latest.some(current => current.planId === plan.planId));
  const funnel = { reached: 0, viewed: 0, accepted: 0, started: 0, completed: 0, reviewed: 0, declined: 0, pendingDecision: 0 };
  for (const plan of plans) {
    const metrics = planFunnel(state, plan);
    for (const key of Object.keys(funnel) as (keyof typeof funnel)[]) funnel[key] += metrics[key];
  }

  const stores = authorized.map(ledger => {
    const { storeId, authorization } = ledger.store;
    const canSeeOperations = authorization.includes('operations');
    const canSeeLedger = authorization.includes('ledger');
    const active = canSeeOperations && state.events.some(event =>
      'storeId' in event && event.storeId === storeId && event.actor === 'owner' && inWindow(event.occurredAt));
    const alertCount = alerts.filter(row => row.storeId === storeId).length;
    const onboarding = (canSeeLedger && !ready.includes(ledger)) || (authorization.includes('onboarding') && !ledger.assortmentComplete);
    const segment: OperatingSegment = onboarding ? 'onboarding' : alertCount ? 'risk' : active ? 'active' : 'dormant';
    const activity = canSeeOperations && canSeeLedger ? planHistory.flatMap(plan => [...plan.responses].reverse()
      .filter(response => response.storeId === storeId).map(response => ({ plan, response })))
      .sort((a, b) => b.response.occurredAt - a.response.occurredAt).at(0) : undefined;
    const resource = activity && state.resources.find(row => row.resourceId === activity.plan.resourceId);
    const latestActivity = activity && resource ? { planId: activity.plan.planId, revision: activity.plan.revision, name: resource.name,
      status: activity.response.status } : undefined;
    return { storeId, segment, active, alertCount, followUp: alertCount > 0, latestActivity };
  });

  const purchasing = authorized.filter(row => row.store.authorization.includes('purchase'));
  const orderDetails = purchasing.flatMap(ledger => ledger.orders.flatMap(order => {
    if (order.channel !== 'platform' || order.status === 'cancelled' || !order.cartId || !inWindow(order.confirmedAt)) return [];
    const cart = ledger.carts.find(row => row.cartId === order.cartId && row.status === 'handed-off');
    if (!cart) return [];
    const linked = ledger.recommendations.filter(row => cart.linkedRecommendationIds.includes(row.recommendationId) && row.purchase &&
      row.status === 'task-created' && row.decision && row.decision.at < row.validUntil);
    const lines = order.lines.filter(line => line.units > line.cancelledUnits && linked.some(rec => rec.skuId === line.skuId));
    if (!lines.length) return [];
    return [{ storeId: ledger.store.storeId, orderId: order.orderId, confirmedAt: order.confirmedAt, status: order.status, lines,
      amountCents: lines.reduce((total, line) => total + Math.round((line.units - line.cancelledUnits) / line.packSize * line.packPriceCents), 0) }];
  })).sort((a, b) => b.confirmedAt - a.confirmedAt);
  const purchaseDemand = purchasing.filter(ledger => ledger.store.authorization.includes('ledger')).flatMap(ledger => {
    const pending = ledger.recommendations.filter((row): row is Recommendation & { purchase: PurchaseCalculation } =>
      row.status === 'pending' && row.validUntil > now && row.confidence !== 'pending' && !row.payload.planId &&
      ['replenish', 'holiday', 'trial'].includes(row.type) && !!row.purchase && row.purchase.recommendedPacks > 0);
    return [...new Set(pending.map(row => row.skuId))].map(skuId => {
      const choices = pending.filter(row => row.skuId === skuId);
      const representative = choices.find(row => row.type === 'holiday') ?? choices[0];
      if (choices.length === 1 || representative.type === 'trial') return representative;
      const product = state.products.find(row => row.skuId === skuId)!;
      const purchase = coordinatePurchase(ledger, product, choices.filter(row => row.type !== 'trial').flatMap(row => row.purchase.demand), now);
      return { ...representative, purchase };
    });
  });
  return { connected: authorized.length, active: stores.filter(row => row.active).length, samples: state.peerSamples.length, ready: ready.length,
    acceptanceRate: funnel.viewed ? funnel.accepted / funnel.viewed : null,
    orderDetails, confirmedOrderCents: orderDetails.reduce((sum, row) => sum + row.amountCents, 0),
    purchaseDemand, pendingDemandCents: purchaseDemand.reduce((sum, row) => sum + row.purchase.amountCents, 0),
    followUpStores: stores.filter(row => row.followUp).length, followUpItems: alerts.length,
    stores, problems, alerts, problemDistribution, funnel, plans, latestPlan };
}

export function selectOperatingStoreProfile(state: BusinessState, storeId: StoreId) {
  const ledger = state.stores.find(row => row.store.storeId === storeId);
  if (!ledger?.store.authorization.length) return null;
  const { name, region, format, areaM2, businessHours, authorization, constraints, dataSources } = ledger.store;
  const access = {
    ledger: authorization.includes('ledger'), operations: authorization.includes('operations'),
    purchase: authorization.includes('purchase'), onboarding: authorization.includes('onboarding'),
  };
  const facts = selectStoreFacts(state, storeId, 'admin');
  const overview = platformOverview(state, 28);
  const segment = overview.stores.find(row => row.storeId === storeId)!.segment;
  const alerts = overview.alerts.filter(row => row.storeId === storeId);
  const operated = facts.rows.filter(row => row.status === 'active' || row.status === 'trial');
  const covered = operated.filter(row => row.salesDays === 28 && row.salesUnits !== null);
  const topSellers = covered.length ? covered.flatMap(row => {
    const { skuId, name, retailUnit } = row.product;
    return row.salesUnits! > 0 ? [{ skuId, name, retailUnit, units: row.salesUnits! }] : [];
  }).sort((a, b) => b.units - a.units).slice(0, 3) : null;
  const firstDay = dateAfter(simulationDay(state.clock.now), -27);
  const signalCounts = new Map<string, number>();
  if (access.operations && access.ledger) {
    for (const signal of ledger.demandSignals) {
      if (!signal.confirmed || signal.observedAt > state.clock.now || simulationDay(signal.observedAt) < firstDay) continue;
      signalCounts.set(signal.categoryId, (signalCounts.get(signal.categoryId) ?? 0) + 1);
    }
  }
  const portrait = access.ledger ? { topSellers, salesCoverage: { covered: covered.length, total: facts.assortmentCount },
    slowStock: alerts.filter(row => row.kind === 'slow-stock'),
    shortages: alerts.filter(row => row.kind === 'stock-shortage' || row.kind === 'shelf-gap'),
    demandSignals: access.operations ? [...signalCounts].map(([categoryId, count]) => ({ categoryId, count })) : null,
  } : null;
  const firstTrial = access.operations && access.purchase ? ledger.memories.filter(row => row.status === 'active' &&
    row.scope === 'first_trial' && row.key === 'max_packs' && row.confirmedAt !== undefined &&
    (row.expiresAt === undefined || row.expiresAt > state.clock.now) && typeof row.value === 'number' && Number.isSafeInteger(row.value) && row.value >= 0)
    .sort((a, b) => b.priority - a.priority || b.version - a.version)[0] : undefined;
  const habits = access.operations ? { coverageDays: constraints.coverageDays, ...(access.purchase && {
    purchaseBudgetCents: constraints.purchaseBudgetCents, trialBudgetCents: constraints.trialBudgetCents, trialCapacity: constraints.trialCapacity,
    firstTrialMaxPacks: typeof firstTrial?.value === 'number' ? firstTrial.value : null,
  }) } : null;
  const activities = access.operations && access.ledger ? [...state.plans].reverse().flatMap(plan => {
    if (!plan.responses.some(row => row.storeId === storeId)) return [];
    const metrics = planFunnel(state, plan);
    const response = metrics.responses.find(row => row.storeId === storeId)!;
    const detail = metrics.details.find(row => row.storeId === storeId)!;
    const resource = state.resources.find(row => row.resourceId === plan.resourceId)!;
    const retailUnit = state.products.find(row => row.skuId === plan.skuIds[0])?.retailUnit ?? null;
    return [{ planId: plan.planId, revision: plan.revision, name: resource.name, start: plan.start, end: plan.end, planStatus: plan.status,
      responseStatus: response.status, reason: response.reason, retailUnit, tasks: detail.tasks.map(({ taskId, type, status }) => ({ taskId, type, status })),
      evaluations: detail.evaluations.filter(row => row.status === 'evaluated') }];
  }) : null;
  return { store: { storeId, name, region, format, areaM2, businessHours }, access, segment,
    dataSources: dataSources.filter(source => source === 'purchase' ? access.purchase : access.ledger),
    assortmentComplete: access.ledger || access.onboarding ? ledger.assortmentComplete : null,
    summary: {
      stockCoverage: facts.effectiveCount === null ? null : { effectiveCount: facts.effectiveCount, assortmentCount: facts.assortmentCount },
      alertCount: access.ledger || (access.operations && access.purchase) ? alerts.length : null,
      activityCount: activities?.length ?? null,
      reviewedCount: activities?.reduce((sum, activity) => sum + activity.evaluations.length, 0) ?? null,
      purchaseCents: access.purchase ? overview.orderDetails.filter(row => row.storeId === storeId).reduce((sum, row) => sum + row.amountCents, 0) : null,
    },
    alerts, portrait, habits, activities };
}
