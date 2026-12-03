import { newId, itemFacts, items, type Item } from './data';
import { activity, apply, type State } from './state';

export const tea = items.find(item => item.id === 'daily5')!;

export interface OrderLine {
  itemId: string;
  sourceItemIds?: string[];
  sourceQuantities?: Record<string, number>;
  name: string;
  qty: number;
  received: number;
  unit: Item['unit'];
  price: number;
  amount: number;
}

export interface StoreOrder {
  id: string;
  sheetId: string;
  createdAt: number;
  expectedAt: number;
  lines: OrderLine[];
  receipts: { at: number; lines: { itemId: string; qty: number }[] }[];
  remindedAt?: number;
}

export interface OrderBook {
  stock: Record<string, number>;
  outsideTransit: Record<string, number>;
  orders: StoreOrder[];
  check: 'unchecked' | 'shelf' | 'backroom' | 'empty';
  checkedAt?: number;
  shelfRestocked: boolean;
}

export const initialOrderBook = (): OrderBook => ({
  stock: { [tea.id]: 25 }, outsideTransit: {}, orders: [], check: 'unchecked', shelfRestocked: false,
});

// The sample catalog uses separate scene ids for the same pack.
export function stockId(item: Item) {
  if (item.id === 'regional-oolong') return 'holiday5';
  return items.find(other => other.name === item.name && other.spec === item.spec && other.unit === item.unit)!.id;
}

export function storeItemFacts(state: State, item: Item) {
  const id = stockId(item);
  const facts = itemFacts(item);
  const open = state.orderBook.orders.flatMap(order => order.lines)
    .filter(line => line.itemId === id).reduce((sum, line) => sum + line.qty - line.received, 0);
  return { ...facts, onHand: state.orderBook.stock[id] ?? facts.onHand,
    inTransit: facts.inTransit + (state.orderBook.outsideTransit[id] ?? 0) + open };
}

export function recommendedQuantity(state: State, item: Item) {
  const base = itemFacts(item);
  const facts = storeItemFacts(state, item);
  const initialStock = item.id === tea.id ? 25 : base.onHand;
  const need = (item.qty + base.inTransit - facts.inTransit) * base.pack + initialStock - facts.onHand;
  return Math.max(0, Math.ceil(need / base.pack));
}

export function recordOutsidePurchase(state: State, item: Item, qty: number) {
  if (!Number.isSafeInteger(qty) || qty <= 0) return state;
  const book = state.orderBook;
  const id = stockId(item);
  const next = { ...state, orderBook: { ...book, outsideTransit: { ...book.outsideTransit, [id]: (book.outsideTransit[id] ?? 0) + qty } } };
  const lines = { ...state.lines };
  for (const other of items.filter(other => stockId(other) === id)) {
    if (['pending', 'draft', 'ignored'].includes(lines[other.id].status))
      lines[other.id] = { ...lines[other.id], qty: Math.max(0, lines[other.id].qty - qty) };
  }
  return { ...next, lines };
}

export function checkStock(state: State, check: 'shelf' | 'backroom' | 'empty', units: number) {
  if (state.orderBook.check !== 'unchecked' || !Number.isSafeInteger(units) || units < 0) return state;
  const next = { ...state, orderBook: { ...state.orderBook, check, checkedAt: Date.now(), stock: { ...state.orderBook.stock, [tea.id]: units } } };
  const line = state.lines[tea.id];
  const qty = Math.max(0, line.qty + recommendedQuantity(next, tea) - recommendedQuantity(state, tea));
  const updates = ['pending', 'draft', 'ignored'].includes(line.status)
    ? { [tea.id]: { ...line, qty, status: qty === 0 && line.status === 'draft' ? 'pending' as const : line.status } } : {};
  return apply(next, updates, [activity('daily', 'adjust', '库存核对｜' + tea.name,
    check === 'backroom' ? '后仓有货，等待补到货架' : '实盘 ' + units + ' 瓶，本次建议补 ' + qty + ' 箱')]);
}

export interface PurchaseRow {
  item: Item;
  items: Item[];
  qty: number;
  amount: number;
  parts: { item: Item; qty: number; ordered: number; coveredElsewhere: number }[];
}

export function orderedSourcesInSheet(state: State): Map<string, number> {
  const paid = new Map<string, number>();
  for (const order of state.orderBook.orders.filter(entry => entry.sheetId === state.sheet.id)) {
    for (const line of order.lines) {
      let split = line.sourceQuantities;
      if (!split) {
        // Earlier orders stored the sources and the invoiced amount. A pack has up to two catalog prices.
        const [firstId, secondId] = line.sourceItemIds?.length ? line.sourceItemIds : [line.itemId];
        split = { [firstId]: line.qty };
        if (secondId) {
          const first = items.find(item => item.id === firstId)!;
          const second = items.find(item => item.id === secondId)!;
          const firstQty = first.price === second.price ? Math.min(line.qty, state.lines[firstId].qty) :
            Math.round((line.amount - line.qty * second.price) / (first.price - second.price));
          split = { [firstId]: firstQty, [secondId]: line.qty - firstQty };
        }
      }
      for (const [id, qty] of Object.entries(split)) paid.set(id, (paid.get(id) ?? 0) + qty);
    }
  }
  return paid;
}

export function mergedPurchases(state: State, selection: Item[]) {
  const rows = new Map<string, PurchaseRow>();
  const paid = orderedSourcesInSheet(state);
  const ordered = selection.filter(item => !item.group || item.group === 'introduce')
    .sort((a, b) => Number(a.scene === 'holiday') - Number(b.scene === 'holiday'));
  for (const item of ordered) {
    const id = stockId(item);
    const row = rows.get(id) ?? { item, items: [], qty: 0, amount: 0, parts: [] };
    const booked = paid.get(item.id) ?? 0;
    row.items.push(item);
    row.parts.push({ item, qty: booked, ordered: booked, coveredElsewhere: 0 });
    row.qty += booked;
    row.amount += booked * item.price;
    rows.set(id, row);
  }
  for (const row of rows.values()) {
    for (const part of row.parts) {
      // Packs already covered by other sources before this source adds any more.
      part.coveredElsewhere = row.qty - part.ordered;
      const extra = Math.max(0, state.lines[part.item.id].qty - row.qty);
      part.qty += extra;
      row.qty += extra;
      row.amount += extra * part.item.price;
    }
  }
  return [...rows.values()];
}

export function purchaseEditLimits(state: State, item: Item, row?: PurchaseRow) {
  if (!row && (!item.group || item.group === 'introduce')) {
    const id = stockId(item);
    if (!orderedInSheet(state, item)) return { ordered: 0, minimum: 1, canRemove: true };
    const samePack = items.filter(other => stockId(other) === id && (other.id === item.id ||
      state.lines[other.id].status === 'draft' ||
      (state.sheet.savedIds.includes(other.id) && ['done', 'held', 'pushed'].includes(state.lines[other.id].status))));
    row = mergedPurchases(state, samePack)[0];
  }
  const ordered = row?.parts.find(part => part.item.id === item.id)?.ordered ?? 0;
  const totalOrdered = row?.parts.reduce((acc, part) => acc + part.ordered, 0) ?? 0;
  const otherDemand = Math.max(0, ...(row?.items ?? []).filter(other => other.id !== item.id).map(other => state.lines[other.id].qty));
  const minimum = Math.max(1, ordered, otherDemand < totalOrdered ? totalOrdered : 0);
  return { ordered, minimum, canRemove: ordered === 0 && otherDemand >= totalOrdered };
}

export function orderedInSheet(state: State, item: Item) {
  return state.orderBook.orders.filter(order => order.sheetId === state.sheet.id).flatMap(order => order.lines)
    .filter(line => line.itemId === stockId(item)).reduce((total, line) => total + line.qty, 0);
}

export function outstandingPurchases(state: State): OrderLine[] {
  const saved = items.filter(item => state.sheet.savedIds.includes(item.id) && ['done', 'pushed'].includes(state.lines[item.id].status));
  return mergedPurchases(state, saved).flatMap(row => {
    const qty = row.qty - orderedInSheet(state, row.item);
    if (qty <= 0) return [];
    let amount = 0;
    const sourceQuantities: Record<string, number> = {};
    for (const part of row.parts) {
      const extra = part.qty - part.ordered;
      if (extra > 0) sourceQuantities[part.item.id] = extra;
      amount += extra * part.item.price;
    }
    return [{ itemId: stockId(row.item), sourceItemIds: Object.keys(sourceQuantities), sourceQuantities,
      name: row.item.name, unit: row.item.unit, qty, received: 0, amount, price: amount / qty }];
  });
}

export function submitPurchase(state: State) {
  const lines = outstandingPurchases(state);
  if (!state.sheet.confirmed || !lines.length) return state;
  const createdAt = Date.now();
  const expected = new Date(createdAt);
  expected.setDate(expected.getDate() + 1);
  const order: StoreOrder = { id: newId(), sheetId: state.sheet.id,
    createdAt, expectedAt: expected.getTime(), lines, receipts: [] };
  return { ...state, orderBook: { ...state.orderBook, orders: [order, ...state.orderBook.orders] } };
}

export function receivePurchase(state: State, orderId: string, quantities: Record<string, number>) {
  const order = state.orderBook.orders.find(row => row.id === orderId);
  if (!order || !order.lines.some(line => line.received < line.qty)) return state;
  const stock = { ...state.orderBook.stock };
  const receipt: StoreOrder['receipts'][number] = { at: Date.now(), lines: [] };
  const lines = order.lines.map(line => {
    const qty = quantities[line.itemId] ?? 0;
    if (!Number.isSafeInteger(qty) || qty <= 0 || qty > line.qty - line.received) return line;
    const item = items.find(item => item.id === line.itemId)!;
    const facts = storeItemFacts(state, item);
    stock[line.itemId] = facts.onHand + facts.pack * qty;
    receipt.lines.push({ itemId: line.itemId, qty });
    return { ...line, received: line.received + qty };
  });
  if (!receipt.lines.length && order.receipts.length) return state;
  const updated = { ...order, lines, receipts: [...order.receipts, receipt] };
  return { ...state, orderBook: { ...state.orderBook, stock, orders: state.orderBook.orders.map(row => row.id === orderId ? updated : row) } };
}
