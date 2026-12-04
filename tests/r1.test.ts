import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baselineTime, dayMs, fixtureVersion, initialBusinessState } from '../src/fixtures/demo.ts';
import { formatSimulationTime, selectStoreFacts } from '../src/selectors/storeFacts.ts';
import { dispatchCommand } from '../src/services/businessService.ts';
import { demoStorageKey, initialDemoSession, loadDemoSession, saveDemoSession } from '../src/services/persistence.ts';

test('fixture has 3 operating stores, 9 canonical SKUs, 5 resources and 20 disjoint peers', () => {
  const { stores, products, resources, peerSamples } = initialBusinessState();
  assert.equal(stores.length, 3);
  assert.equal(products.length, 9);
  assert.equal(resources.length, 5);
  assert.equal(peerSamples.length, 20);
  assert.equal(new Set(stores.map(row => row.store.storeId)).size, 3);
  assert.equal(new Set(products.map(row => row.skuId)).size, 9);
  assert.equal(new Set(products.map(row => row.barcode)).size, 9);
  assert.equal(new Set(peerSamples.map(row => row.sampleId)).size, 20);
  assert.equal(new Set(resources.map(row => row.resourceId)).size, 5);
  assert.equal(peerSamples.filter(row => row.source === 'internal').length, 12);
  assert.equal(peerSamples.filter(row => row.source === 'external').length, 8);
  const skus = products.map(row => row.skuId);
  assert.ok(products.every(row => row.barcode.startsWith('DEMO-') && Number.isSafeInteger(row.packSize) &&
    row.packSize > 0 && Number.isSafeInteger(row.packCostCents) && Number.isSafeInteger(row.retailPriceCents)));
  assert.ok(resources.every(row => row.skuIds.every(skuId => skus.includes(skuId))));
  assert.ok(peerSamples.every(row => !stores.some(({ store }) => store.storeId === row.sampleId)));
});

test('inventory, assortment, locations, sales and confirmed orders refer to their own store and SKU', () => {
  const { stores, products } = initialBusinessState();
  for (const ledger of stores) {
    const { storeId } = ledger.store;
    const skus = products.map(row => row.skuId);
    assert.equal(new Set(ledger.assortment.map(row => row.skuId)).size, ledger.assortment.length);
    assert.equal(new Set(ledger.locations.map(row => row.locationId)).size, ledger.locations.length);
    assert.ok(ledger.locations.every(row => row.storeId === storeId));
    assert.ok([...ledger.assortment, ...ledger.sales, ...ledger.historicalPurchases].every(row => row.storeId === storeId && skus.includes(row.skuId)));
    assert.ok(ledger.demandSignals.every(row => row.storeId === storeId && products.some(product => product.categoryId === row.categoryId)));
    for (const row of ledger.inventory) {
      assert.ok(ledger.assortment.some(item => item.skuId === row.skuId));
      assert.ok([row.book, row.total, ...row.positions, ...row.batches].every(fact =>
        fact.storeId === storeId && fact.skuId === row.skuId &&
        (!('locationId' in fact) || !fact.locationId || ledger.locations.some(loc => loc.locationId === fact.locationId))));
    }
    for (const order of ledger.orders) {
      assert.equal(order.storeId, storeId);
      assert.equal(order.status, 'confirmed');
      assert.ok(order.expectedAt > order.confirmedAt);
      for (const line of order.lines) {
        const product = products.find(row => row.skuId === line.skuId);
        assert.equal(line.packSize, product?.packSize);
        assert.equal(line.packPriceCents, product?.packCostCents);
        assert.equal(line.units % line.packSize, 0);
        assert.ok(line.units > 0);
      }
    }
  }
});

test('every known quantity is nonnegative and known positions and batches respect totals', () => {
  const state = initialBusinessState();
  for (const ledger of state.stores) {
    for (const row of ledger.inventory) {
      assert.ok([row.book, row.total, ...row.positions, ...row.batches].every(fact =>
        fact.quantity === null || (Number.isSafeInteger(fact.quantity) && fact.quantity >= 0)));
      if (row.total.quantity !== null) {
        assert.ok(row.positions.every(fact => fact.quantity !== null));
        assert.equal(row.positions.reduce((sum, fact) => sum + fact.quantity!, 0), row.total.quantity);
        assert.ok(row.batches.reduce((sum, batch) => sum + batch.quantity, 0) <= row.total.quantity);
      }
      for (const position of row.positions) {
        if (position.scope === 'location' && position.quantity !== null) {
          assert.ok(row.batches.filter(batch => batch.locationId === position.locationId)
            .reduce((sum, batch) => sum + batch.quantity, 0) <= position.quantity);
        }
      }
    }
  }
  const pudding = state.stores[0].inventory.find(row => row.skuId === 'SKU-005')!;
  assert.equal(pudding.batches.filter(row => row.expiresAt === '2026-10-01').reduce((sum, row) => sum + row.quantity, 0), 6);
  assert.equal(pudding.batches.reduce((sum, row) => sum + row.quantity, 0), 24);
});

test('28 daily POS records per operating SKU reproduce all specified sales quantities', () => {
  const { stores, products } = initialBusinessState();
  const expected = [[840, 280, 112, 7, 14, 84, 168], [280, 560, 56, 2, 4, 84, 84]];
  const expectedDays = Array.from({ length: 28 }, (_, i) =>
    new Date(Date.UTC(2026, 7, 31) + i * dayMs).toISOString().slice(0, 10));
  for (const [index, ledger] of stores.slice(0, 2).entries()) {
    assert.equal(ledger.sales.length, 7 * 28);
    assert.equal(new Set(ledger.sales.map(row => row.eventId)).size, ledger.sales.length);
    ledger.assortment.forEach(({ skuId }, column) => {
      const rows = ledger.sales.filter(row => row.skuId === skuId);
      const product = products.find(row => row.skuId === skuId)!;
      assert.deepEqual(rows.map(row => row.date), expectedDays);
      assert.equal(rows.reduce((sum, row) => sum + row.units, 0), expected[index][column]);
      assert.ok(rows.every(row => row.source === 'POS' && row.revenueCents === row.units * product.retailPriceCents));
    });
  }
  const tea = stores[1].sales.filter(row => row.skuId === 'SKU-002').map(row => row.units);
  assert.deepEqual(tea, [...Array(8).fill(24), ...Array(16).fill(23), 0, 0, 0, 0]);
  assert.equal(Math.ceil(560 / tea.filter(units => units > 0).length), 24);
});

test('coverage is A 7/7, B 2/7, C unknown denominator', () => {
  const state = initialBusinessState();
  const snapshots = state.stores.map(({ store }) => selectStoreFacts(state, store.storeId, 'mobile'));
  assert.deepEqual(snapshots.map(row => [row.effectiveCount, row.assortmentCount]), [[7, 7], [2, 7], [0, null]]);
  const tea = snapshots[1].rows.find(row => row.product.skuId === 'SKU-002')!;
  assert.deepEqual([tea.book?.quantity, tea.total?.quantity, tea.total?.quality, tea.incomingUnits, tea.salesUnits, tea.salesDays],
    [30, null, 'pending', 30, 560, 28]);
  assert.deepEqual(snapshots[0].rows.find(row => row.product.skuId === 'SKU-008')?.incomingUnits, 12);
});

test('C historical purchase records do not seed assortment coverage, sales, stock or in-transit', () => {
  const state = initialBusinessState();
  const c = selectStoreFacts(state, 'STORE-003', 'mobile');
  assert.deepEqual(c.history.map(row => [row.product.skuId, row.units]), [['SKU-001', 72], ['SKU-003', 24], ['SKU-007', 24]]);
  assert.ok(c.rows.every(row => row.status === 'historical' && row.book === null && row.total === null && row.salesUnits === null && row.incomingUnits === null));
  assert.deepEqual(state.stores[2].sales, []);
  assert.deepEqual(state.stores[2].orders, []);
});

test('read-only peers produce medians 12 and 24 from operated samples', () => {
  const { peerSamples } = initialBusinessState();
  for (const [skuId, median] of [['SKU-006', 12], ['SKU-009', 24]] as const) {
    const observations = peerSamples.map(row => row.observations.find(item => item.skuId === skuId)!);
    assert.equal(observations.filter(row => row.operated).length, 12);
    assert.ok(observations.filter(row => !row.operated).every(row => row.weeklyUnits === null));
    const sorted = observations.flatMap(row => row.weeklyUnits === null ? [] : [row.weeklyUnits]).sort((a, b) => a - b);
    assert.equal((sorted[5] + sorted[6]) / 2, median);
  }
});

test('all three views read the same authorized facts, and C admin only shows permitted history', () => {
  const state = initialBusinessState();
  for (const storeId of ['STORE-001', 'STORE-002'] as const) {
    assert.deepEqual(selectStoreFacts(state, storeId, 'mobile'), selectStoreFacts(state, storeId, 'hub'));
    assert.deepEqual(selectStoreFacts(state, storeId, 'mobile'), selectStoreFacts(state, storeId, 'admin'));
  }
  const admin = selectStoreFacts(state, 'STORE-003', 'admin');
  assert.equal(admin.canSeeLedger, false);
  assert.equal(admin.ledgerVersion, null);
  assert.deepEqual(admin.rows, []);
  assert.equal(admin.history.length, 3);
});

test('book sync is isolated per store and SKU, retains effective stock and deduplicates the command', () => {
  const initial = initialBusinessState();
  const command = { type: 'sync-book-stock', commandId: 'b-book-1', storeId: 'STORE-002', skuId: 'SKU-002', units: 0, observedAt: baselineTime } as const;
  const first = dispatchCommand(initial, command);
  assert.equal(first.status, 'applied');
  assert.deepEqual(first.state.clock.processedEventIds, ['event-b-book-1']);
  assert.deepEqual(first.state.events.map(event => event.type), ['book-stock-synced']);
  assert.equal(first.state.stores[0], initial.stores[0]);
  assert.equal(first.state.stores[2], initial.stores[2]);
  const tea = first.state.stores[1].inventory.find(row => row.skuId === 'SKU-002')!;
  assert.equal(tea.book.quantity, 0);
  assert.equal(tea.book.ledgerVersion, 2);
  assert.equal(tea.book.eventId, first.events[0].eventId);
  assert.equal(tea.total.quantity, null);
  const duplicate = dispatchCommand(first.state, command);
  assert.equal(duplicate.status, 'duplicate');
  assert.equal(duplicate.state, first.state);
  assert.deepEqual(duplicate.events, []);
});

test('negative, fractional, stale, future and unknown-stock sync requests are rejected atomically', () => {
  const state = initialBusinessState();
  const command = { type: 'sync-book-stock', commandId: 'bad', storeId: 'STORE-002', skuId: 'SKU-002', units: 1, observedAt: baselineTime } as const;
  for (const override of [
    { units: -1 }, { units: 0.5 }, { observedAt: baselineTime - 1 }, { observedAt: baselineTime + 1 },
    { storeId: 'STORE-003' }, { skuId: 'SKU-009' },
  ] as const) {
    const result = dispatchCommand(state, { ...command, ...override });
    assert.equal(result.status, 'rejected');
    assert.equal(result.state, state);
    assert.deepEqual(result.events, []);
  }
});

test('clock uses simulated dates, rejects backward moves and does not manufacture stock or order mutations', (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2041-01-01T17:55:54-07:00') });
  const state = initialBusinessState();
  assert.equal(state.clock.now, Date.parse('2026-09-28T09:00:00+08:00'));
  assert.equal(formatSimulationTime(state.clock.now), '2026/09/28 09:00');
  const old = dispatchCommand(state, { type: 'advance-clock', targetTime: baselineTime - dayMs, commandId: 'backwards' });
  assert.equal(old.status, 'rejected');
  const command = { type: 'advance-clock', targetTime: baselineTime + dayMs, commandId: 'tomorrow' } as const;
  const next = dispatchCommand(state, command);
  assert.equal(next.status, 'applied');
  assert.equal(formatSimulationTime(next.state.clock.now), '2026/09/29 09:00');
  next.state.stores.forEach((ledger, i) => {
    assert.equal(ledger.inventory, state.stores[i].inventory);
    assert.equal(ledger.orders, state.stores[i].orders);
  });
  assert.equal(dispatchCommand(next.state, command).status, 'duplicate');
});

test('versioned storage replays accepted commands, restores store selection, and preserves the original key', () => {
  const original = 'yuehe-retail-demo-v1';
  const value = JSON.stringify({ orderBook: { stock: { daily5: 999 }, orders: [{ qty: 999 }] } });
  const cache = new Map([[original, value]]);
  const storage = { getItem: (key: string) => cache.get(key) ?? null, setItem: (key: string, value: string) => { cache.set(key, value); } };
  assert.deepEqual(loadDemoSession(storage), initialDemoSession());
  const command = { type: 'advance-clock', commandId: 'clock', targetTime: baselineTime + dayMs } as const;
  const sync = { type: 'sync-book-stock', commandId: 'book', storeId: 'STORE-002', skuId: 'SKU-002', observedAt: baselineTime, units: 29 } as const;
  const initial = initialDemoSession();
  const business = dispatchCommand(dispatchCommand(initial.business, command).state, sync).state;
  const session = { business, storeId: 'STORE-002', commands: [command, sync] } as const;
  saveDemoSession(storage, { ...session, commands: [...session.commands] });
  const raw = JSON.parse(cache.get(demoStorageKey)!);
  assert.equal(raw.schemaVersion, 1);
  assert.equal(raw.fixtureVersion, fixtureVersion);
  assert.deepEqual(loadDemoSession(storage), { ...session, commands: [...session.commands] });
  assert.deepEqual(selectStoreFacts(business, 'STORE-002', 'mobile').rows.find(row => row.product.skuId === 'SKU-002')?.incomingUnits, 30);
  saveDemoSession(storage, initialDemoSession());
  assert.deepEqual(loadDemoSession(storage), initialDemoSession());
  assert.equal(cache.get(original), value);
});

test('malformed, unsupported and semantically invalid persisted commands fall back to the baseline', () => {
  const read = (raw: string) => loadDemoSession({ getItem: () => raw });
  assert.deepEqual(read('['), initialDemoSession());
  assert.deepEqual(read(JSON.stringify({ schemaVersion: -1, fixtureVersion, commands: [] })), initialDemoSession());
  assert.deepEqual(read(JSON.stringify({
    schemaVersion: 1, fixtureVersion, storeId: 'STORE-002',
    commands: [{ type: 'advance-clock', commandId: 'clock', targetTime: baselineTime - dayMs }],
  })), initialDemoSession());
});
