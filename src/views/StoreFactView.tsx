import { BatteryFull, Store, Wifi } from 'lucide-react';
import { useState } from 'react';
import type { BusinessState } from '../domain/businessState';
import type { DataQuality, FactSource, InventoryFact, SkuId, StoreId, StoreLedger, View } from '../domain/types';
import { formatSimulationTime, type selectStoreFacts } from '../selectors/storeFacts';
import { DiagnosisPanel } from './DiagnosisPanel';
import DecisionBoard from './DecisionBoard';
import InventoryWorkbench, { startCount, type ExecuteCommand } from './InventoryWorkbench';
import OperationsWorkbench from './OperationsWorkbench';
import { HubTrace, StoreCampaigns, StorePreferences } from './StoreLearning';
import TaskCenter from './TaskCenter';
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
  const awaitingRecheck = fact?.source !== 'erp' && (fact?.quality === 'pending' || fact?.quality === 'stale');
  return <>
    <strong>{stockText(awaitingRecheck ? null : fact?.quantity ?? null, unit)}</strong>
    {fact && <small>{sources[fact.source]} · {fact.source === 'erp' && fact.quality === 'effective' ? '账面记录' : labels[fact.quality]}</small>}
    {awaitingRecheck && fact?.quantity != null && <small>上次记录 {stockText(fact.quantity, unit)}</small>}
    {fact?.observedAt != null && <small>{formatSimulationTime(fact.observedAt)}</small>}
  </>;
}

const navigation = { ledger: '货盘档案', count: '现场盘点', diagnosis: '经营诊断', actions: '经营动作', tasks: '任务中心', campaigns: '门店活动',
  preferences: '记忆与授权', operations: '运营工作台', trace: '业务追溯' };

export default function StoreFactView({ view, facts, ledger, business, execute, onStore }: {
  view: View; facts: ReturnType<typeof selectStoreFacts>; ledger: StoreLedger; business: BusinessState; execute: ExecuteCommand;
  onStore: (storeId: StoreId) => void;
}) {
  const [section, setSection] = useState<keyof typeof navigation>('ledger');
  const [initialCart, setInitialCart] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const { products, events } = business;
  const showFullTasks = facts.canSeeOperations && facts.canSeeLedger;
  const visible = { ledger: true, count: view === 'mobile', diagnosis: facts.canSeeLedger,
    actions: facts.canSeeLedger && facts.canSeePurchase, tasks: showFullTasks || facts.canSeePurchase, campaigns: view === 'mobile',
    preferences: view === 'mobile', operations: view === 'admin', trace: view === 'hub' };
  const onVerify = (skuId: SkuId) => {
    const current = ledger.sessions.find(row => row.status === 'draft' && row.scope === 'focus' && row.targetIds.length === 1 && row.targetIds[0] === skuId);
    const sessionId = current?.sessionId ?? startCount(execute, ledger.store.storeId, 'focus', [skuId]);
    if (sessionId) { setSelected(sessionId); setSection('count'); }
  };
  const ledgerPanel = <>
      <div className="fact-overview">
        <h2>货盘档案</h2>
        {facts.canSeeLedger && <p aria-label="库存核验覆盖">
          {facts.assortmentCount === null ? `已核实 ${facts.effectiveCount} 款 · 总数待确认` :
            `有效库存覆盖 ${facts.effectiveCount}/${facts.assortmentCount}`}
        </p>}
      </div>
      {!facts.canSeeLedger && <p className="fact-empty">经营货盘未授权。{facts.canSeeOnboarding && (ledger.assortment.some(row => row.status === 'active' || row.status === 'trial') ? '货盘正在建档。' : '经营货盘待建档。')}</p>}
      {facts.canSeeLedger && !facts.rows.length && <p className="fact-empty">暂无已建档商品。</p>}
      {facts.rows.map(row => {
        const { skuId, name, retailUnit, packSize } = row.product;
        return <details className="fact-row" key={skuId} data-sku={skuId}>
          <summary>
            <div><strong>{name}</strong><small>{skuId} · {packSize} {retailUnit}/箱</small></div>
            <div><strong>{stockText(row.total?.quality === 'effective' || row.total?.quality === 'estimated' ? row.total.quantity : null, retailUnit)}</strong>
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
      {facts.canSeeLedger && ledger.locations.length > 0 && <section className="fact-space" aria-label="空间档案">
        <div className="fact-overview"><h2>空间档案</h2></div>
        {ledger.locations.map(location => <details className="fact-row" key={location.locationId}>
          <summary><strong>{location.name}</strong><small>{location.locationId}</small></summary>
          <dl className="fact-values">{facts.rows.flatMap(row => row.positions.filter(position => position.locationId === location.locationId).map(position =>
            <div key={row.product.skuId}><dt>{row.product.name}</dt><dd><InventoryValue fact={position} unit={row.product.retailUnit} /></dd></div>))}</dl>
          {!facts.rows.some(row => row.positions.some(position => position.locationId === location.locationId)) && <p className="fact-empty">暂无关联商品。</p>}
        </details>)}
      </section>}
  </>;
  const content = <>
    <header className="fact-heading">
      <h1>{headings[view]}</h1>
      <p><Store size={15} aria-hidden="true" />{facts.store.name} <span>{facts.store.storeId}</span></p>
      <time dateTime={new Date(facts.clock).toISOString()}>模拟时间 {formatSimulationTime(facts.clock)}</time>
    </header>
    <nav className="fact-navigation" aria-label="货盘工具">
      {(Object.entries(navigation) as [keyof typeof navigation, string][]).filter(([key]) => visible[key]).map(([key, title]) =>
        <button key={key} className="button subtle small" aria-pressed={section === key} onClick={() => { setInitialCart(false); setSection(key); }}>{title}</button>)}
    </nav>
    <div className="fact-body" key={section}>
      {section === 'ledger' && ledgerPanel}
      {section === 'count' && <InventoryWorkbench ledger={ledger} products={products} execute={execute} selected={selected} onSelect={setSelected} now={facts.clock} />}
      {section === 'diagnosis' && <DiagnosisPanel ledger={ledger} facts={facts} onVerify={view === 'mobile' ? onVerify : undefined} />}
      {section === 'actions' && <DecisionBoard ledger={ledger} products={products} now={facts.clock} initialCart={initialCart}
        execute={view === 'mobile' ? execute : undefined} onVerify={view === 'mobile' ? onVerify : undefined} />}
      {section === 'tasks' && <TaskCenter ledger={ledger} products={products} events={events} now={facts.clock}
        execute={view === 'mobile' ? execute : undefined} onVerify={view === 'mobile' ? onVerify : undefined}
        onSuggestions={visible.actions ? () => setSection('actions') : undefined} limited={!showFullTasks} canSeePurchase={facts.canSeePurchase} />}
      {section === 'campaigns' && <StoreCampaigns state={business} ledger={ledger} execute={execute} onPurchase={() => { setInitialCart(true); setSection('actions'); }} />}
      {section === 'preferences' && <StorePreferences state={business} ledger={ledger} execute={execute} />}
      {section === 'operations' && <OperationsWorkbench state={business} execute={execute} onStore={id => { onStore(id); setSection('ledger'); }} />}
      {section === 'trace' && <HubTrace state={business} ledger={ledger} />}
    </div>
  </>;

  return view === 'mobile' ? <main className="mobile-stage">
    <div className="phone fact-phone">
      <div className="fact-system-bar" aria-hidden="true"><span>{formatSimulationTime(facts.clock).slice(-5)}</span><span><Wifi size={14} /><BatteryFull size={17} /></span></div>
      {content}
    </div>
  </main> : <main className="fact-desktop">{content}</main>;
}
