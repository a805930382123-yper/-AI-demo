import { describe, expect, it } from 'vitest';
import { matchResource } from '../src/domain/platform';
import { answerQuestion } from '../src/domain/questions';
import { currentSellable } from '../src/domain/storeLedger';
import type { BusinessState } from '../src/domain/types';
import { selectDecisionMetrics, selectOperatorOverview } from '../src/selectors/management';
import { executeCommand, type BusinessCommand } from '../src/services/businessService';
import { createCheckpoint, demoCheckpoints } from '../src/services/checkpoints';
import { deserializeState, initializeBusinessState } from '../src/services/persistence';

const A = 'STORE-001';
const B = 'STORE-002';
const water = 'SKU-001';
const pudding = 'SKU-005';

function run(state: BusinessState, command: BusinessCommand) {
  const result = executeCommand(state, command);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

describe('交付功能和异常边界', () => {
  it('问答从共同建议和区域读取，外采预览不落账、确认复用原命令', () => {
    const original = initializeBusinessState();
    expect(answerQuestion(original, A, '今天该补什么货？')).toMatchObject({ action: 'daily', message: expect.stringContaining('3 箱') });
    expect(answerQuestion(original, B, '看一下常温饮料区诊断')).toMatchObject({ action: 'diagnosis', locationId: 'LOC-001' });
    const response = answerQuestion(original, A, '刚从外面进了两箱饮用水，已到货');
    expect(response.preview).toMatchObject({ type: 'external_purchase', skuId: water, units: 48, arrived: true });
    expect(original.stores[A].externalPurchases).toBeUndefined();
    const preview = response.preview;
    if (preview?.type !== 'external_purchase') throw new Error('未生成外采预览');
    let state = run(original, { ...preview, type: 'report_external_purchase', id: 'question-report', storeId: A });
    expect(state.stores[A].ledger[water]?.total.quantity).toBe(18);
    state = run(state, { type: 'confirm_external_purchase', id: 'question-confirm', storeId: A, reportId: 'question-report' });
    expect(state.stores[A].ledger[water]?.total.quantity).toBe(66);
    expect(state.events.map(item => item.type)).toEqual(['external_purchase_reported', 'external_purchase_confirmed']);
  });

  it('问答补架确认仍要求已有实际任务，转移守恒', () => {
    let state = createCheckpoint('b-verification');
    const session = state.stores[B].sessions[0];
    state = run(state, { type: 'confirm_inventory', id: 'b-verify', storeId: B, sessionId: session.id, completeLocationSkuIds: ['SKU-002'] });
    const rec = state.stores[B].recommendations.find(item => item.type === 'shelf_transfer' && item.status === 'pending')!;
    state = run(state, { type: 'accept_recommendation', id: 'b-take', storeId: B, recommendationId: rec.id, revision: rec.revision });
    const answer = answerQuestion(state, B, '统一冰红茶补架已补好12瓶');
    if (answer.preview?.type !== 'shelf_transfer') throw new Error('未生成补架预览');
    expect(state.stores[B].ledger['SKU-002']?.positions['LOC-001']?.quantity).toBe(0);
    state = run(state, { ...answer.preview, type: 'complete_shelf_transfer', id: 'question-shelf', storeId: B });
    expect(state.stores[B].ledger['SKU-002']).toMatchObject({ total: { quantity: 25 }, positions: { 'LOC-001': { quantity: 12 }, 'LOC-005': { quantity: 13 } } });
  });

  it('过期批次不可售、先隔离再登记六杯损耗，ERP不变', () => {
    let state = run(initializeBusinessState(), { id: 'expiry-clock', type: 'advance_clock', targetTime: '2026-10-02T09:00:00+08:00' });
    const batch = state.stores[A].ledger[pudding]!.batches.find(row => row.expiresOn === '2026-10-01')!;
    const remove = { id: 'loss6', type: 'remove_expired_batch', storeId: A, skuId: pudding, batchId: batch.id } as const;
    expect(currentSellable(state.stores[A].ledger[pudding], '2026-10-02')).toBe(18);
    expect(executeCommand(state, remove)).toMatchObject({ ok: false, state });
    expect(executeCommand(state, { id: 'oversale', type: 'record_sale', storeId: A, skuId: pudding, saleId: 'oversale', units: 19,
      occurredAt: state.clock.now })).toMatchObject({ ok: false, state });
    state = run(state, { ...remove, type: 'isolate_expired_batch', id: 'isolation6' });
    expect(state.stores[A].ledger[pudding]?.total.quantity).toBe(24);
    state = run(state, remove);
    expect(state.stores[A].ledger[pudding]).toMatchObject({ erp: { quantity: 24 }, total: { quantity: 18 } });
    expect(state.stores[A].ledger[pudding]?.batches.find(row => row.id === batch.id)).toMatchObject({ quantity: 0, status: 'isolated' });
    expect(executeCommand(state, remove)).toMatchObject({ ok: true, duplicate: true, state });
  });

  it('五个可重复检查点都可恢复，有效 schema 外键和负数拒绝', () => {
    for (const checkpoint of demoCheckpoints) {
      const state = createCheckpoint(checkpoint.id);
      expect(deserializeState(JSON.stringify(state))).toEqual(JSON.parse(JSON.stringify(state)));
    }
    const incorrect = createCheckpoint('a-procurement');
    const order = incorrect.stores[A].orders.find(row => row.lines.some(line => line.skuId === water))!;
    order.lines[0].receivedUnits = order.lines[0].units + 1;
    expect(deserializeState(JSON.stringify(incorrect))).toBeNull();
    order.lines[0].receivedUnits = 0;
    order.lines[0].skuId = 'SKU-INVALID';
    expect(deserializeState(JSON.stringify(incorrect))).toBeNull();
    const misplaced = initializeBusinessState();
    misplaced.stores[A].ledger[water]!.positions['LOC-001']!.quantity = 900;
    expect(deserializeState(JSON.stringify(misplaced))).toBeNull();
    const premature = initializeBusinessState();
    premature.stores[B].orders[0].status = 'complete';
    expect(deserializeState(JSON.stringify(premature))).toBeNull();
    const missing = JSON.stringify(initializeBusinessState(), (key, value) => key === 'storageBySku' ? undefined : value);
    expect(deserializeState(missing)).toBeNull();
  });

  it('可配置计划条款实际匹配预算，并作为确认报价沿用', () => {
    let state = initializeBusinessState();
    const date = { startsOn: '2026-09-29', endsOn: '2026-10-05' };
    const terms = { boxPriceCents: 7000, requiredBudgetCents: 11000, requiredSpaceUnits: 20, targetPercent: 75,
      participationNotes: '陈列在饮料架', feedbackMetric: '售罄率' };
    const matches = matchResource(state, 'RES-003', terms);
    expect(matches.find(row => row.storeId === A)).toMatchObject({ status: 'eligible', amountCents: 7000 });
    expect(matches.find(row => row.storeId === B)).toMatchObject({ status: 'ineligible' });
    state = run(state, { id: 'term-draft', type: 'draft_plan', planId: 'CUSTOM', resourceId: 'RES-003', name: '自定义试卖',
      ...date, launchSource: 'resource', targetStoreIds: [A], terms });
    state = run(state, { id: 'term-publish', type: 'publish_plan', planId: 'CUSTOM', targetStoreIds: [A], revision: 1 });
    state = run(state, { id: 'term-view', type: 'view_plan', planId: 'CUSTOM', storeId: A, revision: 1 });
    state = run(state, { id: 'term-accept', type: 'respond_plan', planId: 'CUSTOM', storeId: A, revision: 1, choice: 'accept' });
    expect(state.stores[A].carts[0]).toMatchObject({ quoteCents: 7000, lines: [{ costPerPackCents: 7000, units: 15 }] });
    expect(state.plans[0].terms).toMatchObject(terms);
  });

  it('店主约束配置触发当前店版本变化，保护其他门店', () => {
    const state = initializeBusinessState();
    const waterRec = (snapshot: BusinessState) => snapshot.stores[A].recommendations.find(row => row.skuId === water && row.type === 'replenish' && row.status === 'pending');
    expect(waterRec(state)?.payload.packs).toBe(3);
    const after = run(state, { id: 'longer-cover', type: 'set_operating_constraints', storeId: A, coverageDays: 4 });
    expect(waterRec(after)).toMatchObject({ revision: 2, payload: { packs: 5 } });
    expect(after.stores[B]).toBe(state.stores[B]);
  });

  it('运营活跃、需求、跟进与所有建议指标来自实有门店操作', () => {
    let state = initializeBusinessState();
    expect(selectOperatorOverview(state)).toMatchObject({ connectedCount: 3, activeCount: 0, healthyCount: 1 });
    expect(selectDecisionMetrics(state, A)).toMatchObject({ adopted: 0, edited: 0, executionRate: null });
    const prior = state.stores[A].recommendations.find(rec => rec.skuId === water && rec.type === 'replenish' && rec.status === 'pending')!;
    state = run(state, { id: 'operator-metrics-start', type: 'accept_recommendation', storeId: A,
      recommendationId: prior.id, revision: prior.revision, packs: 2 });
    expect(selectOperatorOverview(state)).toMatchObject({ activeCount: 1 });
    expect(selectDecisionMetrics(state, A)).toMatchObject({ adopted: 1, edited: 1, tasks: 1, executionRate: 0 });
    state = run(state, { id: 'followup-b', type: 'record_operator_followup', storeId: B, note: '下次核对饮料区账实差。' });
    expect(state.events.at(-1)).toMatchObject({ actor: 'operator', type: 'operator_followup_recorded' });
    expect(selectOperatorOverview(state).stores.find(row => row.id === B)?.followUps).toMatchObject([{ note: '下次核对饮料区账实差。' }]);
    expect(selectOperatorOverview(state).activeCount).toBe(1);
  });

});
