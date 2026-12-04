import { primaryLocationBySku } from '../fixtures/products';
import { createLocationProfiles } from '../fixtures/stores';
import { parseTime } from './time';
import { usableFact } from './storeLedger';
import type {
  BusinessState, InventoryFact, InventoryLedger, InventoryObservation, InventoryScope, InventorySession,
  Location, LocationId, SkuId, StoreAssortment, StoreData, StoreId,
} from './types';

export type ObservationInput = Omit<InventoryObservation, 'confirmedAt' | 'observedAt'> & { observedAt?: string };

export type InventoryCommand =
  | { type: 'start_inventory'; id: string; storeId: StoreId; scope: InventoryScope; sessionId: string; targetIds?: SkuId[]; locationId?: LocationId }
  | { type: 'save_observations'; id: string; storeId: StoreId; sessionId: string; observations: ObservationInput[] }
  | { type: 'confirm_inventory'; id: string; storeId: StoreId; sessionId: string; completeLocationSkuIds?: SkuId[]; activeSkuIds?: SkuId[] };

type InventoryResult = { data: StoreData; eventType: string; details: Record<string, unknown> } | { error: string };

export function inventoryLocationCatalog(known: Location[]): Record<LocationId, Location> {
  return Object.fromEntries([...createLocationProfiles(), ...known].map(location => [location.id, location]));
}

function key(observation: Pick<InventoryObservation, 'skuId' | 'locationId'>) {
  return `${observation.skuId}:${observation.locationId ?? 'total'}`;
}

function startInventory(state: BusinessState, data: StoreData, command: Extract<InventoryCommand, { type: 'start_inventory' }>): InventoryResult {
  if (!command.sessionId.trim() || data.sessions.some(session => session.id === command.sessionId)) {
    return { error: '盘点草稿编号缺失或已存在。' };
  }
  const locationId = command.locationId;
  const location = locationId ? inventoryLocationCatalog(data.locations)[locationId] : undefined;
  if ((command.scope === 'area' && !location) || (command.scope !== 'area' && locationId)) {
    return { error: '请选择对应盘点范围的门店区域。' };
  }
  const targets = data.assortment.filter(row => row.status !== 'inactive' && (!location ||
    location.type === 'stockroom' || primaryLocationBySku[row.skuId] === location.id || data.ledger[row.skuId]?.positions[location.id]))
    .map(row => row.skuId);
  const targetIds = [...new Set(command.targetIds ?? targets)];
  if (!targetIds.length || targetIds.some(skuId => !state.products[skuId])) return { error: '请选择至少一款已匹配的商品。' };
  const session: InventorySession = {
    id: command.sessionId, storeId: command.storeId, scope: command.scope,
    targetIds, locationId, observations: [], status: 'draft', startedAt: state.clock.now,
  };
  return {
    data: { ...data, sessions: [...data.sessions, session] }, eventType: 'inventory_session_started',
    details: { sessionId: session.id, targetIds, locationId, scope: session.scope },
  };
}

function withSession(data: StoreData, next: InventorySession): StoreData {
  return { ...data, sessions: data.sessions.map(session => session.id === next.id ? next : session) };
}

function saveObservations(
  state: BusinessState, data: StoreData, session: InventorySession,
  { observations }: Extract<InventoryCommand, { type: 'save_observations' }>,
): InventoryResult {
  if (!observations.length) return { error: '请输入或预览至少一条盘点记录。' };
  const draft = new Map(session.observations.map(observation => [key(observation), observation]));
  const locations = inventoryLocationCatalog(data.locations);
  const changes: InventoryObservation[] = [];
  const seen = new Set<string>();
  for (const input of observations) {
    const id = key(input);
    if (seen.has(id)) return { error: '同一商品和位置有多条观察，请复核后再保存。' };
    seen.add(id);
    const observedAt = input.observedAt === undefined ? state.clock.now : parseTime(input.observedAt);
    if (!session.targetIds.includes(input.skuId) || (input.locationId && !locations[input.locationId])) {
      return { error: '录入包含未匹配商品或未找到的位置。' };
    }
    if (session.scope === 'area' && input.locationId !== session.locationId) {
      return { error: '区域盘点只采集所选区域，请为其他位置打开独立盘点。' };
    }
    if (!observedAt || Date.parse(observedAt) > Date.parse(state.clock.now)) {
      return { error: '采集时间有误，不能晚于模拟时间。' };
    }
    if (input.quantity !== null && (!Number.isSafeInteger(input.quantity) || input.quantity < 0)) {
      return { error: '实盘数量须为零或正整数，未查看时选择未知。' };
    }
    const previous = draft.get(id);
    if (previous?.confirmedAt && previous.quantity === input.quantity && previous.source === input.source) continue;
    const observation: InventoryObservation = {
      skuId: input.skuId, locationId: input.locationId, quantity: input.quantity, source: input.source, observedAt,
    };
    changes.push(observation);
    draft.set(id, observation);
  }
  if (!changes.length) return { error: '已有确认记录，暂无新的观察可保存。' };
  return {
    data: withSession(data, { ...session, observations: [...draft.values()] }), eventType: 'inventory_observations_saved',
    details: { sessionId: session.id, observations: changes },
  };
}

function blankLedger(skuId: SkuId, eventId: string, clock: string, version: number): InventoryLedger {
  const unknown: InventoryFact = { quantity: null, quality: 'unknown', source: 'seed', eventId, observedAt: clock, updatedAt: clock, version };
  return { skuId, erp: unknown, total: unknown, positions: {}, positionsComplete: false, batches: [] };
}

function inventoryFact(
  quantity: number, observedAt: string, clock: string, eventId: string, version: number,
): InventoryFact {
  return { quantity, quality: 'verified', source: 'inventory', observedAt, updatedAt: clock, eventId, version };
}

function isOlderThan(observedAt: string, fact?: InventoryFact): boolean {
  return fact?.quantity != null && Date.parse(observedAt) < Date.parse(fact.observedAt);
}

function sumPositionFacts(ledger: InventoryLedger): number {
  return Object.values(ledger.positions).reduce((sum, fact) => sum + (usableFact(fact) ? fact.quantity : 0), 0);
}

function batchCoverageValid(ledger: InventoryLedger): boolean {
  const totalBatches = ledger.batches.reduce((sum, batch) => sum + batch.quantity, 0);
  if (usableFact(ledger.total) && totalBatches > ledger.total.quantity) return false;
  return Object.entries(ledger.positions).every(([id, fact]) => !usableFact(fact) ||
    ledger.batches.reduce((sum, batch) => sum + (batch.locationId === id ? batch.quantity : 0), 0) <= fact.quantity);
}

function confirmInventory(
  state: BusinessState, data: StoreData, session: InventorySession,
  command: Extract<InventoryCommand, { type: 'confirm_inventory' }>,
): InventoryResult {
  const clock = state.clock.now;
  const eventId = `event:${command.id}`;
  const complete = new Set(command.completeLocationSkuIds ?? []);
  const active = new Set(command.activeSkuIds ?? []);
  const selected = session.observations.filter((observation): observation is InventoryObservation & { quantity: number } =>
    !observation.confirmedAt && observation.quantity !== null);
  if ([...complete, ...active].some(skuId => !session.targetIds.includes(skuId))) return { error: '请选择当前盘点范围内的商品。' };
  if (!selected.length && !active.size && !complete.size) return { error: '暂无可提交的实盘数量或在售信息。' };

  const version = data.ledgerVersion + 1;
  const locations = new Map(data.locations.map(location => [location.id, location]));
  const catalog = inventoryLocationCatalog(data.locations);
  const inventory = { ...data.ledger };
  const assortment = new Map<SkuId, StoreAssortment>(data.assortment.map(row => [row.skuId, row]));
  const affected = new Set([...selected.map(row => row.skuId), ...complete, ...active]);
  for (const skuId of affected) {
    const old = data.ledger[skuId];
    const ledger = old ? { ...old, positions: { ...old.positions } } : blankLedger(skuId, eventId, clock, version);
    const observations = selected.filter(observation => observation.skuId === skuId);
    let directTotal: number | undefined;
    for (const { locationId, observedAt, quantity } of observations) {
      if (isOlderThan(observedAt, locationId ? ledger.positions[locationId] : ledger.total)) {
        return { error: `${state.products[skuId].name}的采集时间早于现有事实，请保留原账并重新核验。` };
      }
      const fact = inventoryFact(quantity, observedAt, clock, eventId, version);
      if (locationId) {
        ledger.positions[locationId] = fact;
        locations.set(locationId, catalog[locationId]);
      } else {
        ledger.total = fact;
        directTotal = quantity;
      }
    }

    if (complete.has(skuId)) {
      if (session.observations.some(row => row.skuId === skuId && row.locationId && row.quantity === null)) {
        return { error: `${state.products[skuId].name}还有明确标记为未知的位置，请先补核。` };
      }
      const positions = Object.values(ledger.positions).filter(fact => fact?.quantity != null);
      if (!positions.length || positions.some(fact => fact?.quality !== 'verified')) {
        return { error: `${state.products[skuId].name}仍有位置未核实，请先确认各已知位置。` };
      }
      const stock = sumPositionFacts(ledger);
      if (!Number.isSafeInteger(stock)) return { error: '位置合计超出可记录的范围。' };
      if (directTotal !== undefined && stock !== directTotal) return { error: `${state.products[skuId].name}的总量和位置合计不一致。` };
      const observedAt = new Date(Math.max(...positions.flatMap(fact => fact ? [Date.parse(fact.observedAt)] : []))).toISOString();
      if (stock !== ledger.total.quantity && isOlderThan(observedAt, ledger.total)) {
        return { error: `${state.products[skuId].name}的位置采集早于现有总量，请重新核验。` };
      }
      ledger.total = inventoryFact(stock, observedAt, clock, eventId, version);
      ledger.positionsComplete = true;
    } else if (directTotal !== undefined) {
      const observedLocations = new Set(observations.flatMap(row => row.locationId ? [row.locationId] : []));
      const observedSum = observations.reduce((sum, row) => sum + (row.locationId ? row.quantity : 0), 0);
      if (observedSum > directTotal) return { error: `${state.products[skuId].name}本次位置量超出确认总量，请复核。` };
      const sum = sumPositionFacts(ledger);
      if (sum > directTotal || (ledger.positionsComplete && sum !== directTotal)) {
        ledger.positionsComplete = false;
        ledger.positions = Object.fromEntries(Object.entries(ledger.positions).flatMap(([id, fact]) => fact ? [[id,
          observedLocations.has(id as LocationId) ? fact : { ...fact, quality: 'stale', updatedAt: clock, version, eventId },
        ]] : []));
      }
    } else if (observations.some(row => row.locationId) && usableFact(ledger.total)) {
      const sum = sumPositionFacts(ledger);
      if (sum > ledger.total.quantity || (ledger.positionsComplete && sum !== ledger.total.quantity)) {
        ledger.positionsComplete = false;
        ledger.total = { ...ledger.total, quality: 'needs_check', updatedAt: clock, version, eventId };
      }
    }
    if (!batchCoverageValid(ledger)) return { error: `${state.products[skuId].name}的批次量超出实盘范围，请先核对批次。` };
    inventory[skuId] = ledger;
    if (active.has(skuId)) assortment.set(skuId, { skuId, status: 'active', source: 'inventory', updatedAt: clock });
    else if (!assortment.has(skuId)) assortment.set(skuId, { skuId, status: 'unknown', source: 'inventory', updatedAt: clock });
  }

  const confirmedKeys = new Set(selected.map(key));
  const observations = session.observations.map(observation => confirmedKeys.has(key(observation))
    ? { ...observation, confirmedAt: clock }
    : observation);
  const completeSkuIds = [...new Set([...(session.completeSkuIds ?? []), ...complete])];
  const allTargetsConfirmed = session.targetIds.every(skuId => {
    if (session.scope === 'area') return observations.some(row => row.skuId === skuId && row.locationId === session.locationId && row.confirmedAt);
    return completeSkuIds.includes(skuId) || observations.some(row => row.skuId === skuId && !row.locationId && row.confirmedAt);
  });
  const nextData = { ...data, ledger: inventory, locations: [...locations.values()], assortment: [...assortment.values()], ledgerVersion: version };
  return {
    data: withSession(nextData, { ...session, observations, completeSkuIds, status: allTargetsConfirmed ? 'confirmed' : 'partial', confirmedAt: clock }),
    eventType: 'inventory_confirmed',
    details: { sessionId: session.id, observations: selected, completeLocationSkuIds: [...complete], activeSkuIds: [...active], ledgerVersion: version },
  };
}

export function applyInventoryCommand(state: BusinessState, command: InventoryCommand): InventoryResult {
  const data = state.stores[command.storeId];
  if (!data) return { error: '该样板门店不存在。' };
  if (command.type === 'start_inventory') return startInventory(state, data, command);
  const session = data.sessions.find(entry => entry.id === command.sessionId);
  if (!session || session.status === 'confirmed') return { error: '该盘点草稿不存在或已经完整提交。' };
  return command.type === 'save_observations' ? saveObservations(state, data, session, command) : confirmInventory(state, data, session, command);
}

export function previewInventoryConfirmation(
  state: BusinessState, storeId: StoreId, sessionId: string,
  completeLocationSkuIds: SkuId[] = [], activeSkuIds: SkuId[] = [],
): { rows: { skuId: SkuId; erpQuantity: number | null; proposedTotal: number | null; difference: number | null }[] } | { error: string } {
  const commandId = `preview:${sessionId}`;
  const result = applyInventoryCommand(state, {
    type: 'confirm_inventory', id: commandId, storeId, sessionId, completeLocationSkuIds, activeSkuIds,
  });
  if ('error' in result) return result;
  const session = state.stores[storeId].sessions.find(row => row.id === sessionId)!;
  return { rows: session.targetIds.map(skuId => {
    const ledger = result.data.ledger[skuId];
    const erpQuantity = ledger?.erp.quantity ?? null;
    const total = ledger?.total;
    const proposedTotal = total?.quality === 'verified' && total.eventId === `event:${commandId}` ? total.quantity : null;
    return { skuId, erpQuantity, proposedTotal, difference: proposedTotal === null || erpQuantity === null ? null : proposedTotal - erpQuantity };
  }) };
}
