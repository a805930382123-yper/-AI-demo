import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simulationDay } from '../src/domain/dates.ts';
import type { Command } from '../src/domain/events.ts';
import { promotionEvaluation } from '../src/domain/learning.ts';
import { matchResource } from '../src/domain/platform.ts';
import type { StoreId } from '../src/domain/types.ts';
import { baselineTime, dayMs, initialBusinessState } from '../src/fixtures/demo.ts';
import { pearPromotionScenario } from '../src/fixtures/simulation.ts';
import { dispatchCommand } from '../src/services/businessService.ts';
import { loadDemoSession, saveDemoSession } from '../src/services/persistence.ts';

const A = 'STORE-001';
const B = 'STORE-002';
const PEAR = 'SKU-004';
type Input<T = Command> = T extends Command ? Omit<T, 'commandId'> : never;

function flow() {
  let business = initialBusinessState();
  const commands: Command[] = [];
  let attempts = 0;
  const ledger = (storeId: StoreId = A) => business.stores.find(row => row.store.storeId === storeId)!;
  const task = (storeId: StoreId = A) => ledger(storeId).tasks.find(row => row.type === 'promotion')!;
  const stock = () => ledger().inventory.find(row => row.skuId === PEAR)!.total.quantity;
  const apply = (input: Input, status: 'applied' | 'rejected' = 'applied') => {
    const command = { ...input, commandId: 'promo-' + ++attempts };
    const outcome = dispatchCommand(business, command);
    assert.equal(outcome.status, status, outcome.reason);
    if (status === 'applied') {
      business = outcome.state;
      commands.push(command);
    } else assert.equal(outcome.state, business);
    return outcome.events[0];
  };
  const draft = () => {
    apply({ type: 'draft-platform-plan', resourceId: 'RES-004', origin: 'opportunity' });
    const { planId, revision } = business.plans.at(-1)!;
    return { planId, revision };
  };
  const accept = () => {
    const plan = draft();
    apply({ type: 'publish-platform-plan', ...plan, targetStores: [A] });
    apply({ type: 'respond-platform-plan', ...plan, storeId: A, action: 'view' });
    apply({ type: 'respond-platform-plan', ...plan, storeId: A, action: 'accept' });
    return { storeId: A, taskId: task().taskId };
  };
  const evaluation = () => promotionEvaluation(ledger(), task(), business.clock.now);
  const replay = (storeId: StoreId = A, commandsToReplay = commands) => {
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) };
    saveDemoSession(storage, { business, commands: commandsToReplay, storeId });
    return loadDemoSession(storage);
  };
  return { apply, accept, draft, ledger, task, stock, evaluation, replay, commands, state: () => business };
}

test('A2 qualifies RES-004 using real slow-stock evidence and replays a formerly eligible shop', () => {
  const f = flow();
  const matches = () => matchResource(f.state(), f.state().resources.find(row => row.resourceId === 'RES-004')!);
  assert.deepEqual(matches().map(row => row.status), ['eligible', 'pending', 'pending']);
  const a = matches()[0];
  assert.match(a.reason, /近 28 天售出 7 瓶，库存 30 瓶/);
  assert.ok(a.evidenceRefs.length > 1);

  const session = { storeId: B, sessionId: 'legacy-pear-count' };
  f.apply({ ...session, type: 'start-inventory', scope: 'focus', targetIds: [PEAR] });
  f.apply({ ...session, type: 'record-inventory', readings: [
    { skuId: PEAR, target: { scope: 'total' }, quantity: 1, source: 'manual' },
  ] });
  f.apply({ ...session, type: 'confirm-inventory', completeSkuIds: [], activateSkuIds: [],
    observationIds: f.ledger(B).sessions.at(-1)!.observations.map(row => row.observationId) });
  assert.equal(matches()[1].status, 'excluded');
  const plan = f.draft();
  f.apply({ type: 'publish-platform-plan', ...plan, targetStores: [B] }, 'rejected');
  const prior: Command[] = [
    { type: 'publish-platform-plan', ...plan, targetStores: [B], commandId: 'prior-promo-publish' },
    { type: 'respond-platform-plan', ...plan, storeId: B, action: 'view', commandId: 'prior-promo-view' },
    { type: 'respond-platform-plan', ...plan, storeId: B, action: 'accept', commandId: 'prior-promo-accept' },
  ];
  const restored = f.replay(B, [...f.commands, ...prior]);
  assert.equal(restored.storeId, B);
  assert.equal(restored.business.stores[1].tasks.at(-1)?.type, 'promotion');
  assert.equal(restored.business.plans.at(-1)?.responses[0].status, 'accepted');
});

test('A2 S08 runs seven real sales, evaluates exact margins and persists only on explicit review', () => {
  const f = flow();
  const ref = f.accept();
  f.apply({ type: 'schedule-s08', ...ref }, 'rejected');
  f.apply({ type: 'start-task', ...ref });
  assert.deepEqual([f.task().payload.startedAt, f.task().payload.startingUnits, f.task().payload.baselineUnits,
    f.task().payload.promoPriceCents, f.task().dueAt], [baselineTime, 30, 0, 400, baselineTime + 7 * dayMs]);
  const event = f.apply({ type: 'schedule-s08', ...ref });
  assert.deepEqual(event?.entityRefs, [pearPromotionScenario, ref.taskId]);
  const pending = f.state().clock.pendingEvents;
  const saleQuantities = [2, 3, 2, 3, 2, 3, 3];
  assert.deepEqual(pending.map(row => row.type === 'sale' && [row.units, row.unitPriceCents, simulationDay(row.dueAt), row.promotionTaskId]),
    saleQuantities.map((units, day) => [units, 400, simulationDay(baselineTime + day * dayMs), ref.taskId]));
  f.apply({ type: 'schedule-s08', ...ref }, 'rejected');
  f.apply({ type: 'advance-clock', targetTime: pending[0].dueAt });
  assert.equal(f.stock(), 28);
  assert.equal(f.evaluation().status, 'observing');
  f.apply({ type: 'advance-clock', targetTime: f.task().dueAt });
  assert.equal(f.state().clock.pendingEvents.length, 0);
  assert.equal(f.stock(), 12);
  assert.equal(f.evaluation().status, 'observing');
  f.apply({ type: 'review-promotion', ...ref }, 'rejected');
  const { inventory, sales, orders, evaluations } = f.ledger();
  assert.deepEqual(sales.filter(row => row.promotionTaskId === ref.taskId).map(row => row.units), saleQuantities);
  f.apply({ type: 'complete-task', ...ref });
  assert.equal(f.ledger().inventory, inventory);
  assert.equal(f.ledger().sales, sales);
  assert.equal(f.ledger().orders, orders);
  assert.equal(f.ledger().evaluations, evaluations);
  assert.equal(f.task().payload.endingUnits, 12);
  assert.equal(f.evaluation().status, 'ready');
  assert.deepEqual(f.evaluation().promotion, {
    baselineUnits: 0, sold: 18, unitChange: 18, growthRate: null, startingUnits: 30, endingUnits: 12,
    inventoryChange: -18, inventoryDecreaseRate: 0.6, receivedUnits: 0, stockAdjustmentUnits: 0,
    revenueCents: 7200, costCents: 5400, grossProfitCents: 1800, addedPurchaseCents: 0,
  });
  f.apply({ type: 'review-promotion', ...ref, storeId: B }, 'rejected');
  f.apply({ type: 'review-promotion', ...ref });
  assert.equal(f.evaluation().status, 'evaluated');
  assert.equal(f.ledger().evaluations.length, 1);
  f.apply({ type: 'review-promotion', ...ref }, 'rejected');
  const restored = f.replay();
  assert.deepEqual(JSON.parse(JSON.stringify(restored.business)), JSON.parse(JSON.stringify(f.state())));
});

test('A2 early completion leaves inventory, sales and evaluations unchanged and prevents scheduled sales after completion', () => {
  const f = flow();
  const ref = f.accept();
  f.apply({ type: 'start-task', ...ref });
  f.apply({ type: 'schedule-s08', ...ref });
  const dueAt = f.task().dueAt;
  const { inventory, sales } = f.ledger();
  f.apply({ type: 'complete-task', ...ref });
  assert.equal(f.ledger().inventory, inventory);
  assert.equal(f.ledger().sales, sales);
  assert.equal(f.ledger().evaluations.length, 0);
  assert.equal(f.evaluation().status, 'observing');
  f.apply({ type: 'advance-clock', targetTime: dueAt });
  assert.equal(f.stock(), 30);
  assert.equal(f.ledger().sales, sales);
  assert.equal(f.state().events.filter(row => row.type === 'scheduled-event-skipped').length, 7);
  assert.equal(f.evaluation().status, 'insufficient');
  f.apply({ type: 'review-promotion', ...ref }, 'rejected');
});

test('A2 manual sales honor observed prices, preserve list price by default and explain receipts separately', () => {
  const f = flow();
  const ref = f.accept();
  f.apply({ type: 'start-task', ...ref });
  f.apply({ type: 'record-sale', storeId: A, saleId: 'invalid-price', skuId: PEAR, units: 1, unitPriceCents: -1 }, 'rejected');
  f.apply({ type: 'record-sale', storeId: A, saleId: 'manual-discount', skuId: PEAR, units: 1, unitPriceCents: 400 });
  f.apply({ type: 'record-sale', storeId: A, saleId: 'manual-list', skuId: PEAR, units: 2 });
  assert.deepEqual(f.ledger().sales.slice(-2).map(row => [row.revenueCents, row.promotionTaskId]), [[400, ref.taskId], [1000, ref.taskId]]);
  f.apply({ type: 'report-external-purchase', storeId: A, skuId: PEAR, arrived: true, packs: 1, expectedAt: baselineTime });
  f.apply({ type: 'confirm-external-purchase', storeId: A, reportId: f.ledger().externalPurchases.at(-1)!.reportId });
  f.apply({ type: 'advance-clock', targetTime: f.task().dueAt });
  f.apply({ type: 'complete-task', ...ref });
  const metrics = f.evaluation().promotion!;
  assert.deepEqual([metrics.sold, metrics.revenueCents, metrics.costCents, metrics.grossProfitCents, metrics.endingUnits,
    metrics.receivedUnits, metrics.stockAdjustmentUnits, metrics.addedPurchaseCents], [3, 1400, 900, 500, 42, 15, 0, 4500]);
  f.apply({ type: 'review-promotion', ...ref });
  assert.deepEqual(f.replay().business.stores[0].evaluations, f.ledger().evaluations);
});
