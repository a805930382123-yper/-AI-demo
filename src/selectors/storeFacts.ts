import type { BusinessState } from '../domain/businessState';
import type { StoreId, View } from '../domain/types';
import { historicalWindow } from '../domain/dates.ts';

const simulationDateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export const formatSimulationTime = (time: number) => simulationDateTime.format(time);

export function selectStoreFacts(state: BusinessState, storeId: StoreId, view: View) {
  const ledger = state.stores.find(row => row.store.storeId === storeId);
  if (!ledger) throw new Error('未知样板门店 ' + storeId);
  const { store, inventory, assortment, orders, sales, locations } = ledger;
  const canSeeLedger = view !== 'admin' || store.authorization.includes('ledger');
  const canSeePurchase = view !== 'admin' || store.authorization.includes('purchase');
  const canSeeOperations = view !== 'admin' || store.authorization.includes('operations');
  const canSeeOnboarding = view !== 'admin' || store.authorization.includes('onboarding');
  const confirmed = assortment.filter(row => row.status === 'active' || row.status === 'trial');
  const effectiveCount = confirmed.filter(row => inventory.some(item =>
    item.skuId === row.skuId && item.total.quality === 'effective' && item.total.quantity !== null)).length;
  const { today, firstDay } = historicalWindow(state.clock.now);
  const availableOrders = orders.filter(order => order.status === 'confirmed' || order.status === 'shipping' ||
    order.status === 'partial' || order.status === 'exception');

  return {
    store,
    clock: state.clock.now,
    ledgerVersion: canSeeLedger ? ledger.ledgerVersion : null,
    effectiveCount: canSeeLedger ? effectiveCount : null,
    assortmentCount: ledger.assortmentComplete && canSeeLedger ? confirmed.length : null,
    history: canSeePurchase ? ledger.historicalPurchases.map(purchase => ({
      ...purchase, product: state.products.find(product => product.skuId === purchase.skuId)!,
    })) : [],
    rows: canSeeLedger ? assortment.map(({ skuId, status }) => {
      const product = state.products.find(row => row.skuId === skuId)!;
      const item = inventory.find(row => row.skuId === skuId);
      const periodSales = sales.filter(sale => sale.skuId === skuId && sale.date >= firstDay && sale.date < today);
      const incomingUnits = availableOrders.flatMap(order => order.lines).filter(line => line.skuId === skuId)
        .reduce((units, line) => units + line.units - line.receivedUnits - line.cancelledUnits, 0);
      return {
        product, status, book: item?.book ?? null, total: item?.total ?? null,
        incomingUnits: canSeePurchase && (ledger.assortmentComplete || incomingUnits > 0) ? incomingUnits : null,
        salesUnits: periodSales.length ? periodSales.reduce((units, row) => units + row.units, 0) : null,
        salesDays: new Set(periodSales.map(row => row.date)).size,
        positions: (item?.positions ?? []).flatMap(fact => fact.scope === 'location'
          ? [{ ...fact, name: locations.find(location => location.locationId === fact.locationId)!.name }]
          : []),
        batches: item?.batches ?? [],
      };
    }) : [],
    canSeeLedger, canSeePurchase, canSeeOperations, canSeeOnboarding,
  };
}
