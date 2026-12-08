import type { BusinessState } from './businessState';
import { dayMs, historicalWindow, resolveUpcomingHoliday } from './dates.ts';
import { coordinatePurchase, dateAfter, regularDemand } from './purchasePlanning.ts';
import { trialInputs } from './trialContext.ts';
import type { DemandDay, Issue, Product, Recommendation, RecommendationKind, StoreLedger } from './types';

const ruleVersion = 'retail-rules-3.1';

type Candidate = Omit<Recommendation, 'recommendationId' | 'status' | 'revision' | 'supersedes' | 'decision'>;

export function refreshRecommendations(ledger: StoreLedger, state: Pick<BusinessState, 'clock' | 'products' | 'peerSamples' | 'resources' | 'seasonalForecasts'>,
  restoredRecommendationId?: string): StoreLedger {
  const now = state.clock.now;
  const { firstDay, today } = historicalWindow(now);
  const upcomingHoliday = resolveUpcomingHoliday(now);
  const candidates: Candidate[] = [];
  const opportunities: Issue[] = [];
  const open = ledger.issues.filter(issue => issue.status !== 'resolved' && issue.status !== 'excluded');
  const { store } = ledger;
  const base = (product: Product, type: RecommendationKind, title: string, unique: string = product.skuId): Candidate => ({
    type, title: product.name + title, skuId: product.skuId, storeId: store.storeId, subjectKey: type + '/' + unique,
    dataVersion: ledger.ledgerVersion, ruleVersion, memoryRefs: [], validUntil: now + dayMs,
    linkedIssueIds: [], evidenceRefs: [], rationale: [], payload: {}, confidence: 'verified',
    priority: type === 'quarantine' ? 'urgent' : ['replenish', 'verify', 'shelf'].includes(type) ? 'today' : type === 'trial' ? 'opportunity' : 'plan',
  });

  for (const product of state.products) {
    const { skuId, retailUnit, name } = product;
    const assortment = ledger.assortment.find(row => row.skuId === skuId);
    const inStore = assortment?.status === 'active' || assortment?.status === 'trial';
    const item = ledger.inventory.find(row => row.skuId === skuId);
    const issues = open.filter(row => row.skuId === skuId);
    const findIssue = (type: string) => issues.find(row => row.type === type);
    const window = ledger.sales.filter(row => row.skuId === skuId && row.date >= firstDay && row.date < today);
    const { covered, sold, dailyUnits, coverageDays, excludedDays, days: regularDays } = regularDemand(ledger, product, now, window);
    const actual = item?.total.quality === 'effective' || item?.total.quality === 'estimated' ? item.total.quantity : null;
    const shelf = findIssue('shelf-gap');
    const anomaly = [...ledger.issues].reverse().find(row => row.skuId === skuId && row.type === 'stock-anomaly' && row.status === 'resolved');
    const paused = ledger.purchasePauses.some(row => row.skuId === skuId && row.until > now);
    const verify = findIssue('stock-anomaly') ?? findIssue('verify-stock');

    if (verify) candidates.push({ ...base(product, 'verify', '需要核验'), confidence: 'pending',
      linkedIssueIds: [verify.issueId], evidenceRefs: verify.evidenceRefs, rationale: [verify.detail] });

    if (inStore && actual !== null && regularDays.length && !paused) {
      const purchase = coordinatePurchase(ledger, product, regularDays, now);
      if (purchase.netUnits > 0 || shelf || anomaly) {
        candidates.push({ ...base(product, 'replenish', purchase.recommendedPacks ? '补货建议' : '在途可覆盖'),
          confidence: item?.total.quality === 'estimated' ? 'estimated' : 'verified',
          linkedIssueIds: issues.filter(issue => ['stock-shortage', 'shelf-gap', 'stock-difference'].includes(issue.type)).map(issue => issue.issueId),
          evidenceRefs: [item!.total.eventId, ...window.map(row => row.eventId)],
          payload: { dailyUnits, coveredDays: covered, excludedDays, coverageDays, safetyUnits: purchase.safetyUnits }, purchase,
          rationale: [`近 28 天记录售出 ${sold} ${retailUnit}，日需求 ${dailyUnits} ${retailUnit}，覆盖 ${coverageDays} 天。`,
            ...(excludedDays ? [`已核验缺货，排除 ${excludedDays} 个异常零销量日。`] : [])],
        });
      }
    }

    if (shelf && actual !== null && dailyUnits !== null && item) {
      const from = item.positions.find(row => row.scope === 'location' && ledger.locations.some(location => location.locationId === row.locationId && location.type === 'backroom'));
      const to = item.positions.find(row => row.scope === 'location' && row.quality === 'effective' && row.quantity === 0 &&
        ledger.locations.some(location => location.locationId === row.locationId && location.type === 'display'));
      if (from?.scope === 'location' && to?.scope === 'location' && (from.quantity ?? 0) > 0) {
        const capacity = ledger.locations.find(location => location.locationId === to.locationId)?.capacity ?? Infinity;
        const units = Math.min(from.quantity!, Math.ceil(dailyUnits / 2), capacity);
        if (units > 0) candidates.push({ ...base(product, 'shelf', '补架建议'), linkedIssueIds: [shelf.issueId],
          evidenceRefs: shelf.evidenceRefs, payload: { units, fromLocationId: from.locationId, toLocationId: to.locationId },
          rationale: [`货架为 0，后仓有 ${from.quantity} ${retailUnit}，按半日需求先补 ${units} ${retailUnit}。`] });
      }
    }

    const slow = findIssue('slow-stock');
    if (slow && !paused) candidates.push({ ...base(product, 'pause', '暂停进货建议'), linkedIssueIds: [slow.issueId], evidenceRefs: slow.evidenceRefs,
      payload: { pauseDays: 14 }, rationale: [slow.detail, '减少新增库存，14 天后复核。'] });

    for (const issue of issues.filter(row => row.type === 'expiring-batch' || row.type === 'expired-batch')) {
      const batch = item?.batches.find(row => row.batchId === issue.subjectKey);
      if (!batch) continue;
      const expired = issue.type === 'expired-batch';
      candidates.push({ ...base(product, expired ? 'quarantine' : 'expiry', expired ? '下架隔离提醒' : '临期核对提醒', skuId + '/' + batch.batchId),
        linkedIssueIds: [issue.issueId], evidenceRefs: [batch.batchId], payload: { units: batch.quantity, batchId: batch.batchId,
          expiresAt: batch.expiresAt, expansion: expired ? null : 'P2' },
        rationale: [`批次 ${batch.batchId} 共 ${batch.quantity} ${retailUnit}，到期日 ${batch.expiresAt}。`,
          expired ? '停止销售并隔离该批次。' : '先核对可售批次，促销清货属于 P2 扩展。'],
      });
    }

    const seasonal = state.seasonalForecasts.find(row => row.storeId === store.storeId && row.skuId === skuId &&
      row.days[0]?.date === upcomingHoliday?.start && row.days.at(-1)?.date === upcomingHoliday?.end);
    const future = seasonal?.days.filter(day => day.date >= today);
    if (inStore && actual !== null && future?.length) {
      const preHoliday: DemandDay[] = [];
      const preHolidayDaily = dailyUnits ?? seasonal?.recentDailyUnits;
      if (preHolidayDaily !== undefined) {
        for (let date = today; date < seasonal!.days[0].date; date = dateAfter(date, 1)) {
          preHoliday.push({ date, units: preHolidayDaily, kind: 'daily' });
        }
      }
      const purchase = coordinatePurchase(ledger, product, [...regularDays,
        ...preHoliday,
        ...future.map(day => ({ date: day.date, units: day[ledger.weather], kind: 'holiday' as const }))], now);
      candidates.push({ ...base(product, 'holiday', '节日备货建议'), confidence: item?.total.quality === 'estimated' ? 'estimated' : 'verified',
        linkedIssueIds: issues.filter(issue => issue.type === 'stock-shortage').map(issue => issue.issueId),
        payload: { weather: ledger.weather, forecastId: seasonal!.forecastId, dailyUnits, coverageDays, safetyUnits: purchase.safetyUnits },
        evidenceRefs: [seasonal!.forecastId, item!.total.eventId, ...window.map(row => row.eventId)],
        rationale: ['节日预测覆盖重叠日期，非重叠日期合并。采用模拟天气与节日需求。'], purchase,
      });
    }

    const estimate = ledger.salesEstimates.find(row => row.skuId === skuId);
    if (inStore && actual !== null && covered === 0 && estimate?.noIncoming) {
      const demand = Array.from({ length: coverageDays }, (_, i): DemandDay => ({ date: dateAfter(today, i), units: estimate.dailyUnits, kind: 'daily' }));
      const purchase = coordinatePurchase(ledger, product, demand, now);
      candidates.push({ ...base(product, 'estimate', '估算补货参考'), confidence: 'estimated',
        rationale: ['使用店主估计销量和确认的无在途信息。预算和容量确认前仅供参考。'],
        payload: { dailyUnits: estimate.dailyUnits, coverageDays }, purchase, evidenceRefs: [estimate.eventId, item!.total.eventId],
      });
    }

    if (!ledger.assortmentComplete || inStore || assortment?.status === 'historical') continue;
    const resource = state.resources.find(row => row.status === 'available' && row.trialDays && row.skuIds.includes(skuId)) ??
      state.resources.find(row => row.status === 'available' && row.initialPacks && row.skuIds.includes(skuId));
    if (!resource || (resource.start && resource.start > today) || (resource.end && resource.end < today)) continue;
    const { signals, benchmark: { operated: peers, median }, memory, capacity: trialCapacity, budget, packCostCents, maxPacks } =
      trialInputs(state, ledger, product, resource);
    if (!signals.length || median === null) continue;
    const basePacks = Math.ceil(median / product.packSize);
    const purchase = coordinatePurchase(ledger, product, [{ date: dateAfter(today, 1), units: Math.ceil(median), kind: 'trial' }], now,
      { startingUnits: 0, capacity: trialCapacity, maxPacks, packCostCents, leadDays: 1 });
    const reasons = [`门店有 ${signals.length} 条顾客需求，${peers.length} 家经营样本每周销量中位数 ${median} ${retailUnit}。`];
    if (budget === null || trialCapacity === null) reasons.push('预算或货架空间待核验。');
    else if (maxPacks < 1) reasons.push('现有预算、空间或记忆约束不足一箱。');
    if (memory) reasons.push('已应用首次新品试卖数量约束。');
    const evidenceRefs = [resource.resourceId, ...signals.map(row => row.signalId), ...peers.map(row => row.sampleId)];
    const issueId = `${store.storeId}/category-opportunity/${skuId}`;
    const previousIssue = ledger.issues.find(row => row.issueId === issueId);
    opportunities.push({ issueId, storeId: store.storeId, type: 'category-opportunity', subjectKey: skuId, skuId, title: `${name}品类机会`,
      detail: reasons[0], locationIds: [], evidenceRefs, diagnosisScopes: ['focus', 'full'], severity: 'opportunity', status: 'confirmed',
      openedAt: previousIssue?.openedAt ?? now, updatedAt: now });
    candidates.push({ ...base(product, 'trial', '试卖候选'), confidence: maxPacks ? 'verified' : 'pending', purchase,
      evidenceRefs, linkedIssueIds: [issueId],
      memoryRefs: memory ? [memory.memoryId + '/' + memory.version] : [], rationale: reasons,
      payload: { median, basePacks, maxPacks, trialDays: resource.trialDays ?? 7, resourceId: resource.resourceId, label: name },
    });
  }

  const recommendations = [...ledger.recommendations];
  const activeKeys = new Set(candidates.map(row => row.subjectKey));
  const comparable = (row: Candidate | Recommendation) => JSON.stringify([
    row.title, row.payload, row.purchase, row.evidenceRefs, row.linkedIssueIds, row.memoryRefs, row.confidence, row.rationale,
  ]);
  for (const candidate of candidates) {
    const previous = [...recommendations].reverse().find(row => row.subjectKey === candidate.subjectKey);
    if (previous?.status === 'pending' && previous.validUntil > now && comparable(previous) === comparable(candidate)) continue;
    if (previous?.status === 'task-created' && comparable(previous) === comparable(candidate) && ledger.tasks.some(task =>
      task.linkedRecommendationIds.includes(previous.recommendationId) && task.status !== 'cancelled')) continue;
    if ((previous?.status === 'declined' || previous?.status === 'deferred') && (previous.decision?.until ?? 0) > now &&
      previous.recommendationId !== restoredRecommendationId) continue;
    if (previous?.status === 'pending') recommendations[recommendations.indexOf(previous)] = {
      ...previous, status: previous.validUntil <= now ? 'expired' : 'superseded',
    };
    const revision = (previous?.revision ?? 0) + 1;
    recommendations.push({ ...candidate, revision, status: 'pending',
      recommendationId: `${store.storeId}/${candidate.subjectKey}/${revision}`, supersedes: previous?.recommendationId });
  }
  const opportunityIds = new Set(opportunities.map(row => row.issueId));
  const issues = [...ledger.issues.filter(row => !opportunityIds.has(row.issueId)).map<Issue>(row =>
    row.type === 'category-opportunity' && row.status !== 'resolved' ? { ...row, status: 'resolved', updatedAt: now } : row), ...opportunities];
  return { ...ledger, issues, recommendations: recommendations.map(row => row.status === 'pending' && (!row.payload.planId || row.validUntil <= now) && !activeKeys.has(row.subjectKey)
    ? { ...row, status: row.validUntil <= now ? 'expired' : 'superseded' } : row) };
}
