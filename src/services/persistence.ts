import type { BusinessState } from '../domain/businessState';
import type { Command } from '../domain/events';
import type { InventoryReading, StoreId } from '../domain/types';
import { fixtureVersion, initialBusinessState } from '../fixtures/demo.ts';
import { locationOptions } from '../fixtures/locations.ts';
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

function parseInventoryCommand(input: Record<string, unknown>, business: BusinessState, commandId: string): Command | null {
  const ledger = business.stores.find(row => row.store.storeId === input.storeId);
  if (!ledger || typeof input.sessionId !== 'string') return null;
  const base = { commandId, storeId: ledger.store.storeId, sessionId: input.sessionId };
  const sku = (value: unknown) => business.products.find(row => row.skuId === value)?.skuId;
  const possibleLocations = locationOptions(ledger);
  const location = (value: unknown) => possibleLocations.find(row => row.locationId === value)?.locationId;
  const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
  if (input.type === 'start-inventory' && (input.scope === 'focus' || input.scope === 'area' || input.scope === 'full') && strings(input.targetIds)) {
    const targetIds = input.targetIds.map(id => sku(id) ?? location(id));
    if (targetIds.some(id => id === undefined)) return null;
    return { ...base, type: input.type, scope: input.scope, targetIds: targetIds.filter(id => id !== undefined) };
  }
  if (input.type === 'record-inventory' && Array.isArray(input.readings) && (input.unmatched === undefined || strings(input.unmatched))) {
    const readings: InventoryReading[] = [];
    for (const row of input.readings as unknown[]) {
      if (!isObject(row) || !isObject(row.target) || (row.quantity !== null && typeof row.quantity !== 'number') ||
        (row.observedAt !== undefined && typeof row.observedAt !== 'number') ||
        (row.source !== 'manual' && row.source !== 'text' && row.source !== 'voice' && row.source !== 'barcode' && row.source !== 'photo')) return null;
      const skuId = sku(row.skuId);
      const locationId = location(row.target.locationId);
      if (!skuId || (row.target.scope !== 'total' && (row.target.scope !== 'location' || !locationId))) return null;
      readings.push({ skuId, target: row.target.scope === 'total' ? { scope: 'total' } : { scope: 'location', locationId: locationId! },
        source: row.source, quantity: row.quantity, observedAt: row.observedAt });
    }
    return { ...base, type: input.type, readings, unmatched: input.unmatched };
  }
  if (input.type === 'confirm-inventory' && strings(input.observationIds) && strings(input.completeSkuIds) && strings(input.activateSkuIds)) {
    const completeSkuIds = input.completeSkuIds.map(sku);
    const activateSkuIds = input.activateSkuIds.map(sku);
    if ([...completeSkuIds, ...activateSkuIds].some(id => id === undefined)) return null;
    return { ...base, type: input.type, observationIds: input.observationIds,
      completeSkuIds: completeSkuIds.filter(id => id !== undefined), activateSkuIds: activateSkuIds.filter(id => id !== undefined) };
  }
  return null;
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
    let command: Command | null;
    if (input.type === 'advance-clock' && typeof input.targetTime === 'number') {
      command = { type: input.type, commandId: input.commandId, targetTime: input.targetTime };
    } else if (input.type === 'sync-book-stock' && typeof input.units === 'number' && typeof input.observedAt === 'number') {
      const store = business.stores.find(({ store }) => store.storeId === input.storeId);
      const product = business.products.find(({ skuId }) => skuId === input.skuId);
      if (!store || !product) return fresh;
      command = { type: input.type, commandId: input.commandId, storeId: store.store.storeId, skuId: product.skuId,
        units: input.units, observedAt: input.observedAt };
    } else {
      command = parseInventoryCommand(input, business, input.commandId);
    }
    if (!command) return fresh;
    let result = dispatchCommand(business, command);
    // Earlier R2 builds accepted a complete total while discarding explicitly unknown positions.
    while (command.type === 'confirm-inventory' && result.status === 'rejected' && result.incompleteSkuId) {
      const incompleteSkuId = result.incompleteSkuId;
      command = { ...command, completeSkuIds: command.completeSkuIds.filter(skuId => skuId !== incompleteSkuId) };
      result = dispatchCommand(business, command);
    }
    if (result.status === 'rejected') return fresh;
    business = result.state;
    if (result.status === 'applied') commands.push(command);
  }
  const storeId = business.stores.find(({ store }) => store.storeId === saved.storeId)?.store.storeId ?? fresh.storeId;
  return { business, storeId, commands };
}
