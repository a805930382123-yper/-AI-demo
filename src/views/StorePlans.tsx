import { useState } from 'react';
import { ArrowLeft, Megaphone } from 'lucide-react';
import { selectStorePlans } from '../domain/platform';
import { businessDate } from '../domain/time';
import type { BusinessState, PlanResponse } from '../domain/types';
import type { DecisionTarget } from './DecisionView';
import type { Run } from './InventoryView';
import type { StoreFacts } from './LedgerView';
import { Alert, Badge, Empty, RowButton, formatCents, newCommandId } from './shared';

type StorePlan = ReturnType<typeof selectStorePlans>[number];
const statusLabels: Record<PlanResponse['status'], string> = {
  unseen: '待查看', seen: '待响应', accepted: '已采纳', active: '试卖中', complete: '已完成',
  declined: '已拒绝', deferred: '已暂缓', cancelled: '已取消',
};

function StorePlanDetail({ state, facts, plan, run, onBack, onOpen }: {
  state: BusinessState; facts: StoreFacts; plan: StorePlan; run: Run; onBack: () => void; onOpen: (target: DecisionTarget) => void;
}) {
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [confirmAccept, setConfirmAccept] = useState(false);
  const resource = state.resources.find(item => item.id === plan.resourceId);
  const provisionalPacks = resource?.firstTrialPacks;
  const quote = plan.terms?.boxPriceCents ?? resource?.costPerPackCents;
  const target = plan.terms?.targetPercent ?? resource?.salesTargetPercent;
  const response = plan.response;
  const canRespond = response.status === 'seen' || response.status === 'deferred';
  const cart = facts.data.carts.find(item => item.id === response.cartId);
  const order = facts.data.orders.find(item => cart && item.cartId === cart.id);
  const task = facts.data.tasks.find(item => item.id === response.taskId);
  const line = order?.lines.find(item => item.skuId === task?.skuId);
  const today = businessDate(state.clock.now);
  const readyToStart = !!line && line.receivedUnits > 0 && line.receivedUnits === line.units - line.cancelledUnits && today >= plan.startsOn && today <= plan.endsOn;

  const reply = (choice: 'accept' | 'decline' | 'defer') => {
    const result = run({ type: 'respond_plan', id: newCommandId('plan-response'), storeId: facts.store.id, planId: plan.id, revision: plan.revision,
      choice, reason: reason.trim() || undefined,
    });
    setNotice(result.ok ? { text: choice === 'accept' ? '采纳已记录，可继续确认试卖采购。' : choice === 'decline' ? '已记录拒绝。' : '已记录暂缓。' } :
      { text: result.error, error: true });
    if (result.ok) setConfirmAccept(false);
  };
  return <div className="demo-stack">
    <div><button type="button" className="demo-button plain compact" onClick={onBack}><ArrowLeft size={16} /> 返回活动列表</button></div>
    <section className="demo-card demo-stack" aria-label="门店活动详情">
      <div className="demo-heading"><div><h2>{plan.name}</h2><span className="demo-data-id">{plan.id} · V{plan.revision}</span></div>
        <Badge tone="neutral">{statusLabels[response.status]}</Badge>
      </div>
      <div className="demo-actions"><Badge tone="warning"><Megaphone size={13} /> 彩华商业推广</Badge>{resource?.p2 && <Badge tone="warning">P2 扩展</Badge>}</div>
      <dl className="demo-data-list">
        <div><dt>计划周期</dt><dd>{plan.startsOn} 至 {plan.endsOn}</dd></div>
        {resource && <div><dt>活动商品</dt><dd>{(plan.terms?.skuId ? [plan.terms.skuId] : resource.skuIds).map(id => state.products[id].name).join('、')}</dd></div>}
        {quote !== undefined && <div><dt>采购价格</dt><dd>{formatCents(quote)} / 箱</dd></div>}
        {plan.terms?.promoPriceCents !== undefined && <div><dt>促销活动价</dt><dd>{formatCents(plan.terms.promoPriceCents)}</dd></div>}
        {plan.terms?.requiredBudgetCents !== undefined && <div><dt>活动预算要求</dt><dd>{formatCents(plan.terms.requiredBudgetCents)}</dd></div>}
        {plan.terms?.requiredSpaceUnits !== undefined && <div><dt>活动空间要求</dt><dd>{plan.terms.requiredSpaceUnits} 件</dd></div>}
        {provisionalPacks !== undefined && <div><dt>首次试卖参考</dt><dd>{provisionalPacks} 箱</dd></div>}
        {target !== undefined && <div><dt>售罄目标</dt><dd>{target}%</dd></div>}
        {plan.terms?.participationNotes && <div><dt>补充参与条件</dt><dd>{plan.terms.participationNotes}</dd></div>}
        {plan.terms?.feedbackMetric && <div><dt>复盘反馈指标</dt><dd>{plan.terms.feedbackMetric}</dd></div>}
        {response.reason && <div><dt>店主反馈</dt><dd>{response.reason}</dd></div>}
      </dl>
      {notice && <Alert error={notice.error}>{notice.text}</Alert>}
      {cart && <div className="demo-actions">
        <button type="button" className="demo-button compact" onClick={() => onOpen({ tab: 'carts' })}>查看试卖采购草稿</button>
        {order && <button type="button" className="demo-button compact" onClick={() => onOpen({ tab: 'orders', orderId: order.id })}>查看试卖订单</button>}
      </div>}
      {task && <div><button type="button" className="demo-button compact" onClick={() => onOpen({ tab: 'tasks', taskId: task.id })}>查看试卖任务</button></div>}
      {response.status === 'accepted' && task && <>
        {!readyToStart && <p>计划开始后，完成试卖商品实收即可登记开始。</p>}
        <div><button type="button" className="demo-button primary" disabled={!readyToStart} onClick={() => {
          const result = run({ type: 'start_trial', id: newCommandId('trial-start'), storeId: facts.store.id, taskId: task.id });
          setNotice(result.ok ? { text: '已开始试卖，观察期内将记录实际模拟销量。' } : { text: result.error, error: true });
        }}>开始试卖</button></div>
      </>}
      {(response.status === 'active' || response.status === 'complete') && <div><button type="button" className="demo-button compact" onClick={() => onOpen({ tab: 'review' })}>查看试卖复盘</button></div>}
    </section>
    {canRespond && <section className="demo-card demo-stack">
      <h2>店主决定</h2>
      {confirmAccept ? <>
        <p>采纳后按本店匹配的数量建立试卖采购草稿和任务。</p>
        <div className="demo-actions">
          <button type="button" className="demo-button primary" onClick={() => reply('accept')}>确认采纳试卖</button>
          <button type="button" className="demo-button compact" onClick={() => setConfirmAccept(false)}>返回活动详情</button>
        </div>
      </> : <>
        <div><button type="button" className="demo-button primary" onClick={() => setConfirmAccept(true)}>采纳试卖</button></div>
        <details className="demo-disclosure">
          <summary>暂缓或拒绝活动</summary>
          <div className="demo-stack">
            <label className="demo-field">活动反馈原因（可选）
              <textarea className="demo-textarea" value={reason} onChange={event => setReason(event.currentTarget.value)} />
            </label>
            <div className="demo-actions">
              <button type="button" className="demo-button compact" onClick={() => reply('defer')}>确认暂缓活动</button>
              <button type="button" className="demo-button danger compact" onClick={() => reply('decline')}>确认拒绝活动</button>
            </div>
          </div>
        </details>
      </>}
    </section>}
  </div>;
}

export function StorePlans({ state, facts, run, onOpen }: {
  state: BusinessState; facts: StoreFacts; run: Run; onOpen: (target: DecisionTarget) => void;
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const [error, setError] = useState('');
  const plans = selectStorePlans(state, facts.store.id);
  const selected = plans.find(plan => plan.id === selectedId);
  if (selected) return <StorePlanDetail key={selected.id} state={state} facts={facts} plan={selected} run={run} onOpen={onOpen} onBack={() => setSelectedId(undefined)} />;

  return <section className="demo-card demo-stack">
    <div className="demo-heading"><h2><Megaphone size={17} /> 彩华活动</h2><Badge tone="neutral">{plans.length} 项</Badge></div>
    {error && <Alert error>{error}</Alert>}
    {plans.length === 0 ? <Empty>暂无发给本店的彩华活动。</Empty> : <ul className="demo-row-list">
      {(plans.slice().reverse()).map(plan => <li key={`${plan.id}:${plan.revision}`}><RowButton title={plan.name} detail={`彩华商业推广 · V${plan.revision}`}
        right={<Badge tone={plan.response.status === 'unseen' ? 'warning' : 'neutral'}>{statusLabels[plan.response.status]}</Badge>} onClick={() => {
          if (plan.response.status === 'unseen') {
            const result = run({ type: 'view_plan', id: newCommandId('plan-view'), storeId: facts.store.id, planId: plan.id, revision: plan.revision });
            if (!result.ok) { setError(result.error); return; }
          }
          setError('');
          setSelectedId(plan.id);
        }} /></li>)}
    </ul>}
  </section>;
}
