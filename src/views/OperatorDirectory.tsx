import { useState } from 'react';
import { Store } from 'lucide-react';
import type { BusinessState, StoreId } from '../domain/types';
import { operatorStoreLabel, selectOperatorFacts } from '../selectors/business';
import { selectOperatorOverview } from '../selectors/management';
import { issueTypeLabels } from './DiagnosisView';
import type { Run } from './InventoryView';
import { Alert, Badge, Empty, RowButton, Stat, formatDate, newCommandId } from './shared';

const percentage = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });

export function OperatorOverview({ state, onLedger, onPlans, onOpportunities }: { state: BusinessState; onLedger: () => void; onPlans: () => void; onOpportunities: () => void }) {
  const metrics = selectOperatorOverview(state);
  return <section className="demo-card demo-stack" aria-label="运营范围">
    <h2>彩华运营范围</h2>
    <div className="demo-stat-grid">
      <Stat label="接入授权门店" value={metrics.connectedCount} /><Stat label="近 7 日活跃" value={metrics.activeCount} />
      <Stat label="数据完整门店" value={metrics.healthyCount} /><Stat label="库存待完善门店" value={metrics.inventoryGapCount} />
      <Stat label="待确认采购需求" value={metrics.purchaseDemandCount} /><Stat label="只读参照样本" value={state.peerSamples.length} />
    </div>
    <div className="demo-actions">
      <button type="button" className="demo-button compact" onClick={onLedger}>浏览授权门店</button>
      <button type="button" className="demo-button compact" onClick={onOpportunities}>进入授权经营机会</button>
      <button type="button" className="demo-button compact" onClick={onPlans}>跟踪运营计划</button>
    </div>
    <details className="demo-disclosure">
      <summary>经营问题分布</summary>
      {metrics.issueCounts.length === 0 ? <Empty>当前授权范围内没有待处理问题。</Empty> : <dl className="demo-data-list">
        {metrics.issueCounts.map(({ type, count }) => <div key={type}><dt>{issueTypeLabels[type]}</dt><dd>{count} 项</dd></div>)}
      </dl>}
    </details>
    <details className="demo-disclosure">
      <summary>活动漏斗 · {metrics.plansCount} 项计划</summary>
      <div className="demo-stat-grid">
        <Stat label="触达" value={metrics.reached} /><Stat label="查看" value={metrics.viewed} />
        <Stat label="采纳" value={metrics.accepted} /><Stat label="拒绝" value={metrics.declined} />
        <Stat label="采纳率" value={metrics.acceptanceRate === null ? '—' : percentage.format(metrics.acceptanceRate)} />
      </div>
    </details>
  </section>;
}

export function OperatorDirectory({ state, selectedId, onSelect, run }: { state: BusinessState; selectedId?: StoreId; onSelect: (id: StoreId) => void; run: Run }) {
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState('');
  const [format, setFormat] = useState('');
  const [quality, setQuality] = useState('');
  const assets = Object.values(state.stores).flatMap(data => {
    if (!data.store.authorization.assets) return [];
    const facts = selectOperatorFacts(state, data.store.id);
    return facts ? [facts] : [];
  });
  const summaries = selectOperatorOverview(state).stores;
  const matches = assets.filter(({ store, assetStatus }) => (!region || store.region === region) && (!format || store.format === format) &&
    (!quality || assetStatus === quality) && (!query.trim() || `${operatorStoreLabel(store)} ${store.id}`.includes(query.trim())));
  const groups = new Map<string, { region: string; format: string; count: number }>();
  for (const { store } of assets) {
    const key = `${store.region} · ${store.format}`;
    const group = groups.get(key) ?? { region: store.region, format: store.format, count: 0 };
    group.count++;
    groups.set(key, group);
  }
  const selected = assets.find(entry => entry.store.id === selectedId);
  return <details className="demo-card demo-disclosure">
    <summary><Store size={16} /> 授权门店列表 · {assets.length} 家</summary>
    <div className="demo-stack">
      <div className="demo-stack" aria-label="门店分群">
        <h3>按区域和业态分群</h3>
        <div className="demo-actions">{Array.from(groups.entries()).map(([name, group]) => <button type="button" key={name} className="demo-button compact"
          onClick={() => { setRegion(group.region); setFormat(group.format); }}>{name} · {group.count} 家</button>)}</div>
      </div>
      <div className="demo-form-grid">
        <label className="demo-field">搜索门店<input className="demo-input" value={query} onChange={event => setQuery(event.currentTarget.value)} /></label>
        <label className="demo-field">门店区域<select className="demo-select" value={region} onChange={event => setRegion(event.currentTarget.value)}>
          <option value="">全部区域</option>{[...new Set(assets.map(({ store }) => store.region))].map(item => <option key={item}>{item}</option>)}
        </select></label>
        <label className="demo-field">门店业态<select className="demo-select" value={format} onChange={event => setFormat(event.currentTarget.value)}>
          <option value="">全部业态</option>{[...new Set(assets.map(({ store }) => store.format))].map(item => <option key={item}>{item}</option>)}
        </select></label>
        <label className="demo-field">建档筛选<select className="demo-select" value={quality} onChange={event => setQuality(event.currentTarget.value)}>
          <option value="">全部建档状态</option>{[...new Set(assets.map(({ assetStatus }) => assetStatus).filter(Boolean))].map(item => <option key={item}>{item}</option>)}
        </select></label>
      </div>
      {matches.length === 0 ? <Empty>没有符合筛选的授权门店。</Empty> : <ul className="demo-row-list">
        {matches.map(({ store, assetStatus }) => <li key={store.id}>
          <RowButton title={operatorStoreLabel(store)} detail={`${store.region} · ${store.format}${assetStatus ? ` · ${assetStatus}` : ''} · ${summaries.find(row => row.id === store.id)?.group ?? ''}`}
            right={store.id === selectedId && <Badge tone="neutral">当前门店</Badge>} onClick={() => onSelect(store.id)} />
        </li>)}
      </ul>}
      {selected && <FollowUp key={selected.store.id} storeId={selected.store.id} storeName={operatorStoreLabel(selected.store)} run={run}
        records={summaries.find(row => row.id === selected.store.id)?.followUps ?? []} />}
    </div>
  </details>;
}

function FollowUp({ records, storeId, storeName, run }: {
  records: ReturnType<typeof selectOperatorOverview>['stores'][number]['followUps']; storeId: StoreId; storeName: string; run: Run;
}) {
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  return <section className="demo-stack" aria-label="门店跟进">
    <h3>跟进 · {storeName}</h3>
    <label className="demo-field">门店跟进记录<textarea className="demo-textarea" value={note} onChange={event => setNote(event.currentTarget.value)} /></label>
    <div><button type="button" className="demo-button compact" disabled={!note.trim()} onClick={() => {
      const result = run({ type: 'record_operator_followup', id: newCommandId('operator-followup'), storeId, note: note.trim() });
      setNotice(result.ok ? { text: '门店跟进已保存。' } : { text: result.error, error: true });
      if (result.ok) setNote('');
    }}>保存跟进记录</button></div>
    {notice && <Alert error={notice.error}>{notice.text}</Alert>}
    {records.length > 0 && <ul className="demo-row-list demo-plain-list">{[...records].reverse().map(item => <li key={item.id}>{formatDate(item.at)} · {item.note}</li>)}</ul>}
  </section>;
}
