import type { Command } from '../domain/events';
import type { SkuId, StoreId } from '../domain/types';
import { dispatchCommand } from '../services/businessService.ts';
import type { DemoSession } from '../services/persistence';
import { baselineTime, dayMs, initialBusinessState } from './demo.ts';

export const checkpoints = {
  baseline: { label: '完整基线', storeId: 'STORE-001', view: 'mobile' },
  'tea-audit': { label: 'B异常核验', storeId: 'STORE-002', view: 'mobile' },
  'local-counts': { label: 'B多次局部盘点', storeId: 'STORE-002', view: 'mobile' },
  'store-onboarding': { label: 'C逐步建档', storeId: 'STORE-003', view: 'mobile' },
  'water-planning': { label: 'A采购协调', storeId: 'STORE-001', view: 'mobile' },
  'platform-trial': { label: '彩华试卖', storeId: 'STORE-001', view: 'admin' },
  'trial-review': { label: '试卖复盘', storeId: 'STORE-001', view: 'mobile' },
} as const;

export type CheckpointId = keyof typeof checkpoints;
type WithoutCommandId<T = Command> = T extends Command ? Omit<T, 'commandId'> : never;

export function createCheckpoint(id: CheckpointId): DemoSession {
  let business = initialBusinessState();
  const { storeId } = checkpoints[id];
  const commands: Command[] = [];
  const apply = (input: WithoutCommandId) => {
    const command: Command = { ...input, commandId: `cp-${id}-${commands.length + 1}` };
    const result = dispatchCommand(business, command);
    if (result.status !== 'applied') throw new Error(`${id} / ${input.type}: ${result.reason ?? result.status}`);
    business = result.state;
    commands.push(command);
  };
  const ledger = (id: StoreId = storeId) => business.stores.find(row => row.store.storeId === id)!;
  const checkout = () => {
    const cart = ledger().carts.at(-1)!;
    apply({ type: 'confirm-cart', storeId, cartId: cart.cartId, version: cart.version });
    apply({ type: 'confirm-demo-order', storeId, cartId: cart.cartId, version: cart.version + 1 });
    return ledger().orders.at(-1)!;
  };

  if (id === 'local-counts') {
    const sessionId = 'cp-tea-count';
    const skuId = 'SKU-002';
    apply({ type: 'start-inventory', storeId, sessionId, scope: 'focus', targetIds: [skuId] });
    apply({ type: 'record-inventory', storeId, sessionId, readings: [
      { skuId, target: { scope: 'location', locationId: 'LOC-001' }, quantity: 0, source: 'manual' },
      { skuId, target: { scope: 'location', locationId: 'LOC-005' }, quantity: 25, source: 'manual' },
    ] });
    apply({ type: 'confirm-inventory', storeId, sessionId, observationIds: ledger().sessions[0].observations.map(row => row.observationId),
      completeSkuIds: [skuId], activateSkuIds: [] });
  }
  if (id === 'water-planning') {
    const rec = ledger().recommendations.find(row => row.skuId === 'SKU-001' && row.type === 'replenish' && row.status === 'pending')!;
    apply({ type: 'add-to-cart', storeId, recommendationId: rec.recommendationId, revision: rec.revision });
    checkout();
  }
  if (id === 'platform-trial' || id === 'trial-review') {
    apply({ type: 'draft-platform-plan', resourceId: 'RES-003', origin: 'opportunity' });
  }
  if (id === 'trial-review') {
    const { planId, revision } = business.plans[0];
    const trialSku: SkuId = 'SKU-006';
    apply({ type: 'publish-platform-plan', planId, revision, targetStores: [storeId, 'STORE-002'] });
    apply({ type: 'respond-platform-plan', planId, revision, storeId, action: 'view' });
    apply({ type: 'respond-platform-plan', planId, revision, storeId, action: 'accept' });
    apply({ type: 'respond-platform-plan', planId, revision, storeId: 'STORE-002', action: 'view' });
    apply({ type: 'respond-platform-plan', planId, revision, storeId: 'STORE-002', action: 'decline', reason: '本周暂不引入新品' });
    const order = checkout();
    apply({ type: 'advance-clock', targetTime: baselineTime + dayMs });
    apply({ type: 'start-delivery', storeId, orderId: order.orderId });
    apply({ type: 'record-receipt', storeId, orderId: order.orderId, receiptId: 'cp-trial-receipt', lines: [{ skuId: trialSku, units: 15 }] });
    const task = ledger().tasks.find(row => row.type === 'trial')!;
    apply({ type: 'start-task', storeId, taskId: task.taskId });
    for (const [index, units] of [2, 1, 2, 1, 2, 2, 2].entries()) {
      if (index) apply({ type: 'advance-clock', targetTime: baselineTime + (index + 1) * dayMs });
      apply({ type: 'record-sale', storeId, saleId: `cp-trial-sale-${index + 1}`, skuId: trialSku, units });
    }
    apply({ type: 'advance-clock', targetTime: baselineTime + 8 * dayMs });
    apply({ type: 'complete-task', storeId, taskId: task.taskId });
  }
  return { storeId, commands, business, checkpointId: id };
}
