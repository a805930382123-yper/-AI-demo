import { seasonalWindows } from './decisionEngine';
import { diagnoseSkuFacts, peerEvidence } from './diagnosis';
import { calculateTrialQuote } from './recommendations';
import { addDays, businessDate } from './time';
import { acceptPlatformTrial } from './trial';
import type { Actor, BusinessState, PlanResponse, PlatformPlan, PlatformPlanTerms, PlatformResource, SkuId, StoreData, StoreId, Task } from './types';

type PlanCommand = { id: string; planId: string; revision: number };
type StorePlanCommand = PlanCommand & { storeId: StoreId };

export type PlatformCommand =
  | { type: 'draft_plan'; id: string; resourceId: string; planId: string; name: string; startsOn: string; endsOn: string;
      launchSource: 'demand' | 'resource'; revision?: number; targetStoreIds?: StoreId[]; terms?: PlatformPlanTerms }
  | (PlanCommand & { type: 'publish_plan'; targetStoreIds: StoreId[] })
  | (StorePlanCommand & { type: 'view_plan' })
  | (StorePlanCommand & { type: 'respond_plan'; choice: 'accept' | 'decline' | 'defer'; reason?: string })
  | (PlanCommand & { type: 'withdraw_plan' });

type PlatformResult =
  | { state: BusinessState; eventType: string; payload: Record<string, unknown>; refs: string[]; actor: Actor }
  | { error: string }
  | { duplicate: true };

export interface ResourceMatch {
  storeId: StoreId;
  storeName: string;
  status: 'eligible' | 'verify' | 'ineligible';
  skuId?: SkuId;
  basisPacks?: number;
  packs?: number;
  units?: number;
  amountCents?: number;
  medianWeeklyUnits?: number;
  memoryRefs?: string[];
  evidence: { label: string; value: string }[];
  evidenceRefs: string[];
  reasons: string[];
}

export interface PlanFunnel {
  eligible: number;
  reached: number;
  viewed: number;
  accepted: number;
  declined: number;
  deferred: number;
  started: number;
  completed: number;
  acceptanceRate: number | null;
  draftAmountCents: number | null;
  confirmedCartAmountCents: number | null;
  orderAmountCents: number | null;
  receivedAmountCents: number | null;
}

type StorePlan = Omit<PlatformPlan, 'responses' | 'eligibleStoreIds' | 'targetStoreIds'> & { response: PlanResponse };

const fullDay = 86_400_000;
const openPlan = (plan: PlatformPlan) => plan.status === 'published' || plan.status === 'active';
const running = (status: string) => status === 'active' || status === 'trial';
const unique = <T,>(values: T[]) => [...new Set(values)];

function knownDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

function baseMatch(data: StoreData): ResourceMatch {
  return { storeId: data.store.id, storeName: data.store.name, status: 'verify', evidence: [], evidenceRefs: [], reasons: [] };
}

function matchTrial(state: BusinessState, data: StoreData, resource: PlatformResource, terms?: PlatformPlanTerms): ResourceMatch {
  const match = baseMatch(data);
  const skuId = resource.skuIds[0];
  const product = state.products[skuId];
  if (!product) return { ...match, reasons: ['平台商品待核实。'] };
  match.skuId = skuId;
  const now = Date.parse(state.clock.now);
  const windowStart = Date.parse(addDays(state.clock.now, -28));
  const supply = data.store.constraints;
  const budget = supply.trialBudgetBySku?.[skuId] ?? supply.trialBudgetCents;
  const capacity = supply.trialCapacityBySku?.[skuId] ?? supply.trialCapacity;
  const carried = data.assortment.some(item => item.skuId === skuId && running(item.status));
  const relevantSubjects = resource.id === 'RES-005' ? [skuId, product.name] : [skuId, product.name, product.categoryId];
  const signals = data.demandSignals.filter(signal => signal.confirmed && relevantSubjects.includes(signal.subject) &&
    Date.parse(signal.occurredAt) >= windowStart && Date.parse(signal.occurredAt) <= now);
  const peers = peerEvidence(state, data, skuId).sort((left, right) => left.units - right.units);
  const center = Math.floor(peers.length / 2);
  const median = !peers.length ? null : peers.length % 2 ? peers[center].units : (peers[center - 1].units + peers[center].units) / 2;
  match.evidence = [
    { label: '本店在售状态', value: carried ? '经营中' : data.store.assortmentComplete ? '未经营' : '待核实' },
    { label: '近期顾客需求', value: signals.length ? `${signals.length} 条已确认` : '待补充' },
    { label: '可比经营样本', value: median === null ? '待补充' : `${peers.length} 家，中位数 ${median} ${product.retailUnit}/周` },
    { label: '新品单次预算', value: budget === null ? '待核实' : `${budget / 100} 元` },
    { label: '新品可用空间', value: capacity === null ? '待核实' : `${capacity} ${product.retailUnit}` },
  ];
  match.evidenceRefs = [...signals.map(signal => signal.id), ...peers.map(peer => peer.id)];
  if (carried) return { ...match, status: 'ineligible', reasons: ['本店已在经营该商品。'] };
  const commitment = data.carts.some(cart => (cart.status === 'confirmed' || cart.status === 'ordered') &&
    cart.lines.some(line => line.skuId === skuId) &&
    (cart.status === 'confirmed' || data.orders.some(order => order.cartId === cart.id && order.status !== 'cancelled')));
  if (commitment) return { ...match, status: 'ineligible', reasons: ['该商品已有确认采购承诺。'] };

  const cost = terms?.boxPriceCents ?? resource.costPerPackCents ?? product.costPerPackCents;
  const minimumBudget = Math.max(cost, terms?.requiredBudgetCents ?? 0);
  const minimumSpace = Math.max(product.packSize, terms?.requiredSpaceUnits ?? 0);
  const exclusions = [
    ...(budget !== null && budget < minimumBudget ? ['新品预算低于本计划要求。'] : []),
    ...(capacity !== null && capacity < minimumSpace ? ['已核实空间低于本计划要求。'] : []),
    ...(median === 0 ? ['可比样本暂无该商品的近期销量。'] : []),
  ];
  const missing = [
    ...(!data.store.assortmentComplete ? ['本店在售范围待核实。'] : []),
    ...(!signals.length ? ['需补充近期已确认的顾客需求。'] : []),
    ...(median === null ? ['缺少已核实的同区域、同业态经营样本。'] : []),
    ...(budget === null ? ['新品预算待核实。'] : []),
    ...(capacity === null ? ['新品空间待核实。'] : []),
  ];
  if (exclusions.length) return { ...match, status: 'ineligible', reasons: [...exclusions, ...missing] };
  if (median === null || budget === null || capacity === null || missing.length) return { ...match, reasons: missing };

  const quote = calculateTrialQuote(state, data.store.id, skuId, terms?.boxPriceCents);
  if (!quote || quote.packs < 1) return { ...match, reasons: ['请先核对首次试卖的规格或可用条件。'] };
  const { basePacks, costPerPackCents, memoryRefs } = quote;
  const packs = Math.min(resource.firstTrialPacks ?? 1, quote.packs);
  return {
    ...match, status: 'eligible', basisPacks: basePacks, packs, units: packs * product.packSize,
    amountCents: packs * costPerPackCents, medianWeeklyUnits: median, memoryRefs,
  };
}

function matchStore(state: BusinessState, data: StoreData, resource: PlatformResource, terms?: PlatformPlanTerms): ResourceMatch {
  const match = baseMatch(data);
  const today = businessDate(state.clock.now);
  if (resource.startsOn && resource.startsOn > today || resource.endsOn && resource.endsOn < today) {
    return { ...match, status: 'ineligible', reasons: ['平台资源当前未处于有效期。'] };
  }
  if (resource.type === 'trial') return matchTrial(state, data, resource, terms);
  if (!data.store.assortmentComplete) return { ...match, reasons: ['请先核实本店经营商品范围。'] };
  const skus = resource.skuIds.filter(id => data.assortment.some(row => row.skuId === id && running(row.status)));
  if (!skus.length) return { ...match, status: 'ineligible', reasons: ['本店没有该资源覆盖的在售商品。'] };
  if (resource.type === 'regular') {
    return { ...match, status: 'eligible', skuId: skus[0], evidence: [{ label: '本店可供在售商品', value: `${skus.length} 款` }] };
  }
  const candidates = skus.map(skuId => {
    const product = state.products[skuId];
    const facts = diagnoseSkuFacts(state, data.store.id, skuId);
    return { skuId, product, facts, margin: product.retailPriceCents - product.costPerPackCents / product.packSize };
  });
  if (resource.type === 'seasonal') {
    const supported = candidates.filter(({ skuId, facts }) => facts.sellable !== null && seasonalWindows(state, data.store.id, skuId).length);
    return supported.length ? { ...match, status: 'eligible', skuId: supported[0].skuId,
      evidence: [{ label: '具备库存和节日预测的商品', value: `${supported.length} 款` }] }
      : { ...match, reasons: ['请先核对库存或补齐节日预估所需的销售数据。'] };
  }
  const eligible = candidates.find(({ margin, facts }) => margin > 0 && facts.sellable !== null && facts.sellable > 0);
  if (eligible) return { ...match, status: 'eligible', skuId: eligible.skuId,
    evidence: [{ label: '当前可售库存', value: `${eligible.facts.sellable} ${eligible.product.retailUnit}` },
      { label: '商品单件毛利', value: `${eligible.margin / 100} 元` }] };
  return candidates.some(({ facts }) => facts.sellable === null)
    ? { ...match, reasons: ['活动商品实际库存待核实。'] }
    : { ...match, status: 'ineligible', reasons: ['活动商品无可售库存或毛利空间不足。'] };
}

export function matchResource(state: BusinessState, resourceId: string, terms?: PlatformPlanTerms): ResourceMatch[] {
  const resource = state.resources.find(entry => entry.id === resourceId);
  if (!resource) return [];
  return Object.values(state.stores).flatMap(data => {
    const access = data.store.authorization;
    if (!access.assets && !access.purchasing && !access.operationSummary && !access.operationDetail) return [];
    const base = baseMatch(data);
    const storeName = access.assets ? base.storeName : base.storeId;
    if (!access.operationSummary) {
      return [{ ...base, storeName, reasons: ['经营汇总未授权，需求、在售、预算和空间待核验。'] }];
    }
    const match = matchStore(state, data, withPlanProduct(resource, terms), terms);
    if (access.operationDetail) return [{ ...match, storeName,
      evidence: access.purchasing ? match.evidence : match.evidence.filter(item => item.label !== '新品单次预算') }];
    return [{
      ...base, storeName, status: match.status, skuId: match.skuId,
      reasons: match.status === 'eligible' ? [] : ['经营明细未授权，请由店主核对适配条件。'],
    }];
  });
}

function withPlanProduct(resource: PlatformResource, terms?: PlatformPlanTerms): PlatformResource {
  return terms?.skuId && resource.skuIds.includes(terms.skuId) ? { ...resource, skuIds: [terms.skuId] } : resource;
}

function validTerms(resource: PlatformResource, terms?: PlatformPlanTerms): boolean {
  if (!terms) return true;
  if (terms.skuId && !resource.skuIds.includes(terms.skuId)) return false;
  const validQuantity = (value: number | undefined) => value === undefined || Number.isSafeInteger(value) && value >= 0;
  return (terms.boxPriceCents === undefined || validQuantity(terms.boxPriceCents) && terms.boxPriceCents > 0) &&
    (terms.promoPriceCents === undefined || validQuantity(terms.promoPriceCents) && terms.promoPriceCents > 0) &&
    validQuantity(terms.requiredBudgetCents) && validQuantity(terms.requiredSpaceUnits) &&
    (terms.targetPercent === undefined || validQuantity(terms.targetPercent) && terms.targetPercent <= 100) &&
    (terms.participationNotes?.length ?? 0) <= 300 && (terms.feedbackMetric?.length ?? 0) <= 100;
}

function writePlan(state: BusinessState, plan: PlatformPlan): BusinessState {
  const existing = state.plans.some(item => item.id === plan.id);
  return { ...state, plans: existing ? state.plans.map(item => item.id === plan.id ? plan : item) : [...state.plans, plan] };
}

function reply(state: BusinessState, plan: PlatformPlan, eventType: string, actor: Actor,
  values: Record<string, unknown> = {}, additionalRefs: string[] = []): PlatformResult {
  return {
    state: writePlan(state, plan), eventType, actor, refs: [plan.id, plan.resourceId, ...additionalRefs],
    payload: { planId: plan.id, revision: plan.revision, resourceId: plan.resourceId, ...values },
  };
}

function draftPlan(state: BusinessState, command: Extract<PlatformCommand, { type: 'draft_plan' }>): PlatformResult {
  const resource = state.resources.find(entry => entry.id === command.resourceId);
  if (!resource || !command.planId.trim() || !command.name.trim() || !['demand', 'resource'].includes(command.launchSource)) {
    return { error: '请选择有效的资源、计划编号、名称和发起入口。' };
  }
  const previous = state.plans.find(entry => entry.id === command.planId);
  if (previous ? previous.status !== 'draft' || previous.revision !== command.revision : command.revision !== undefined) {
    return { error: '请选择未发布的当前草稿版本。' };
  }
  const { startsOn, endsOn } = command;
  const today = businessDate(state.clock.now);
  if (!knownDate(startsOn) || !knownDate(endsOn) || startsOn < today || startsOn > endsOn ||
      resource.startsOn && startsOn < resource.startsOn || resource.endsOn && endsOn > resource.endsOn) {
    return { error: '计划周期须为模拟当日或之后，并处于资源的有效期。' };
  }
  const duration = (Date.parse(endsOn) - Date.parse(startsOn)) / fullDay + 1;
  const minimumTrialDays = resource.trialDays ?? 7;
  if (resource.type === 'trial' && duration < minimumTrialDays) {
    return { error: `计划至少须覆盖 ${minimumTrialDays} 天完整试卖期。` };
  }
  if (!validTerms(resource, command.terms)) return { error: '请选择资源商品并填写有效的计划价格、约束、目标与反馈指标。' };
  const matches = matchResource(state, resource.id, command.terms);
  const targetStoreIds = unique(command.targetStoreIds ?? matches.filter(match => match.status === 'eligible').map(match => match.storeId));
  if (targetStoreIds.some(storeId => !matches.some(match => match.storeId === storeId))) return { error: '计划含不可选门店。' };
  const plan: PlatformPlan = {
    id: command.planId, resourceId: resource.id, name: command.name.trim(), launchSource: command.launchSource,
    revision: (previous?.revision ?? 0) + 1, status: 'draft', startsOn, endsOn, targetStoreIds,
    createdAt: previous?.createdAt ?? state.clock.now, responses: {}, terms: command.terms,
  };
  return reply(state, plan, previous ? 'plan_draft_revised' : 'plan_drafted', 'operator',
    { launchSource: plan.launchSource, startsOn, endsOn, targetStoreIds });
}

function sameTargets(left: StoreId[], right: StoreId[]) {
  return left.length === right.length && left.every(storeId => right.includes(storeId));
}

function publishPlan(state: BusinessState, plan: PlatformPlan, command: Extract<PlatformCommand, { type: 'publish_plan' }>): PlatformResult {
  const targets = unique(command.targetStoreIds);
  if (plan.publishedAt && sameTargets(plan.targetStoreIds, targets)) return { duplicate: true };
  if (plan.status !== 'draft' || plan.startsOn < businessDate(state.clock.now)) return { error: '计划已处理或开始日期已过，请重新核对。' };
  const eligibleStoreIds = matchResource(state, plan.resourceId, plan.terms).filter(match => match.status === 'eligible').map(match => match.storeId);
  if (!targets.length || targets.some(id => !eligibleStoreIds.includes(id))) return { error: '请只选择已确认适配的目标门店。' };
  const responses = Object.fromEntries(targets.map(storeId => [storeId, { status: 'unseen' as const }]));
  return reply(state, { ...plan, status: 'published', publishedAt: state.clock.now, targetStoreIds: targets, eligibleStoreIds, responses },
    'plan_published', 'operator', { targetStoreIds: targets, eligibleStoreIds }, targets);
}

function responseFor(state: BusinessState, plan: PlatformPlan, command: StorePlanCommand) {
  if (!state.stores[command.storeId]) return undefined;
  return plan.responses[command.storeId];
}

function replyToStore(state: BusinessState, plan: PlatformPlan, storeId: StoreId, response: PlanResponse, eventType: string): PlatformResult {
  return reply(state, { ...plan, responses: { ...plan.responses, [storeId]: response } }, eventType, 'owner',
    { storeId, response }, [storeId, ...[response.cartId, response.taskId].filter((ref): ref is string => !!ref)]);
}

function acceptCampaign(state: BusinessState, data: StoreData, plan: PlatformPlan, skuId: SkuId | undefined) {
  const storeId = data.store.id;
  const task: Task = {
    id: `TASK-PLAN-${plan.id}-${plan.revision}-${storeId}`, storeId, planId: plan.id, type: 'campaign',
    skuId, status: 'pending', owner: 'owner', recommendationIds: [], issueIds: [],
    createdAt: state.clock.now, dueAt: `${plan.endsOn}T23:59:59+08:00`, dependencies: [], resultRefs: [],
  };
  const next = { ...state, stores: { ...state.stores, [storeId]: { ...data, tasks: [...data.tasks, task] } } };
  return { state: next, taskId: task.id };
}

function respondPlan(state: BusinessState, plan: PlatformPlan, command: Extract<PlatformCommand, { type: 'respond_plan' }>): PlatformResult {
  const { storeId, choice } = command;
  if (!['accept', 'decline', 'defer'].includes(choice)) return { error: '请选择有效的计划响应。' };
  const current = responseFor(state, plan, command);
  if (!current) return { error: '本店未收到此计划。' };
  const status = choice === 'accept' ? 'accepted' : choice === 'decline' ? 'declined' : 'deferred';
  const reason = command.reason?.trim() || undefined;
  if (status === 'accepted' && current.acceptedAt || status === 'declined' && current.declinedAt ||
      status === 'deferred' && current.status === 'deferred' && current.reason === reason) return { duplicate: true };
  if (!openPlan(plan) || businessDate(state.clock.now) > plan.endsOn || !current.seenAt ||
      current.status !== 'seen' && current.status !== 'deferred') return { error: '请先查看有效计划，再提交一次响应。' };
  const at = state.clock.now;
  const resource = state.resources.find(entry => entry.id === plan.resourceId);
  if (!resource) return { error: '平台资源不可用。' };
  if (choice === 'decline') return replyToStore(state, plan, storeId, { ...current, status, reason, declinedAt: at }, 'plan_declined');
  if (choice === 'defer') return replyToStore(state, plan, storeId, { ...current, status, reason, deferredAt: at }, 'plan_deferred');
  const data = state.stores[storeId];
  const match = matchStore(state, data, withPlanProduct(resource, plan.terms), plan.terms);
  if (match.status !== 'eligible') {
    return { error: '门店经营条件有变化，请核实资源适配后再采纳。' };
  }
  if (resource.type !== 'trial') {
    const campaign = acceptCampaign(state, data, plan, match.skuId);
    return replyToStore(campaign.state, plan, storeId, { ...current, status, reason, acceptedAt: at,
      taskId: campaign.taskId }, 'plan_accepted');
  }
  const applied = acceptPlatformTrial(state, storeId, plan, command.id);
  if ('error' in applied) return applied;
  const updated = applied.state.plans.find(item => item.id === plan.id) ?? plan;
  return replyToStore(applied.state, updated, storeId, { ...current, ...updated.responses[storeId], status, reason, acceptedAt: at,
    cartId: applied.cartId, taskId: applied.taskId }, 'plan_accepted');
}

export function applyPlatformCommand(state: BusinessState, command: PlatformCommand): PlatformResult {
  if (command.type === 'draft_plan') return draftPlan(state, command);
  const plan = state.plans.find(item => item.id === command.planId);
  if (!plan || plan.revision !== command.revision) return { error: '计划版本已变化，请打开当前计划。' };
  switch (command.type) {
    case 'publish_plan': return publishPlan(state, plan, command);
    case 'respond_plan': return respondPlan(state, plan, command);
    case 'view_plan': {
      const current = responseFor(state, plan, command);
      if (!current) return { error: '本店未收到此计划。' };
      if (current.seenAt) return { duplicate: true };
      if (!openPlan(plan) || businessDate(state.clock.now) > plan.endsOn || current.status !== 'unseen') {
        return { error: '此计划当前不可查看或响应。' };
      }
      return replyToStore(state, plan, command.storeId, { ...current, status: 'seen', seenAt: state.clock.now }, 'plan_viewed');
    }
    case 'withdraw_plan': {
      if (plan.status === 'withdrawn') return { duplicate: true };
      if (plan.status !== 'draft' && !openPlan(plan)) return { error: '计划当前无法撤回。' };
      const responses = Object.fromEntries(Object.entries(plan.responses).map(([storeId, response]) => [
        storeId, response && ['unseen', 'seen', 'deferred'].includes(response.status) ? { ...response, status: 'cancelled' as const } : response,
      ]));
      return reply(state, { ...plan, status: 'withdrawn', responses }, 'plan_withdrawn', 'operator');
    }
  }
}

export function selectStorePlans(state: BusinessState, storeId: StoreId): StorePlan[] {
  if (!state.stores[storeId]) return [];
  return state.plans.flatMap(({ responses, targetStoreIds: _targets, eligibleStoreIds: _matches, ...plan }) => {
    const response = responses[storeId];
    return response ? [{ ...plan, status: displayedStatus(state, plan), response: { ...response } }] : [];
  });
}

function displayedStatus(state: BusinessState, plan: Pick<PlatformPlan, 'status' | 'endsOn'>): PlatformPlan['status'] {
  const waitsForAction = plan.status === 'draft' || plan.status === 'published';
  return waitsForAction && businessDate(state.clock.now) > plan.endsOn ? 'expired' : plan.status;
}

export function selectOperatorPlan(state: BusinessState, planId: string, revision?: number): PlatformPlan | null {
  const plan = state.plans.find(item => item.id === planId && (revision === undefined || item.revision === revision));
  if (!plan) return null;
  const visible = (storeId: StoreId) => state.stores[storeId]?.store.authorization.operationSummary;
  const targetStoreIds = plan.targetStoreIds.filter(visible);
  const responses = Object.fromEntries(targetStoreIds.flatMap(storeId => {
    const response = plan.responses[storeId];
    if (!response) return [];
    const access = state.stores[storeId].store.authorization;
    const { cartId, ...details } = response;
    const visibleResponse = access.operationDetail ? { ...details, ...(access.purchasing && { cartId }) } : { status: response.status };
    return [[storeId, visibleResponse]];
  }));
  return { ...plan, status: displayedStatus(state, plan), targetStoreIds, eligibleStoreIds: plan.eligibleStoreIds?.filter(visible), responses };
}

export function selectOperatorPlans(state: BusinessState): PlatformPlan[] {
  return state.plans.flatMap(plan => {
    const visible = selectOperatorPlan(state, plan.id, plan.revision);
    return visible ? [visible] : [];
  });
}

export function selectPlanFunnel(state: BusinessState, planId: string, revision?: number): PlanFunnel | null {
  const plan = state.plans.find(item => item.id === planId && (revision === undefined || item.revision === revision));
  if (!plan) return null;
  const visible = (storeId: StoreId) => state.stores[storeId]?.store.authorization.operationSummary;
  const eligibleIds = plan.eligibleStoreIds ??
    matchResource(state, plan.resourceId, plan.terms).filter(match => match.status === 'eligible').map(match => match.storeId);
  const eligible = eligibleIds.filter(visible).length;
  const reachedIds = plan.targetStoreIds.filter(storeId => visible(storeId) && plan.responses[storeId]);
  const rows = reachedIds.flatMap(storeId => {
    const response = plan.responses[storeId];
    return response ? [response] : [];
  });
  const viewed = rows.filter(row => row.seenAt).length;
  const accepted = rows.filter(row => row.acceptedAt).length;
  const purchasing = unique([...(plan.publishedAt ? reachedIds : eligibleIds.filter(visible))]).filter(storeId =>
    state.stores[storeId]?.store.authorization.purchasing);
  const resource = state.resources.find(item => item.id === plan.resourceId);
  let draftAmountCents = 0;
  let confirmedCartAmountCents = 0;
  let orderAmountCents = 0;
  let receivedAmountCents = 0;
  for (const storeId of purchasing) {
    const data = state.stores[storeId];
    const cartId = plan.responses[storeId]?.cartId;
    if (!cartId) continue;
    const cart = data.carts.find(item => item.id === cartId);
    if (cart) {
      const total = cart.lines.filter(line => resource?.skuIds.includes(line.skuId))
        .reduce((sum, line) => sum + Math.round(line.units / line.packSize * line.costPerPackCents), 0);
      if (cart.status === 'editing') draftAmountCents += total;
      if (cart.status === 'confirmed') confirmedCartAmountCents += total;
    }
    for (const order of data.orders.filter(item => item.cartId === cartId && item.status !== 'cancelled')) {
      for (const line of order.lines.filter(item => resource?.skuIds.includes(item.skuId))) {
        orderAmountCents += Math.round((line.units - line.cancelledUnits) / line.packSize * line.costPerPackCents);
        receivedAmountCents += Math.round(line.receivedUnits / line.packSize * line.costPerPackCents);
      }
    }
  }
  return {
    eligible, reached: reachedIds.length, viewed, accepted, declined: rows.filter(row => row.declinedAt).length,
    deferred: rows.filter(row => row.deferredAt).length, started: rows.filter(row => row.startedAt).length,
    completed: rows.filter(row => row.completedAt).length, acceptanceRate: viewed ? accepted / viewed : null,
    draftAmountCents: purchasing.length ? draftAmountCents : null, confirmedCartAmountCents: purchasing.length ? confirmedCartAmountCents : null,
    orderAmountCents: purchasing.length ? orderAmountCents : null, receivedAmountCents: purchasing.length ? receivedAmountCents : null,
  };
}
