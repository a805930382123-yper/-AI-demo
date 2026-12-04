import { ChartNoAxesCombined } from 'lucide-react';
import { selectTrialAssessment, type TrialAssessment } from '../domain/trial';
import type { BusinessState, Evaluation, StoreId } from '../domain/types';
import { operatorEvidenceRefs } from '../selectors/business';
import { selectDecisionMetrics } from '../selectors/management';
import type { StoreFacts } from './LedgerView';
import { Badge, Empty, Stat, formatCents, formatDate, formatQuantity } from './shared';

const metricNames: Record<string, string> = {
  sales_units: '累计销量',
  received_units: '累计收货',
  in_transit_units: '期末在途',
  ending_stock: '期末有效库存',
};
const evaluationStatuses: Record<Evaluation['status'], string> = {
  observing: '观察中', ready: '待复盘', evaluated: '已观测', insufficient: '数据不足', inconclusive: '暂无法判断',
};
const changeLabels: Record<string, string> = {
  weather_set: '模拟天气调整', purchase_budget_set: '采购预算调整', operating_constraints_set: '经营约束调整',
  purchase_paused: '常规采购暂停', memory_confirmed: '长期记忆生效', memory_corrected: '长期记忆更正', memory_withdrawn: '长期记忆撤回',
};
const percentage = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });

export function TrialAssessmentCard({ state, assessment, showPurchase = true, operatorStoreId }: {
  state: BusinessState; assessment: TrialAssessment; showPurchase?: boolean; operatorStoreId?: StoreId;
}) {
  const product = state.products[assessment.skuId];
  const quantity = (value: number | null) => formatQuantity(value, product.retailUnit);
  const rate = assessment.sellThroughPercent === null ? '—' : `${Number(assessment.sellThroughPercent.toFixed(1))}%`;
  const meetsTarget = assessment.status === 'evaluated' && assessment.sellThroughPercent !== null && assessment.targetPercent !== null
    ? assessment.sellThroughPercent >= assessment.targetPercent : null;
  const evidenceRefs = operatorStoreId ? operatorEvidenceRefs(state, operatorStoreId, assessment.evidenceRefs) : assessment.evidenceRefs;
  return <section className="demo-card demo-stack" aria-label="试卖复盘详情">
    <div className="demo-heading"><h3>{product.name} · 试卖复盘</h3><Badge tone="neutral">{evaluationStatuses[assessment.status]}</Badge></div>
    <span className="demo-data-id">{assessment.taskId}</span>
    <div className="demo-stat-grid">
      {showPurchase && <Stat label="实际收货" value={quantity(assessment.receivedUnits)} />}
      <Stat label="实际销量" value={quantity(assessment.soldUnits)} />
      <Stat label="剩余库存" value={quantity(assessment.remainingUnits)} />
      <Stat label="售罄率" value={rate} />
      <Stat label="销售收入" value={formatCents(assessment.revenueCents)} />
      {showPurchase && <><Stat label="已售毛利" value={formatCents(assessment.grossProfitCents)} />
        <Stat label="剩余库存成本" value={assessment.remainingCostCents === null ? '—' : formatCents(assessment.remainingCostCents)} /></>}
    </div>
    {assessment.targetPercent !== null && <p>试卖目标 {assessment.targetPercent}%{meetsTarget !== null && ` · ${meetsTarget ? '本次观察达到目标' : '本次观察仍低于目标'}`}</p>}
    {evidenceRefs.length > 0 && <details className="demo-disclosure">
      <summary>复盘依据</summary>
      <ul className="demo-row-list demo-plain-list">{evidenceRefs.map(ref => <li className="demo-data-id" key={ref}>{ref}</li>)}</ul>
    </details>}
  </section>;
}

export function EvaluationView({ facts, state, showPurchase = true, operator = false }: { facts: StoreFacts; state: BusinessState; showPurchase?: boolean; operator?: boolean }) {
  const groups = new Map<string, Evaluation[]>();
  const decisions = selectDecisionMetrics(state, facts.store.id, operator);
  for (const item of facts.data.evaluations.filter(row => !row.metric.startsWith('trial_'))) {
    const id = `${item.taskId ?? item.planId ?? ''}:${item.from}:${item.to}`;
    const group = groups.get(id) ?? [];
    group.push(item);
    groups.set(id, group);
  }
  const trials = facts.data.tasks.flatMap(task => {
    if (task.type !== 'trial' || !task.startedAt) return [];
    const assessment = selectTrialAssessment(state, facts.store.id, task.id);
    return assessment ? [assessment] : [];
  });
  return <section className="demo-card demo-stack" aria-label="经营复盘">
    <div className="demo-heading"><h2><ChartNoAxesCombined size={17} /> 经营复盘</h2></div>
    {decisions && <section className="demo-stack" aria-label="建议及执行统计">
      <h3>建议及执行</h3>
      <div className="demo-stat-grid">
        <Stat label="建议采纳" value={decisions.adopted} /><Stat label="确认改量" value={decisions.edited ?? '—'} />
        <Stat label="执行完成" value={`${decisions.completed}/${decisions.tasks}`} />
        <Stat label="任务执行率" value={decisions.executionRate === null ? '—' : percentage.format(decisions.executionRate)} />
      </div>
      <details className="demo-disclosure">
        <summary>经营规则变更 · {decisions.ruleEvents.length} 次</summary>
        {decisions.ruleEvents.length === 0 ? <Empty>当前暂无经营规则变更。</Empty> : <ul className="demo-row-list demo-plain-list">
          {decisions.ruleEvents.slice(0, 12).map(item => <li key={item.id}>{changeLabels[item.type] ?? item.type} · {formatDate(item.occurredAt)}
            {item.entityRefs.length > 0 && <span className="demo-data-id"> · {item.entityRefs.join('、')}</span>}</li>)}
        </ul>}
      </details>
    </section>}
    {groups.size === 0 && trials.length === 0 && <Empty>待观察期结束后查看实际经营结果。</Empty>}
    {[...groups.entries()].reverse().map(([id, items]) =>
      <section key={id} className="demo-stack">
        <div className="demo-heading"><h3>观察期 {items[0].from} 至 {items[0].to}</h3><Badge tone="neutral">{evaluationStatuses[items[0].status]}</Badge></div>
        <div className="demo-stat-grid">{items.map(item => <Stat key={item.id} label={metricNames[item.metric] ?? item.metric} value={formatQuantity(item.actual)} />)}</div>
        <details className="demo-disclosure">
          <summary>复盘依据</summary>
          <ul className="demo-row-list demo-plain-list">
            {[...new Set(items.flatMap(item => item.evidenceRefs))].map(ref => <li key={ref} className="demo-data-id">{ref}</li>)}
          </ul>
        </details>
      </section>)}
    {trials.map(assessment => <TrialAssessmentCard key={assessment.taskId} state={state} assessment={assessment} showPurchase={showPurchase} operatorStoreId={operator ? facts.store.id : undefined} />)}
  </section>;
}
