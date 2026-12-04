import { useState } from 'react';
import type { BusinessState, SkuId } from '../domain/types';
import { addDays } from '../domain/time';
import type { Run } from './InventoryView';
import type { StoreFacts } from './LedgerView';
import { Alert, Badge, Empty, formatDate, formatQuantity, newCommandId } from './shared';

type ActionNotice = { text: string; error?: boolean };
const sells = (row: StoreFacts['rows'][number]) => row.assortment.status === 'active' || row.assortment.status === 'trial';

export function ExternalPurchaseView({ state, facts, run }: { state: BusinessState; facts: StoreFacts; run: Run }) {
  const products = facts.rows.filter(sells).map(row => row.product);
  const [sku, setSku] = useState<SkuId | undefined>(products[0]?.id);
  const [units, setUnits] = useState('');
  const [arrived, setArrived] = useState(false);
  const [expectedAt, setExpectedAt] = useState(formatDate(addDays(state.clock.now, 1)).replace(' ', 'T'));
  const [notice, setNotice] = useState<ActionNotice>();
  const product = sku ? state.products[sku] : undefined;
  const reports = facts.data.externalPurchases ?? [];
  return <div className="demo-stack">
    <section className="demo-card demo-stack">
      <h2>外部采购报备</h2>
      <p>提交后先复核，确认后更新货盘或在途。</p>
      {products.length === 0 ? <Empty>货盘中需要至少一款已确认在售的商品。</Empty> : <form className="demo-stack" onSubmit={event => {
        event.preventDefault();
        if (!sku || !/^\d+$/u.test(units) || !Number.isSafeInteger(Number(units)) || Number(units) <= 0) {
          setNotice({ error: true, text: '请选择商品并输入正整数数量。' });
          return;
        }
        if (!arrived && !expectedAt) {
          setNotice({ error: true, text: '请选择预计到货时间。' });
          return;
        }
        const result = run({
          type: 'report_external_purchase', id: newCommandId('external-purchase'), storeId: facts.store.id, skuId: sku,
          units: Number(units), arrived, ...(!arrived && { expectedAt: `${expectedAt}+08:00` }),
        });
        setNotice(result.ok ? { text: '报备已保存，待店主确认。' } : { error: true, text: result.error });
        if (result.ok) setUnits('');
      }}>
        <label className="demo-field">报备商品
          <select className="demo-select" value={sku ?? ''} onChange={event => setSku(event.currentTarget.value as SkuId)}>
            {products.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="demo-field">报备数量（{product?.retailUnit ?? '件'}）
          <input className="demo-input" inputMode="numeric" value={units} onChange={event => setUnits(event.currentTarget.value)} />
        </label>
        <label className="demo-field">到货情况
          <select className="demo-select" value={arrived ? 'arrived' : 'in-transit'} onChange={event => setArrived(event.currentTarget.value === 'arrived')}>
            <option value="in-transit">预计到货</option><option value="arrived">已经到货</option>
          </select>
        </label>
        {!arrived && <label className="demo-field">预计到货（北京时间）
          <input type="datetime-local" className="demo-input" value={expectedAt} onChange={event => setExpectedAt(event.currentTarget.value)} />
        </label>}
        <div><button type="submit" className="demo-button primary">保存报备待复核</button></div>
      </form>}
      {notice && <Alert error={notice.error}>{notice.text}</Alert>}
    </section>
    <section className="demo-card demo-stack">
      <h2>外部采购记录</h2>
      {reports.length === 0 ? <Empty>暂无外部采购报备。</Empty> : <ul className="demo-row-list demo-plain-list">
        {[...reports].reverse().map(report => {
          const item = state.products[report.skuId];
          return <li key={report.id} className="demo-stack">
            <div className="demo-heading"><h3>{item.name} · {formatQuantity(report.units, item.retailUnit)}</h3>
              <Badge tone={report.status === 'pending' ? 'warning' : 'neutral'}>{report.status === 'pending' ? '待确认' : '已确认'}</Badge>
            </div>
            <p>{report.arrived ? '已经到货' : `预计到货 ${formatDate(report.expectedAt)}`}</p>
            {report.status === 'pending' && <div><button type="button" className="demo-button compact" onClick={() => {
              const result = run({ type: 'confirm_external_purchase', id: newCommandId('external-confirm'), storeId: facts.store.id, reportId: report.id });
              setNotice(result.ok ? { text: report.arrived ? '到货已确认，库存档案已更新。' : '已确认本笔外部采购在途。' } : { error: true, text: result.error });
            }}>确认这笔外部采购</button></div>}
          </li>;
        })}
      </ul>}
    </section>
  </div>;
}

export function EstimateInput({ facts, run }: { facts: StoreFacts; run: Run }) {
  const candidates = facts.rows.filter(row => row.assortment.status === 'active' && row.sales28 === null && row.total?.quantity != null);
  const [sku, setSku] = useState<SkuId | undefined>(candidates[0]?.product.id);
  const matching = candidates.find(row => row.product.id === sku) ?? candidates[0];
  const reference = matching ? facts.data.salesEstimates?.[matching.product.id] : undefined;
  const [units, setUnits] = useState(reference ? String(reference.dailyUnits) : '');
  const [noInTransit, setNoInTransit] = useState(reference?.noInTransit ?? false);
  const [notice, setNotice] = useState<ActionNotice>();
  if (!matching) return null;
  return <details className="demo-card demo-disclosure">
    <summary>补充估算销量</summary>
    <p>日销量估计用于补货参考。确认预算、空间及实际经营数据后才能形成采购任务。</p>
    <form className="demo-stack" onSubmit={event => {
      event.preventDefault();
      if (!/^\d+$/.test(units) || !Number.isSafeInteger(Number(units)) || Number(units) <= 0) {
        setNotice({ error: true, text: '请输入正整数的日均估计销量。' });
        return;
      }
      const result = run({ type: 'set_sales_estimate', id: newCommandId('sales-estimate'), storeId: facts.store.id,
        skuId: matching.product.id, dailyUnits: Number(units), noInTransit });
      setNotice(result.ok ? { text: '估算已保存，可在经营建议中查看参考。' } : { error: true, text: result.error });
    }}>
      <label className="demo-field">估算商品
        <select className="demo-select" value={matching.product.id} onChange={event => {
          const id = event.currentTarget.value as SkuId;
          const prior = facts.data.salesEstimates?.[id];
          setSku(id);
          setUnits(prior ? String(prior.dailyUnits) : '');
          setNoInTransit(prior?.noInTransit ?? false);
        }}>
          {candidates.map(row => <option key={row.product.id} value={row.product.id}>{row.product.name}</option>)}
        </select>
      </label>
      <label className="demo-field">估计日销量（{matching.product.retailUnit}）
        <input className="demo-input" inputMode="numeric" value={units} onChange={event => setUnits(event.currentTarget.value)} />
      </label>
      <label className="demo-inline demo-muted"><input type="checkbox" checked={noInTransit} onChange={event => setNoInTransit(event.currentTarget.checked)} /> 已确认此商品无在途</label>
      <div><button type="submit" className="demo-button compact">保存销量估计</button></div>
      {notice && <Alert error={notice.error}>{notice.text}</Alert>}
    </form>
  </details>;
}
