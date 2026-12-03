import { useState } from 'react';
import { ArrowRight, Bell, ChevronRight, ClipboardCheck, PackageCheck, Truck } from 'lucide-react';
import { money } from './data';
import { activity, apply, confirm, reopenSheet, type State } from './state';
import { checkStock, orderedInSheet, outstandingPurchases, receivePurchase, recommendedQuantity,
  storeItemFacts, submitPurchase, tea, type StoreOrder } from './orders';
import './orders.css';

type StoreProps = { state: State; commit: (next: State) => void };
const date = (at: number) => new Date(at).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });

export function homeOrderTasks(state: State) {
  const book = state.orderBook;
  const facts = storeItemFacts(state, tea);
  const line = state.lines[tea.id];
  const saved = state.sheet.savedIds.includes(tea.id) && ['done', 'pushed'].includes(line.status);
  const qty = saved ? recommendedQuantity(state, tea) : line.qty;
  const stockCheck = book.check === 'unchecked';
  const restock = book.check === 'backroom' && !book.shelfRestocked;
  const needsOrder = book.check === 'empty' && facts.onHand === 0 && qty > 0 &&
    (['pending', 'draft'].includes(line.status) || (saved && qty > line.qty - orderedInSheet(state, tea)));
  const pending = outstandingPurchases(state);
  const openOrders = book.orders.filter(order => order.lines.some(row => row.received < row.qty));
  const count = [stockCheck, restock, needsOrder, pending.length > 0].filter(Boolean).length + openOrders.length;
  return { stockCheck, restock, needsOrder, pending, openOrders, count, facts, line, saved, qty };
}

export function OrderTasks({ state, tasks, commit, navigate, onHistory, hasOtherTasks }: StoreProps & {
  tasks: ReturnType<typeof homeOrderTasks>;
  navigate: (page: 'draft') => void; onHistory: () => void; hasOtherTasks: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState('');
  const [location, setLocation] = useState<'shelf' | 'backroom' | null>(null);
  const [showChecked, setShowChecked] = useState(false);
  const book = state.orderBook;
  const { stockCheck, restock, needsOrder, pending, openOrders, count: taskCount, facts, line, saved, qty } = tasks;
  const toDraft = () => {
    if (saved) {
      const total = orderedInSheet(state, tea) + qty;
      if (total !== line.qty) {
        const edit = reopenSheet(state);
        commit(apply(edit, { [tea.id]: { ...edit.lines[tea.id], qty: total } }, [
          activity('daily', 'adjust', '核对后调整采购｜' + tea.name, '按实盘与在途更新为 ' + total + ' 箱'),
        ]));
      }
    } else if (line.status === 'pending' || line.status === 'ignored') {
      const next = { ...state, lines: { ...state.lines, [tea.id]: { ...line, qty, status: 'pending' as const } } };
      commit(confirm(next, [tea], 'daily'));
    }
    navigate('draft');
  };
  const checkedShelf = showChecked && book.check === 'shelf';
  const savedAt = state.activity.filter(entry => state.sheet.recordIds.includes(entry.id)).reduce((earliest, entry) => Math.min(earliest, entry.at), Infinity);
  const remindOn = new Date(savedAt);
  remindOn.setDate(remindOn.getDate() + 2);
  remindOn.setHours(0, 0, 0, 0);
  const showDesk = (elementId: string) => {
    navigate('draft');
    requestAnimationFrame(() => document.getElementById(elementId)?.scrollIntoView({ block: 'nearest' }));
  };
  return <section className="phone-section order-tasks" aria-label="今日优先待办">
    <div className="order-section-heading"><h2>今日优先待办</h2><button type="button" className="home-history" onClick={onHistory}><ClipboardCheck size={15}/>历史待办</button></div>
    {taskCount === 0 && !hasOtherTasks && !checkedShelf && <p className="home-tasks-empty">今天的优先待办已处理完。</p>}
    {stockCheck && <article className="order-task stock-check">
      <div className="order-task-head"><span className="task-dot" aria-hidden="true"/><div><strong>冰红茶库存对不上</strong><p>账面 {facts.onHand} 瓶，连续 4 天没卖</p></div>
        <button className="button secondary small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '收起' : '核对库存'}</button></div>
      {open && <div className="order-task-body"><p>看一下货架和后仓，货在哪里？</p>
        <div className="order-chips">{(['shelf', 'backroom'] as const).map((place, i) => <button key={place} aria-pressed={location === place} onClick={() => { setLocation(place); setCount(''); }}>
          {['架上有货', '架上空，后仓有货'][i]}</button>)}
          <button onClick={() => commit(checkStock(state, 'empty', 0))}>店里都没了</button></div>
        {location && <form className="order-count" onSubmit={event => { event.preventDefault(); setShowChecked(true); commit(checkStock(state, location, Number(count))); }}>
          <label>{location === 'shelf' ? '全店实盘' : '后仓实盘'} <input type="number" required min="1" max="99999" placeholder="数量" value={count} onChange={e => setCount(e.target.value)}/> 瓶</label>
          <button className="button primary small">确认盘点</button></form>}
      </div>}
    </article>}
    {checkedShelf && <article className="order-task"><div className="order-task-head"><ClipboardCheck size={20}/><div><strong>冰红茶已核对 · 全店 {facts.onHand} 瓶</strong>
      <p>{qty > 0 ? '更新后建议补 ' + qty + ' 箱' : '现货和在途已够用'}</p></div>
      {qty > 0 && <button className="button secondary small" onClick={toDraft}>{line.status === 'draft' ? '查看执行清单' : saved ? '核对采购' : '加入采购'}</button>}</div></article>}
    {restock && <article className="order-task"><div className="order-task-head"><PackageCheck size={20}/><div><strong>把冰红茶从后仓补到货架</strong><p>刚刚核实后仓有 {facts.onHand} 瓶</p></div>
      <button className="button secondary small" onClick={() => commit({ ...state, orderBook: { ...book, shelfRestocked: true } })}>已补到货架</button></div></article>}
    {needsOrder && <article className="order-task"><div className="order-task-head"><PackageCheck size={20}/><div><strong>冰红茶已核实断货</strong><p>现货 0 瓶 · 在途 {facts.inTransit} 箱 · 建议补 {qty} 箱</p></div>
      <button className="button primary small" onClick={toDraft}>{line.status === 'draft' ? '查看执行清单' : saved ? '调整采购' : '加入采购'}</button></div></article>}
    {pending.length > 0 && <button className="order-task order-task-link" onClick={() => showDesk('store-order-desk')}><span className="task-dot" aria-hidden="true"/><span>
      <strong>{Date.now() >= remindOn.getTime() ? '采购草稿已存两天，待下单' : '采购草稿待下单'}</strong><small>{pending.length} 款商品 · 预算 {money(pending.reduce((n, row) => n + row.amount, 0))}</small></span><span className="task-link-label">去提交<ChevronRight size={15}/></span></button>}
    {openOrders.map(order => {
      const missing = order.lines.filter(row => row.received < row.qty);
      const due = new Date(order.expectedAt).toLocaleDateString('sv-SE') <= new Date().toLocaleDateString('sv-SE');
      return <button key={order.id} className="order-task order-task-link" onClick={() => showDesk('receipt-' + order.id)}><Truck size={19}/><span>
        <strong>{order.receipts.length ? missing[0].name + '还有 ' + (missing[0].qty - missing[0].received) + ' ' + missing[0].unit + ' 待补' : due ? '到货日已到，请核对实收' : '采购已下单，等待收货'}</strong>
        <small>{order.remindedAt ? '已催补 · ' : ''}{date(order.expectedAt)} 预计到货 · {missing.length} 款待收</small></span><ArrowRight size={15}/></button>;
    })}
  </section>;
}

function ReceiptCard({ state, commit, order }: StoreProps & { order: StoreOrder }) {
  const [receiving, setReceiving] = useState(false);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const missing = order.lines.filter(row => row.received < row.qty);
  const complete = missing.length === 0;
  const [detail, setDetail] = useState(false);
  const amount = order.lines.reduce((n, row) => n + row.amount, 0);
  const fill = () => {
    setCounts(Object.fromEntries(missing.map(row => [row.itemId, String(row.qty - row.received)])));
    setReceiving(true);
  };
  return <article id={'receipt-' + order.id} className="order-receipt">
    <div className="order-receipt-head"><strong>采购单 · {date(order.createdAt)}</strong><span className={'badge ' + (complete ? 'positive' : '')}>
      {complete ? '已收齐' : order.remindedAt ? '已催补' : order.receipts.length ? '待补送' : '待收货'}</span></div>
    <p>{date(order.expectedAt)} 预计到货 · {order.lines.length} 款 · {money(amount)}</p>
    {(!complete || detail) && <ul>{order.lines.map(row => <li key={row.itemId}><strong>{row.name}</strong><span>应收 {row.qty} · 实收 {row.received} {row.unit}</span>
      {order.receipts.length > 0 && row.qty > row.received && <em>缺 {row.qty - row.received} {row.unit}</em>}</li>)}</ul>}
    {complete ? <button className="button subtle small" onClick={() => setDetail(!detail)}>{detail ? '收起收货明细' : '查看收货明细'}</button> :
      receiving ? <form className="order-receive-form" onSubmit={event => {
        event.preventDefault();
        commit(receivePurchase(state, order.id, Object.fromEntries(Object.entries(counts).map(([id, count]) => [id, Number(count)]))));
        setReceiving(false);
      }}>
        {missing.map(row => <label key={row.itemId}>{row.name} · 本次实收<span>
          <input aria-label={row.name + ' 本次实收'} required type="number" step="1" min="0" max={row.qty - row.received}
            value={counts[row.itemId] ?? ''} onChange={e => setCounts({ ...counts, [row.itemId]: e.target.value })}/> {row.unit}</span></label>)}
        <div className="order-actions"><button type="button" className="button subtle small" onClick={() => setReceiving(false)}>取消</button>
          <button className="button primary small">确认本次实收</button></div>
      </form> : <div className="order-actions">
        {order.receipts.length > 0 && <button className="button secondary small" disabled={!!order.remindedAt}
          onClick={() => commit({ ...state, orderBook: { ...state.orderBook, orders: state.orderBook.orders.map(row => row.id === order.id ? { ...row, remindedAt: Date.now() } : row) } })}>
          <Bell size={13}/>{order.remindedAt ? '已催补' : '一键催补'}</button>}
        <button className="button primary small" onClick={fill}>{order.receipts.length ? '登记补送' : '核对收货'}</button>
      </div>}
  </article>;
}

export function OrderDesk({ state, commit }: StoreProps) {
  const outstanding = outstandingPurchases(state);
  const orders = state.orderBook.orders;
  if (!orders.length && (!outstanding.length || !state.sheet.confirmed)) return null;
  return <section id="store-order-desk" className="phone-section order-desk" aria-label="采购履约">
    <div className="order-section-heading"><h2>采购履约</h2><Truck size={16}/></div>
    {state.sheet.confirmed && outstanding.length > 0 && <div className="order-submit">
      <div><strong>采购草稿待下单</strong><p>{outstanding.length} 款商品 · {money(outstanding.reduce((n, row) => n + row.amount, 0))}</p></div>
      <button className="button primary small" onClick={() => commit(submitPurchase(state))}>提交采购订单</button></div>}
    {orders.map(order => <ReceiptCard key={order.id} order={order} state={state} commit={commit}/>)}
  </section>;
}
