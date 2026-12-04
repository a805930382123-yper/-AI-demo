import { coordinatePurchase, dailyWindow, seasonalWindows, type PurchaseDecision } from './decisionEngine';
import { diagnoseSkuFacts, peerEvidence } from './diagnosis';
import { addDays, businessDate } from './time';
import type { BusinessState, DemandWindow, Issue, Recommendation, SkuId, StoreId } from './types';

export const recommendationRule = 'retail-decision-v1';

type Proposal = Pick<Recommendation, 'skuId' | 'type' | 'issueIds' | 'payload' | 'rationale' | 'dataVersion' | 'ruleVersion' | 'memoryRefs' | 'trace'>;
const inactiveIssue = (issue: Issue) => issue.status === 'resolved' || issue.status === 'dismissed';
const proposalKey = (rec: Pick<Recommendation, 'type' | 'skuId'>) => `${rec.type}:${rec.skuId}`;

function purchaseRationale(plan: PurchaseDecision, unit: string): string[] {
  return [
    `需求时窗合计 ${plan.totalDemand ?? '待核实'} ${unit}，当前可售 ${plan.onHand ?? '待核实'} ${unit}。`,
    `有效在途 ${plan.confirmedInTransit ?? '待核实'} ${unit}，已确认内部承诺 ${plan.committedUnits} ${unit}。`,
    `净需求 ${plan.rawDemand ?? '待核实'} ${unit}，按箱取整 ${plan.packs} 箱，预计 ${plan.amountCents / 100} 元。`,
    ...(plan.forecastExcludedSaleIds.length ? [`按已确认缺货证据排除 ${plan.forecastExcludedSaleIds.length} 条异常销量记录。`] : []),
  ];
}

function purchaseProposal(
  base: Proposal, type: 'replenish' | 'seasonal', plan: PurchaseDecision, window: DemandWindow, unit: string, windows?: DemandWindow[],
): Proposal {
  return {
    ...base, type, trace: plan, rationale: purchaseRationale(plan, unit),
    payload: { window, windows, packs: plan.packs, units: plan.units, amountCents: plan.amountCents, warnings: plan.alerts },
  };
}

export function calculateTrialQuote(state: BusinessState, storeId: StoreId, skuId: SkuId, pricePerPackCents?: number) {
  const data = state.stores[storeId];
  const product = state.products[skuId];
  const resource = state.resources.find(item => item.type === 'trial' && item.skuIds.includes(skuId));
  if (!data || !product || !resource) return null;
  const sample = peerEvidence(state, data, skuId).map(item => item.units).sort((left, right) => left - right);
  if (!sample.length) return null;
  const center = Math.floor(sample.length / 2);
  const median = sample.length % 2 ? sample[center] : (sample[center - 1] + sample[center]) / 2;
  const budget = data.store.constraints.trialBudgetBySku?.[skuId] ?? data.store.constraints.trialBudgetCents;
  const capacity = data.store.constraints.trialCapacityBySku?.[skuId] ?? data.store.constraints.trialCapacity;
  if (budget === null || capacity === null) return null;
  const costPerPackCents = pricePerPackCents ?? resource.costPerPackCents ?? product.costPerPackCents;
  const basePacks = Math.ceil(median / product.packSize);
  const memory = data.memories.filter(entry => entry.status === 'active' && entry.scope === 'first_trial' && entry.key === 'max_packs' &&
    typeof entry.value === 'number' && entry.value > 0 && (!entry.expiresAt || Date.parse(entry.expiresAt) > Date.parse(state.clock.now)));
  const packs = Math.min(basePacks, Math.floor(budget / costPerPackCents), Math.floor(capacity / product.packSize),
    ...memory.map(entry => Number(entry.value)));
  return { packs, basePacks, costPerPackCents, median, sampleSize: sample.length, budget, capacity, resourceId: resource.id,
    memoryRefs: memory.map(entry => `${entry.id}@${entry.version}`) };
}

function trialProposal(state: BusinessState, storeId: StoreId, base: Proposal): Proposal | null {
  const { skuId } = base;
  if (skuId === 'SKU-009' && !state.stores[storeId].demandSignals.some(signal => signal.confirmed && signal.subject === skuId)) return null;
  const quote = calculateTrialQuote(state, storeId, skuId);
  if (!quote?.packs) return null;
  const { packs, basePacks, median, sampleSize, budget, capacity, resourceId, memoryRefs, costPerPackCents } = quote;
  const product = state.products[skuId];
  return {
    ...base, type: 'trial', memoryRefs,
    payload: { packs, units: packs * product.packSize, amountCents: packs * costPerPackCents, resourceId,
      window: { from: businessDate(state.clock.now), to: businessDate(state.clock.now), source: 'trial', skuId } },
    rationale: [`${sampleSize} 家经营同品样本周销量中位数 ${median} ${product.retailUnit}，基础 ${basePacks} 箱。`,
      `新品预算 ${budget / 100} 元、预留 ${capacity} ${product.retailUnit}。`,
      ...(memoryRefs.length ? [`首次试卖记忆将数量约束为 ${packs} 箱。`] : []),
      '本建议依据店内需求和同类数据，平台推广的采纳独立记录。'],
  };
}

function createProposals(state: BusinessState, storeId: StoreId): Proposal[] {
  const data = state.stores[storeId];
  const proposals: Proposal[] = [];
  const visited = new Set<string>();
  const append = (value: Proposal) => {
    const key = proposalKey(value);
    if (visited.has(key)) return;
    visited.add(key);
    proposals.push(value);
  };
  for (const issue of data.issues) {
    if (!issue.skuId || inactiveIssue(issue)) continue;
    const skuId = issue.skuId;
    const product = state.products[skuId];
    const facts = diagnoseSkuFacts(state, storeId, skuId);
    const base: Proposal = { skuId, issueIds: [issue.id], type: 'verify', payload: {}, rationale: [],
      dataVersion: facts.stock?.total.version ?? data.ledgerVersion, ruleVersion: recommendationRule, memoryRefs: [] };

    if ((issue.type === 'stock_discrepancy' && issue.status === 'verify') || issue.type === 'missing_data') {
      append({ ...base, payload: { locationId: issue.locationIds[0] },
        rationale: [issue.type === 'stock_discrepancy' ? '库存可信度不足，先核对实际陈列与后仓。' : '补全必要数据后才能计算精确经营建议。'] });
    }
    if (issue.type === 'empty_shelf' && issue.status !== 'review') {
      const display = facts.display.find(item => item.fact.quantity === 0);
      const source = facts.backroom.find(item => (item.fact.quantity ?? 0) > 0);
      if (display && source) {
        const blockedBatchUnits = (facts.stock?.batches ?? []).filter(batch => batch.locationId === source.id &&
          (batch.status !== 'sellable' || batch.expiresOn < businessDate(state.clock.now))).reduce((sum, batch) => sum + batch.quantity, 0);
        const available = source.fact.quantity! - blockedBatchUnits;
        const daily = facts.dailyDemand ?? product.packSize;
        const units = Math.min(Math.ceil(daily / 2), available);
        if (units > 0) {
          append({ ...base, type: 'shelf_transfer', payload: { units, locationId: display.id, fromLocationId: source.id },
            rationale: [`货架 0 ${product.retailUnit}、后仓可售 ${available} ${product.retailUnit}，先补架 ${units} ${product.retailUnit}。`,
              ...(facts.dailyDemand === null ? [] : [`预测 ${facts.dailyDemand} ${product.retailUnit}/天，覆盖 ${facts.coverageDays} 天。`]),
              ...(facts.gap === 0 ? ['现货与及时在途覆盖需求，新增采购 0 箱。'] : [])] });
        }
      }
    }
    if (issue.type === 'slow_sales' && issue.status !== 'review' &&
      !data.pauses?.some(pause => pause.skuId === skuId && Date.parse(pause.until) > Date.parse(state.clock.now))) {
      append({ ...base, type: 'pause', payload: { days: 14 }, rationale: [
        `近 28 天销量 ${facts.sales.total} ${product.retailUnit}，库存覆盖 ${Number.isFinite(facts.stockDays) ? Math.floor(facts.stockDays!) + ' 天' : '暂无法消化'}。`,
        '确认后暂停常规采购 14 天，并建立到期复核。库存数量保留。',
      ] });
    }
    if (issue.type === 'near_expiry' || issue.type === 'expired') {
      const overdue = issue.type === 'expired';
      const batches = overdue ? facts.batches.overdue : facts.batches.near;
      if (batches.length) append({ ...base, type: 'expiry', payload: { units: batches.reduce((sum, batch) => sum + batch.quantity, 0),
        ...(!overdue && { p2: true }) }, rationale: [overdue ? '已过期批次应隔离下架，确认后再处理损耗。' :
          '核实这些批次的剩余数量和效期。完整盘活作为扩展示范。', `批次依据 ${batches.map(batch => `${batch.id} ${batch.expiresOn}`).join('、')}。`] });
    }
    if (issue.type === 'category_opportunity') {
      const trial = trialProposal(state, storeId, base);
      if (trial) append(trial);
    }
    if (issue.type === 'stock_shortage' && issue.status !== 'review') {
      const window = dailyWindow(state, storeId, skuId);
      if (window) {
        const paused = data.pauses?.some(pause => pause.skuId === skuId && Date.parse(pause.until) > Date.parse(state.clock.now));
        const plan = coordinatePurchase(state, storeId, skuId, [window], { allowPausedDaily: paused });
        if (plan.packs > 0) {
          const proposal = purchaseProposal(base, 'replenish', plan, window, product.retailUnit);
          append(paused ? { ...proposal, payload: { ...proposal.payload, pauseExceptionRequired: true },
            rationale: ['当前处于暂停进货期。本次缺货与暂停冲突，需要店主单独确认例外。', ...proposal.rationale] } : proposal);
        }
      }
    }
    if (issue.type === 'seasonal_demand') {
      const windows = seasonalWindows(state, storeId, skuId);
      const seasonal = windows.find(window => window.source === 'seasonal');
      if (seasonal) {
        const plan = coordinatePurchase(state, storeId, skuId, windows);
        if (plan.packs > 0) append(purchaseProposal(base, 'seasonal', plan, seasonal, product.retailUnit, windows));
      }
    }
  }
  for (const [id, estimate] of Object.entries(data.salesEstimates ?? {})) {
    const skuId = id as SkuId;
    const facts = diagnoseSkuFacts(state, storeId, skuId);
    if (facts.dailyDemand !== null || facts.sellable === null || !estimate?.noInTransit) continue;
    const product = state.products[skuId];
    const window: DemandWindow = { from: businessDate(state.clock.now), to: businessDate(addDays(state.clock.now, facts.coverageDays - 1)),
      source: 'daily', skuId, unitsPerDay: estimate.dailyUnits };
    const plan = coordinatePurchase(state, storeId, skuId, [window], { estimatedDailyDemand: estimate.dailyUnits, assumeNoTransit: true });
    if (plan.packs <= 0) continue;
    const base: Proposal = { skuId, type: 'replenish', issueIds: data.issues.filter(issue => issue.type === 'missing_data' && !inactiveIssue(issue))
      .filter(issue => !issue.skuId || issue.skuId === skuId).map(issue => issue.id), payload: {}, rationale: [],
      dataVersion: facts.stock?.total.version ?? data.ledgerVersion, memoryRefs: [], ruleVersion: recommendationRule };
    const rec = purchaseProposal(base, 'replenish', plan, window, product.retailUnit);
    append({ ...rec, payload: { ...rec.payload, estimateOnly: true }, rationale: [
      `店主估计 ${estimate.dailyUnits} ${product.retailUnit}/天，现货和在途按提供的最新事实参考。`, ...rec.rationale,
      '估算参考。预算和容量待确认，暂不能生成采购任务。',
    ] });
  }
  return proposals;
}

function sameCalculation(left: Recommendation, right: Proposal) {
  const input = ({ skuId, type, issueIds, payload, rationale, dataVersion, ruleVersion, memoryRefs, trace }: Proposal) => ({
    skuId, type, issueIds, payload, rationale, dataVersion, ruleVersion, memoryRefs,
    trace: trace && { ...trace, weather: type === 'seasonal' ? trace.weather : undefined },
  });
  return JSON.stringify(input(left)) === JSON.stringify(input(right));
}

export function recomputeRecommendations(state: BusinessState, storeId: StoreId): BusinessState {
  const data = state.stores[storeId];
  const now = state.clock.now;
  const candidates = new Map(createProposals(state, storeId).map(rec => [proposalKey(rec), rec]));
  const latest = new Map(data.recommendations.filter(rec => rec.source !== 'platform').map(rec => [proposalKey(rec), rec]));
  const recommendations = data.recommendations.map(rec => {
    if (rec.status !== 'pending' || latest.get(proposalKey(rec)) !== rec) return rec;
    const candidate = candidates.get(proposalKey(rec));
    return candidate && sameCalculation(rec, candidate) && Date.parse(rec.validUntil) > Date.parse(now)
      ? rec : { ...rec, status: 'superseded' as const };
  });
  for (const [key, candidate] of candidates) {
    const prior = latest.get(key);
    if ((prior?.status === 'deferred' || prior?.status === 'declined') && prior.decision?.deferUntil &&
      Date.parse(prior.decision.deferUntil) > Date.parse(now)) continue;
    if (prior && prior.status !== 'superseded' && sameCalculation(prior, candidate) &&
      (prior.status === 'accepted' || prior.status === 'declined' && !prior.decision?.deferUntil || prior.status === 'task' ||
        (prior.status === 'pending' && Date.parse(prior.validUntil) > Date.parse(now)))) continue;
    const revision = (prior?.revision ?? 0) + 1;
    recommendations.push({
      ...candidate, id: `REC-${storeId}-${candidate.type}-${candidate.skuId}-${revision}`, storeId,
      revision, status: 'pending', validUntil: addDays(now, 2), supersedes: prior?.id,
    });
  }
  if (recommendations.length === data.recommendations.length && recommendations.every((rec, index) => rec === data.recommendations[index])) return state;
  return { ...state, stores: { ...state.stores, [storeId]: { ...data, recommendations } } };
}

export function recommendationWindows(rec: Recommendation): DemandWindow[] {
  return rec.payload.windows ?? (rec.payload.window ? [rec.payload.window] : []);
}
