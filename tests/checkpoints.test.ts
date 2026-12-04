import { describe, expect, it } from 'vitest';
import { totalInTransit } from '../src/domain/storeLedger';
import { formatClock } from '../src/domain/time';
import { selectTrialAssessment } from '../src/domain/trial';
import { executeCommand } from '../src/services/businessService';
import { createCheckpoint, demoCheckpoints } from '../src/services/checkpoints';
import { initializeBusinessState } from '../src/services/persistence';

const A = 'STORE-001';
const B = 'STORE-002';

describe('可重复演示检查点', () => {
  it('所有检查点从同一基线重放，状态之间没有共享修改', () => {
    expect(createCheckpoint('baseline')).toEqual(initializeBusinessState());
    for (const checkpoint of demoCheckpoints) {
      const state = createCheckpoint(checkpoint.id);
      expect(state).toEqual(createCheckpoint(checkpoint.id));
      expect(state.events.some(event => event.type === 'scheduled_event_rejected')).toBe(false);
      expect(new Set(state.commandIds).size).toBe(state.commandIds.length);
    }
    const modified = createCheckpoint('trial-review');
    modified.stores[A].ledger['SKU-006']!.total.quantity = 17;
    expect(createCheckpoint('trial-review').stores[A].ledger['SKU-006']?.total.quantity).toBe(3);
    expect(createCheckpoint('baseline').stores[A].ledger['SKU-006']).toBeUndefined();
  });

  it('B 的草稿未改有效库存，经真实确认才从未知变 25', () => {
    const state = createCheckpoint('b-verification');
    const draft = state.stores[B].sessions[0];
    expect(draft).toMatchObject({ status: 'draft', scope: 'focus', targetIds: ['SKU-002'],
      observations: [{ locationId: 'LOC-001', quantity: 0 }, { locationId: 'LOC-005', quantity: 25 }] });
    expect(state.stores[B].ledger['SKU-002']?.total.quantity).toBeNull();
    const submitted = executeCommand(state, { type: 'confirm_inventory', id: 'confirm-checkpoint-draft',
      storeId: B, sessionId: draft.id, completeLocationSkuIds: ['SKU-002'] });
    expect(submitted).toMatchObject({ ok: true });
    expect(submitted.state.stores[B].ledger['SKU-002']?.total.quantity).toBe(25);
  });

  it('A 日常订单成立且无预设到货，节日建议仅追加 11 箱', () => {
    const state = createCheckpoint('a-procurement');
    const store = state.stores[A];
    expect(store.ledger['SKU-001']?.total.quantity).toBe(18);
    expect(totalInTransit(store, 'SKU-001')).toBe(72);
    expect(store.recommendations.find(row => row.type === 'seasonal' && row.skuId === 'SKU-001' && row.status === 'pending'))
      .toMatchObject({ payload: { packs: 11, amountCents: 39_600 } });
    expect(state.events.map(event => event.type)).toEqual(['recommendation_accepted', 'cart_confirmed', 'order_confirmed']);
  });

  it('彩华试卖草稿没有发布或触达', () => {
    const state = createCheckpoint('platform-trial');
    expect(state.plans[0]).toMatchObject({ status: 'draft', resourceId: 'RES-003', targetStoreIds: [A, B], responses: {} });
    expect(state.events.map(event => event.type)).toEqual(['plan_drafted']);
  });

  it('试卖复盘来自真实收货、开始和逐日销售，保留待确认的记忆和乌龙茶基础 2 箱', () => {
    const state = createCheckpoint('trial-review');
    expect(formatClock(state.clock.now)).toBe('2026-10-06 09:00');
    const taskId = state.plans[0].responses[A]?.taskId;
    expect(taskId).toBeDefined();
    expect(selectTrialAssessment(state, A, taskId!)).toMatchObject({
      status: 'evaluated', receivedUnits: 15, soldUnits: 12, remainingUnits: 3, sellThroughPercent: 80, revenueCents: 7200,
    });
    expect(state.stores[B].sales.some(sale => sale.skuId === 'SKU-006')).toBe(false);
    expect(state.events.map(event => event.type)).toEqual(expect.arrayContaining(['receipt_recorded', 'trial_started', 'sale_recorded', 'trial_reviewed']));
    expect(state.stores[A].memories).toMatchObject([{ status: 'candidate', value: 1 }]);
    expect(state.stores[A].recommendations.find(row => row.skuId === 'SKU-009' && row.status === 'pending' && row.type === 'trial'))
      .toMatchObject({ payload: { packs: 2 }, memoryRefs: [] });
  });
});
