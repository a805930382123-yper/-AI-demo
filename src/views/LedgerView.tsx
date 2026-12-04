import { ArrowLeft, Boxes, ClipboardCheck, MapPin, PackageCheck } from 'lucide-react';
import { useState } from 'react';
import type { FactSource, InventoryFact, Quality, SkuId, StoreAssortment } from '../domain/types';
import type { selectStoreFacts } from '../selectors/business';
import type { Run } from './InventoryView';
import { Alert, Badge, Empty, RowButton, Stat, formatCents, formatDate, formatQuantity, newCommandId } from './shared';

export type StoreFacts = NonNullable<ReturnType<typeof selectStoreFacts>>;
type LedgerRow = StoreFacts['rows'][number];

const qualityLabels: Record<Quality, string> = {
  verified: '有效',
  estimated: '估算',
  needs_check: '待核验',
  stale: '数据过期',
  unknown: '缺失',
};
const sourceLabels: Record<FactSource | 'purchase', string> = {
  ERP: 'ERP',
  POS: 'POS',
  inventory: '盘点',
  receipt: '收货',
  transfer: '补架',
  owner: '店主确认',
  seed: '模拟初始数据',
  purchase: '采购记录',
};
const assortmentLabels: Record<StoreAssortment['status'], string> = {
  historical: '历史采购', active: '经营中', trial: '试卖中', inactive: '已停售', unknown: '待建档',
};

function QualityBadge({ fact }: { fact: InventoryFact | null }) {
  const quality = fact?.quality ?? 'unknown';
  return <Badge tone={quality === 'verified' ? '' : quality === 'unknown' ? 'neutral' : 'warning'}>{qualityLabels[quality]}</Badge>;
}

function FactValue({ fact, unit }: { fact: InventoryFact | null; unit: string }) {
  return <strong>{formatQuantity(fact?.quantity, unit)}</strong>;
}

function FactMeta({ fact }: { fact: InventoryFact | null }) {
  if (!fact) return null;
  return <small className="demo-muted">{sourceLabels[fact.source]} · {formatDate(fact.observedAt)} · 档案版本 {fact.version}</small>;
}

export function CoverageSection({ facts, allowed = true }: { facts: StoreFacts; allowed?: boolean }) {
  if (!allowed) return <section className="demo-card" aria-labelledby="coverage-title">
    <h2 id="coverage-title">数据覆盖</h2>
    <p>本店未授权查看经营汇总。</p>
    {facts.assetStatus && <p>建档状态 · {facts.assetStatus}</p>}
  </section>;

  const { coverage, salesCoverage } = facts;
  const inventoryCoverage = coverage.total === null
    ? coverage.known === 0 ? '全店范围未知' : `已核实${coverage.known}款/总数待确认`
    : `${coverage.known}/${coverage.total}`;
  const sales = salesCoverage.total === null ? '全店范围未知' : `${salesCoverage.known}/${salesCoverage.total}`;
  return <section className="demo-card demo-stack" aria-labelledby="coverage-title">
    <div className="demo-heading"><h2 id="coverage-title"><ClipboardCheck size={17} /> 数据覆盖</h2></div>
    <div className="demo-stat-grid">
      <Stat label="有效总库存" value={inventoryCoverage} />
      <Stat label="近 28 天销量" value={sales} />
    </div>
    {coverage.total !== null && coverage.total > 0 && <progress className="demo-meter" aria-label="有效总库存覆盖率" max={coverage.total} value={coverage.known} />}
    <p>{coverage.total === null ? '建档后可计算全店覆盖率。' : '覆盖率按已确认在册商品及有效总库存计算。'}{coverage.estimated > 0 && ` 另有 ${coverage.estimated} 款为最新估算。`}</p>
  </section>;
}

function Detail({ row, showOperation, showPurchasing, onBack, onCount, run, today }: {
  row: LedgerRow; showOperation: boolean; showPurchasing: boolean; onBack: () => void; onCount?: (id: SkuId) => void;
  run?: (action: 'isolate_expired_batch' | 'remove_expired_batch', batchId: string) => ReturnType<Run>; today?: string;
}) {
  const { product } = row;
  const unit = product.retailUnit;
  const [pendingRemoval, setPendingRemoval] = useState<string>();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const applyBatch = (action: 'isolate_expired_batch' | 'remove_expired_batch', batchId: string) => {
    const result = run?.(action, batchId);
    if (!result) return;
    setNotice(result.ok ? { text: action === 'isolate_expired_batch' ? '已隔离该批次，货盘可售量已更新。' : '已登记下架及损耗。' } : { text: result.error, error: true });
    if (result.ok) setPendingRemoval(undefined);
  };
  return <section className="demo-stack" aria-label="商品档案">
    <div><button type="button" className="demo-button plain compact" onClick={onBack}><ArrowLeft size={15} /> 返回商品列表</button></div>
    <article className="demo-card demo-stack">
      <div className="demo-heading">
        <div><h2>{product.name}</h2><span className="demo-data-id">{product.id}</span></div>
        <Badge tone="neutral">{assortmentLabels[row.assortment.status]}</Badge>
      </div>
      <dl className="demo-data-list">
        <div><dt>采购规格</dt><dd>{product.packSize}{unit}/{product.purchaseUnit}</dd></div>
        <div><dt>模拟条码</dt><dd>{product.barcode}</dd></div>
        <div><dt>进价 / {product.purchaseUnit}</dt><dd>{formatCents(product.costPerPackCents)}</dd></div>
        <div><dt>售价 / {unit}</dt><dd>{formatCents(product.retailPriceCents)}</dd></div>
        {showPurchasing && <div><dt>已确认在途</dt><dd>{formatQuantity(row.inTransit, unit)}</dd></div>}
        {showPurchasing && row.purchasedUnits !== null && <div><dt>历史采购量</dt><dd>{formatQuantity(row.purchasedUnits, unit)}</dd></div>}
      </dl>
    </article>
    {showOperation && <>
      <article className="demo-card demo-stack">
        <div className="demo-heading"><h3><PackageCheck size={16} /> 库存事实</h3><QualityBadge fact={row.total} /></div>
        <dl className="demo-data-list">
          <div><dt>有效总库存</dt><dd><FactValue fact={row.total} unit={unit} /><div><FactMeta fact={row.total} /></div></dd></div>
          <div><dt>ERP 账面库存</dt><dd><FactValue fact={row.erp} unit={unit} /><div><FactMeta fact={row.erp} /></div></dd></div>
          {row.total?.quality === 'verified' && row.total.quantity !== null && row.erp?.quantity != null && <div><dt>账实差异</dt><dd>{formatQuantity(row.total.quantity - row.erp.quantity, unit)}</dd></div>}
          <div><dt>近 28 天销量</dt><dd>{formatQuantity(row.sales28, unit)}</dd></div>
        </dl>
        {onCount && <div><button type="button" className="demo-button compact" onClick={() => onCount(product.id)}>核对这款商品</button></div>}
      </article>
      <article className="demo-card demo-stack">
        <div className="demo-heading"><h3><MapPin size={16} /> 位置库存</h3></div>
        {row.positions.length === 0 ? <Empty>暂无位置记录</Empty> : <dl className="demo-data-list">
          {row.positions.map(({ location, fact }) => <div key={location.id}>
            <dt>{location.name}</dt><dd><FactValue fact={fact} unit={unit} /> <QualityBadge fact={fact} /></dd>
          </div>)}
        </dl>}
      </article>
      <article className="demo-card demo-stack">
        <h3>批次与效期</h3>
        {notice && <Alert error={notice.error}>{notice.text}</Alert>}
        {row.batches.length === 0 ? <Empty>暂无批次记录</Empty> : <ul className="demo-row-list demo-plain-list">
          {row.batches.map(batch => {
            const overdue = batch.status === 'expired' || Boolean(today && batch.expiresOn < today);
            const status = batch.status === 'isolated' ? '已隔离' : overdue ? '已过期' : '可售';
            return <li key={batch.id} className="demo-stack">
              <div className="demo-heading"><strong>{batch.expiresOn} 到期</strong><span>{formatQuantity(batch.quantity, unit)} · {status}</span></div>
              {run && overdue && batch.status !== 'isolated' && <div><button type="button" className="demo-button compact"
                onClick={() => applyBatch('isolate_expired_batch', batch.id)}>隔离过期批次</button></div>}
              {run && overdue && batch.status === 'isolated' && (pendingRemoval === batch.id ? <div className="demo-actions">
                <button type="button" className="demo-button compact danger" onClick={() => applyBatch('remove_expired_batch', batch.id)}>确认过期下架</button>
                <button type="button" className="demo-button compact" onClick={() => setPendingRemoval(undefined)}>返回批次详情</button>
              </div> : <div><button type="button" className="demo-button compact" onClick={() => setPendingRemoval(batch.id)}>登记下架损耗</button></div>)}
            </li>;
          })}
        </ul>}
      </article>
    </>}
  </section>;
}

export function LedgerView({ facts, mobile = false, showOperation = true, showPurchasing = true, initialSkuId, onCount, run, today }: {
  facts: StoreFacts; mobile?: boolean; showOperation?: boolean; showPurchasing?: boolean;
  initialSkuId?: SkuId; onCount?: (id: SkuId) => void; run?: Run; today?: string;
}) {
  const [selection, setSelection] = useState<SkuId | null>(initialSkuId ?? null);
  const selected = facts.rows.find(row => row.product.id === selection);
  if (selected) return <Detail key={selected.product.id} row={selected} showOperation={showOperation} showPurchasing={showPurchasing} onBack={() => setSelection(null)}
    onCount={onCount} today={today} run={run ? (type, batchId) => run({ type, id: newCommandId('expiry'), storeId: facts.store.id, skuId: selected.product.id, batchId }) : undefined} />;

  return <section className="demo-card demo-stack" aria-labelledby="ledger-title">
    <div className="demo-heading"><h2 id="ledger-title"><Boxes size={17} /> 货盘档案</h2><Badge tone="neutral">{facts.rows.length} 款商品</Badge></div>
    {!showOperation && <p>本店授权范围包含{[showPurchasing && '采购记录', facts.assetStatus && '建档状态'].filter(Boolean).join('与') || '已获授权的信息'}。</p>}
    {!showOperation && facts.assetStatus && <div><Badge tone="neutral">{facts.assetStatus}</Badge></div>}
    {facts.rows.length === 0 ? <Empty>暂无商品档案</Empty> : mobile
      ? <ul className="demo-row-list">
        {facts.rows.map(row => <li key={row.product.id}>
          <RowButton title={row.product.name} detail={row.product.id} right={showOperation
            ? <span className="demo-ledger-value"><FactValue fact={row.total} unit={row.product.retailUnit} /><QualityBadge fact={row.total} /></span>
            : <Badge tone="neutral">{assortmentLabels[row.assortment.status]}</Badge>} onClick={() => setSelection(row.product.id)} />
        </li>)}
      </ul>
      : <div className="demo-table-wrap"><table className="demo-table">
        <thead><tr><th scope="col">商品</th><th scope="col">经营状态</th>
          {showOperation && <><th scope="col">有效总库存</th><th scope="col">ERP 账面</th><th scope="col">数据质量</th><th scope="col">近 28 天销量</th></>}
          {showPurchasing && <th scope="col">已确认在途</th>}
        </tr></thead>
        <tbody>{facts.rows.map(row => {
          const unit = row.product.retailUnit;
          return <tr key={row.product.id}>
            <th scope="row"><button type="button" className="demo-button plain compact" onClick={() => setSelection(row.product.id)}>{row.product.name}</button><div className="demo-data-id">{row.product.id}</div></th>
            <td className="demo-nowrap">{assortmentLabels[row.assortment.status]}</td>
            {showOperation && <><td className="demo-nowrap"><FactValue fact={row.total} unit={unit} /></td>
              <td className="demo-nowrap">{formatQuantity(row.erp?.quantity, unit)}</td>
              <td><QualityBadge fact={row.total} /></td><td className="demo-nowrap">{formatQuantity(row.sales28, unit)}</td></>}
            {showPurchasing && <td className="demo-nowrap">{formatQuantity(row.inTransit, unit)}</td>}
          </tr>;
        })}</tbody>
      </table></div>}
  </section>;
}
