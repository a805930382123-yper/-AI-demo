import { Activity } from 'lucide-react';
import { useState } from 'react';
import type { BusinessState } from '../domain/types';
import { selectOperatorEvents } from '../selectors/business';
import type { StoreFacts } from './LedgerView';
import { Badge, Empty, formatDate } from './shared';

const eventLabels: Record<string, string> = {
  inventory_session_started: '开始盘点', inventory_observations_saved: '保存盘点草稿', inventory_confirmed: '确认盘点',
  sale_recorded: '模拟销量入账', clock_advanced: '推进模拟时间', weather_set: '切换模拟天气',
  recommendation_accepted: '采纳建议', recommendation_declined: '拒绝建议', recommendation_deferred: '暂缓建议',
  purchase_paused: '暂停采购', purchase_budget_set: '更新采购预算', cart_quantity_set: '调整采购草稿', cart_confirmed: '确认采购草稿',
  cart_cancelled: '取消采购草稿', external_purchase_reported: '提交外采报备', external_purchase_confirmed: '确认外采',
  order_confirmed: '确认模拟下单', order_dispatched: '配送发出', order_received: '确认实收', receipt_recorded: '确认实收',
  order_shortage_reported: '确认缺货待补送', order_units_cancelled: '取消未收数量', order_rescheduled: '调整到货时间',
  task_started: '开始任务', task_completed: '登记任务结果', shelf_transfer_completed: '确认补架', scenario_armed: '安排模拟故事线',
  seasonal_reviewed: '生成节日复盘', scheduled_event_rejected: '模拟事件未执行',
  plan_drafted: '保存平台计划草稿', plan_published: '发布平台计划', plan_viewed: '门店查看平台计划', plan_accepted: '门店采纳平台计划',
  plan_declined: '门店拒绝平台计划', plan_deferred: '门店暂缓平台计划', plan_withdrawn: '撤回平台计划',
  trial_started: '开始试卖', trial_reviewed: '完成试卖复盘', authorization_set: '更新门店授权', demand_signal_recorded: '确认顾客需求',
  memory_confirmed: '确认长期记忆', memory_corrected: '更正长期记忆', memory_withdrawn: '撤回长期记忆',
};
const actorLabels = { owner: '店主', operator: '彩华', system: '模拟系统' };

export function EventTimeline({ state, facts, operator }: { state: BusinessState; facts: StoreFacts; operator: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const events = [...(operator ? selectOperatorEvents(state, facts.store.id) : state.events.filter(event => !event.storeId || event.storeId === facts.store.id))].reverse();
  const visible = showAll ? events : events.slice(0, 8);
  return <section className="demo-card demo-stack" aria-label="业务事件">
    <div className="demo-heading"><h2><Activity size={16} /> 业务事件</h2><Badge tone="neutral">{events.length} 条</Badge></div>
    {events.length === 0 ? <Empty>当前没有可查看的业务事件。</Empty> : <ul className="demo-row-list demo-plain-list">
      {visible.map(event => <li key={event.id}>
        <div className="demo-heading"><strong>{eventLabels[event.type] ?? event.type}</strong><small className="demo-muted">{formatDate(event.occurredAt)} · {actorLabels[event.actor]}</small></div>
        {event.entityRefs.length > 0 && <span className="demo-data-id">{event.entityRefs.join(' · ')}</span>}
      </li>)}
    </ul>}
    {events.length > 8 && <div><button type="button" className="demo-button compact" onClick={() => setShowAll(!showAll)}>{showAll ? '仅显示最近记录' : '查看全部记录'}</button></div>}
  </section>;
}
