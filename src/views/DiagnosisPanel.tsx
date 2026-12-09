import { useState } from 'react';
import { selectDiagnosis } from '../domain/diagnosis';
import type { DiagnosisView, Issue, LocationId, SkuId, StoreLedger } from '../domain/types';
import type { selectStoreFacts } from '../selectors/storeFacts';
import { StoreDisclosure } from './StoreDisclosure';

const labels: Record<DiagnosisView, string> = { focus: '重点诊断', area: '区域诊断', full: '全店诊断' };
const statuses: Record<Issue['status'], string> = {
  pending: '待核实', confirmed: '已确认', working: '处理中', 'follow-up': '待复核', resolved: '已解决', excluded: '已排除',
};

function IssueCard({ issue, onVerify, owner, showInternal }: {
  issue: Issue; onVerify?: (skuId: SkuId) => void; owner?: boolean; showInternal: boolean;
}) {
  const title = <><strong>{issue.title}</strong><small>{statuses[issue.status]}</small></>;
  const content = <>
    <div className="fact-values">
      <p>{showInternal ? issue.detail : issue.detail.replace('ERP 账面', '系统记录').replace('POS 数据', '销售记录')}</p>
      {showInternal && <small>问题编号 {issue.issueId}</small>}
      {showInternal && issue.evidenceRefs.length > 0 && <small>关联证据 {new Set(issue.evidenceRefs).size} 条</small>}
      {onVerify && issue.skuId && issue.status === 'pending' &&
        <button className="button secondary small" onClick={() => onVerify(issue.skuId!)}>去核对库存</button>}
    </div>
  </>;
  return !showInternal ? <StoreDisclosure className={owner ? 'fact-row r2-issue stock-item' : 'fact-row r2-issue'}
    data-issue-id={issue.issueId} title={title} defaultOpen={owner}>{content}</StoreDisclosure> :
    <details className="fact-row r2-issue" data-issue-id={issue.issueId}><summary>{title}</summary>{content}</details>;
}

export function DiagnosisPanel({ ledger, facts, onVerify, initialArea, embeddedView, onAreaChange, onAreaCount, showInternal = !embeddedView }: {
  ledger: StoreLedger; facts: ReturnType<typeof selectStoreFacts>; onVerify?: (skuId: SkuId) => void;
  initialArea?: LocationId | ''; embeddedView?: DiagnosisView; onAreaChange?: (locationId: LocationId | '') => void;
  onAreaCount?: (locationId: LocationId) => void; showInternal?: boolean;
}) {
  const [view, setView] = useState<DiagnosisView>(initialArea === undefined ? 'focus' : 'area');
  const [area, setArea] = useState<LocationId | ''>(initialArea ?? '');
  const activeView = embeddedView ?? view;
  const issues = selectDiagnosis(ledger, activeView, area || undefined);
  const salesKnown = facts.rows.filter(row => (row.status === 'active' || row.status === 'trial') && row.salesDays === 28).length;
  const coverage = facts.assortmentCount ? ((facts.effectiveCount ?? 0) * 100 / facts.assortmentCount).toFixed(1) : null;
  return <section aria-label={embeddedView ? '货盘检查结果' : '经营诊断'}>
    {!embeddedView && <><div className="fact-overview"><h2>经营诊断</h2></div>
    <div className="r2-tabs" aria-label="诊断视角">
      {(Object.entries(labels) as [DiagnosisView, string][]).map(([key, label]) =>
        <button className="button secondary small" aria-pressed={view === key} key={key} onClick={() => setView(key)}>{label}</button>)}
    </div></>}
    {activeView === 'area' && <div className="stock-region"><label className="r2-field">{embeddedView ? '选择区域' : '诊断区域'}<select aria-label="诊断区域" value={area} onChange={event => {
      const locationId = ledger.locations.find(row => row.locationId === event.target.value)?.locationId ?? '';
      setArea(locationId);
      onAreaChange?.(locationId);
    }}>
      <option value="">全部已记录区域</option>
      {ledger.locations.map(row => <option value={row.locationId} key={row.locationId}>{row.name}</option>)}
    </select></label>{area && onAreaCount && <button className="button secondary small" onClick={() => onAreaCount(area)}>盘点这个区域</button>}</div>}
    {activeView === 'full' && <div className="fact-empty" aria-label="全店诊断数据边界">
      <strong>诊断可用数据</strong>
      <p>{facts.assortmentCount === null ? `有效总库存已核实 ${facts.effectiveCount} 款 / 总数待确认` :
        `有效总库存 ${facts.effectiveCount}/${facts.assortmentCount} 款${coverage === null ? '' : '（' + coverage + '%）'}`}</p>
      <p>{facts.assortmentCount === null ? `近 28 天销售已覆盖 ${salesKnown} 款 / 总数待确认` :
        `近 28 天销售完整覆盖 ${salesKnown}/${facts.assortmentCount} 款${salesKnown === facts.assortmentCount ? '（100%）' : ''}`}</p>
      {facts.effectiveCount !== facts.assortmentCount && <p>当前可分析已核实部分。其余商品的总库存、全店金额和周转待核实。</p>}
    </div>}
    {!issues.length && <p className="fact-empty">{activeView === 'area' && !ledger.locations.length ? '暂无已核实区域。' : '这里没有待处理的异常。'}</p>}
    {issues.map(issue => <IssueCard key={issue.issueId} issue={issue} onVerify={onVerify} owner={Boolean(embeddedView)} showInternal={showInternal} />)}
  </section>;
}
