import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayMs } from '../src/domain/dates.ts';
import { prepareAnswer, prepareStoreAnswer, questionProducts } from '../src/domain/questions.ts';
import { createCheckpoint } from '../src/fixtures/checkpoints.ts';
import { dispatchCommand } from '../src/services/businessService.ts';

test('store questions use current purchasing, slow stock, batch, trial, and holiday facts', () => {
  const { business } = createCheckpoint('baseline');
  const [store] = business.stores;
  const { now } = business.clock;
  const ask = (question: Parameters<typeof prepareStoreAnswer>[2]) => prepareStoreAnswer(store, now, question, business.seasonalForecasts);
  const daily = ask('replenishment').items.find(item => item.kind === 'recommendation' && item.value.skuId === 'SKU-001');
  assert.ok(daily?.kind === 'recommendation');
  assert.equal(daily.value.purchase?.recommendedPacks, 3);
  assert.equal(daily.value.purchase?.amountCents, 10800);
  assert.ok(ask('slow').items.some(item => item.kind === 'recommendation' && item.value.type === 'pause' && item.value.payload.pauseDays === 14));
  assert.ok(ask('expiry').items.some(item => item.kind === 'recommendation' && item.value.payload.units === 6 && item.value.payload.expiresAt));
  assert.ok(ask('trial').items.some(item => item.kind === 'recommendation' && item.value.purchase?.amountCents === 6000));
  assert.ok(ask('holiday').items.some(item => item.kind === 'recommendation' && item.value.skuId === 'SKU-001'));
  assert.deepEqual(prepareStoreAnswer(store, now - 4 * dayMs, 'holiday', business.seasonalForecasts).items, []);
  assert.match(prepareStoreAnswer(store, now - 4 * dayMs, 'holiday', business.seasonalForecasts).summary, /暂缺中秋预测/);
  assert.equal(business.events.length, 0);
});

test('store priorities include checked facts and approaching orders, and tell sparse shops what to check', () => {
  const { business } = createCheckpoint('water-planning');
  const [a, b, c] = business.stores;
  const { now } = business.clock;
  const todayA = prepareStoreAnswer(a, now, 'today', business.seasonalForecasts);
  assert.ok(todayA.items.some(item => item.kind === 'order' && item.value.orderId === a.orders.at(-1)?.orderId));
  const todayB = prepareStoreAnswer(b, now, 'today', business.seasonalForecasts);
  assert.ok(todayB.items[0]?.kind === 'recommendation' && todayB.items[0].value.type === 'verify');
  const dailyC = prepareStoreAnswer(c, now, 'replenishment', business.seasonalForecasts);
  assert.match(dailyC.summary, /历史采购记录.*盘点实际库存.*日销量和在途/);
  assert.ok(dailyC.needsStock);
  assert.ok(dailyC.items.every(item => item.kind === 'recommendation' && !item.value.purchase));
});

test('the shelf shortcut lists the local 12-bottle task until it is completed', () => {
  const { business, storeId } = createCheckpoint('local-counts');
  const { now } = business.clock;
  const shelfRec = business.stores[1].recommendations.find(rec => rec.type === 'shelf' && rec.skuId === 'SKU-002')!;
  const accepted = dispatchCommand(business, { type: 'decide-recommendation', storeId, recommendationId: shelfRec.recommendationId,
    revision: shelfRec.revision, choice: 'accept', commandId: 'question-shelf-queued' });
  assert.equal(accepted.status, 'applied');
  const [row] = prepareStoreAnswer(accepted.state.stores[1], now, 'shelf', business.seasonalForecasts).items;
  assert.ok(row?.kind === 'task');
  assert.equal(row.value.payload.skuId, 'SKU-002');
  assert.equal(row.value.payload.units, 12);
  assert.deepEqual(prepareStoreAnswer(accepted.state.stores[0], now, 'shelf', business.seasonalForecasts).items, []);
  const completed = dispatchCommand(accepted.state, { type: 'complete-task', storeId, taskId: row.value.taskId, commandId: 'question-shelf-done' });
  assert.equal(completed.status, 'applied');
  assert.deepEqual(prepareStoreAnswer(completed.state.stores[1], now, 'shelf', business.seasonalForecasts).items, []);
});

test('single-product follow-up resolves a short name and exposes ambiguous names for selection', () => {
  const { business } = createCheckpoint('baseline');
  const [ledger] = business.stores;
  const now = business.clock.now;
  assert.deepEqual(questionProducts('无糖茶有库存吗', business.products).map(product => product.skuId), ['SKU-006']);
  assert.deepEqual(questionProducts('无糖的呢', business.products).map(product => product.skuId), ['SKU-006', 'SKU-009']);
  const answer = prepareAnswer(ledger, business.products, now, { text: '饮用水为什么补 3 箱？', skuId: 'SKU-002',
    locationId: '', packs: 0, arrived: false, expectedAt: now });
  assert.equal(answer.recommendation?.skuId, 'SKU-001');
  assert.equal(answer.recommendation?.purchase?.recommendedPacks, 3);
});
