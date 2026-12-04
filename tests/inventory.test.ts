import { describe, expect, it } from 'vitest';
import { previewInventoryConfirmation } from '../src/domain/inventory';
import { addDays } from '../src/domain/time';
import type { BusinessState, LocationId, SkuId, StoreId } from '../src/domain/types';
import { createBaseline } from '../src/fixtures';
import { selectInventoryLocations, selectStoreFacts } from '../src/selectors/business';
import { executeCommand, type BusinessCommand } from '../src/services/businessService';

const A = 'STORE-001';
const B = 'STORE-002';
const C = 'STORE-003';
const drink = 'LOC-001';
const snack = 'LOC-002';
const backroom = 'LOC-005';
const water = 'SKU-001';
const tea = 'SKU-002';
const chips = 'SKU-003';
const pear = 'SKU-004';

function run(state: BusinessState, command: BusinessCommand): BusinessState {
  const result = executeCommand(state, command);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

function open(state: BusinessState, storeId: StoreId, sessionId: string, sku: SkuId, locationId?: LocationId): BusinessState {
  return run(state, { id: `start-${sessionId}`, type: 'start_inventory', storeId, sessionId, scope: locationId ? 'area' : 'focus', targetIds: [sku], locationId });
}

function save(state: BusinessState, storeId: StoreId, sessionId: string, suffix: string, skuId: SkuId, quantities: [LocationId, number | null][]): BusinessState {
  return run(state, {
    id: `draft-${sessionId}-${suffix}`, type: 'save_observations', storeId, sessionId,
    observations: quantities.map(([locationId, quantity]) => ({ skuId, locationId, quantity, source: 'manual' })),
  });
}

function confirm(state: BusinessState, storeId: StoreId, sessionId: string, suffix: string, complete: SkuId[] = [], active: SkuId[] = []) {
  return run(state, { id: `submit-${sessionId}-${suffix}`, type: 'confirm_inventory', storeId, sessionId, completeLocationSkuIds: complete, activeSkuIds: active });
}

function verifyTea(state: BusinessState) {
  const started = open(state, B, 'tea', tea);
  const drafted = save(started, B, 'tea', '0', tea, [[drink, 0], [backroom, 25]]);
  return confirm(drafted, B, 'tea', '0', [tea]);
}

function effectiveCoverage(state: BusinessState, id: StoreId) {
  return selectStoreFacts(state, id)?.coverage.known;
}

describe('盘点增量与位置确认', () => {
  it('草稿与切换范围保留输入，没有写入有效事实', () => {
    let state = open(createBaseline(), B, 'tea-focus', tea);
    state = save(state, B, 'tea-focus', '0', tea, [[drink, 0], [backroom, null]]);
    state = open(state, B, 'pear-area', pear, drink);
    expect(state.stores[B].sessions).toHaveLength(2);
    expect(state.stores[B].sessions[0].observations.map(row => row.quantity)).toEqual([0, null]);
    expect(state.stores[B].ledger[tea]?.total.quantity).toBeNull();
    expect(effectiveCoverage(state, B)).toBe(2);
  });

  it('S02 只改有效层，记录实盘25、原账30及差异-5', () => {
    const state = verifyTea(createBaseline());
    const stock = state.stores[B].ledger[tea]!;
    expect(stock.erp.quantity).toBe(30);
    expect(stock.total.quantity).toBe(25);
    expect(stock.total.quantity! - stock.erp.quantity!).toBe(-5);
    expect(stock.positions[drink]?.quantity).toBe(0);
    expect(stock.positions[backroom]?.quantity).toBe(25);
    expect(stock.total.source).toBe('inventory');
    expect(stock.total.version).toBe(2);
    expect(effectiveCoverage(state, B)).toBe(3);
    expect(state.stores[A].ledger[tea]?.total.quantity).toBe(90);
    expect(state.stores[B].sessions[0].status).toBe('confirmed');
  });

  it('S03 不同范围持久保留，覆盖 2→3→4→5 单位置尚未提高', () => {
    let state = verifyTea(createBaseline());
    state = open(state, B, 'pear-display', pear, drink);
    state = save(state, B, 'pear-display', '0', pear, [[drink, 6]]);
    state = confirm(state, B, 'pear-display', '0');
    expect(effectiveCoverage(state, B)).toBe(3);
    expect(state.stores[B].ledger[pear]?.positions[drink]?.quantity).toBe(6);
    expect(state.stores[B].ledger[pear]?.total.quantity).toBeNull();
    state = open(state, B, 'pear-warehouse', pear, backroom);
    state = save(state, B, 'pear-warehouse', '0', pear, [[backroom, 13]]);
    state = confirm(state, B, 'pear-warehouse', '0', [pear]);
    expect(effectiveCoverage(state, B)).toBe(4);
    expect(state.stores[B].ledger[pear]?.total.quantity).toBe(19);
    state = open(state, B, 'chips-area', chips, snack);
    state = save(state, B, 'chips-area', '0', chips, [[snack, 8]]);
    state = confirm(state, B, 'chips-area', '0');
    expect(effectiveCoverage(state, B)).toBe(4);
    state = open(state, B, 'chips-warehouse', chips, backroom);
    state = save(state, B, 'chips-warehouse', '0', chips, [[backroom, 10]]);
    state = confirm(state, B, 'chips-warehouse', '0', [chips]);
    expect(effectiveCoverage(state, B)).toBe(5);
    expect(state.stores[B].ledger[chips]?.total.quantity).toBe(18);
    expect(state.stores[B].ledger[tea]?.total.quantity).toBe(25);
    expect(state.stores[B].sessions).toHaveLength(5);
    expect(state.stores[B].ledger['SKU-005']?.total.quantity).toBeNull();
    expect(state.stores[B].ledger['SKU-008']?.total.quantity).toBeNull();
    expect(state.events.filter(event => event.type === 'inventory_confirmed')).toHaveLength(5);
  });

  it('S04 可在新空间建档，历史采购不是库存，仍无 POS', () => {
    let state = createBaseline();
    expect(state.stores[C].locations).toEqual([]);
    expect(selectInventoryLocations(state, C).some(location => location.id === drink)).toBe(true);
    state = open(state, C, 'c-water', water);
    state = save(state, C, 'c-water', '0', water, [[drink, 8], [backroom, null]]);
    const premature = executeCommand(state, { type: 'confirm_inventory', id: 'premature', storeId: C, sessionId: 'c-water', completeLocationSkuIds: [water] });
    expect(premature.ok).toBe(false);
    expect(premature.state).toBe(state);
    state = confirm(state, C, 'c-water', '0', [], [water]);
    expect(state.stores[C].assortment.find(row => row.skuId === water)?.status).toBe('active');
    expect(state.stores[C].ledger[water]?.total.quantity).toBeNull();
    expect(state.stores[C].locations.map(location => location.id)).toEqual([drink]);
    state = save(state, C, 'c-water', '1', water, [[backroom, 16]]);
    state = confirm(state, C, 'c-water', '1', [water]);
    const facts = selectStoreFacts(state, C)!;
    expect(facts.coverage).toMatchObject({ known: 1, total: null });
    expect(facts.rows[0]).toMatchObject({ total: { quantity: 24 }, sales28: null, purchasedUnits: 72, inTransit: null });
    expect(state.stores[C].locations.map(location => location.id)).toEqual([drink, backroom]);
  });

  it('部分核对发现不一致时让旧总量待核验，保留旧数量待追溯', () => {
    let state = open(createBaseline(), A, 'water-diff', water, drink);
    state = save(state, A, 'water-diff', '0', water, [[drink, 10]]);
    state = confirm(state, A, 'water-diff', '0');
    expect(state.stores[A].ledger[water]?.total).toMatchObject({ quantity: 18, quality: 'needs_check' });
    expect(state.stores[A].ledger[water]?.erp).toMatchObject({ quantity: 18, quality: 'verified' });
  });

  it('差异预览只对拟确认总量计算，预览期间不写入状态', () => {
    let state = open(createBaseline(), B, 'preview-tea', tea);
    state = save(state, B, 'preview-tea', '0', tea, [[drink, 0], [backroom, 25]]);
    expect(previewInventoryConfirmation(state, B, 'preview-tea')).toEqual({ rows: [{ skuId: tea, erpQuantity: 30, proposedTotal: null, difference: null }] });
    expect(previewInventoryConfirmation(state, B, 'preview-tea', [tea])).toEqual({ rows: [{ skuId: tea, erpQuantity: 30, proposedTotal: 25, difference: -5 }] });
    expect(state.stores[B].ledger[tea]?.total.quantity).toBeNull();
    expect(state.events.some(event => event.type === 'inventory_confirmed')).toBe(false);
  });

  it('更新的直接总量有效，未重核旧位置降级并拒绝互斥数量', () => {
    let state = createBaseline();
    state = run(state, { type: 'advance_clock', id: 'day1', targetTime: addDays(state.clock.now, 1) });
    state = open(state, A, 'direct-water', water);
    state = run(state, {
      type: 'save_observations', id: 'direct-draft', storeId: A, sessionId: 'direct-water',
      observations: [{ skuId: water, quantity: 10, source: 'manual' }],
    });
    const conflict = save(state, A, 'direct-water', 'conflict', water, [[drink, 12]]);
    const invalid = executeCommand(conflict, { type: 'confirm_inventory', id: 'conflict-confirm', storeId: A, sessionId: 'direct-water' });
    expect(invalid).toMatchObject({ ok: false, state: conflict });
    state = confirm(state, A, 'direct-water', 'real');
    const ledger = state.stores[A].ledger[water]!;
    expect(ledger.total).toMatchObject({ quantity: 10, quality: 'verified' });
    expect(ledger.erp.quantity).toBe(18);
    expect(ledger.positions[drink]).toMatchObject({ quantity: 12, quality: 'stale' });
    expect(ledger.positions[backroom]).toMatchObject({ quantity: 6, quality: 'stale' });
  });

  it('更早的采集、负数和重复提交不会改写状态', () => {
    let state = open(createBaseline(), A, 'old-water', water);
    const negative: BusinessCommand = {
      type: 'save_observations', id: 'negative', storeId: A, sessionId: 'old-water',
      observations: [{ skuId: water, locationId: drink, quantity: -1, source: 'manual' }],
    };
    expect(executeCommand(state, negative)).toMatchObject({ ok: false, state });
    state = run(state, {
      ...negative, id: 'old', observations: [{ skuId: water, locationId: drink, quantity: 99, source: 'manual', observedAt: '2026-09-27T09:00:00+08:00' }],
    });
    const oldResult = executeCommand(state, { type: 'confirm_inventory', id: 'confirm-old', storeId: A, sessionId: 'old-water' });
    expect(oldResult.ok).toBe(false);
    expect(oldResult.state).toBe(state);
    state = verifyTea(state);
    const duplicate = executeCommand(state, { type: 'confirm_inventory', id: 'submit-tea-0', storeId: B, sessionId: 'tea', completeLocationSkuIds: [tea] });
    expect(duplicate).toMatchObject({ ok: true, duplicate: true, events: [] });
    expect(duplicate.state).toBe(state);
  });
});
