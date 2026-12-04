import type { BusinessState } from '../domain/businessState';
import type { Command } from '../domain/events';
import type { StoreId } from '../domain/types';
import { fixtureVersion, initialBusinessState } from '../fixtures/demo.ts';
import { dispatchCommand } from './businessService.ts';

export const demoStorageKey = 'yuehe-retail-demo-v2';
const schemaVersion = 1;

export interface DemoSession {
  business: BusinessState;
  storeId: StoreId;
  commands: Command[];
}

export function initialDemoSession(): DemoSession {
  const business = initialBusinessState();
  return { business, storeId: business.stores[0].store.storeId, commands: [] };
}

export function serializeDemoSession({ storeId, commands }: DemoSession) {
  return JSON.stringify({ schemaVersion, fixtureVersion, storeId, commands });
}

export function saveDemoSession(storage: Pick<Storage, 'setItem'>, session: DemoSession) {
  storage.setItem(demoStorageKey, serializeDemoSession(session));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function loadDemoSession(storage: Pick<Storage, 'getItem'>): DemoSession {
  const fresh = initialDemoSession();
  let saved: unknown;
  try {
    const raw = storage.getItem(demoStorageKey);
    if (raw === null) return fresh;
    saved = JSON.parse(raw);
  } catch {
    return fresh;
  }
  if (!isObject(saved) || saved.schemaVersion !== schemaVersion || saved.fixtureVersion !== fixtureVersion ||
    !Array.isArray(saved.commands)) return fresh;

  let business = fresh.business;
  const commands: Command[] = [];
  for (const input of saved.commands as unknown[]) {
    if (!isObject(input) || typeof input.commandId !== 'string') return fresh;
    let command: Command;
    if (input.type === 'advance-clock' && typeof input.targetTime === 'number') {
      command = { type: input.type, commandId: input.commandId, targetTime: input.targetTime };
    } else if (input.type === 'sync-book-stock' && typeof input.units === 'number' && typeof input.observedAt === 'number') {
      const store = business.stores.find(({ store }) => store.storeId === input.storeId);
      const product = business.products.find(({ skuId }) => skuId === input.skuId);
      if (!store || !product) return fresh;
      command = { type: input.type, commandId: input.commandId, storeId: store.store.storeId, skuId: product.skuId,
        units: input.units, observedAt: input.observedAt };
    } else {
      return fresh;
    }
    const result = dispatchCommand(business, command);
    if (result.status === 'rejected') return fresh;
    business = result.state;
    if (result.status === 'applied') commands.push(command);
  }
  const storeId = business.stores.find(({ store }) => store.storeId === saved.storeId)?.store.storeId ?? fresh.storeId;
  return { business, storeId, commands };
}
