import { useState } from 'react';
import { Activity, ArrowLeft, ClipboardCheck, MapPin } from 'lucide-react';
import type { BusinessState, InventoryScope, Issue, LocationId, Recommendation, SkuId } from '../domain/types';
import { diagnosisEvidence, selectDiagnosis } from '../domain/diagnosis';
import { recommendationNames } from './DecisionView';
import { CoverageSection, type StoreFacts } from './LedgerView';
import { Badge, Empty, RowButton } from './shared';

export const issueTypeLabels: Record<Issue['type'], string> = {
  stock_discrepancy: '账实差异需核验',
  empty_shelf: '货架缺货',
  stock_shortage: '库存可能不足',
  waiting_arrival: '关注到货',
  slow_sales: '销售偏慢',
  near_expiry: '部分批次临期',
  expired: '批次过期',
  category_opportunity: '品类机会',
  seasonal_demand: '节日备货机会',
  platform_opportunity: '彩华推广机会',
  missing_data: '经营数据待补充',
};
const stages: Record<Issue['status'], string> = {
  verify: '待核验', confirmed: '已识别', in_progress: '处理中', review: '待复核', resolved: '已解决', dismissed: '已忽略',
};
const urgency: Record<Issue['severity'], string> = { urgent: '优先处理', today: '今日关注', planned: '安排跟进', opportunity: '经营机会' };
const scopes: Record<InventoryScope, string> = { focus: '重点诊断', area: '区域诊断', full: '全店诊断' };

export function issueHeading(state: BusinessState, issue: Issue): string {
  return issue.skuId ? `${state.products[issue.skuId]?.name ?? issue.skuId} · ${issueTypeLabels[issue.type]}` : issueTypeLabels[issue.type];
}

export function Priorities({ state, facts, openIssue, onCount }: {
  state: BusinessState; facts: StoreFacts; openIssue: (issue: Issue) => void; onCount: (issue: Issue) => void;
}) {
  const issues = selectDiagnosis(state, facts.store.id, 'focus').slice(0, 3);
  return <section className="demo-card demo-stack">
    <div className="demo-heading"><h2><Activity size={16} /> 优先关注</h2></div>
    {issues.length === 0 ? <Empty>当前没有需要优先处理的经营问题。</Empty> : <ul className="demo-row-list">
      {issues.map(issue => <li className="demo-stack demo-priority" key={issue.id}>
        <RowButton title={issueHeading(state, issue)} detail={stages[issue.status]}
          right={<Badge tone={issue.severity === 'urgent' ? 'warning' : 'neutral'}>{urgency[issue.severity]}</Badge>}
          onClick={() => openIssue(issue)} />
        {issue.status === 'verify' && issue.skuId && <div><button className="demo-button compact" type="button" onClick={() => onCount(issue)}>核对库存</button></div>}
      </li>)}
    </ul>}
  </section>;
}

export function DiagnosisView({ state, facts, mobile, initialIssueId, initialLocationId, onCount, onRecommendation }: {
  state: BusinessState; facts: StoreFacts; mobile: boolean; initialIssueId?: string; initialLocationId?: LocationId; onCount: (skuId: SkuId) => void;
  onRecommendation: (recommendation: Recommendation) => void;
}) {
  const [scope, setScope] = useState<InventoryScope>(initialLocationId ? 'area' : 'focus');
  const [locationId, setLocationId] = useState<LocationId | undefined>(initialLocationId ?? facts.data.locations[0]?.id);
  const [selection, setSelection] = useState<string | undefined>(initialIssueId);
  const issues = selectDiagnosis(state, facts.store.id, scope, scope === 'area' ? locationId : undefined);
  const selected = selection ? facts.data.issues.find(issue => issue.id === selection) ?? issues.find(issue => issue.id === selection) : undefined;
  return <div className="demo-stack">
    <section className="demo-card demo-stack">
      <div className="demo-heading"><h2><Activity size={17} /> 经营诊断</h2></div>
      <div className="demo-tabs" role="group" aria-label="诊断视角">
        {(Object.entries(scopes) as [InventoryScope, string][]).map(([id, label]) => <button type="button" key={id} className="demo-tab" aria-pressed={scope === id}
          onClick={() => { setScope(id); setSelection(undefined); }}>{label}</button>)}
      </div>
      {scope === 'area' && <label className="demo-field"><span className="demo-inline"><MapPin size={14} /> 诊断区域</span>
        <select className="demo-select" disabled={facts.data.locations.length === 0} value={locationId ?? ''}
          onChange={event => { setLocationId(event.currentTarget.value as LocationId); setSelection(undefined); }}>
          {facts.data.locations.length === 0 && <option value="">暂无已建档区域</option>}
          {facts.data.locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
        </select>
      </label>}
    </section>
    {scope === 'full' && <CoverageSection facts={facts} />}
    {selected ? <section className="demo-card demo-stack" aria-label="问题详情">
      <div><button type="button" className="demo-button plain compact" onClick={() => setSelection(undefined)}><ArrowLeft size={15} /> 返回问题列表</button></div>
      <div className="demo-heading"><h2>{issueHeading(state, selected)}</h2><Badge tone={selected.status === 'verify' ? 'warning' : ''}>{stages[selected.status]}</Badge></div>
      <span className="demo-data-id">{selected.id}</span>
      <h3>判断依据</h3>
      <dl className="demo-data-list">
        {diagnosisEvidence(state, selected).map(({ label, value }, index) => <div key={`${label}:${index}`}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {!mobile && selected.evidenceRefs.length > 0 && <details className="demo-disclosure">
        <summary>证据引用</summary>
        <ul className="demo-row-list demo-plain-list">{selected.evidenceRefs.map(ref => <li className="demo-data-id" key={ref}>{ref}</li>)}</ul>
      </details>}
      <div className="demo-actions" aria-label="从其他诊断视角查看">
        {selected.scopes.filter(id => id !== scope).map(id => <button key={id} type="button" className="demo-button compact" onClick={() => {
          if (id === 'area') setLocationId(selected.locationIds[0]);
          setScope(id);
        }}>在{scopes[id]}中查看</button>)}
      </div>
      {mobile && selected.skuId && <div><button className="demo-button primary" type="button" onClick={() => onCount(selected.skuId!)}><ClipboardCheck size={15} /> 核对这款商品</button></div>}
      {facts.data.recommendations.filter(item => item.status === 'pending' && item.issueIds.includes(selected.id)).map(item =>
        <RowButton key={item.id} title={`查看${recommendationNames[item.type]}建议`} detail={mobile ? '查看数量及依据' : item.id} onClick={() => onRecommendation(item)} />)}
    </section> : <section className="demo-card demo-stack">
      <div className="demo-heading"><h2>{scope === 'full' ? '已识别的全店问题' : '经营问题'}</h2><Badge tone="neutral">{issues.length} 项</Badge></div>
      {scope === 'full' && (facts.coverage.total === null || facts.coverage.known < facts.coverage.total) && <p>当前依据已获得的库存和销量识别问题。全店库存金额与周转暂无法完整评估。</p>}
      {issues.length === 0 ? <Empty>该视角暂无可识别的经营问题。</Empty> : <ul className="demo-row-list">
        {issues.map(issue => <li key={issue.id}><RowButton title={issueHeading(state, issue)} detail={issue.id} right={<Badge tone={issue.status === 'verify' ? 'warning' : 'neutral'}>{stages[issue.status]}</Badge>}
          onClick={() => setSelection(issue.id)} /></li>)}
      </ul>}
    </section>}
  </div>;
}
