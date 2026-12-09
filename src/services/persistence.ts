import type { BusinessState } from '../domain/businessState';
import type { Command } from '../domain/events';
import type { AuthorizationScope, InventoryReading, StoreId } from '../domain/types';
import { fixtureVersion, initialBusinessState } from '../fixtures/demo.ts';
import { locationOptions } from '../fixtures/locations.ts';
import { dispatchCommand } from './businessService.ts';

export const demoStorageKey = 'yuehe-retail-demo-v2';
export const previousDemoStorageKey = `${demoStorageKey}-previous`;
const schemaVersion = 1;

export interface DemoSession {
  business: BusinessState;
  storeId: StoreId;
  commands: Command[];
  checkpointId?: string;
}

export function initialDemoSession(): DemoSession {
  const business = initialBusinessState();
  return { business, storeId: business.stores[0].store.storeId, commands: [] };
}

export function serializeDemoSession({ storeId, commands, checkpointId }: DemoSession) {
  return JSON.stringify({ schemaVersion, fixtureVersion, storeId, commands, checkpointId });
}

export function saveDemoSession(storage: Pick<Storage, 'setItem'>, session: DemoSession, key = demoStorageKey) {
  storage.setItem(key, serializeDemoSession(session));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseOperationsCommand(input: Record<string, unknown>, business: BusinessState, commandId: string): Command | null {
  const { type, planId, revision, resourceId, origin } = input;
  if (type === 'draft-platform-plan' && typeof resourceId === 'string' && (origin === 'opportunity' || origin === 'resource') &&
    (planId === undefined || typeof planId === 'string') && (revision === undefined || typeof revision === 'number')) {
    return { commandId, type, resourceId, origin, planId, revision };
  }
  const storeId = business.stores.find(row => row.store.storeId === input.storeId)?.store.storeId;
  if (typeof planId === 'string' && typeof revision === 'number') {
    const plan = { commandId, planId, revision };
    if (type === 'withdraw-platform-plan') return { ...plan, type };
    if (type === 'publish-platform-plan' && Array.isArray(input.targetStores)) {
      const targetStores = input.targetStores.map(id => business.stores.find(row => row.store.storeId === id)?.store.storeId);
      if (targetStores.every(id => id !== undefined)) return { ...plan, type, targetStores };
    }
    const { action, reason } = input;
    if (type === 'respond-platform-plan' && storeId && (action === 'view' || action === 'accept' || action === 'decline' ||
      action === 'note-decline-reason' || action === 'reconsider') &&
      (reason === undefined || typeof reason === 'string')) return { ...plan, storeId, type, action, reason };
  }
  if (!storeId) return null;
  const base = { commandId, storeId };
  if (type === 'set-authorization' && Array.isArray(input.scopes) && input.scopes.every(value =>
    value === 'operations' || value === 'ledger' || value === 'purchase' || value === 'onboarding')) return { ...base, type, scopes: input.scopes as AuthorizationScope[] };
  const { capacity, budgetCents, maxPacks, evaluationId, memoryId, version, action, taskId } = input;
  if (type === 'record-trial-demand' && typeof capacity === 'number' && typeof budgetCents === 'number') {
    const skuId = business.products.find(row => row.skuId === input.skuId)?.skuId;
    if (skuId) return { ...base, type, skuId, capacity, budgetCents };
  }
  if (type === 'propose-trial-memory' && typeof maxPacks === 'number' && (evaluationId === undefined || typeof evaluationId === 'string')) {
    return { ...base, type, maxPacks, evaluationId };
  }
  if (type === 'change-trial-memory' && typeof memoryId === 'string' && typeof version === 'number' &&
    (action === 'confirm' || action === 'correct' || action === 'withdraw') && (maxPacks === undefined || typeof maxPacks === 'number')) {
    return { ...base, type, memoryId, version, action, maxPacks };
  }
  if ((type === 'review-trial' || type === 'review-promotion') && typeof taskId === 'string') return { ...base, type, taskId };
  return null;
}

function parseFulfillmentCommand(input: Record<string, unknown>, business: BusinessState, commandId: string): Command | null {
  const storeId = business.stores.find(row => row.store.storeId === input.storeId)?.store.storeId;
  if (!storeId) return null;
  const { type } = input;
  const base = { storeId, commandId };
  if (type === 'schedule-s05') return { ...base, type };
  if (type === 'schedule-s08' && typeof input.taskId === 'string') return { ...base, type, taskId: input.taskId };
  if ((type === 'start-task' || type === 'complete-task' || type === 'record-task-feedback') && typeof input.taskId === 'string') {
    const task = { ...base, taskId: input.taskId };
    if (type === 'start-task') return { ...task, type };
    if (type === 'complete-task' && (input.units === undefined || typeof input.units === 'number')) {
      return input.units === undefined ? { ...task, type } : { ...task, type, units: input.units };
    }
    if (type === 'record-task-feedback' && typeof input.note === 'string') return { ...task, type, note: input.note };
  }
  if (type === 'record-sale' && typeof input.saleId === 'string' && typeof input.units === 'number' &&
    (input.unitPriceCents === undefined || typeof input.unitPriceCents === 'number')) {
    const skuId = business.products.find(row => row.skuId === input.skuId)?.skuId;
    if (skuId) return { ...base, type, skuId, saleId: input.saleId, units: input.units,
      ...(input.unitPriceCents !== undefined && { unitPriceCents: input.unitPriceCents }) };
  }
  if (typeof input.orderId !== 'string') return null;
  const order = { ...base, orderId: input.orderId };
  if (type === 'start-delivery') return { ...order, type };
  if (type === 'schedule-redelivery' && typeof input.expectedAt === 'number') return { ...order, type, expectedAt: input.expectedAt };
  if ((type === 'record-receipt' || type === 'cancel-order-lines') && Array.isArray(input.lines)) {
    const lines = [];
    for (const row of input.lines as unknown[]) {
      if (!isObject(row) || typeof row.units !== 'number') return null;
      const skuId = business.products.find(product => product.skuId === row.skuId)?.skuId;
      if (!skuId) return null;
      lines.push({ skuId, units: row.units });
    }
    if (type === 'cancel-order-lines') return { ...order, type, lines };
    if (typeof input.receiptId === 'string' && (input.shortageNote === undefined || typeof input.shortageNote === 'string')) {
      return { ...order, type, lines, receiptId: input.receiptId, shortageNote: input.shortageNote };
    }
  }
  return null;
}

function parseDecisionCommand(input: Record<string, unknown>, business: BusinessState, commandId: string): Command | null {
  const store = business.stores.find(row => row.store.storeId === input.storeId)?.store;
  if (!store) return null;
  const base = { storeId: store.storeId, commandId };
  const { type } = input;
  if (type === 'set-forecast-settings' && (input.weather === 'normal' || input.weather === 'hot' || input.weather === 'rain') &&
    (input.purchaseBudgetCents === null || typeof input.purchaseBudgetCents === 'number') &&
    (input.coverageDays === undefined || typeof input.coverageDays === 'number') &&
    (input.trialBudgetCents == null || typeof input.trialBudgetCents === 'number')) {
    return { ...base, type, weather: input.weather, purchaseBudgetCents: input.purchaseBudgetCents,
      coverageDays: input.coverageDays, trialBudgetCents: input.trialBudgetCents };
  }
  if (type === 'set-round-budget' && (input.budgetCents === null || typeof input.budgetCents === 'number')) {
    return { ...base, type, budgetCents: input.budgetCents };
  }
  const { source } = input;
  if (type === 'save-purchase-list' && (source === 'daily' || source === 'holiday' || source === 'trial') && Array.isArray(input.selections)) {
    const selections = [];
    for (const row of input.selections as unknown[]) {
      if (!isObject(row) || typeof row.recommendationId !== 'string' || typeof row.revision !== 'number' || typeof row.packs !== 'number') return null;
      selections.push({ recommendationId: row.recommendationId, revision: row.revision, packs: row.packs });
    }
    return { ...base, type, source, selections };
  }
  if (type === 'queue-arrangement' && typeof input.recommendationId === 'string' && typeof input.revision === 'number') {
    return { ...base, type, recommendationId: input.recommendationId, revision: input.revision };
  }
  if (type === 'confirm-arrangements') return { ...base, type };
  if (type === 'restore-recommendation' && typeof input.recommendationId === 'string' && typeof input.revision === 'number') {
    return { ...base, type, recommendationId: input.recommendationId, revision: input.revision };
  }
  if ((type === 'decide-recommendation' || type === 'add-to-cart') && typeof input.recommendationId === 'string' && typeof input.revision === 'number') {
    const linked = { ...base, recommendationId: input.recommendationId, revision: input.revision };
    if (type === 'add-to-cart') return { ...linked, type };
    if ((input.choice === 'accept' || input.choice === 'decline' || input.choice === 'defer') &&
      (input.reason === undefined || typeof input.reason === 'string')) return { ...linked, type, choice: input.choice, reason: input.reason };
  }
  const skuId = business.products.find(row => row.skuId === input.skuId)?.skuId;
  if (type === 'resume-purchase' && skuId && typeof input.recommendationId === 'string') {
    return { ...base, type, skuId, recommendationId: input.recommendationId };
  }
  if ((type === 'confirm-cart' || type === 'confirm-demo-order' || type === 'cancel-cart' || type === 'edit-cart') &&
    typeof input.cartId === 'string' && typeof input.version === 'number') {
    const cart = { ...base, cartId: input.cartId, version: input.version };
    if (type !== 'edit-cart') return { ...cart, type };
    if (skuId && typeof input.packs === 'number' && (input.allowPause === undefined || typeof input.allowPause === 'boolean') &&
      (source === undefined || source === 'daily' || source === 'holiday' || source === 'trial')) {
      return { ...cart, type, skuId, packs: input.packs, ...(input.allowPause !== undefined && { allowPause: input.allowPause }),
        ...(source !== undefined && { source }) };
    }
  }
  if (type === 'set-sales-estimate' && skuId && typeof input.dailyUnits === 'number' && typeof input.noIncoming === 'boolean') {
    return { ...base, type, skuId, dailyUnits: input.dailyUnits, noIncoming: input.noIncoming };
  }
  if (type === 'report-external-purchase' && skuId && typeof input.packs === 'number' && typeof input.arrived === 'boolean' && typeof input.expectedAt === 'number') {
    return { ...base, type, skuId, packs: input.packs, arrived: input.arrived, expectedAt: input.expectedAt };
  }
  if (type === 'confirm-external-purchase' && typeof input.reportId === 'string') return { ...base, type, reportId: input.reportId };
  return null;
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

export function loadDemoSession(storage: Pick<Storage, 'getItem'>, key = demoStorageKey): DemoSession {
  const fresh = initialDemoSession();
  let saved: unknown;
  try {
    const raw = storage.getItem(key);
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
      command = parseInventoryCommand(input, business, input.commandId) ?? parseDecisionCommand(input, business, input.commandId) ??
        parseFulfillmentCommand(input, business, input.commandId) ?? parseOperationsCommand(input, business, input.commandId);
    }
    if (!command) return fresh;
    // Reconstruct existing platform history, including older plans that predate resource-level deduplication.
    let result = dispatchCommand(business, command, 'history');
    // Earlier R4 builds could confirm observations predating a stock movement. Keep those observations in the draft.
    if (command.type === 'confirm-inventory' && result.status === 'rejected' && result.staleObservations) {
      const staleIds = new Set(result.staleObservations.map(row => row.observationId));
      const staleSkuIds = new Set(result.staleObservations.map(row => row.skuId));
      const observationIds = command.observationIds.filter(id => !staleIds.has(id));
      if (!observationIds.length) continue;
      command = { ...command, observationIds, completeSkuIds: command.completeSkuIds.filter(id => !staleSkuIds.has(id)),
        activateSkuIds: command.activateSkuIds.filter(id => !staleSkuIds.has(id)) };
      result = dispatchCommand(business, command);
    }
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
  return { business, storeId, commands, ...(typeof saved.checkpointId === 'string' ? { checkpointId: saved.checkpointId } : {}) };
}
