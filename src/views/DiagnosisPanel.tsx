import { useState } from 'react';
import { selectDiagnosis } from '../domain/diagnosis';
import type { DiagnosisView, Issue, LocationId, SkuId, StoreLedger } from '../domain/types';
import type { selectStoreFacts } from '../selectors/storeFacts';

const labels: Record<DiagnosisView, string> = { focus: '重点诊断', area: '区域诊断', full: '全店诊断' };
const statuses: Record<Issue['status'], string> = {
  pending: '待核实', confirmed: '已确认', working: '处理中', 'follow-up': '待复核', resolved: '已解决', excluded: '已排除',
};

export const actionLabels = { replenish: '日常进货', pause: '暂停进货', clear: '促销活动', introduce: '新品试卖' };

function IssueCard({ issue, onVerify }: { issue: Issue; onVerify?: (skuId: SkuId) => void }) {
  return <details className="fact-row r2-issue" data-issue-id={issue.issueId}>
    <summary><strong>{issue.title}</strong><small>{statuses[issue.status]}</small></summary>
    <div className="fact-values">
      <p>{issue.detail}</p>
      <small>问题编号 {issue.issueId}</small>
      {issue.evidenceRefs.length > 0 && <small>关联证据 {new Set(issue.evidenceRefs).size} 条</small>}
      {onVerify && issue.skuId && issue.status === 'pending' &&
        <button className="button secondary small" onClick={() => onVerify(issue.skuId!)}>核验此商品</button>}
    </div>
  </details>;
}

export function DiagnosisPanel({ ledger, facts, onVerify }: {
  ledger: StoreLedger; facts: ReturnType<typeof selectStoreFacts>; onVerify?: (skuId: SkuId) => void;
}) {
  const [view, setView] = useState<DiagnosisView>('focus');
  const [area, setArea] = useState<LocationId | ''>('');
  const issues = selectDiagnosis(ledger, view, area || undefined);
  const salesKnown = facts.rows.filter(row => (row.status === 'active' || row.status === 'trial') && row.salesDays === 28).length;
  const coverage = facts.assortmentCount ? ((facts.effectiveCount ?? 0) * 100 / facts.assortmentCount).toFixed(1) : null;
  return <section aria-label="经营诊断">
    <div className="fact-overview"><h2>经营诊断</h2></div>
    <div className="r2-tabs" aria-label="诊断视角">
      {(Object.entries(labels) as [DiagnosisView, string][]).map(([key, label]) =>
        <button className="button secondary small" aria-pressed={view === key} key={key} onClick={() => setView(key)}>{label}</button>)}
    </div>
    {view === 'area' && <label className="r2-field">诊断区域<select aria-label="诊断区域" value={area} onChange={event => {
      setArea(ledger.locations.find(row => row.locationId === event.target.value)?.locationId ?? '');
    }}>
      <option value="">全部已记录区域</option>
      {ledger.locations.map(row => <option value={row.locationId} key={row.locationId}>{row.name}</option>)}
    </select></label>}
    {view === 'full' && <div className="fact-empty" aria-label="全店诊断数据边界">
      <strong>诊断可用数据</strong>
      <p>{facts.assortmentCount === null ? `有效总库存已核实 ${facts.effectiveCount} 款 / 总数待确认` :
        `有效总库存 ${facts.effectiveCount}/${facts.assortmentCount} 款${coverage === null ? '' : '（' + coverage + '%）'}`}</p>
      <p>{facts.assortmentCount === null ? `近 28 天销售已覆盖 ${salesKnown} 款 / 总数待确认` :
        `近 28 天销售完整覆盖 ${salesKnown}/${facts.assortmentCount} 款${salesKnown === facts.assortmentCount ? '（100%）' : ''}`}</p>
      {facts.effectiveCount !== facts.assortmentCount && <p>当前可分析已核实部分。其余商品的总库存、全店金额和周转待核实。</p>}
    </div>}
    {!issues.length && <p className="fact-empty">{view === 'area' && !ledger.locations.length ? '暂无已核实区域。' : '这个视角暂无待处理问题。'}</p>}
    {issues.map(issue => <IssueCard key={issue.issueId} issue={issue} onVerify={onVerify} />)}
  </section>;
}

const actionIssueTypes: Record<keyof typeof actionLabels, string[]> = {
  replenish: ['stock-shortage', 'stock-anomaly', 'shelf-gap', 'verify-stock'],
  pause: ['slow-stock'],
  clear: ['expiring-batch', 'expired-batch', 'slow-stock'],
  introduce: [],
};

export function ActionEntry({ ledger, onVerify }: { ledger: StoreLedger; onVerify: (skuId: SkuId) => void }) {
  const [action, setAction] = useState<keyof typeof actionLabels>('replenish');
  const issues = selectDiagnosis(ledger, 'focus').filter(row => actionIssueTypes[action].includes(row.type));
  return <section aria-label="经营动作">
    <div className="fact-overview"><h2>经营动作</h2></div>
    <div className="r2-tabs">{(Object.entries(actionLabels) as [keyof typeof actionLabels, string][]).map(([key, label]) =>
      <button className="button secondary small" type="button" aria-pressed={action === key} key={key} onClick={() => setAction(key)}>{label}</button>)}</div>
    <div className="fact-overview"><h3>{actionLabels[action]}</h3></div>
    <p className="fact-empty">可先查看已发现的经营问题，建议计算将在下一轮接入。</p>
    {issues.map(issue => <IssueCard key={issue.issueId} issue={issue} onVerify={onVerify} />)}
  </section>;
}
