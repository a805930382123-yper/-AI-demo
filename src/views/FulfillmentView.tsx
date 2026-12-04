import { useState } from 'react';
import { ArrowLeft, PackageCheck, Truck } from 'lucide-react';
import type { BusinessState, Order, SkuId } from '../domain/types';
import { outstandingUnits } from '../domain/storeLedger';
import { addDays } from '../domain/time';
import type { Run } from './InventoryView';
import type { StoreFacts } from './LedgerView';
import { Alert, Badge, Empty, RowButton, formatDate, formatQuantity, newCommandId } from './shared';

export const orderLabels: Record<Order['status'], string> = {
  confirmed: '待配送', shipping: '配送中', partial: '部分收货', complete: '已收齐', cancelled: '已取消', exception: '缺货待补送',
};

function statusLabel(order: Order): string {
  return order.status === 'complete' && order.lines.some(line => line.cancelledUnits > 0) ? '已结单' : orderLabels[order.status];
}
type Interaction = 'receipt' | 'shortage' | 'cancel' | 'reschedule';
type Notice = { text: string; error?: boolean };
const orderEventLabels: Record<string, string> = {
  order_confirmed: '确认下单', order_dispatched: '配送发出', receipt_recorded: '确认实收',
  order_shortage_reported: '登记缺货', order_units_cancelled: '取消未收货品', order_rescheduled: '更新预计到货',
};

function OrderDetail({ state, order, run, onBack }: { state: BusinessState; order: Order; run?: Run; onBack: () => void }) {
  const [interaction, setInteraction] = useState<Interaction>();
  const [quantities, setQuantities] = useState<Partial<Record<SkuId, string>>>({});
  const [reason, setReason] = useState('');
  const [expectedAt, setExpectedAt] = useState(formatDate(addDays(state.clock.now, 1)).replace(' ', 'T'));
  const [notice, setNotice] = useState<Notice>();
  const rows = order.lines.map(line => ({ line, product: state.products[line.skuId], remaining: outstandingUnits(order, line.skuId) }));
  const open = rows.some(row => row.remaining > 0);
  const title = order.channel === 'platform' ? '模拟平台订单' : '外部采购订单';
  const history = state.events.filter(item => orderEventLabels[item.type] && item.entityRefs.includes(order.id));

  const choose = (next: Interaction) => {
    setInteraction(next);
    setQuantities({});
    setNotice(undefined);
  };
  const submit = () => {
    if (!run || !interaction) return;
    const storeId = order.storeId;
    const orderId = order.id;
    if (interaction === 'shortage') {
      if (!reason.trim()) {
        setNotice({ error: true, text: '请填写缺货原因或现场情况。' });
        return;
      }
      const result = run({ type: 'report_order_shortage', id: newCommandId('order-shortage'), storeId, orderId, reason: reason.trim() });
      setNotice(result.ok ? { text: '已记录缺货，剩余数量等待补送。' } : { error: true, text: result.error });
      if (result.ok) setInteraction(undefined);
      return;
    }
    if (interaction === 'reschedule') {
      if (!expectedAt) {
        setNotice({ error: true, text: '请选择新的预计到货时间。' });
        return;
      }
      const result = run({ type: 'reschedule_order', id: newCommandId('order-reschedule'), storeId, orderId, expectedAt: `${expectedAt}+08:00` });
      setNotice(result.ok ? { text: '预计到货时间已更新。' } : { error: true, text: result.error });
      if (result.ok) setInteraction(undefined);
      return;
    }
    const entered = Object.entries(quantities).flatMap(([skuId, value]) => value?.trim() ? [[skuId, value] as const] : []);
    if (!entered.length || entered.some(([, value]) => !/^\d+$/u.test(value) || !Number.isSafeInteger(Number(value)))) {
      setNotice({ error: true, text: '请填写有效的整数数量。' });
      return;
    }
    const lines = entered.filter(([, value]) => Number(value) > 0).map(([skuId, value]) => ({ skuId: skuId as SkuId, units: Number(value) }));
    if (!lines.length || lines.some(line => line.units > outstandingUnits(order, line.skuId))) {
      setNotice({ error: true, text: '请填写正整数数量，数量须在当前未收范围内。' });
      return;
    }
    const receipt = interaction === 'receipt';
    const result = receipt
      ? run({ type: 'record_receipt', id: newCommandId('receipt'), storeId, orderId, receiptId: newCommandId('receipt-number'), receivedLines: lines })
      : run({ type: 'cancel_order_units', id: newCommandId('order-cancel'), storeId, orderId, lines });
    setNotice(result.ok ? { text: receipt ? '实收已确认，货盘与在途已更新。' : '已取消所填未收数量。' } : { error: true, text: result.error });
    if (result.ok) {
      setInteraction(undefined);
      setQuantities({});
    }
  };
  return <div className="demo-stack">
    <div><button type="button" className="demo-button plain compact" onClick={onBack}><ArrowLeft size={16} /> 返回订单列表</button></div>
    <section className="demo-card demo-stack" aria-label="订单详情">
      <div className="demo-heading"><h2><Truck size={17} /> {title}</h2><Badge tone={order.status === 'exception' ? 'warning' : ''}>{statusLabel(order)}</Badge></div>
      <span className="demo-data-id">{order.id}</span>
      <dl className="demo-data-list">
        <div><dt>订单确认</dt><dd>{formatDate(order.confirmedAt)}</dd></div>
        <div><dt>预计到货</dt><dd>{formatDate(order.expectedAt)}</dd></div>
        {order.cartId && <div><dt>采购草稿</dt><dd className="demo-data-id">{order.cartId}</dd></div>}
        {order.dispatchedAt && <div><dt>发出时间</dt><dd>{formatDate(order.dispatchedAt)}</dd></div>}
        {order.shortageReason && <div><dt>缺货反馈</dt><dd>{order.shortageReason}</dd></div>}
      </dl>
      <div className="demo-table-wrap"><table className="demo-table" aria-label="订单履约数量">
        <thead><tr>{['商品', '下单', '已收', '待收', '已取消'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.map(({ line, product, remaining }) => <tr key={line.skuId}>
          <th scope="row">{product.name}</th>
          {[line.units, line.receivedUnits, remaining, line.cancelledUnits].map((quantity, index) => <td className="demo-nowrap" key={index}>{formatQuantity(quantity, product.retailUnit)}</td>)}
        </tr>)}</tbody>
      </table></div>
      {order.receipts && order.receipts.length > 0 && <details className="demo-disclosure" open>
        <summary>实收记录</summary>
        <ul className="demo-row-list demo-plain-list">{order.receipts.map(receipt => <li key={receipt.id}>
          <strong>{formatDate(receipt.receivedAt)}</strong> · {receipt.lines.map(line => {
            const product = state.products[line.skuId];
            return `${product.name} ${formatQuantity(line.units, product.retailUnit)}`;
          }).join('、')}
          <div className="demo-data-id">{receipt.id}</div>
        </li>)}</ul>
      </details>}
      {history.length > 0 && <details className="demo-disclosure">
        <summary>履约历程</summary>
        <ul className="demo-row-list demo-plain-list">{history.map(event => <li key={event.id}>
          {formatDate(event.occurredAt)} · {orderEventLabels[event.type]}
          {typeof event.payload.shortageReason === 'string' && <p>{event.payload.shortageReason}</p>}
        </li>)}</ul>
      </details>}
      {notice && <Alert error={notice.error}>{notice.text}</Alert>}
    </section>
    {run && open && <section className="demo-card demo-stack">
      <div className="demo-heading"><h2><PackageCheck size={16} /> 履约操作</h2><Badge tone="neutral">模拟</Badge></div>
      <div className="demo-actions">
        {(order.status === 'confirmed' || order.status === 'exception') && <button type="button" className="demo-button compact" onClick={() => {
          const result = run({ type: 'dispatch_order', id: newCommandId('order-dispatch'), storeId: order.storeId, orderId: order.id });
          setNotice(result.ok ? { text: '已标记为配送中。' } : { error: true, text: result.error });
        }}>{order.status === 'exception' ? '恢复配送' : '标记配送中'}</button>}
        <button type="button" className="demo-button compact primary" onClick={() => choose('receipt')}>登记实际收货</button>
        <button type="button" className="demo-button compact" onClick={() => choose('shortage')}>报缺货待补送</button>
        <button type="button" className="demo-button compact" onClick={() => choose('reschedule')}>修改预计到货</button>
        <button type="button" className="demo-button compact" onClick={() => choose('cancel')}>取消部分未收</button>
      </div>
      {interaction && <form className="demo-stack" onSubmit={event => { event.preventDefault(); submit(); }}>
        {interaction === 'shortage' ? <label className="demo-field">本次缺货情况
          <textarea className="demo-textarea" value={reason} onChange={event => setReason(event.currentTarget.value)} />
        </label> : interaction === 'reschedule' ? <label className="demo-field">新的预计到货（北京时间）
          <input type="datetime-local" className="demo-input" value={expectedAt} onChange={event => setExpectedAt(event.currentTarget.value)} />
        </label> : <div className="demo-stack">
          {rows.filter(row => row.remaining > 0).map(({ line, product, remaining }) => <label key={line.skuId} className="demo-field">
            {product.name}{interaction === 'receipt' ? '本次实收' : '本次取消'}（{product.retailUnit}）
            <input className="demo-input" inputMode="numeric" placeholder={`待收 ${remaining}${product.retailUnit}`} value={quantities[line.skuId] ?? ''}
              onChange={event => {
                const value = event.currentTarget.value;
                setQuantities(current => ({ ...current, [line.skuId]: value }));
              }} />
          </label>)}
          {interaction === 'receipt' && <div><button type="button" className="demo-button plain compact"
            onClick={() => setQuantities(Object.fromEntries(rows.filter(row => row.remaining > 0).map(({ line, remaining }) => [line.skuId, String(remaining)])))}>
            填入全部待收数量
          </button></div>}
        </div>}
        <div className="demo-actions">
          <button type="submit" className={`demo-button ${interaction === 'cancel' ? 'danger' : 'primary'}`}>
            {{ receipt: '确认本次实收', shortage: '确认缺货反馈', cancel: '确认取消未收数量', reschedule: '确认预计到货' }[interaction]}
          </button>
          <button type="button" className="demo-button compact" onClick={() => setInteraction(undefined)}>返回履约操作</button>
        </div>
      </form>}
    </section>}
  </div>;
}

export function FulfillmentView({ state, facts, initialOrderId, run }: { state: BusinessState; facts: StoreFacts; initialOrderId?: string; run?: Run }) {
  const [selectedId, setSelectedId] = useState(initialOrderId);
  const [filter, setFilter] = useState<'all' | 'open' | 'history'>('all');
  const orders = facts.data.orders;
  const selected = orders.find(order => order.id === selectedId);
  if (selected) return <OrderDetail key={selected.id} state={state} order={selected} run={run} onBack={() => setSelectedId(undefined)} />;
  const visible = [...orders].reverse().filter(order => filter === 'all' || (filter === 'history') === ['complete', 'cancelled'].includes(order.status));
  return <section className="demo-card demo-stack">
    <div className="demo-heading"><h2><Truck size={17} /> 采购履约</h2><Badge tone="neutral">{visible.length} 单</Badge></div>
    <label className="demo-field">订单筛选
      <select className="demo-select" value={filter} onChange={event => setFilter(event.currentTarget.value as typeof filter)}>
        <option value="all">全部订单</option><option value="open">等待履约</option><option value="history">已关闭订单</option>
      </select>
    </label>
    {visible.length === 0 ? <Empty>当前筛选条件下没有订单。</Empty> : <ul className="demo-row-list">
      {visible.map(order => <li key={order.id}><RowButton title={order.lines.map(line => state.products[line.skuId]?.name ?? line.skuId).join('、')}
        detail={<>{order.id} · {order.channel === 'platform' ? '模拟平台' : '外部采购'}</>}
        right={<Badge tone={order.status === 'exception' ? 'warning' : 'neutral'}>{statusLabel(order)}</Badge>}
        onClick={() => setSelectedId(order.id)} /></li>)}
    </ul>}
  </section>;
}
