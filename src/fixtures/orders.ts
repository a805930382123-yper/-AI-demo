import type { Order, Product, ScheduledEvent, SkuId, StoreId } from '../domain/types';

type InitialOrder = [
  storeId: StoreId,
  skuId: SkuId,
  packs: number,
  confirmedAt: string,
  expectedAt: string,
];

const initialOrderRows: InitialOrder[] = [
  ['STORE-001', 'SKU-008', 1, '2026-09-27T17:00:00+08:00', '2026-09-28T15:00:00+08:00'],
  ['STORE-002', 'SKU-002', 2, '2026-09-27T18:00:00+08:00', '2026-09-29T09:00:00+08:00'],
];

export function createInitialOrders(products: Record<SkuId, Product>): Order[] {
  return initialOrderRows.map(([storeId, skuId, packs, confirmedAt, expectedAt]) => {
    const { packSize, costPerPackCents } = products[skuId];
    return {
      id: `ORDER-SEED-${storeId}-${skuId}`,
      storeId,
      channel: 'platform',
      status: 'confirmed',
      confirmedAt,
      expectedAt,
      lines: [{ skuId, packSize, costPerPackCents, units: packs * packSize, receivedUnits: 0, cancelledUnits: 0 }],
    };
  });
}

export function scheduleInitialReceipts(orders: Order[]): ScheduledEvent[] {
  return orders.map(order => ({
    id: `RECEIPT-SEED-${order.id}`,
    type: 'receipt',
    storeId: order.storeId,
    dueAt: order.expectedAt,
    condition: { orderId: order.id },
    payload: {
      orderId: order.id,
      lines: order.lines.map(({ skuId, units }) => ({ skuId, units })),
    },
  }));
}
