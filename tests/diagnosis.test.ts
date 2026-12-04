import { describe, expect, it } from 'vitest';
import { diagnosisEvidence, diagnoseSkuFacts, recomputeIssues, selectDiagnosis } from '../src/domain/diagnosis';
import type { BusinessState, IssueType, SkuId, StoreId } from '../src/domain/types';
import { createBaseline } from '../src/fixtures';
import { executeCommand, type BusinessCommand } from '../src/services/businessService';

const A = 'STORE-001';
const B = 'STORE-002';
const C = 'STORE-003';
const water = 'SKU-001';
const tea = 'SKU-002';
const pear = 'SKU-004';
const pudding = 'SKU-005';
const jasmine = 'SKU-006';

function findIssue(state: BusinessState, storeId: StoreId, type: IssueType, skuId?: SkuId) {
  return selectDiagnosis(state, storeId, 'full').find(issue => issue.type === type && issue.skuId === skuId);
}

function command(state: BusinessState, input: BusinessCommand) {
  const result = executeCommand(state, input);
  expect(result).toMatchObject({ ok: true });
  return result.state;
}

function verifyTea(state: BusinessState) {
  let next = command(state, {
    type: 'start_inventory', id: 'diag-start', storeId: B, scope: 'focus', sessionId: 'diagnosis-tea', targetIds: [tea],
  });
  next = command(next, {
    type: 'save_observations', id: 'diag-save', storeId: B, sessionId: 'diagnosis-tea',
    observations: [
      { skuId: tea, locationId: 'LOC-001', source: 'manual', quantity: 0 },
      { skuId: tea, locationId: 'LOC-005', source: 'manual', quantity: 25 },
    ],
  });
  return command(next, {
    type: 'confirm_inventory', id: 'diag-confirm', storeId: B, sessionId: 'diagnosis-tea', completeLocationSkuIds: [tea],
  });
}

describe('统一诊断问题池', () => {
  it('无新盘点也按已有事实发现饮用水缺口、慢销、临期及品类机会', () => {
    const initial = createBaseline();
    const next = recomputeIssues(initial, A);
    expect(initial.stores[A].issues).toHaveLength(0);
    expect(next.stores[A].sessions).toHaveLength(0);
    expect(next.stores[B]).toBe(initial.stores[B]);
    expect(diagnoseSkuFacts(next, A, water)).toMatchObject({ dailyDemand: 30, target: 90, sellable: 18, gap: 72 });
    expect(findIssue(next, A, 'stock_shortage', water)).toMatchObject({ status: 'confirmed' });
    const slow = findIssue(next, A, 'slow_sales', pear)!;
    expect(diagnosisEvidence(next, slow)).toContainEqual({ label: '库存覆盖期', value: '120 天' });
    const expiry = findIssue(next, A, 'near_expiry', pudding)!;
    expect(diagnosisEvidence(next, expiry)).toContainEqual({ label: '临期数量', value: '6 杯' });
    const opportunity = findIssue(next, A, 'category_opportunity', jasmine)!;
    expect(opportunity.evidenceRefs.filter(ref => ref.startsWith('DEMAND-'))).toHaveLength(3);
    expect(opportunity.evidenceRefs.filter(ref => ref.startsWith('PEER-'))).toHaveLength(12);
    expect(diagnosisEvidence(next, opportunity)).toContainEqual({ label: '同类经营样本周销量中位数', value: '12 瓶' });
    expect(recomputeIssues(next, A)).toBe(next);
  });

  it('重点、区域和全店共用同一异常 ID，缺失的一天不能算 POS 零销量', () => {
    const next = recomputeIssues(createBaseline(), B);
    const signal = findIssue(next, B, 'stock_discrepancy', tea)!;
    expect(signal.status).toBe('verify');
    expect(selectDiagnosis(next, B, 'focus')).toContain(signal);
    expect(selectDiagnosis(next, B, 'area', 'LOC-001')).toContain(signal);
    expect(selectDiagnosis(next, B, 'area', 'LOC-002')).not.toContain(signal);
    expect(findIssue(next, B, 'stock_shortage', tea)).toBeUndefined();

    const missing = createBaseline();
    missing.stores[B].sales = missing.stores[B].sales.filter(sale => sale.skuId !== tea || sale.date !== '2026-09-27');
    const withGap = recomputeIssues(missing, B);
    expect(findIssue(withGap, B, 'stock_discrepancy', tea)).toBeUndefined();
    expect(findIssue(withGap, B, 'missing_data', tea)?.status).toBe('verify');
  });

  it('盘点后保留原异常 ID 和账面值，另生补架问题并识别及时在途', () => {
    const initial = recomputeIssues(createBaseline(), B);
    const original = findIssue(initial, B, 'stock_discrepancy', tea)!;
    const next = recomputeIssues(verifyTea(initial), B);
    const verified = findIssue(next, B, 'stock_discrepancy', tea)!;
    expect(verified).toMatchObject({ id: original.id, status: 'confirmed' });
    expect(diagnosisEvidence(next, verified)).toEqual(expect.arrayContaining([
      { label: 'ERP 账面', value: '30 瓶' },
      { label: '有效总库存', value: '25 瓶' },
      { label: '实盘差异', value: '-5 瓶' },
    ]));
    expect(selectDiagnosis(next, B, 'focus')).toContain(verified);
    expect(selectDiagnosis(next, B, 'area', 'LOC-001')).toContain(verified);
    expect(findIssue(next, B, 'empty_shelf', tea)).toMatchObject({ status: 'confirmed', locationIds: ['LOC-001', 'LOC-005'] });
    expect(findIssue(next, B, 'waiting_arrival', tea)).toBeDefined();
    expect(findIssue(next, B, 'stock_shortage', tea)).toBeUndefined();
    const facts = diagnoseSkuFacts(next, B, tea);
    expect(facts).toMatchObject({ dailyDemand: 24, target: 48, sellable: 25, timelyUnits: 30, gap: 0 });
    expect(facts.forecastExcludedSaleIds).toHaveLength(4);
    expect(next.stores[B].sales.filter(sale => facts.forecastExcludedSaleIds.includes(sale.eventId)).every(sale =>
      sale.units === 0 && sale.excludedFromForecast === undefined)).toBe(true);

    const stocked = structuredClone(next);
    stocked.stores[B].ledger[tea]!.positions['LOC-001']!.quantity = 12;
    stocked.stores[B].ledger[tea]!.positions['LOC-005']!.quantity = 13;
    const waitingReview = recomputeIssues(stocked, B);
    expect(findIssue(waitingReview, B, 'empty_shelf', tea)).toMatchObject({
      id: findIssue(next, B, 'empty_shelf', tea)!.id,
      status: 'review',
    });
    expect(diagnoseSkuFacts(waitingReview, B, tea).dailyDemand).toBe(24);
  });

  it('在途将在现货耗尽后才到时，保留短缺风险', () => {
    const next = verifyTea(recomputeIssues(createBaseline(), B));
    next.stores[B].orders[0].expectedAt = '2026-09-30T07:00:00+08:00';
    const delayed = recomputeIssues(next, B);
    expect(diagnoseSkuFacts(delayed, B, tea)).toMatchObject({ gap: 0, lateForCurrentStock: true });
    const issue = findIssue(delayed, B, 'stock_shortage', tea)!;
    expect(diagnosisEvidence(delayed, issue)).toContainEqual({ label: '到货前风险', value: '现货无法覆盖到货前需求' });
  });

  it('位置盘点不冒充总库存，完整事实才允许判断滞销', () => {
    let next = recomputeIssues(createBaseline(), B);
    const location = { skuId: pear, locationId: 'LOC-001', source: 'manual', quantity: 6 } as const;
    next = command(next, { type: 'start_inventory', id: 'pear-start', storeId: B, scope: 'focus', sessionId: 'pear', targetIds: [pear] });
    next = command(next, { type: 'save_observations', id: 'pear-save', storeId: B, sessionId: 'pear', observations: [location] });
    next = command(next, { type: 'confirm_inventory', id: 'pear-shelf', storeId: B, sessionId: 'pear' });
    expect(findIssue(recomputeIssues(next, B), B, 'slow_sales', pear)).toBeUndefined();
    next = command(next, {
      type: 'save_observations', id: 'pear-backroom-save', storeId: B, sessionId: 'pear',
      observations: [{ ...location, locationId: 'LOC-005', quantity: 13 }],
    });
    next = command(next, {
      type: 'confirm_inventory', id: 'pear-final', storeId: B, sessionId: 'pear', completeLocationSkuIds: [pear],
    });
    const slow = findIssue(recomputeIssues(next, B), B, 'slow_sales', pear)!;
    expect(diagnosisEvidence(next, slow)).toContainEqual({ label: '可售库存', value: '19 瓶' });
  });

  it('过期按批次降为不可售，隔离后关闭原问题并保留历史', () => {
    const state = createBaseline();
    state.clock.now = '2026-10-02T09:00:00+08:00';
    const expired = recomputeIssues(state, A);
    const issue = findIssue(expired, A, 'expired', pudding)!;
    expect(issue.severity).toBe('urgent');
    expect(diagnosisEvidence(expired, issue)).toContainEqual({ label: '已过期数量', value: '6 杯' });
    expect(diagnoseSkuFacts(expired, A, pudding).sellable).toBe(18);

    const isolated = structuredClone(expired);
    isolated.stores[A].ledger[pudding]!.batches[0].status = 'isolated';
    const closed = recomputeIssues(isolated, A);
    expect(findIssue(closed, A, 'expired', pudding)).toBeUndefined();
    expect(closed.stores[A].issues.find(previous => previous.id === issue.id)?.status).toBe('resolved');

    const recurrence = structuredClone(closed);
    recurrence.clock.now = '2026-10-21T09:00:00+08:00';
    const later = recomputeIssues(recurrence, A);
    expect(findIssue(later, A, 'expired', pudding)?.id).not.toBe(issue.id);
    expect(later.stores[A].issues.find(previous => previous.id === issue.id)?.status).toBe('resolved');
  });

  it('历史采购门店仅给有限数据提示，试卖机会须具备本店需求证据', () => {
    let state = recomputeIssues(createBaseline(), C);
    expect(selectDiagnosis(state, C, 'full').map(issue => issue.type)).toEqual(['missing_data']);
    expect(diagnoseSkuFacts(state, C, water)).toMatchObject({ dailyDemand: null, sellable: null, gap: null });
    state.stores[A].demandSignals = [];
    state = recomputeIssues(state, A);
    expect(findIssue(state, A, 'category_opportunity', jasmine)).toBeUndefined();
  });
});
