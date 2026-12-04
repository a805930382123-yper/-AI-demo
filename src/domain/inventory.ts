import type { InventoryCommand } from './events';
import type {
  InventoryConfirmation, InventoryFact, InventoryObservation, InventoryScope, InventorySession, LedgerItem, Location,
  Product, SkuId, StoreLedger,
} from './types';

type InventoryChange =
  | { ledger: StoreLedger; confirmation?: InventoryConfirmation }
  | { reason: string; incompleteSkuId?: SkuId; staleObservations?: InventoryObservation[] };

function sameTarget(a: InventoryScope, b: InventoryScope) {
  return a.scope === 'location' ? b.scope === 'location' && a.locationId === b.locationId : b.scope === 'total';
}

export function hasUnresolvedPosition(skuId: SkuId, positions: InventoryFact[], unsubmitted: InventoryObservation[]) {
  return positions.some(row => row.quantity === null) ||
    unsubmitted.some(row => row.skuId === skuId && row.target.scope === 'location' && row.quantity === null);
}

export function updateInventorySession(
  ledger: StoreLedger,
  command: InventoryCommand,
  catalog: Product[],
  locationOptions: Location[],
  now: number,
  eventId: string,
): InventoryChange {
  const { storeId, sessionId } = command;
  const existing = ledger.sessions.find(row => row.sessionId === sessionId);
  if (command.type === 'start-inventory') {
    if (!sessionId.trim() || existing) return { reason: '此盘点编号已使用。' };
    const { scope, targetIds } = command;
    const invalid = scope === 'focus' ? !targetIds.length || targetIds.some(id => !catalog.some(row => row.skuId === id))
      : scope === 'area' ? !targetIds.length || targetIds.some(id => !locationOptions.some(row => row.locationId === id))
        : scope !== 'full' || targetIds.length > 0;
    if (invalid) return { reason: '请选择门店中可盘点的商品或空间。' };
    const session: InventorySession = {
      sessionId, storeId, scope, targetIds: [...new Set(targetIds)], status: 'draft',
      startedAt: now, observations: [], confirmations: [], unmatched: [],
    };
    return { ledger: { ...ledger, sessions: [...ledger.sessions, session] } };
  }
  if (!existing || existing.status !== 'draft') return { reason: '请选择一轮进行中的盘点。' };

  const replaceSession = (state: StoreLedger, session: InventorySession) => ({
    ...state, sessions: state.sessions.map(row => row === existing ? session : row),
  });
  if (command.type === 'record-inventory') {
    if (command.readings.length === 0 && !command.unmatched?.length) return { reason: '请录入观察值或待匹配商品。' };
    let observations = [...existing.observations];
    for (const [index, reading] of command.readings.entries()) {
      const { target, skuId, quantity, source } = reading;
      const observedAt = reading.observedAt ?? now;
      if (!catalog.some(row => row.skuId === skuId) ||
        (target.scope === 'location' && !locationOptions.some(row => row.locationId === target.locationId)) ||
        (existing.scope === 'focus' && !existing.targetIds.includes(skuId)) ||
        (existing.scope === 'area' && (target.scope !== 'location' || !existing.targetIds.includes(target.locationId)))) {
        return { reason: '请输入本轮范围内的商品与位置。' };
      }
      if (quantity !== null && (!Number.isSafeInteger(quantity) || quantity < 0)) return { reason: '数量必须为非负整数。' };
      if (!Number.isSafeInteger(observedAt) || observedAt < 0 || observedAt > now) return { reason: '采集时间超出当前模拟时间。' };
      observations = observations.filter(row => row.confirmed || row.skuId !== skuId || !sameTarget(row.target, target));
      observations.push({ skuId, target, quantity, source, observedAt, recordedLedgerVersion: ledger.ledgerVersion,
        observationId: `${eventId}-${index}`, confirmed: false });
    }
    const session = { ...existing, observations, unmatched: [...new Set([...existing.unmatched, ...(command.unmatched ?? [])])] };
    return { ledger: replaceSession(ledger, session) };
  }

  const chosen = new Set(command.observationIds);
  const observations = existing.observations.filter(row => chosen.has(row.observationId) && !row.confirmed);
  const unsubmitted = existing.observations.filter(row => !chosen.has(row.observationId) && !row.confirmed);
  if (!observations.length || observations.length !== chosen.size) return { reason: '请勾选尚未提交的观察记录。' };
  const staleObservations = observations.filter(row => {
    const movement = ledger.inventory.find(item => item.skuId === row.skuId)?.lastStockMovement;
    return movement && (row.observedAt < movement.at ||
      (row.observedAt === movement.at && row.recordedLedgerVersion < movement.ledgerVersion));
  });
  if (staleObservations.length) return { reason: '观察录入后库存已变动，请重新盘点或取消勾选旧记录。', staleObservations };
  const recordedSkuIds = new Set(observations.map(row => row.skuId));
  if ([...command.completeSkuIds, ...command.activateSkuIds].some(skuId => !recordedSkuIds.has(skuId))) {
    return { reason: '补齐位置或确认在售前，请提交同一商品的观察。' };
  }

  const recordedVersion = ledger.ledgerVersion + 1;
  const factFrom = (row: InventoryObservation): InventoryFact => ({
    ...row.target, storeId, skuId: row.skuId, quantity: row.quantity,
    quality: row.quantity === null ? 'unknown' : 'effective', source: 'inventory',
    observedAt: row.observedAt, updatedAt: now, ledgerVersion: recordedVersion, eventId,
  });

  const inventory = [...ledger.inventory];
  const locations = [...ledger.locations];
  const differences: InventoryConfirmation['differences'] = [];
  for (const skuId of recordedSkuIds) {
    const empty: InventoryFact = {
      scope: 'total', storeId, skuId, quantity: null, quality: 'unknown', source: 'missing',
      observedAt: null, updatedAt: now, ledgerVersion: recordedVersion, eventId,
    };
    const previous = inventory.find(row => row.skuId === skuId);
    const { book, batches } = previous ?? { book: empty, batches: [] };
    let total = previous?.total ?? empty;
    let positions = [...(previous?.positions ?? [])];
    const readings = observations.filter(row => row.skuId === skuId);
    const hasDirectTotal = readings.some(row => row.target.scope === 'total' && row.quantity !== null);
    if (hasDirectTotal && command.completeSkuIds.includes(skuId)) return { reason: '同一商品请选择总量实盘或按位置汇总。' };
    for (const observation of readings) {
      const fact = factFrom(observation);
      if (fact.scope === 'total' && fact.quantity === null) continue;
      const prior = fact.scope === 'total' ? total : positions.find(row => sameTarget(row, fact));
      if (prior?.observedAt != null && fact.observedAt! < prior.observedAt) return { reason: '有更晚的库存记录，请重新核对。' };
      if (fact.scope === 'total') {
        total = fact;
        continue;
      }
      if (!locations.some(row => row.locationId === fact.locationId)) {
        locations.push(locationOptions.find(row => row.locationId === fact.locationId)!);
      }
      positions = [...positions.filter(row => !sameTarget(row, fact)), fact];
    }
    const knownPositions = positions.filter(row => row.quantity !== null);
    const sum = knownPositions.reduce((units, row) => units + row.quantity!, 0);
    const hasNewPosition = readings.some(row => row.target.scope === 'location' && row.quantity !== null);
    if (command.completeSkuIds.includes(skuId)) {
      if (!hasNewPosition || hasUnresolvedPosition(skuId, positions, unsubmitted)) {
        const previouslyIgnored = hasNewPosition && hasUnresolvedPosition(skuId, positions.filter(row => row.source === 'inventory'), unsubmitted);
        return { reason: '仍有位置数量未知。可先提交已核实的位置，补核后再确认总量。',
          incompleteSkuId: previouslyIgnored ? skuId : undefined };
      }
      const observedAt = Math.max(...knownPositions.map(row => row.observedAt!));
      if (total.observedAt != null && (observedAt < total.observedAt || (sum !== total.quantity && knownPositions.some(row => row.observedAt! < total.observedAt!)))) {
        return { reason: '请按最新的总量记录重新核对各位置。' };
      }
      total = { ...empty, quantity: sum, quality: 'effective', source: 'inventory', observedAt };
    } else if (hasNewPosition && !hasDirectTotal && total.quantity !== null &&
      (sum > total.quantity || (knownPositions.length === positions.length && sum !== total.quantity)) &&
      readings.some(row => row.target.scope === 'location' && row.quantity !== null && row.observedAt >= (total.observedAt ?? 0))) {
      total = { ...total, quality: 'pending', updatedAt: now, ledgerVersion: recordedVersion, eventId };
    } else if (hasDirectTotal && total.quantity !== null && (sum > total.quantity || (knownPositions.length > 0 && knownPositions.length === positions.length && sum !== total.quantity))) {
      positions = positions.map(row => row.quantity === null || row.observedAt! > total.observedAt! ? row :
        { ...row, quality: 'stale', quantity: null, updatedAt: now, ledgerVersion: recordedVersion, eventId });
    }

    const totalBatchUnits = batches.reduce((units, batch) => units + batch.quantity, 0);
    if ((total.quantity !== null && total.quality === 'effective' && totalBatchUnits > total.quantity) ||
      positions.some(row => row.scope === 'location' && row.quantity !== null &&
        batches.filter(batch => batch.locationId === row.locationId).reduce((units, batch) => units + batch.quantity, 0) > row.quantity)) {
      return { reason: '实盘低于该范围内已核实批次数量，请复核实盘与批次。' };
    }

    const next: LedgerItem = { ...previous, skuId, book, total, positions, batches };
    if (previous) inventory[inventory.indexOf(previous)] = next;
    else inventory.push(next);
    const effective = total.quality === 'effective' ? total.quantity : null;
    differences.push({ skuId, book: book.quantity, effective,
      difference: effective !== null && book.quantity !== null ? effective - book.quantity : null });
  }

  const assortment = [...ledger.assortment];
  for (const skuId of recordedSkuIds) {
    const entry = assortment.find(row => row.skuId === skuId);
    const active = command.activateSkuIds.includes(skuId);
    if (entry && active && entry.status !== 'active' && entry.status !== 'trial') {
      assortment[assortment.indexOf(entry)] = { ...entry, status: 'active', source: 'inventory', updatedAt: now };
    } else if (!entry) {
      assortment.push({ storeId, skuId, status: active ? 'active' : 'unknown', source: 'inventory', updatedAt: now });
    }
  }
  const confirmation = { eventId, confirmedAt: now, observationIds: [...chosen], differences };
  const next = existing.observations.map(row => chosen.has(row.observationId) ? { ...row, confirmed: true } : row);
  const isFinished = next.every(row => row.confirmed) && !existing.unmatched.length;
  return {
    confirmation,
    ledger: replaceSession({ ...ledger, assortment, locations, inventory, ledgerVersion: recordedVersion }, {
      ...existing, observations: next, confirmations: [...existing.confirmations, confirmation],
      status: isFinished ? 'confirmed' : 'draft', confirmedAt: isFinished ? now : undefined,
    }),
  };
}
