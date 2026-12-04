import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareAnswer } from '../src/domain/questions.ts';
import { trialEvaluation } from '../src/domain/learning.ts';
import { checkpoints, createCheckpoint, type CheckpointId } from '../src/fixtures/checkpoints.ts';
import { dispatchCommand } from '../src/services/businessService.ts';
import { loadDemoSession, previousDemoStorageKey, saveDemoSession } from '../src/services/persistence.ts';

test('all seven checkpoints are deterministic, replayable and isolated from later actions', () => {
  const records = new Map<string, string>();
  const storage = { getItem: (key: string) => records.get(key) ?? null, setItem: (key: string, value: string) => records.set(key, value) };
  for (const id of Object.keys(checkpoints) as CheckpointId[]) {
    const checkpoint = createCheckpoint(id);
    assert.equal(checkpoint.checkpointId, id);
    assert.equal(checkpoint.storeId, checkpoints[id].storeId);
    assert.deepEqual(checkpoint, createCheckpoint(id));
    saveDemoSession(storage, checkpoint, previousDemoStorageKey);
    assert.deepEqual(JSON.parse(JSON.stringify(loadDemoSession(storage, previousDemoStorageKey))), JSON.parse(JSON.stringify(checkpoint)));
  }
  const review = createCheckpoint('trial-review');
  const ledger = review.business.stores[0];
  const trial = ledger.tasks.find(row => row.type === 'trial')!;
  assert.equal(trialEvaluation(ledger, trial, review.business.clock.now).status, 'ready');
  assert.equal(ledger.evaluations.length, 0);
  assert.equal(ledger.inventory.find(row => row.skuId === 'SKU-006')?.total.quantity, 3);
  assert.equal(createCheckpoint('baseline').business.events.length, 0);
});

test('questions read current facts, preview external procurement, and only mutate through an explicit command', () => {
  const demo = createCheckpoint('baseline');
  const { business, storeId } = demo;
  const ledger = business.stores[0];
  const product = { skuId: 'SKU-001' as const, locationId: '' as const, packs: 1, arrived: false, expectedAt: business.clock.now + 86_400_000 };
  const quote = prepareAnswer(ledger, business.products, business.clock.now, { ...product, text: '饮用水为什么建议补货' });
  assert.equal(quote.recommendation?.purchase?.recommendedPacks, 3);
  assert.equal(quote.command, undefined);
  const issue = prepareAnswer(ledger, business.products, business.clock.now, { ...product, locationId: 'LOC-001', text: '区域诊断' });
  assert.equal(issue.command, undefined);
  const preview = prepareAnswer(ledger, business.products, business.clock.now, { ...product, text: '外部采购报备' });
  assert.equal(ledger.externalPurchases.length, 0);
  assert.equal(preview.command?.type, 'report-external-purchase');
  const submitted = dispatchCommand(business, { ...preview.command!, commandId: 'question-report' });
  assert.equal(submitted.status, 'applied');
  assert.equal(submitted.state.events[0].type, 'decision-recorded');
  assert.equal(submitted.state.stores[0].externalPurchases[0].status, 'pending');
  assert.equal(submitted.state.stores[0].orders.length, ledger.orders.length);
  const report = submitted.state.stores[0].externalPurchases[0];
  const confirmed = dispatchCommand(submitted.state, { type: 'confirm-external-purchase', storeId, reportId: report.reportId, commandId: 'confirm-report' });
  assert.equal(confirmed.state.stores[0].orders.at(-1)?.lines[0].units, 24);
  const shelf = prepareAnswer(ledger, business.products, business.clock.now, { ...product, text: '确认已补架' });
  assert.equal(shelf.command, undefined);
});
