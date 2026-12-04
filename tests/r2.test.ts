import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BusinessState } from '../src/domain/businessState.ts';
import type { Command } from '../src/domain/events.ts';
import type { InventoryReading, InventorySession, LocationId, SkuId, StoreId } from '../src/domain/types.ts';
import { selectDiagnosis } from '../src/domain/diagnosis.ts';
import { baselineTime, dayMs, initialBusinessState } from '../src/fixtures/demo.ts';
import { parseInventoryReport } from '../src/inventoryReport.ts';
import { selectStoreFacts } from '../src/selectors/storeFacts.ts';
import { dispatchCommand } from '../src/services/businessService.ts';
import { loadDemoSession, saveDemoSession } from '../src/services/persistence.ts';

const a = 'STORE-001';
const b = 'STORE-002';
const c = 'STORE-003';
const tea = 'SKU-002';
const pear = 'SKU-004';
const chips = 'SKU-003';
const water = 'SKU-001';
const display = 'LOC-001';
const snacks = 'LOC-002';
const backroom = 'LOC-005';

function flow(storeId: StoreId, initial: BusinessState = initialBusinessState()) {
  let state = initial;
  const commands: Command[] = [];
  const nextId = () => `command-${state.events.length}`;
  const apply = (command: Command) => {
    const next = dispatchCommand(state, command);
    assert.equal(next.status, 'applied', next.status === 'rejected' ? next.reason : undefined);
    state = next.state;
    commands.push(command);
    return next;
  };
  const ledger = () => state.stores.find(row => row.store.storeId === storeId)!;
  const session = (id: string) => ledger().sessions.find(row => row.sessionId === id)!;
  return {
    apply, ledger, session, state: () => state, commands,
    start: (scope: InventorySession['scope'], targetIds: InventorySession['targetIds']) => {
      const sessionId = 'session-' + state.events.length;
      apply({ storeId, sessionId, scope, targetIds, commandId: nextId(), type: 'start-inventory' });
      return sessionId;
    },
    draft: (sessionId: string, readings: InventoryReading[], unmatched?: string[]) =>
      apply({ type: 'record-inventory', commandId: nextId(), storeId, sessionId, readings, unmatched }),
    submit: (sessionId: string, completeSkuIds: SkuId[] = [], activateSkuIds: SkuId[] = [], selected?: string[]) =>
      apply({ type: 'confirm-inventory', commandId: nextId(), storeId, sessionId, completeSkuIds, activateSkuIds,
        observationIds: selected ?? session(sessionId).observations.filter(row => !row.confirmed).map(row => row.observationId) }),
    facts: () => selectStoreFacts(state, storeId, 'mobile'),
    item: (skuId: SkuId) => ledger().inventory.find(item => item.skuId === skuId)!,
  };
}

function count(skuId: SkuId, locationId: LocationId, quantity: number | null): InventoryReading {
  return { skuId, target: { scope: 'location', locationId }, quantity, source: 'manual' };
}

function verifyTea(run: ReturnType<typeof flow>) {
  const scoped = run.start('focus', [tea]);
  run.draft(scoped, [count(tea, display, 0), count(tea, backroom, 25)]);
  run.submit(scoped, [tea]);
  return scoped;
}

test('S02 opens an issue before inventory and closes the anomaly after 25 verified bottles, with ERP 30', () => {
  const run = flow(b);
  const anomaly = selectDiagnosis(run.ledger(), 'focus').find(row => row.type === 'stock-anomaly')!;
  assert.equal(anomaly.skuId, tea);
  assert.equal(anomaly.status, 'pending');
  assert.equal(run.ledger().sessions.length, 0);
  const scoped = verifyTea(run);
  assert.equal(run.facts().effectiveCount, 3);
  assert.equal(run.facts().assortmentCount, 7);
  assert.equal(run.item(tea).total.quantity, 25);
  assert.equal(run.item(tea).book.quantity, 30);
  assert.equal(run.item(tea).positions.find(row => row.scope === 'location' && row.locationId === display)?.quantity, 0);
  assert.equal(run.item(tea).positions.find(row => row.scope === 'location' && row.locationId === backroom)?.quantity, 25);
  assert.equal(run.facts().rows.find(row => row.product.skuId === tea)?.incomingUnits, 30);
  assert.equal(run.ledger().issues.find(row => row.issueId === anomaly.issueId)?.status, 'resolved');
  const confirmation = run.session(scoped).confirmations[0];
  assert.deepEqual(confirmation.differences, [{ skuId: tea, book: 30, effective: 25, difference: -5 }]);
  assert.equal(run.item(tea).total.eventId, confirmation.eventId);
  const event = run.state().events.find(row => row.eventId === confirmation.eventId);
  assert.equal(event?.type, 'inventory-confirmed');
  assert.equal(run.state().stores[0].inventory[1].total.quantity, 90);
});

test('S03 changes B coverage only after all locations and keeps 19 pear, 18 chips and 25 tea', () => {
  const run = flow(b);
  const initial = run.facts().effectiveCount;
  const teaId = verifyTea(run);
  const afterTea = run.facts().effectiveCount;
  const pearFront = run.start('area', [display]);
  run.draft(pearFront, [count(pear, display, 6)]);
  run.submit(pearFront);
  assert.equal(run.facts().effectiveCount, 3);
  assert.equal(run.item(pear).total.quantity, null);

  const pearBack = run.start('area', [backroom]);
  run.draft(pearBack, [count(pear, backroom, 13)]);
  run.submit(pearBack, [pear]);
  const afterPear = run.facts().effectiveCount;
  const snackArea = run.start('area', [snacks, backroom]);
  run.draft(snackArea, [count(chips, snacks, 8), count(chips, backroom, 10)]);
  run.submit(snackArea, [chips]);
  assert.deepEqual([initial, afterTea, afterPear, run.facts().effectiveCount], [2, 3, 4, 5]);
  assert.deepEqual([run.item(pear).total.quantity, run.item(chips).total.quantity, run.item(tea).total.quantity], [19, 18, 25]);
  assert.equal(run.item('SKU-005').total.quantity, null);
  assert.equal(run.item('SKU-008').total.quantity, null);
  assert.deepEqual(run.ledger().sessions.map(row => row.sessionId), [teaId, pearFront, pearBack, snackArea]);
  const full = selectDiagnosis(run.ledger(), 'full');
  const ids = new Set(full.map(row => row.issueId));
  assert.equal(ids.size, full.length);
  const focus = selectDiagnosis(run.ledger(), 'focus');
  const zone = selectDiagnosis(run.ledger(), 'area', display);
  for (const type of ['shelf-gap', 'slow-stock']) {
    const problem = zone.find(row => row.type === type)!;
    assert.equal(focus.find(row => row.issueId === problem.issueId), problem);
    assert.equal(full.find(row => row.issueId === problem.issueId), problem);
  }
});

test('S04 historical purchases never imply stock and explicit C positions build 24 with unidentified POS', () => {
  const run = flow(c);
  const front = run.start('focus', [water]);
  assert.deepEqual(run.ledger().locations, []);
  run.draft(front, [count(water, display, 8)]);
  run.submit(front, [], [water]);
  assert.equal(run.item(water).total.quantity, null);
  assert.deepEqual(run.item(water).positions.map(row => row.quantity), [8]);
  assert.equal(run.facts().effectiveCount, 0);
  const rear = run.start('area', [backroom]);
  run.draft(rear, [count(water, backroom, 16)]);
  run.submit(rear, [water]);
  const facts = run.facts();
  assert.equal(facts.assortmentCount, null);
  assert.equal(facts.effectiveCount, 1);
  const item = facts.rows.find(row => row.product.skuId === water)!;
  assert.equal(item.status, 'active');
  assert.equal(item.total?.quantity, 24);
  assert.equal(item.salesUnits, null);
  assert.equal(item.incomingUnits, null);
  assert.equal(facts.history[0].units, 72);
  assert.equal(selectDiagnosis(run.ledger(), 'full').some(row => row.type === 'missing-data'), true);
  assert.deepEqual(selectStoreFacts(run.state(), c, 'admin').rows, []);
  assert.equal(selectStoreFacts(run.state(), a, 'mobile').effectiveCount, 7);
});

test('scope switch and selective submission preserve old drafts, unknown and zero are distinct', () => {
  const run = flow(b);
  const previous = run.ledger().inventory;
  const first = run.start('focus', [tea]);
  run.draft(first, [count(tea, display, 0), count(tea, backroom, null)], ['未匹配示例产品']);
  const second = run.start('full', []);
  run.draft(second, [count(pear, display, 6)]);
  assert.equal(run.ledger().inventory, previous);
  const [front, unknown] = run.session(first).observations;
  run.submit(first, [], [], [front.observationId]);
  assert.equal(run.item(tea).total.quantity, null);
  assert.deepEqual(run.session(first).observations.map(row => [row.quantity, row.confirmed]), [[0, true], [null, false]]);
  assert.equal(run.session(second).observations[0].quantity, 6);
  run.submit(first, [], [], [unknown.observationId]);
  assert.equal(run.item(tea).positions.find(row => row.scope === 'location' && row.locationId === backroom)?.quantity, null);
  assert.equal(run.item(tea).positions.find(row => row.scope === 'location' && row.locationId === display)?.quantity, 0);
  assert.equal(run.session(first).confirmations.length, 2);
  assert.deepEqual(run.session(first).unmatched, ['未匹配示例产品']);
});

test('persisted replay preserves confirmed events, open drafts and issue ids; repeated event no-ops', () => {
  const run = flow(b);
  const countId = verifyTea(run);
  const next = run.start('area', [snacks]);
  run.draft(next, [count(chips, snacks, 8)]);
  const clock = { type: 'advance-clock', targetTime: baselineTime + dayMs, commandId: 'next-day' } as const;
  run.apply(clock);
  const warehouse = new Map<string, string>();
  const storage = { getItem: (key: string) => warehouse.get(key) ?? null, setItem: (key: string, value: string) => warehouse.set(key, value) };
  saveDemoSession(storage, { business: run.state(), storeId: b, commands: run.commands });
  const restored = loadDemoSession(storage);
  assert.deepEqual(restored.business, run.state());
  assert.deepEqual(restored.business.stores[1].sessions.map(row => [row.sessionId, row.status]), [[countId, 'confirmed'], [next, 'draft']]);
  const accepted = run.commands.find(row => row.type === 'confirm-inventory')!;
  assert.equal(dispatchCommand(restored.business, accepted).status, 'duplicate');
  const repeat = dispatchCommand(restored.business, { ...accepted, commandId: 'different-command' });
  assert.equal(repeat.status, 'rejected');
  assert.equal(repeat.state, restored.business);
});

test('invalid position, negative values, stale observations and premature totals do not mutate the ledger', () => {
  const run = flow(a);
  const scoped = run.start('area', [display]);
  const base = { type: 'record-inventory', commandId: 'bad', storeId: a, sessionId: scoped } as const;
  for (const readings of [[count(water, backroom, 3)], [count(water, display, -1)], [count(water, 'LOC-999', 3)]]) {
    const result = dispatchCommand(run.state(), { ...base, readings });
    assert.equal(result.status, 'rejected');
    assert.equal(result.state, run.state());
  }
  run.draft(scoped, [{ ...count(water, display, 5), observedAt: baselineTime - 1 }]);
  const rejected = dispatchCommand(run.state(), { type: 'confirm-inventory', commandId: 'stale', storeId: a, sessionId: scoped,
    observationIds: [run.session(scoped).observations[0].observationId], completeSkuIds: [], activateSkuIds: [] });
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.state, run.state());

  const bRun = flow(b);
  const id = bRun.start('focus', [tea]);
  bRun.draft(id, [count(tea, display, 0)]);
  const unknown = dispatchCommand(bRun.state(), { type: 'confirm-inventory', commandId: 'early', storeId: b, sessionId: id,
    observationIds: [bRun.session(id).observations[0].observationId], completeSkuIds: [tea], activateSkuIds: [] });
  assert.equal(unknown.status, 'rejected');
  assert.equal(unknown.state, bRun.state());
});

test('a partially recounted location flags an inconsistent reliable total without resumming or changing ERP', () => {
  const run = flow(a);
  const scoped = run.start('area', [display]);
  run.draft(scoped, [count(water, display, 10)]);
  run.submit(scoped);
  const item = run.item(water);
  assert.equal(item.total.quantity, 18);
  assert.equal(item.total.quality, 'pending');
  assert.equal(item.book.quantity, 18);
  assert.equal(run.facts().effectiveCount, 6);
  assert.equal(run.session(scoped).confirmations[0].differences[0].difference, null);
});

test('full-store direct totals support verified zero and do not leak into unrelated stores', () => {
  const run = flow(b);
  const scoped = run.start('full', []);
  run.draft(scoped, [{ skuId: 'SKU-008', target: { scope: 'total' }, quantity: 0, source: 'manual' }]);
  run.submit(scoped);
  assert.equal(run.item('SKU-008').total.quantity, 0);
  assert.equal(run.item('SKU-008').total.quality, 'effective');
  assert.equal(run.facts().effectiveCount, 3);
  assert.equal(selectStoreFacts(run.state(), a, 'mobile').rows.find(row => row.product.skuId === 'SKU-008')?.total?.quantity, 30);
});

test('coverage missing after clock advance is not automatically a resolved diagnosis', () => {
  const run = flow(b);
  const issue = selectDiagnosis(run.ledger(), 'focus').find(row => row.type === 'stock-anomaly')!;
  run.apply({ type: 'advance-clock', targetTime: baselineTime + dayMs, commandId: 'advance' });
  assert.equal(selectDiagnosis(run.ledger(), 'full').find(row => row.issueId === issue.issueId)?.status, 'pending');
});

test('report parser resolves a canonical SKU and short exact product name, keeping unresolved input and zero separate', () => {
  const catalog = initialBusinessState().products.map(row => ({ id: row.skuId, name: row.name, unit: row.retailUnit }));
  const parsed = parseInventoryReport('冰红茶货架无货，后仓二十五瓶；SKU-003货架 8 包；样例新品 4 瓶', catalog);
  assert.deepEqual(parsed.rows.map(row => [row.item.id, row.entry]), [[tea, { shelf: 0, backroom: 25 }], [chips, { shelf: 8 }]]);
  assert.deepEqual(parsed.unresolved, ['样例新品 4 瓶']);
  const second = parseInventoryReport('冰红茶货架 2 箱，后仓未知', catalog);
  assert.deepEqual(second.rows, []);
  assert.equal(second.unverified.length, 2);
});

test('resolved discrepancies retain history when a new ERP reading reopens the same SKU problem', () => {
  const run = flow(b);
  verifyTea(run);
  const original = selectDiagnosis(run.ledger(), 'full').find(row => row.type === 'stock-difference')!;
  const sync = { type: 'sync-book-stock', storeId: b, skuId: tea, units: 25, observedAt: baselineTime, commandId: 'matches' } as const;
  run.apply(sync);
  assert.equal(run.ledger().issues.find(row => row.issueId === original.issueId)?.status, 'resolved');
  assert.equal(selectDiagnosis(run.ledger(), 'full').some(row => row.type === 'stock-difference'), false);
  run.apply({ ...sync, units: 27, commandId: 'new-difference' });
  const fresh = selectDiagnosis(run.ledger(), 'full').find(row => row.type === 'stock-difference')!;
  assert.notEqual(fresh.issueId, original.issueId);
  assert.equal(run.ledger().issues.find(row => row.issueId === original.issueId)?.status, 'resolved');
});

test('S04 rejects a complete total when front 8 and an explicitly unknown rear are submitted together', () => {
  const run = flow(c);
  const id = run.start('focus', [water]);
  run.draft(id, [count(water, display, 8), count(water, backroom, null)]);
  const ids = run.session(id).observations.map(row => row.observationId);
  for (const observationIds of [ids, ids.slice(0, 1)]) {
    const result = dispatchCommand(run.state(), { type: 'confirm-inventory', commandId: 'premature-total',
      storeId: c, sessionId: id, observationIds, completeSkuIds: [water], activateSkuIds: [water] });
    assert.equal(result.status, 'rejected');
    assert.equal(result.state, run.state());
  }

  run.submit(id, [], [water]);
  assert.equal(run.item(water).total.quantity, null);
  assert.equal(run.item(water).positions.find(row => row.scope === 'location' && row.locationId === backroom)?.quantity, null);
  assert.equal(run.facts().effectiveCount, 0);
  const rear = run.start('area', [backroom]);
  run.draft(rear, [count(water, backroom, 16)]);
  run.submit(rear, [water]);
  assert.equal(run.item(water).total.quantity, 24);
  assert.equal(run.facts().effectiveCount, 1);
});

test('S04 a rear count recorded as unknown still prevents completion in a later front-only session', () => {
  const run = flow(c);
  const rear = run.start('area', [backroom]);
  run.draft(rear, [count(water, backroom, null)]);
  run.submit(rear);
  const front = run.start('focus', [water]);
  run.draft(front, [count(water, display, 8)]);
  const result = dispatchCommand(run.state(), { type: 'confirm-inventory', commandId: 'front-only',
    storeId: c, sessionId: front, observationIds: [run.session(front).observations[0].observationId],
    completeSkuIds: [water], activateSkuIds: [water] });
  assert.equal(result.status, 'rejected');
  assert.equal(result.state, run.state());

  run.submit(front, [], [water]);
  assert.equal(run.item(water).total.quantity, null);
  assert.equal(run.facts().effectiveCount, 0);
  const followUp = run.start('area', [backroom]);
  run.draft(followUp, [count(water, backroom, 16)]);
  run.submit(followUp, [water]);
  assert.equal(run.item(water).total.quantity, 24);
  assert.equal(run.facts().effectiveCount, 1);
  assert.equal(run.session(rear).observations[0].quantity, null);
});

test('replay corrects previously accepted incomplete totals while retaining every recorded observation', () => {
  const run = flow(c);
  const id = run.start('focus', [water]);
  run.draft(id, [count(water, display, 8), count(water, backroom, null)]);
  run.submit(id, [], [water]);
  const commands = run.commands.map(command => command.type === 'confirm-inventory' ? { ...command, completeSkuIds: [water] } : command);
  const cache = new Map<string, string>();
  const storage = { getItem: (key: string) => cache.get(key) ?? null, setItem: (key: string, value: string) => cache.set(key, value) };
  saveDemoSession(storage, { storeId: c, business: run.state(), commands });
  const corrected = loadDemoSession(storage);
  assert.deepEqual(corrected.business, run.state());
  assert.equal(corrected.commands.length, commands.length);
  assert.deepEqual(corrected.commands.at(-1), run.commands.at(-1));
  assert.deepEqual(corrected.business.stores[2].sessions[0].observations.map(row => [row.quantity, row.confirmed]), [[8, true], [null, true]]);
});
