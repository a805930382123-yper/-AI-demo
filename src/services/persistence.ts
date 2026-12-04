import { parseTime } from '../domain/time';
import type { BusinessState } from '../domain/types';
import { createBaseline } from '../fixtures';
import { refreshAllDecisions } from './businessService';
import { validateSnapshotGraph } from './snapshotValidation';

export const storageKey = 'yuehe-retail-demo-v2';
export function initializeBusinessState(): BusinessState {
  return refreshAllDecisions(createBaseline());
}

export const legacyStorageKey = 'yuehe-retail-demo-v1';
export type BusinessStorage = Pick<Storage, 'getItem' | 'setItem'>;

interface LoadedBusinessState {
  state: BusinessState;
  raw: string | null;
  legacyPresent: boolean;
  storageError?: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isBusinessState(value: unknown): value is BusinessState {
  if (!isObject(value) || value.schemaVersion !== 2 || !Number.isSafeInteger(value.revision) || Number(value.revision) < 0) return false;
  if (!isObject(value.clock) || typeof value.clock.now !== 'string' || !parseTime(value.clock.now)
    || !Array.isArray(value.clock.pendingEvents) || !Array.isArray(value.clock.processedEventIds)) return false;
  if (!Array.isArray(value.commandIds) || !Array.isArray(value.events) || !Array.isArray(value.resources)
    || !Array.isArray(value.plans) || !Array.isArray(value.peerSamples) || !isObject(value.products) || !isObject(value.stores)) return false;
  if (!Object.keys(value.products).length || !Object.keys(value.stores).length) return false;
  return Object.values(value.stores).every(data => isObject(data) && isObject(data.store) && isObject(data.ledger)
    && Array.isArray(data.locations) && Array.isArray(data.assortment) && Array.isArray(data.history)
    && Array.isArray(data.orders) && Array.isArray(data.sales) && Array.isArray(data.sessions) && Array.isArray(data.issues)
    && Array.isArray(data.recommendations) && Array.isArray(data.tasks) && Array.isArray(data.carts)
    && Array.isArray(data.memories) && Array.isArray(data.evaluations) && Array.isArray(data.demandSignals));
}

export function deserializeState(raw: string): BusinessState | null {
  try {
    const value: unknown = JSON.parse(raw);
    return isBusinessState(value) && validateSnapshotGraph(value) ? value : null;
  } catch {
    return null;
  }
}

export function loadBusinessState(storage: BusinessStorage): LoadedBusinessState {
  try {
    const raw = storage.getItem(storageKey);
    const legacyPresent = storage.getItem(legacyStorageKey) !== null;
    if (raw === null) return { state: initializeBusinessState(), raw, legacyPresent };
    const state = deserializeState(raw);
    return state ? { state: refreshAllDecisions(state), raw, legacyPresent } : {
      state: initializeBusinessState(), raw, legacyPresent,
      storageError: '本地新版演示数据无法读取。已展示基线，确认重置后可继续操作。',
    };
  } catch {
    return { state: initializeBusinessState(), raw: null, legacyPresent: false, storageError: '当前环境无法读取本地演示数据。' };
  }
}

export function persistBusinessState(storage: BusinessStorage, expectedRaw: string | null, state: BusinessState): string {
  if (storage.getItem(storageKey) !== expectedRaw) {
    throw new Error('另一个页面已修改演示数据，请刷新后再操作。');
  }
  const raw = JSON.stringify(state);
  storage.setItem(storageKey, raw);
  return raw;
}
