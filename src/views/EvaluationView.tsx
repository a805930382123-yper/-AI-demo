import { ChartNoAxesCombined } from 'lucide-react';
import type { Evaluation } from '../domain/types';
import type { StoreFacts } from './LedgerView';
import { Badge, Empty, Stat, formatQuantity } from './shared';

const metricNames: Record<string, string> = {
  sales_units: '累计销量',
  received_units: '累计收货',
  in_transit_units: '期末在途',
  ending_stock: '期末有效库存',
};
const evaluationStatuses: Record<Evaluation['status'], string> = {
  observing: '观察中', ready: '待复盘', evaluated: '已观测', insufficient: '数据不足', inconclusive: '暂无法判断',
};

export function EvaluationView({ facts }: { facts: StoreFacts }) {
  const groups = new Map<string, Evaluation[]>();
  for (const item of facts.data.evaluations) {
    const id = `${item.taskId ?? item.planId ?? ''}:${item.from}:${item.to}`;
    const group = groups.get(id) ?? [];
    group.push(item);
    groups.set(id, group);
  }
  return <section className="demo-card demo-stack" aria-label="经营复盘">
    <div className="demo-heading"><h2><ChartNoAxesCombined size={17} /> 经营复盘</h2></div>
    {groups.size === 0 ? <Empty>待观察期结束后查看实际经营结果。</Empty> : [...groups.entries()].reverse().map(([id, items]) =>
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
  </section>;
}
