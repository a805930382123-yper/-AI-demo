import type { InventoryFact, InventoryLedger, Order, SkuId, StoreData } from './types';

export function confirmedShipment(order: Order) {
  return order.status !== 'cancelled' && order.status !== 'complete';
}

export function outstandingUnits(order: Order, skuId: SkuId): number {
  if (!confirmedShipment(order)) return 0;
  return order.lines.reduce((total, line) => line.skuId === skuId
    ? total + line.units - line.receivedUnits - line.cancelledUnits
    : total, 0);
}

export function totalInTransit(data: StoreData, skuId: SkuId): number | null {
  if (data.store.purchaseCoverage !== 'verified' && !data.orders.length) return null;
  return data.orders.reduce((total, order) => total + outstandingUnits(order, skuId), 0);
}

export function usableFact(fact: InventoryFact | null | undefined): fact is InventoryFact & { quantity: number } {
  return fact?.quantity != null && (fact.quality === 'verified' || fact.quality === 'estimated');
}

export function currentSellable(ledger?: InventoryLedger, asOfDate?: string): number | null {
  if (!usableFact(ledger?.total)) return null;
  const unavailable = ledger.batches.reduce((sum, row) => row.status === 'sellable' && (!asOfDate || row.expiresOn >= asOfDate) ?
    sum : sum + row.quantity, 0);
  return ledger.total.quantity - unavailable;
}

export function addReceivedStock(
  ledger: InventoryLedger, units: number,
  metadata: Pick<InventoryFact, 'eventId' | 'observedAt' | 'updatedAt' | 'version'>,
): InventoryLedger {
  if (!usableFact(ledger.total)) return ledger;
  const positions = Object.fromEntries(Object.entries(ledger.positions).flatMap(([id, fact]) => fact ? [[id, {
    ...fact, ...metadata, observedAt: fact.observedAt, quality: fact.quantity === null ? fact.quality : 'stale',
  }]] : []));
  return {
    ...ledger, positions, positionsComplete: false,
    total: { ...metadata, source: 'receipt', quality: 'estimated', quantity: ledger.total.quantity + units },
  };
}

export function recordRetailSale(ledger: InventoryLedger, units: number, date: string,
  metadata: Pick<InventoryFact, 'eventId' | 'observedAt' | 'updatedAt' | 'version'>,
): InventoryLedger {
  const positions = Object.fromEntries(Object.entries(ledger.positions).flatMap(([id, fact]) => fact ? [[id, {
    ...fact, ...metadata, observedAt: fact.observedAt, quality: fact.quantity === null ? fact.quality : 'stale',
  }]] : []));
  const batches = [...ledger.batches].sort((left, right) => left.expiresOn.localeCompare(right.expiresOn));
  let remaining = units;
  const after = batches.map(batch => {
    if (!remaining || batch.status !== 'sellable' || batch.expiresOn < date) return batch;
    const consumed = Math.min(remaining, batch.quantity);
    remaining -= consumed;
    return { ...batch, quantity: batch.quantity - consumed };
  });
  return {
    ...ledger, positions, positionsComplete: false, batches: after,
    total: { ...metadata, quantity: ledger.total.quantity! - units, quality: 'estimated', source: 'POS' },
  };
}
