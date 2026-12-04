import { BatteryFull, Store, Wifi } from 'lucide-react';
import type { DataQuality, FactSource, InventoryFact, View } from '../domain/types';
import { formatSimulationTime, type selectStoreFacts } from '../selectors/storeFacts';
import './store-facts.css';

const labels: Record<DataQuality, string> = {
  effective: '已核验', estimated: '估算', pending: '待核验', stale: '记录过期', unknown: '未知',
};

const sources: Record<FactSource, string> = {
  erp: 'ERP', inventory: '库存核验', receipt: '收货', purchase: '采购记录', pos: '销售', 'shelf-transfer': '补架', owner: '店主报备', missing: '暂无记录',
};

const headings = { mobile: '门店货盘', hub: '经营智能体中台', admin: '彩华平台运营' };
const stockText = (units: number | null, unit: string) => units === null ? '未知' : `${units} ${unit}`;

function InventoryValue({ fact, unit }: { fact: InventoryFact | null; unit: string }) {
  return <>
    <strong>{stockText(fact?.quantity ?? null, unit)}</strong>
    {fact && <small>{sources[fact.source]} · {fact.source === 'erp' && fact.quality === 'effective' ? '账面记录' : labels[fact.quality]}</small>}
    {fact?.observedAt != null && <small>{formatSimulationTime(fact.observedAt)}</small>}
  </>;
}

export default function StoreFactView({ view, facts }: { view: View; facts: ReturnType<typeof selectStoreFacts> }) {
  const content = <>
    <header className="fact-heading">
      <h1>{headings[view]}</h1>
      <p><Store size={15} aria-hidden="true" />{facts.store.name} <span>{facts.store.storeId}</span></p>
      <time dateTime={new Date(facts.clock).toISOString()}>模拟时间 {formatSimulationTime(facts.clock)}</time>
    </header>
    <div className="fact-body">
      <div className="fact-overview">
        <h2>货盘档案</h2>
        {facts.canSeeLedger && <p aria-label="库存核验覆盖">
          {facts.assortmentCount === null ? `已核实 ${facts.effectiveCount} 款 · 总数待确认` :
            `有效库存覆盖 ${facts.effectiveCount}/${facts.assortmentCount}`}
        </p>}
      </div>
      {!facts.canSeeLedger && <p className="fact-empty">门店授权查看采购记录与建档状态。经营货盘待建档。</p>}
      {facts.canSeeLedger && !facts.rows.length && <p className="fact-empty">暂无已建档商品。</p>}
      {facts.rows.map(row => {
        const { skuId, name, retailUnit, packSize } = row.product;
        return <details className="fact-row" key={skuId} data-sku={skuId}>
          <summary>
            <div><strong>{name}</strong><small>{skuId} · {packSize} {retailUnit}/箱</small></div>
            <div><strong>{stockText(row.total?.quantity ?? null, retailUnit)}</strong>
              <small>{row.status === 'historical' ? '历史采购关联' : labels[row.total?.quality ?? 'unknown']}</small></div>
          </summary>
          <dl className="fact-values">
            <div><dt>有效库存</dt><dd data-fact="effective"><InventoryValue fact={row.total} unit={retailUnit} /></dd></div>
            <div><dt>ERP 账面</dt><dd data-fact="book"><InventoryValue fact={row.book} unit={retailUnit} /></dd></div>
            <div><dt>已确认在途</dt><dd data-fact="incoming"><strong>{stockText(row.incomingUnits, retailUnit)}</strong></dd></div>
            <div><dt>近 28 天销售</dt><dd data-fact="sales"><strong>{stockText(row.salesUnits, retailUnit)}</strong>
              <small>{row.salesDays ? `记录覆盖 ${row.salesDays}/28 天` : '暂无销售记录'}</small></dd></div>
            {row.positions.map(position => <div key={position.locationId}>
              <dt>{position.name}</dt><dd><InventoryValue fact={position} unit={retailUnit} /></dd>
            </div>)}
          </dl>
          {row.batches.length > 0 && <ul className="fact-batches" aria-label="已核实批次">
            {row.batches.map(batch => <li key={batch.batchId}>
              {batch.expiresAt} 到期 · {batch.quantity} {retailUnit} · {row.positions.find(position => position.locationId === batch.locationId)?.name}
            </li>)}
          </ul>}
        </details>;
      })}
      {facts.history.length > 0 && <section className="fact-history">
        <h2>历史采购</h2>
        <ul>{facts.history.map(row => <li key={row.purchaseId}>
          <span>{row.product.name}</span><strong>{row.packs} 箱 / {row.units} {row.product.retailUnit}</strong>
        </li>)}</ul>
      </section>}
    </div>
  </>;

  return view === 'mobile' ? <main className="mobile-stage">
    <div className="phone fact-phone">
      <div className="fact-system-bar" aria-hidden="true"><span>{formatSimulationTime(facts.clock).slice(-5)}</span><span><Wifi size={14} /><BatteryFull size={17} /></span></div>
      {content}
    </div>
  </main> : <main className="fact-desktop">{content}</main>;
}
