import type { BusinessState } from './businessState';
import { dayMs, simulationDay } from './dates.ts';
import { changeDecision } from './decisionCommands.ts';
import type { PlatformCommand } from './events';
import { coordinatePurchase, dateAfter } from './purchasePlanning.ts';
import { trialInputs } from './trialContext.ts';
import type { PlatformMatch, PlatformPlan, PlatformResource, Recommendation, StoreId, StoreLedger, Task } from './types';

export function latestResourcePlan(plans: PlatformPlan[], resourceId: string) {
  // When replay restores older duplicates, keep an already published family ahead of unused drafts.
  const family = plans.find(plan => plan.resourceId === resourceId && plan.responses.length) ?? plans.find(plan => plan.resourceId === resourceId);
  return family && [...plans].reverse().find(plan => plan.planId === family.planId);
}

export function matchResource(state: BusinessState, resource: PlatformResource, legacyPromotion = false): PlatformMatch[] {
  const today = simulationDay(state.clock.now);
  const product = state.products.find(row => row.skuId === resource.skuIds[0]);
  return state.stores.map(ledger => {
    const { storeId, authorization } = ledger.store;
    const result = (status: PlatformMatch['status'], reason: string, evidenceRefs: string[] = []): PlatformMatch =>
      ({ storeId, status, reason, evidenceRefs });
    if (!product || resource.status !== 'available' || (resource.start && today < resource.start) || (resource.end && today > resource.end)) {
      return result('excluded', '资源当前不可用。');
    }
    if (!resource.initialPacks && resource.expansion !== 'P2') return result('excluded', '该资源通过日常与节日采购使用。');
    if (!ledger.assortmentComplete) return result('pending', '在售、需求、预算或空间待核验。');
    if (!authorization.includes('operations') || !authorization.includes('ledger') || (resource.initialPacks && !authorization.includes('purchase'))) {
      return result('excluded', '门店未授权所需的运营、货盘或采购范围。');
    }
    const assortment = ledger.assortment.find(row => row.skuId === product.skuId);
    const operated = assortment?.status === 'active' || assortment?.status === 'trial';
    if (!resource.initialPacks) {
      const stock = ledger.inventory.find(row => row.skuId === product.skuId)?.total;
      if (!operated || stock?.quality !== 'effective' || stock.quantity === null || stock.quantity <= 0) {
        return result('pending', '先核验在售状态和可用于活动的实盘库存。');
      }
      if (legacyPromotion) return result('eligible', '在售商品有实盘库存，可预览 P2 促销与陈列活动。', [stock.eventId]);
      const slow = ledger.issues.find(issue => issue.type === 'slow-stock' && issue.skuId === product.skuId &&
        issue.status !== 'resolved' && issue.status !== 'excluded');
      if (!slow) return result('excluded', '暂无已记录的慢销积压，暂不安排库存优化活动。', [stock.eventId]);
      return result('eligible', `${slow.detail} 可安排促销与陈列活动。`, [...new Set([stock.eventId, ...slow.evidenceRefs])]);
    }
    if (operated) return result('excluded', '门店已经营该商品。');
    if (assortment?.status === 'unknown' || assortment?.status === 'historical') return result('pending', '该商品在售状态待核验。');
    const { signals, benchmark, capacity, budget, maxPacks, memory } = trialInputs(state, ledger, product, resource);
    const refs = [resource.resourceId, ...signals.map(row => row.signalId), ...benchmark.operated.map(row => row.sampleId),
      ...(memory ? [memory.memoryId + '/' + memory.version] : [])];
    if (!signals.length || benchmark.median === null || capacity === null || budget === null) {
      return result('pending', '顾客需求、已经营样本、预算或货架空间不足以判断。', refs);
    }
    const packs = Math.min(resource.initialPacks, Math.ceil(benchmark.median / product.packSize), maxPacks);
    const quote = coordinatePurchase(ledger, product, [{ date: dateAfter(today, 1), units: packs * product.packSize, kind: 'trial' }], state.clock.now,
      { startingUnits: 0, capacity, maxPacks: packs, packCostCents: resource.packPriceCents, leadDays: 1 });
    const available = packs > 0 && quote.orderPacks > 0 && !quote.blockers.length;
    return { ...result(available ? 'eligible' : 'excluded', available ? `有 ${signals.length} 条顾客需求，${benchmark.operated.length}/${benchmark.total} 家样本经营，中位数 ${benchmark.median}；预算 ¥${budget / 100}，空间 ${capacity} ${product.retailUnit}。`
      : quote.blockers.join('；') || '预算、货架空间或首次试卖记忆不足一箱。', refs),
      demandCount: signals.length, median: benchmark.median, packs: available ? quote.orderPacks : 0 };
  });
}

export function canReconsiderPlatformPlan(state: BusinessState, plan: Pick<PlatformPlan, 'planId' | 'revision' | 'resourceId'>, storeId: StoreId, restoreHistory = false) {
  const current = latestResourcePlan(state.plans, plan.resourceId);
  const today = simulationDay(state.clock.now);
  if (!current || current.planId !== plan.planId || current.revision !== plan.revision || current.status !== 'published' ||
    today < current.start || today > current.end || !current.responses.some(row => row.storeId === storeId && row.status === 'declined')) return false;
  const ledger = state.stores.find(row => row.store.storeId === storeId);
  const resource = state.resources.find(row => row.resourceId === plan.resourceId);
  if (!ledger || !resource || !matchResource(state, resource, restoreHistory).some(row => row.storeId === storeId && row.status === 'eligible')) return false;
  const ordered = ledger.orders.some(order => order.lines.some(line =>
    (line.planId === current.planId && line.planRevision === current.revision) ||
    (line.trial && current.skuIds.includes(line.skuId) && order.status !== 'cancelled' && line.units > line.cancelledUnits)));
  const started = ledger.tasks.some(task => ['working', 'completed'].includes(task.status) &&
    ((task.payload.planId === current.planId && task.payload.planRevision === current.revision) ||
      (task.type === 'trial' && current.skuIds.some(skuId => skuId === task.payload.skuId))));
  return !ordered && !started;
}

export function changePlatform(state: BusinessState, command: PlatformCommand, eventId: string, restoreHistory = false):
  { reason: string } | { state: BusinessState; plan: PlatformPlan; entityRefs: string[] } {
  const now = state.clock.now;
  const today = simulationDay(now);
  const current = [...state.plans].reverse().find(row => row.planId === command.planId);
  const save = (plan: PlatformPlan, ledger?: StoreLedger, entityRefs: string[] = []) => ({ plan, entityRefs,
    state: { ...state, plans: plan.revision === current?.revision ? state.plans.map(row => row === current ? plan : row) : [...state.plans, plan],
      stores: ledger ? state.stores.map(row => row.store.storeId === ledger.store.storeId ? ledger : row) : state.stores } });
  if (command.type === 'draft-platform-plan') {
    const resource = state.resources.find(row => row.resourceId === command.resourceId);
    if (!resource || (!resource.initialPacks && resource.expansion !== 'P2')) return { reason: '请选择可用于试卖或 P2 活动的资源。' };
    const latest = latestResourcePlan(state.plans, resource.resourceId);
    if (!restoreHistory && latest && current !== latest) return { reason: '该资源已有运营计划，请打开已有计划。' };
    if (command.planId && (!current || current.status !== 'withdrawn' || current.revision !== command.revision || current.resourceId !== resource.resourceId)) {
      return { reason: '请先撤回当前版本，再创建新版本。' };
    }
    const matches = matchResource(state, resource);
    return save({ planId: current?.planId ?? 'plan-' + eventId, revision: (current?.revision ?? 0) + 1,
      resourceId: resource.resourceId, skuIds: resource.skuIds, origin: command.origin, matches, start: today,
      end: dateAfter(today, (resource.trialDays ?? 7) - 1), targetStores: matches.filter(row => row.status === 'eligible').map(row => row.storeId),
      status: 'draft', responses: [] });
  }
  if (!current || current.revision !== command.revision) return { reason: '计划版本有变化，请查看最新版本。' };
  const resource = state.resources.find(row => row.resourceId === current.resourceId)!;
  if (!restoreHistory && current !== latestResourcePlan(state.plans, resource.resourceId)) return { reason: '该资源已有现行计划，请打开该计划。' };
  if (command.type === 'publish-platform-plan') {
    if (current.status !== 'draft') return { reason: '该版本已发布或撤回。' };
    const matches = matchResource(state, resource);
    const targetStores = [...new Set(command.targetStores)];
    if (restoreHistory && resource.expansion === 'P2') {
      for (const previous of matchResource(state, resource, true)) {
        const index = matches.findIndex(row => row.storeId === previous.storeId);
        if (targetStores.includes(previous.storeId) && matches[index].status !== 'eligible' && previous.status === 'eligible') matches[index] = previous;
      }
    }
    if (!targetStores.length || targetStores.some(id => !matches.some(row => row.storeId === id && row.status === 'eligible'))) {
      return { reason: '仅可发布给当前适配并已授权的门店。' };
    }
    return save({ ...current, matches, targetStores, status: 'published', start: today, end: dateAfter(today, (resource.trialDays ?? 7) - 1),
      responses: targetStores.map(storeId => ({ storeId, eventId, status: 'unseen', occurredAt: now })) }, undefined, targetStores);
  }
  if (command.type === 'withdraw-platform-plan') {
    if (current.status !== 'draft' && current.status !== 'published') return { reason: '该版本已撤回。' };
    return save({ ...current, status: 'withdrawn' });
  }
  const ledger = state.stores.find(row => row.store.storeId === command.storeId);
  const response = current.responses.find(row => row.storeId === command.storeId);
  if (!ledger || current.status !== 'published' || today > current.end || !response || !ledger.store.authorization.includes('operations')) {
    return { reason: '本店暂无可响应的该版本计划。' };
  }
  const respond = (status: typeof response.status, reason?: string) => ({ ...current, responses: current.responses.map(row => row === response ?
    { ...row, status, reason, occurredAt: now, eventId, viewedEventId: row.viewedEventId ?? (status === 'viewed' ? eventId : undefined) } : row) });
  if (command.action === 'view') return response.status === 'unseen' ? save(respond('viewed')) : { reason: '本版本已查看。' };
  const reason = command.reason?.trim();
  if (reason && reason.length > 400) return { reason: '拒绝原因最多 400 字。' };
  if (command.action === 'note-decline-reason') {
    if (response.status !== 'declined' || response.reason || !reason) return { reason: '仅可为未填写原因的已拒绝活动补充反馈。' };
    return save({ ...current, responses: current.responses.map(row => row === response ? { ...row, reason } : row) });
  }
  if (command.action === 'reconsider') {
    return canReconsiderPlatformPlan(state, current, command.storeId, restoreHistory) ? save(respond('viewed')) : { reason: '该活动当前无法重新考虑。' };
  }
  if (response.status !== 'viewed') return { reason: '请先查看计划，并在待决定状态下响应。' };
  if (command.action === 'decline') return save(respond('declined', reason));

  let match = matchResource(state, resource).find(row => row.storeId === command.storeId)!;
  if (restoreHistory && resource.expansion === 'P2' && match.status !== 'eligible') {
    match = matchResource(state, resource, true).find(row => row.storeId === command.storeId)!;
  }
  if (match.status !== 'eligible') return { reason: match.reason };
  const skuId = current.skuIds[0];
  const planRef = `${current.planId}/${current.revision}`;
  const payload = { planId: current.planId, planRevision: current.revision, resourceId: resource.resourceId, skuId };
  if (!resource.initialPacks) {
    const task: Task = { taskId: 'task-' + eventId, storeId: command.storeId, type: 'promotion', ownerRole: 'owner', status: 'pending',
      linkedIssueIds: [], linkedRecommendationIds: [], dependencies: [], resultRefs: [], evidenceRefs: [planRef, ...match.evidenceRefs],
      createdAt: now, dueAt: now + dayMs, payload };
    return save(respond('accepted'), { ...ledger, tasks: [...ledger.tasks, task] }, [task.taskId]);
  }
  if (ledger.carts.some(cart => ['editing', 'review', 'confirmed', 'handed-off'].includes(cart.status) &&
    cart.lines.some(line => line.skuId === skuId && line.trial) && (cart.status !== 'handed-off' ||
      ledger.orders.some(order => order.cartId === cart.cartId && !['completed', 'cancelled'].includes(order.status))))) {
    return { reason: '本商品已有采购草稿或待履约试卖订单，请先在采购页处理。' };
  }
  const product = state.products.find(row => row.skuId === skuId)!;
  const { capacity, packCostCents, memory } = trialInputs(state, ledger, product, resource);
  const packs = match.packs!;
  const purchase = coordinatePurchase(ledger, product, [{ date: dateAfter(today, 1), units: packs * product.packSize, kind: 'trial' }], now,
    { startingUnits: 0, capacity, maxPacks: packs, packCostCents, leadDays: 1 });
  const recommendation: Recommendation = { skuId, recommendationId: `${command.storeId}/${planRef}/${skuId}`, storeId: command.storeId,
    type: 'trial', subjectKey: `platform/${planRef}/${skuId}`, title: `彩华推广 · ${resource.name}`, priority: 'opportunity', confidence: 'verified',
    linkedIssueIds: [], evidenceRefs: [planRef, ...match.evidenceRefs], rationale: [match.reason], purchase,
    payload: { ...payload, maxPacks: packs, trialDays: resource.trialDays ?? 7 }, dataVersion: ledger.ledgerVersion, ruleVersion: 'platform-match/1',
    memoryRefs: memory ? [memory.memoryId + '/' + memory.version] : [], status: 'pending', revision: 1,
    validUntil: Date.parse(current.end + 'T00:00:00+08:00') + dayMs };
  const withOffer = { ...ledger, recommendations: [...ledger.recommendations, recommendation] };
  const changed = changeDecision(withOffer, state, { type: 'add-to-cart', storeId: command.storeId,
    recommendationId: recommendation.recommendationId, revision: 1 }, eventId);
  if ('reason' in changed) return changed;
  return save(respond('accepted'), changed.ledger, changed.newEntityIds);
}
