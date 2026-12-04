import { describe, expect, it } from 'vitest';
import { addDays, businessDate, formatClock } from '../src/domain/time';
import type { BusinessState, SkuId, StoreId } from '../src/domain/types';
import { BASELINE_TIME, createBaseline } from '../src/fixtures';
import { selectOperatorFacts, selectStoreFacts } from '../src/selectors/business';
import { executeCommand, type BusinessCommand } from '../src/services/businessService';
import { legacyStorageKey, loadBusinessState, persistBusinessState, storageKey } from '../src/services/persistence';

const A = 'STORE-001';
const B = 'STORE-002';
const C = 'STORE-003';
const water = 'SKU-001';
const tea = 'SKU-002';
const pudding = 'SKU-005';
const milk = 'SKU-008';

function row(state: BusinessState, storeId: StoreId, skuId: SkuId) {
  return selectStoreFacts(state, storeId)?.rows.find(entry => entry.product.id === skuId);
}

function memoryStorage() {
  const map = new Map<string, string>();
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); } };
}

function midpoint(values: number[]) {
  const sorted = values.toSorted((left, right) => left - right);
  return (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
}

describe('合成数据契约', () => {
  it('统一商品、三家门店与独立样本、资源外键', () => {
    const state = createBaseline();
    const products = Object.values(state.products);
    const stores = Object.values(state.stores);
    expect(Object.keys(state.stores)).toEqual([A, B, C]);
    expect(products).toHaveLength(9);
    expect(new Set(products.map(product => product.id)).size).toBe(9);
    expect(new Set(products.map(product => product.barcode)).size).toBe(9);
    expect(products.every(product => product.purchaseUnit === '箱' && product.packSize > 0 && Number.isInteger(product.costPerPackCents))).toBe(true);
    expect(state.peerSamples).toHaveLength(20);
    expect(new Set(state.peerSamples.map(sample => sample.id)).size).toBe(20);
    expect(state.peerSamples.filter(sample => sample.source === '彩华内部')).toHaveLength(12);
    expect(state.peerSamples.every(sample => !stores.some(data => data.store.id === sample.id))).toBe(true);
    expect(state.resources).toHaveLength(5);
    expect(new Set(state.resources.map(resource => resource.id)).size).toBe(5);
    for (const resource of state.resources) {
      for (const id of resource.skuIds) expect(state.products[id]).toBeDefined();
    }
    for (const data of stores) {
      for (const item of [...data.assortment, ...data.sales, ...data.history]) expect(state.products[item.skuId]).toBeDefined();
      for (const order of data.orders) {
        expect(order.storeId).toBe(data.store.id);
        for (const line of order.lines) {
          expect(line.packSize).toBe(state.products[line.skuId].packSize);
          expect(line.units % line.packSize).toBe(0);
        }
      }
      expect(data.issues).toEqual([]);
      expect(data.recommendations).toEqual([]);
    }
  });

  it('保留 A/B 有效库存不同覆盖率与 C 的未知分母', () => {
    const state = createBaseline();
    expect(selectStoreFacts(state, A)?.coverage).toEqual({ known: 7, total: 7, estimated: 0 });
    expect(selectStoreFacts(state, B)?.coverage).toEqual({ known: 2, total: 7, estimated: 0 });
    expect(selectStoreFacts(state, C)?.coverage).toEqual({ known: 0, total: null, estimated: 0 });
    expect(selectStoreFacts(state, A)?.salesCoverage).toEqual({ known: 7, total: 7 });
    expect(selectStoreFacts(state, B)?.salesCoverage).toEqual({ known: 7, total: 7 });
    expect(row(state, B, tea)).toMatchObject({ erp: { quantity: 30 }, total: { quantity: null, quality: 'needs_check' }, inTransit: 30 });
    expect(row(state, A, milk)?.inTransit).toBe(12);
    expect(row(state, C, water)).toMatchObject({ purchasedUnits: 72, sales28: null, inTransit: null });
    expect(row(state, C, water)?.total?.quantity ?? null).toBeNull();
  });

  it('库存非负，已验证位置合计一致，布丁仅 6 杯临期', () => {
    const state = createBaseline();
    for (const data of Object.values(state.stores)) {
      for (const inventory of Object.values(data.ledger)) {
        if (!inventory) continue;
        const facts = [inventory.erp, inventory.total, ...Object.values(inventory.positions)];
        for (const fact of facts) {
          if (fact?.quantity != null) expect(fact.quantity).toBeGreaterThanOrEqual(0);
        }
        if (inventory.positionsComplete) {
          const sum = Object.values(inventory.positions).reduce((quantity, position) => quantity + (position?.quantity ?? 0), 0);
          expect(sum).toBe(inventory.total.quantity);
        }
        for (const batch of inventory.batches) {
          expect(batch.skuId).toBe(inventory.skuId);
          if (batch.locationId) expect(data.locations.some(location => location.id === batch.locationId)).toBe(true);
        }
      }
    }
    const batches = row(state, A, pudding)!.batches;
    expect(batches.filter(batch => batch.expiresOn === '2026-10-01').reduce((sum, batch) => sum + batch.quantity, 0)).toBe(6);
    expect(batches.reduce((sum, batch) => sum + batch.quantity, 0)).toBe(24);
  });

  it('逐日销量可复算 28 天合计，交易为零区别于缺失', () => {
    const state = createBaseline();
    const sales = state.stores[B].sales.filter(sale => sale.skuId === tea);
    expect(sales).toHaveLength(28);
    expect(new Set(sales.map(sale => sale.date)).size).toBe(28);
    expect(sales.map(sale => sale.units)).toEqual([...Array(8).fill(24), ...Array(16).fill(23), ...Array(4).fill(0)]);
    expect(sales.reduce((total, sale) => total + sale.units, 0)).toBe(560);
    expect(row(state, A, water)?.sales28).toBe(840);
    expect(row(state, B, tea)?.sales28).toBe(560);
    expect(state.stores[C].sales).toEqual([]);
    for (const data of Object.values(state.stores)) {
      for (const sale of data.sales) {
        expect(sale.revenueCents).toBe(sale.units * state.products[sale.skuId].retailPriceCents);
        expect(Number.isInteger(sale.unitCostCents)).toBe(true);
      }
    }
  });

  it('样本只用在营商品计算销量中位数', () => {
    const { peerSamples } = createBaseline();
    for (const [sku, expected] of [['SKU-006', 12], ['SKU-009', 24]] as const) {
      const values = peerSamples.flatMap(sample => {
        const product = sample.products[sku];
        return product?.carries && product.weeklyUnits !== null ? [product.weeklyUnits] : [];
      });
      expect(values).toHaveLength(12);
      expect(midpoint(values)).toBe(expected);
    }
  });

  it('彩华选择器依授权只保留 C 的采购和建档信息', () => {
    const state = createBaseline();
    expect(selectOperatorFacts(state, A)?.rows[0].total).toEqual(selectStoreFacts(state, A)?.rows[0].total);
    expect(selectOperatorFacts(state, C)?.rows[0]).toMatchObject({ purchasedUnits: 72, total: null, sales28: null, positions: [] });
  });
});

describe('统一命令与持久化', () => {
  it('冻结初始时间，独立于系统时间并可向前推进', () => {
    const state = createBaseline();
    expect(formatClock(state.clock.now)).toBe('2026-09-28 09:00');
    expect(businessDate(state.clock.now)).toBe('2026-09-28');
    expect(new Date(state.clock.now).toISOString()).toBe(new Date(BASELINE_TIME).toISOString());
    const command = { id: 'd1', type: 'advance_clock', targetTime: addDays(state.clock.now, 1) } as const;
    const first = executeCommand(state, command);
    expect(first.ok).toBe(true);
    expect(state.clock.now).toBe(BASELINE_TIME);
    expect(formatClock(first.state.clock.now)).toBe('2026-09-29 09:00');
    expect(first.state.events.map(event => event.type)).toEqual(['receipt_recorded', 'receipt_recorded', 'clock_advanced']);
    expect(first.state.events.at(-1)).toMatchObject({ type: 'clock_advanced', correlationId: 'd1' });
    expect(first.state.stores[A].ledger[milk]?.total.quantity).toBe(42);
    expect(first.state.stores[B].orders[0].lines[0].receivedUnits).toBe(30);
    const second = executeCommand(first.state, command);
    expect(second).toMatchObject({ ok: true, duplicate: true, events: [] });
    expect(second.state).toBe(first.state);
    const backwards = executeCommand(first.state, { ...command, id: 'rewind', targetTime: BASELINE_TIME });
    expect(backwards.ok).toBe(false);
    expect(backwards.state).toBe(first.state);
    const invalid = executeCommand(state, { ...command, targetTime: '2027-02-30T09:00:00+08:00' });
    expect(invalid.ok).toBe(false);
  });

  it('销售只改变本店有效库存，保留 ERP 原账并使位置记录过时', () => {
    const state = createBaseline();
    const command: BusinessCommand = { type: 'record_sale', id: 'sale-cmd', saleId: 'sale-1', storeId: A, skuId: water, units: 3, occurredAt: state.clock.now };
    const result = executeCommand(state, command);
    expect(result.ok).toBe(true);
    expect(row(result.state, A, water)).toMatchObject({ erp: { quantity: 18 }, total: { quantity: 15, quality: 'estimated' } });
    expect(row(result.state, A, water)?.positions.filter(position => position.fact).every(position => position.fact?.quality === 'stale')).toBe(true);
    expect(result.state.stores[A].sales.at(-1)).toMatchObject({ eventId: 'sale-1', revenueCents: 750, units: 3 });
    expect(row(result.state, B, water)?.total?.quantity).toBe(40);
    expect(row(state, A, water)?.total?.quantity).toBe(18);
    expect(result.state.stores[B]).toBe(state.stores[B]);
    expect(executeCommand(result.state, { ...command, id: 'new-command-same-event' })).toMatchObject({ ok: true, duplicate: true, events: [] });
  });

  it('拒绝负数、超卖、无可售事实和时间超前，保持原状态', () => {
    const state = createBaseline();
    const command: BusinessCommand = { type: 'record_sale', id: 'rejected', saleId: 'sale-1', storeId: A, skuId: water, units: 3, occurredAt: state.clock.now };
    for (const input of [{ units: -1 }, { units: 19 }, { units: 1.5 }, { storeId: C }, { occurredAt: addDays(state.clock.now, 1) }]) {
      const result = executeCommand(state, { ...command, ...input });
      expect(result.ok).toBe(false);
      expect(result.state).toBe(state);
    }
  });

  it('保存与重新加载状态，保留旧数据并拒绝旧标签快照覆盖', () => {
    const storage = memoryStorage();
    storage.setItem(legacyStorageKey, '{"inventory":"old"}');
    const loaded = loadBusinessState(storage);
    expect(loaded.legacyPresent).toBe(true);
    expect(loaded.raw).toBeNull();
    const result = executeCommand(loaded.state, { id: 'new', type: 'advance_clock', targetTime: addDays(loaded.state.clock.now, 1) });
    persistBusinessState(storage, loaded.raw, result.state);
    expect(loadBusinessState(storage).state).toEqual(result.state);
    expect(storage.getItem(legacyStorageKey)).toBe('{"inventory":"old"}');
    expect(() => persistBusinessState(storage, loaded.raw, loaded.state)).toThrow(/另一个页面/);
  });

  it('不覆盖未知 schema 版本，显式重置后恢复基线', () => {
    const storage = memoryStorage();
    const prior = '{"schemaVersion":3}';
    storage.setItem(storageKey, prior);
    const loaded = loadBusinessState(storage);
    expect(loaded.storageError).toBeDefined();
    expect(storage.getItem(storageKey)).toBe(prior);
    persistBusinessState(storage, loaded.raw, createBaseline());
    expect(loadBusinessState(storage)).toMatchObject({ state: { schemaVersion: 2, revision: 0 } });
  });
});
