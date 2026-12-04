import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BusinessState } from '../src/domain/businessState.ts';
import type { Command, DecisionCommand, FulfillmentCommand } from '../src/domain/events.ts';
import { remainingUnits } from '../src/domain/fulfillment.ts';
import { remainingPurchaseBudget } from '../src/domain/purchasePlanning.ts';
import type { RecommendationKind, SkuId, StoreId } from '../src/domain/types.ts';
import { baselineTime, dayMs, initialBusinessState } from '../src/fixtures/demo.ts';
import { dispatchCommand } from '../src/services/businessService.ts';
import { loadDemoSession, saveDemoSession } from '../src/services/persistence.ts';

const A = 'STORE-001';
const B = 'STORE-002';
const WATER = 'SKU-001';
const TEA = 'SKU-002';

function flow(id: StoreId = A, start: BusinessState = initialBusinessState()) {
  let state = start;
  const commands: Command[] = [];
  const send = (command: Command) => {
    const response = dispatchCommand(state, command);
    assert.equal(response.status, 'applied', response.status === 'rejected' ? response.reason : undefined);
    state = response.state;
    commands.push(command);
    return response;
  };
  const ledger = () => state.stores.find(row => row.store.storeId === id)!;
  const action = (command: DecisionCommand | FulfillmentCommand) => send({ ...command, commandId: 'r4-' + commands.length });
  const choose = (type: RecommendationKind, skuId: SkuId, choice: 'accept' | 'cart') => {
    const rec = ledger().recommendations.find(row => row.type === type && row.skuId === skuId && row.status === 'pending')!;
    const target = { storeId: id, recommendationId: rec.recommendationId, revision: rec.revision };
    return choice === 'accept' ? action({ ...target, type: 'decide-recommendation', choice }) : action({ ...target, type: 'add-to-cart' });
  };
  const cart = (type: 'confirm-cart' | 'confirm-demo-order') => {
    const draft = ledger().carts.at(-1)!;
    return action({ storeId: id, type, cartId: draft.cartId, version: draft.version });
  };
  const position = (skuId: SkuId) => ledger().inventory.find(row => row.skuId === skuId)!;
  return { state: () => state, commands, ledger, action, send, choose, cart, position };
}

function orderWater(run: ReturnType<typeof flow>, kind: 'replenish' | 'holiday' = 'replenish') {
  run.choose(kind, WATER, 'cart');
  run.cart('confirm-cart');
  run.cart('confirm-demo-order');
  return run.ledger().orders.at(-1)!;
}

function waterSnapshot(run: ReturnType<typeof flow>) {
  return [run.position(WATER).total.quantity, run.ledger().orders.flatMap(row => row.lines)
    .filter(row => row.skuId === WATER).reduce((sum, row) => sum + remainingUnits(row), 0)];
}

test('S05 balances every simulated receipt/sale with 336 received, 342 sold, 12 remaining', () => {
  const run = flow();
  assert.deepEqual(waterSnapshot(run), [18, 0]);
  run.choose('replenish', WATER, 'cart');
  run.cart('confirm-cart');
  assert.deepEqual(waterSnapshot(run), [18, 0]);
  run.cart('confirm-demo-order');
  assert.deepEqual(waterSnapshot(run), [18, 72]);
  run.choose('holiday', WATER, 'cart');
  run.cart('confirm-cart');
  run.cart('confirm-demo-order');
  assert.deepEqual(waterSnapshot(run), [18, 336]);
  const schedule = { type: 'schedule-s05', storeId: A, commandId: 's05' } as const;
  run.send(schedule);
  assert.equal(run.state().clock.pendingEvents.length, 13);
  assert.equal(dispatchCommand(run.state(), schedule).status, 'duplicate');
  const checkpoints = [[66, 288], [36, 288], [60, 264], [30, 264], [0, 264], [264, 0],
    [228, 0], [192, 0], [156, 0], [120, 0], [84, 0], [48, 0], [12, 0]];
  for (const [i, expected] of checkpoints.entries()) {
    const pending = run.state().clock.pendingEvents[0];
    const command = { type: 'advance-clock', targetTime: pending.dueAt, commandId: 'step-' + (i + 1) } as const;
    const response = run.send(command);
    assert.deepEqual(waterSnapshot(run), expected, pending.eventId);
    assert.ok(response.events.some(event => event.eventId === pending.eventId && event.type === 'fulfillment-recorded'));
    assert.equal(dispatchCommand(run.state(), command).status, 'duplicate');
    if (i === 0) assert.equal(run.ledger().orders.find(row => row.lines.some(line => line.skuId === WATER))?.status, 'partial');
  }
  run.send({ type: 'advance-clock', targetTime: baselineTime + 10 * dayMs, commandId: 'd10' });
  assert.deepEqual(waterSnapshot(run), [12, 0]);
  assert.equal(run.state().clock.pendingEvents.length, 0);
  assert.equal(run.ledger().receipts.flatMap(row => row.lines).filter(row => row.skuId === WATER).reduce((sum, row) => sum + row.units, 0), 336);
  assert.equal(run.ledger().sales.filter(row => row.skuId === WATER && row.source === 'simulation').reduce((sum, row) => sum + row.units, 0), 342);
  assert.ok(run.ledger().tasks.filter(row => row.type === 'purchase').every(row => row.status === 'completed'));
  assert.equal(run.position(WATER).book.quantity, 18);
});

test('only valid shipped orders can accept receipts and duplicate, over, negative or unshipped commands preserve state', () => {
  const run = flow();
  const order = orderWater(run);
  const receipt = { type: 'record-receipt', storeId: A, orderId: order.orderId, receiptId: 'r-one',
    lines: [{ skuId: WATER, units: 48 }], commandId: 'receipt-1' } as const;
  assert.equal(dispatchCommand(run.state(), { ...receipt, lines: [...receipt.lines] }).status, 'rejected');
  run.action({ type: 'start-delivery', storeId: A, orderId: order.orderId });
  for (const attempt of [
    { ...receipt, orderId: 'unknown', lines: [...receipt.lines] },
    { ...receipt, lines: [{ skuId: WATER, units: 73 }] },
    { ...receipt, lines: [{ skuId: WATER, units: -1 }] },
    { ...receipt, lines: [{ skuId: WATER, units: 40 }, { skuId: WATER, units: 40 }] },
  ] as Command[]) {
    const response = dispatchCommand(run.state(), attempt);
    assert.equal(response.status, 'rejected');
    assert.equal(response.state, run.state());
  }
  run.send({ ...receipt, lines: [...receipt.lines] });
  assert.deepEqual(waterSnapshot(run), [66, 24]);
  assert.equal(run.ledger().orders.at(-1)?.status, 'partial');
  assert.equal(run.ledger().tasks.find(row => row.type === 'purchase')?.status, 'waiting');
  assert.equal(dispatchCommand(run.state(), { ...receipt, lines: [...receipt.lines] }).status, 'duplicate');
  assert.equal(dispatchCommand(run.state(), { ...receipt, lines: [{ skuId: WATER, units: 24 }], commandId: 'another-attempt' }).status, 'rejected');
  run.action({ ...receipt, lines: [{ skuId: WATER, units: 24 }], receiptId: 'r-two' });
  assert.deepEqual(waterSnapshot(run), [90, 0]);
  assert.equal(run.ledger().tasks.find(row => row.type === 'purchase')?.status, 'completed');
});

test('shortage, redelivery, partial cancellation and final cancellation retain actual receipts', () => {
  const run = flow();
  const order = orderWater(run);
  run.action({ type: 'start-delivery', storeId: A, orderId: order.orderId });
  run.action({ type: 'record-receipt', storeId: A, orderId: order.orderId, receiptId: 'short',
    lines: [{ skuId: WATER, units: 24 }], shortageNote: '剩余两箱暂缺' });
  assert.equal(run.ledger().orders.at(-1)?.status, 'exception');
  assert.deepEqual(waterSnapshot(run), [42, 48]);
  run.action({ type: 'schedule-redelivery', storeId: A, orderId: order.orderId, expectedAt: baselineTime + dayMs });
  assert.equal(run.ledger().orders.at(-1)?.expectedAt, baselineTime + dayMs);
  assert.equal(run.ledger().orders.at(-1)?.status, 'shipping');
  run.action({ type: 'cancel-order-lines', storeId: A, orderId: order.orderId, lines: [{ skuId: WATER, units: 24 }] });
  assert.deepEqual(waterSnapshot(run), [42, 24]);
  assert.equal(run.ledger().orders.at(-1)?.status, 'shipping');
  run.action({ type: 'cancel-order-lines', storeId: A, orderId: order.orderId, lines: [{ skuId: WATER, units: 24 }] });
  assert.deepEqual(waterSnapshot(run), [42, 0]);
  assert.equal(run.ledger().orders.at(-1)?.status, 'completed');
  assert.equal(run.ledger().orders.at(-1)?.lines[0].receivedUnits, 24);
  assert.equal(run.ledger().orders.at(-1)?.lines[0].cancelledUnits, 48);
  const milk = run.ledger().orders.find(row => row.lines[0].skuId === 'SKU-008')!;
  run.action({ type: 'cancel-order-lines', storeId: A, orderId: milk.orderId, lines: [{ skuId: 'SKU-008', units: 12 }] });
  assert.equal(run.ledger().orders.find(row => row.orderId === milk.orderId)?.status, 'cancelled');
});

test('confirmed external reports distinguish in-transit from already arrived and use the same inventory update', () => {
  const run = flow();
  run.action({ type: 'report-external-purchase', storeId: A, skuId: WATER, packs: 1, arrived: false, expectedAt: baselineTime + dayMs });
  assert.deepEqual(waterSnapshot(run), [18, 0]);
  run.action({ type: 'confirm-external-purchase', storeId: A, reportId: run.ledger().externalPurchases[0].reportId });
  assert.deepEqual(waterSnapshot(run), [18, 24]);
  assert.equal(run.ledger().orders.at(-1)?.status, 'shipping');
  run.action({ type: 'report-external-purchase', storeId: A, skuId: WATER, packs: 1, arrived: true, expectedAt: baselineTime });
  assert.deepEqual(waterSnapshot(run), [18, 24]);
  run.action({ type: 'confirm-external-purchase', storeId: A, reportId: run.ledger().externalPurchases[1].reportId });
  assert.deepEqual(waterSnapshot(run), [42, 24]);
  const seller = run.ledger().orders.at(-1)!;
  assert.equal(seller.status, 'completed');
  assert.equal(run.ledger().receipts.find(row => row.orderId === seller.orderId)?.lines[0].units, 24);
  assert.equal(run.position(WATER).book.quantity, 18);
  assert.ok(run.position(WATER).positions.every(row => row.quality === 'stale'));
});

test('a draft from before a sale cannot restore a stale shelf quantity, including during saved command replay', () => {
  const run = flow();
  const sessionId = 'sale-count';
  run.send({ type: 'start-inventory', storeId: A, sessionId, scope: 'full', targetIds: [], commandId: 'sale-count-start' });
  const shelf = { skuId: WATER, target: { scope: 'location', locationId: 'LOC-001' }, quantity: 12, source: 'manual' } as const;
  run.send({ type: 'record-inventory', storeId: A, sessionId, commandId: 'before-sale', readings: [shelf] });
  const oldId = run.ledger().sessions[0].observations[0].observationId;
  run.send({ type: 'advance-clock', commandId: 'sale-day', targetTime: baselineTime + dayMs });
  run.action({ type: 'record-sale', storeId: A, skuId: WATER, units: 12, saleId: 'water-sale' });
  assert.equal(run.position(WATER).total.quantity, 6);
  run.send({ type: 'record-inventory', storeId: A, sessionId, commandId: 'tea-count', readings: [
    { skuId: TEA, target: { scope: 'location', locationId: 'LOC-001' }, quantity: 25, source: 'manual' },
  ] });
  const teaId = run.ledger().sessions[0].observations[1].observationId;
  const command = { type: 'confirm-inventory', storeId: A, sessionId, commandId: 'old-confirm',
    observationIds: [oldId, teaId], completeSkuIds: [], activateSkuIds: [] } satisfies Command;
  const rejected = dispatchCommand(run.state(), command);
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.state, run.state());
  assert.equal(run.position(WATER).positions.find(row => row.scope === 'location' && row.locationId === 'LOC-001')?.quantity, null);
  assert.equal(run.ledger().sessions[0].observations[0].confirmed, false);

  const storage = new Map<string, string>();
  const api = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) };
  saveDemoSession(api, { storeId: A, commands: [...run.commands, command], business: run.state() });
  const restored = loadDemoSession(api);
  const ledger = restored.business.stores[0];
  assert.equal(ledger.inventory.find(row => row.skuId === WATER)?.total.quantity, 6);
  assert.equal(ledger.sales.find(row => row.eventId === 'water-sale')?.units, 12);
  assert.deepEqual(ledger.sessions[0].observations.map(row => [row.observationId, row.confirmed]), [[oldId, false], [teaId, true]]);
  assert.deepEqual(ledger.sessions[0].confirmations[0].observationIds, [teaId]);

  run.send({ type: 'record-inventory', storeId: A, sessionId, commandId: 'fresh-shelf', readings: [{ ...shelf, quantity: 6 }] });
  run.send({ ...command, commandId: 'fresh-confirm', observationIds: run.ledger().sessions[0].observations.map(row => row.observationId) });
  assert.equal(run.position(WATER).total.quantity, 6);
  assert.equal(run.position(WATER).positions.find(row => row.scope === 'location' && row.locationId === 'LOC-001')?.quantity, 6);
});

test('a receipt invalidates earlier count drafts in the same simulation instant but allows a recount', () => {
  const run = flow();
  const sessionId = 'receipt-count';
  const order = orderWater(run);
  run.action({ type: 'start-delivery', storeId: A, orderId: order.orderId });
  run.send({ type: 'start-inventory', storeId: A, sessionId, scope: 'focus', targetIds: [WATER], commandId: 'receipt-count-start' });
  const shelf = { skuId: WATER, target: { scope: 'location', locationId: 'LOC-001' }, quantity: 12, source: 'manual' } as const;
  const total = { skuId: WATER, target: { scope: 'total' }, quantity: 18, source: 'manual' } as const;
  run.send({ type: 'record-inventory', storeId: A, sessionId, commandId: 'before-receipt', readings: [shelf, total] });
  run.action({ type: 'record-receipt', storeId: A, orderId: order.orderId, receiptId: 'same-time-receipt', lines: [{ skuId: WATER, units: 24 }] });
  const confirm = (commandId: string, observationIds: string[]) => ({ type: 'confirm-inventory', storeId: A, sessionId, commandId,
    observationIds, completeSkuIds: [], activateSkuIds: [] } satisfies Command);
  for (const observation of run.ledger().sessions[0].observations) {
    const rejected = dispatchCommand(run.state(), confirm('old-' + observation.observationId, [observation.observationId]));
    assert.equal(rejected.status, 'rejected');
    assert.equal(rejected.state, run.state());
  }
  assert.deepEqual(waterSnapshot(run), [42, 48]);
  assert.equal(run.state().clock.now, baselineTime);
  run.send({ type: 'record-inventory', storeId: A, sessionId, commandId: 'after-receipt', readings: [{ ...shelf, quantity: 36 }, { ...total, quantity: 42 }] });
  run.send(confirm('recount-confirm', run.ledger().sessions[0].observations.map(row => row.observationId)));
  assert.deepEqual(waterSnapshot(run), [42, 48]);
  assert.equal(run.position(WATER).total.quality, 'effective');
  assert.equal(run.ledger().receipts.at(-1)?.receiptId, 'same-time-receipt');
});

function verifyTea(run: ReturnType<typeof flow>) {
  run.send({ type: 'start-inventory', storeId: B, sessionId: 'tea', scope: 'focus', targetIds: [TEA], commandId: 'ti1' });
  run.send({ type: 'record-inventory', storeId: B, sessionId: 'tea', commandId: 'ti2', readings: [
    { skuId: TEA, target: { scope: 'location', locationId: 'LOC-001' }, quantity: 0, source: 'manual' },
    { skuId: TEA, target: { scope: 'location', locationId: 'LOC-005' }, quantity: 25, source: 'manual' },
  ] });
  run.send({ type: 'confirm-inventory', storeId: B, sessionId: 'tea', commandId: 'ti3',
    observationIds: run.ledger().sessions[0].observations.map(row => row.observationId), completeSkuIds: [TEA], activateSkuIds: [] });
}

test('S02 completes targeted verification, moves 12 from rear and keeps total 25 with follow-up and feedback', () => {
  const run = flow(B);
  verifyTea(run);
  assert.equal(run.ledger().tasks.find(row => row.type === 'verification')?.status, 'completed');
  run.choose('shelf', TEA, 'accept');
  const shelf = run.ledger().tasks.find(row => row.type === 'shelf-transfer')!;
  run.action({ type: 'start-task', storeId: B, taskId: shelf.taskId });
  const move = { type: 'complete-task', storeId: B, taskId: shelf.taskId, commandId: 'shelf-finish' } as const;
  run.send(move);
  const row = run.position(TEA);
  const quantity = (id: string) => row.positions.find(fact => fact.scope === 'location' && fact.locationId === id)?.quantity;
  assert.deepEqual([quantity('LOC-001'), quantity('LOC-005'), row.total.quantity], [12, 13, 25]);
  assert.equal(run.ledger().issues.find(issue => issue.issueId === shelf.linkedIssueIds[0])?.status, 'follow-up');
  assert.equal(dispatchCommand(run.state(), move).status, 'duplicate');
  const retry = dispatchCommand(run.state(), { ...move, commandId: 'duplicate-action' });
  assert.equal(retry.status, 'rejected');
  assert.equal(retry.state, run.state());
  run.action({ type: 'record-task-feedback', storeId: B, taskId: shelf.taskId, note: '已补到饮料架，等待后续销量' });
  assert.equal(run.ledger().tasks.find(task => task.taskId === shelf.taskId)?.feedback?.[0].note, '已补到饮料架，等待后续销量');
  assert.equal(run.position(TEA).total.quantity, 25);
});

test('a stale replenishment task cannot move more than the current backroom quantity', () => {
  const run = flow(B);
  verifyTea(run);
  run.choose('shelf', TEA, 'accept');
  const shelf = run.ledger().tasks.find(row => row.type === 'shelf-transfer')!;
  run.send({ type: 'start-inventory', storeId: B, sessionId: 'recheck', scope: 'area', targetIds: ['LOC-005'], commandId: 'rj1' });
  run.send({ type: 'record-inventory', storeId: B, sessionId: 'recheck', commandId: 'rj2', readings: [
    { skuId: TEA, target: { scope: 'location', locationId: 'LOC-005' }, quantity: 5, source: 'manual' },
  ] });
  run.send({ type: 'confirm-inventory', storeId: B, sessionId: 'recheck', commandId: 'rj3',
    observationIds: run.ledger().sessions.at(-1)!.observations.map(row => row.observationId), completeSkuIds: [], activateSkuIds: [] });
  const outcome = dispatchCommand(run.state(), { type: 'complete-task', storeId: B, taskId: shelf.taskId, commandId: 'stale-transfer' });
  assert.equal(outcome.status, 'rejected');
  assert.equal(outcome.state, run.state());
});

test('pause review cannot complete early and completing it after 14 days does not consume stock', () => {
  const run = flow();
  run.choose('pause', 'SKU-004', 'accept');
  const review = run.ledger().tasks.find(row => row.type === 'pause-review')!;
  const attempt = { type: 'complete-task', storeId: A, taskId: review.taskId, commandId: 'pause-review' } as const;
  assert.equal(dispatchCommand(run.state(), attempt).status, 'rejected');
  run.send({ type: 'advance-clock', targetTime: baselineTime + 14 * dayMs, commandId: 'after-pause' });
  run.send(attempt);
  assert.equal(run.ledger().tasks.find(row => row.taskId === review.taskId)?.status, 'completed');
  assert.equal(run.position('SKU-004').total.quantity, 30);
});

test('simulation will not manufacture receipt or sale for a missing order, a future delivery or unsellable stocks', () => {
  const start = initialBusinessState();
  const stamp = baselineTime + dayMs;
  start.clock.pendingEvents = [
    { type: 'receipt', eventId: 'unconfirmed-trial', storeId: A, orderId: 'missing', dueAt: stamp,
      skuId: 'SKU-006', maxUnits: 15, entityRefs: ['missing', 'SKU-006'] },
    { type: 'sale', eventId: 'unstarted-trial', storeId: A, dueAt: stamp, skuId: 'SKU-006', units: 2, entityRefs: ['SKU-006'] },
    { type: 'sale', eventId: 'oversale', storeId: A, dueAt: stamp, skuId: WATER, units: 19, entityRefs: [WATER] },
  ];
  const run = flow(A, start);
  assert.equal(dispatchCommand(run.state(), { type: 'schedule-s05', storeId: A, commandId: 'without-orders' }).status, 'rejected');
  const missing = run.send({ type: 'advance-clock', targetTime: stamp, commandId: 'skip-unconfirmed' });
  assert.equal(missing.events.filter(event => event.type === 'scheduled-event-skipped').length, 3);
  assert.equal(run.ledger().receipts.length, 0);
  assert.equal(run.ledger().sales.filter(row => row.source === 'simulation').length, 0);
  assert.equal(run.position(WATER).total.quantity, 18);
  assert.equal(run.state().clock.pendingEvents.length, 0);
  assert.equal(run.ledger().tasks.length, 0);
});

test('trial requires a confirmed order, full corresponding receipt and explicit start before sales', () => {
  const run = flow();
  const skuId = 'SKU-006';
  run.choose('trial', skuId, 'cart');
  run.cart('confirm-cart');
  assert.equal(run.ledger().tasks.filter(row => row.type === 'trial').length, 0);
  assert.equal(run.ledger().orders.some(row => row.lines.some(line => line.skuId === skuId)), false);
  run.cart('confirm-demo-order');
  const trial = run.ledger().tasks.find(row => row.type === 'trial')!;
  const order = run.ledger().orders.at(-1)!;
  const start = { type: 'start-task', storeId: A, taskId: trial.taskId, commandId: 'trial-start' } as const;
  assert.equal(dispatchCommand(run.state(), start).status, 'rejected');
  run.action({ type: 'start-delivery', storeId: A, orderId: order.orderId });
  run.action({ type: 'record-receipt', storeId: A, orderId: order.orderId, receiptId: 'trial-stock', lines: [{ skuId, units: 15 }] });
  assert.equal(run.ledger().assortment.find(row => row.skuId === skuId)?.status, 'trial');
  assert.equal(run.position(skuId).total.quantity, 15);
  const sale = { type: 'record-sale', storeId: A, skuId, units: 2, saleId: 'trial-sale', commandId: 'trial-sale' } as const;
  assert.equal(dispatchCommand(run.state(), sale).status, 'rejected');
  run.send(start);
  run.send(sale);
  assert.equal(run.position(skuId).total.quantity, 13);
  assert.equal(run.ledger().sales.find(row => row.eventId === 'trial-sale')?.trialTaskId, trial.taskId);
  assert.equal(dispatchCommand(run.state(), { ...sale, commandId: 'retry-same-sale' }).status, 'rejected');
});

test('confirmed orders are deducted in their simulation day; cross-day pending orders, tasks and clock replay unchanged', () => {
  const run = flow();
  orderWater(run);
  assert.equal(remainingPurchaseBudget(run.ledger(), '2026-09-28'), 69200);
  orderWater(run, 'holiday');
  assert.equal(remainingPurchaseBudget(run.ledger(), '2026-09-28'), 29600);
  run.send({ type: 'schedule-s05', storeId: A, commandId: 'schedule' });
  run.send({ type: 'advance-clock', commandId: 'cross-day', targetTime: baselineTime + dayMs });
  assert.equal(remainingPurchaseBudget(run.ledger(), '2026-09-29'), 80000);
  assert.deepEqual(waterSnapshot(run), [60, 264]);
  const storage = new Map<string, string>();
  const api = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) };
  saveDemoSession(api, { storeId: A, commands: run.commands, business: run.state() });
  const restored = loadDemoSession(api);
  assert.deepEqual(restored.business, run.state());
  assert.equal(restored.business.stores[0].tasks.length, 2);
  assert.equal(restored.business.clock.now, baselineTime + dayMs);
});

test('rescheduling delivery in S05 leaves an actual shortage instead of applying fixed receipts or selling into negatives', () => {
  const run = flow();
  const daily = orderWater(run);
  orderWater(run, 'holiday');
  run.send({ type: 'schedule-s05', storeId: A, commandId: 'schedule' });
  run.action({ type: 'start-delivery', storeId: A, orderId: daily.orderId });
  run.action({ type: 'record-receipt', storeId: A, orderId: daily.orderId, receiptId: 'supplier-delay', lines: [], shortageNote: '供应商到货改期' });
  run.action({ type: 'schedule-redelivery', storeId: A, orderId: daily.orderId, expectedAt: baselineTime + 2 * dayMs });
  const response = run.send({ type: 'advance-clock', commandId: 'no-arrival', targetTime: baselineTime + dayMs });
  assert.equal(response.events.filter(row => row.type === 'scheduled-event-skipped').length, 3);
  assert.deepEqual(waterSnapshot(run), [18, 336]);
  assert.equal(run.ledger().receipts.length, 0);
  assert.equal(run.ledger().sales.filter(row => row.source === 'simulation').length, 0);
});
