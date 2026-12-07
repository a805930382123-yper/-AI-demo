import { useState } from 'react';
import type { BusinessState } from '../domain/businessState';
import { trialEvaluation } from '../domain/learning';
import { matchResource } from '../domain/platform';
import { peerBenchmark } from '../domain/trialContext';
import type { AuthorizationScope, Memory, SkuId, StoreLedger, Task } from '../domain/types';
import { platformStorePlans } from '../selectors/operations';
import { formatSimulationTime } from '../selectors/storeFacts';
import type { ExecuteCommand } from './InventoryWorkbench';
import { money, operationsId } from './OperationsWorkbench';
import { StoreDisclosure } from './StoreDisclosure';
import type { ExecuteBatch } from './StoreQuickStock';
import './store-learning.css';

const permissions: Record<AuthorizationScope, string> = { operations: '运营活动与复盘', ledger: '经营货盘与诊断', purchase: '采购与收货', onboarding: '门店建档状态' };
const memoryState = { candidate: '待明确确认', active: '已生效', corrected: '历史版本', withdrawn: '已撤回', expired: '已失效' };

export function StoreCampaigns({ state, ledger, execute, executeBatch, onPurchase }: {
  state: BusinessState; ledger: StoreLedger; execute: ExecuteCommand; executeBatch: ExecuteBatch; onPurchase: () => void;
}) {
  const plans = platformStorePlans(state, ledger);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  return <section aria-label="门店活动">
    <div className="fact-overview"><h2>门店活动</h2></div>
    {!plans.length && <p className="fact-empty">暂无本店可查看的彩华计划。</p>}
    {plans.map(({ plan, response, open }) => {
      const resource = state.resources.find(row => row.resourceId === plan.resourceId)!;
      const key = `${plan.planId}/${plan.revision}`;
      const respond = (action: 'view' | 'accept' | 'decline') => execute({ type: 'respond-platform-plan', planId: plan.planId, revision: plan.revision,
        storeId: ledger.store.storeId, action, reason: action === 'decline' ? reasons[key] : undefined, commandId: operationsId() });
      return <article className="r4-panel" key={key} data-store-plan={key}>
        <h3>{resource.name}</h3><p>彩华商业推广 · {resource.trialDays ?? 7} 天</p>
        <small>{plan.start} 至 {plan.end}</small>
        {!open && <p>{plan.status === 'withdrawn' ? '活动已撤回' : '活动已停止报名'}</p>}
        {response.status === 'unseen' && open && <button className="button primary small" onClick={() => respond('view')}>查看计划</button>}
        {response.status !== 'unseen' && <p>{resource.conditions}{resource.packPriceCents ? ` · ${money(resource.packPriceCents)}/箱` : ''}</p>}
        {response.status === 'viewed' && open && <>
          <label className="r2-field">拒绝原因（选填）<input maxLength={400} value={reasons[key] ?? ''} onChange={event => setReasons({ ...reasons, [key]: event.target.value })} /></label>
          <div className="r2-tabs"><button className="button primary small" onClick={() => respond('accept')}>采纳此计划</button>
            <button className="button secondary small" onClick={() => respond('decline')}>拒绝此计划</button></div>
        </>}
        {response.status === 'accepted' && <><p>已采纳</p>{resource.initialPacks && <button className="button secondary small" onClick={onPurchase}>查看进货清单</button>}</>}
        {response.status === 'declined' && <p>已拒绝{response.reason && ` · ${response.reason}`}</p>}
      </article>;
    })}
    <TrialReviews ledger={ledger} state={state} execute={execute} executeBatch={executeBatch} />
  </section>;
}

export function TrialReviews({ state, ledger, execute, executeBatch, tasks = ledger.tasks.filter(row => row.type === 'trial') }: {
  state: BusinessState; ledger: StoreLedger; execute?: ExecuteCommand; executeBatch?: ExecuteBatch; tasks?: Task[];
}) {
  const { storeId } = ledger.store;
  return <section aria-label="试卖复盘">
    <h3 className="store-section-title">试卖复盘</h3>
    {!tasks.length && <p className="fact-empty">暂无试卖任务。</p>}
    {tasks.map(task => {
      const evaluation = trialEvaluation(ledger, task, state.clock.now);
      const trial = evaluation.trial;
      const status = { observing: '观察中', ready: '待复盘', evaluated: '已复盘', insufficient: '数据不足' }[evaluation.status];
      const targetMet = evaluation.expected !== undefined && trial?.sellThrough != null && trial.sellThrough >= evaluation.expected;
      const line = ledger.orders.find(order => order.orderId === task.payload.orderId)?.lines.find(row => row.skuId === task.payload.skuId);
      const packs = line && trial ? trial.received / line.packSize : 0;
      const memory = [...ledger.memories].reverse().find(row => row.sourceRefs.includes(evaluation.evaluationId));
      return <StoreDisclosure className="r4-panel" key={task.taskId} data-evaluation-status={evaluation.status} data-task-id={task.taskId}
        defaultOpen={!!execute && evaluation.status === 'ready'}
        title={<><strong>{state.products.find(row => row.skuId === task.payload.skuId)?.name}试卖</strong><span className="store-tag">{status}</span></>}>
        {!execute && <p>任务 {task.taskId} · {task.status}</p>}
        <p>{formatSimulationTime(evaluation.observationWindow.startsAt)} 至 {formatSimulationTime(evaluation.observationWindow.endsAt)}</p>
        {trial && <dl className="r5-metrics">
          {Object.entries({ 实收: trial.received, 已售: trial.sold, 余货: trial.remaining, 售罄率: `${Math.round((trial.sellThrough ?? 0) * 100)}%`,
            销售收入: money(trial.revenueCents), 已售毛利: money(trial.grossProfitCents), 余货成本: money(trial.remainingCostCents) }).map(([name, value]) =>
            <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
        </dl>}
        {evaluation.expected !== undefined && trial?.sellThrough != null &&
          <p>目标 {evaluation.expected * 100}% · {targetMet ? '达成' : '未达成'}</p>}
        <p>{evaluation.metricDefinition}</p>
        {!execute && <small>{evaluation.evidenceRefs.join(' · ')}</small>}
        {execute && evaluation.status === 'ready' && <button className="button primary small" onClick={() => execute({ type: 'review-trial',
          storeId, taskId: task.taskId, commandId: operationsId() })}>确认试卖复盘</button>}
        {executeBatch && evaluation.status === 'evaluated' && targetMet && Number.isInteger(packs) && packs > 0 && !memory &&
          <aside className="trial-memory-suggestion" aria-label="AI 习惯建议">
            <strong>AI 习惯建议</strong>
            <p>本次试卖 {packs} 箱达标，今后新品首次试卖是否限制最多 {packs} 箱？</p>
            <button type="button" className="button primary small" onClick={() => executeBatch([
              { type: 'propose-trial-memory', storeId, evaluationId: evaluation.evaluationId, maxPacks: packs, commandId: operationsId() },
              updated => {
                const proposed = updated.stores.find(row => row.store.storeId === storeId)!.memories.at(-1)!;
                return { type: 'change-trial-memory', storeId, memoryId: proposed.memoryId, version: proposed.version,
                  action: 'confirm', commandId: operationsId() };
              },
            ])}>记住这个习惯</button>
          </aside>}
        {execute && memory?.status === 'active' && <p className="trial-memory-suggestion" role="status">
          已记住，首次试卖最多 {memory.value} 箱。可在「我的 → 经营习惯」调整。
        </p>}
      </StoreDisclosure>;
    })}
  </section>;
}

export function StorePreferences({ state, ledger, execute }: { state: BusinessState; ledger: StoreLedger; execute?: ExecuteCommand }) {
  const { storeId } = ledger.store;
  const [max, setMax] = useState('1');
  const [basis, setBasis] = useState('');
  const [demandSku, setDemandSku] = useState<SkuId>('SKU-009');
  const [capacity, setCapacity] = useState('30');
  const [budget, setBudget] = useState('150');
  const [regularBudget, setRegularBudget] = useState(ledger.store.constraints.purchaseBudgetCents === null ? '' :
    String(ledger.store.constraints.purchaseBudgetCents / 100));
  const [edit, setEdit] = useState<{ memoryId: string; value: string }>();
  const trialProducts = state.products.filter(product => state.resources.some(resource => resource.initialPacks && resource.skuIds.includes(product.skuId)));
  const change = (memory: Memory, action: 'confirm' | 'correct' | 'withdraw', maxPacks?: number) => execute?.({ type: 'change-trial-memory', storeId,
    memoryId: memory.memoryId, version: memory.version, action, maxPacks, commandId: operationsId() });
  return <section aria-label="门店记忆与授权">
    <h3 className="store-section-title">首次试卖约束</h3>
    {!ledger.memories.length && <p className="fact-empty">暂无门店记忆。</p>}
    {[...ledger.memories].reverse().map(row => <StoreDisclosure className="r4-panel" key={`${row.memoryId}/${row.version}`} data-memory-status={row.status} data-memory-id={row.memoryId}
      defaultOpen={!!execute && row.status === 'active'}
      title={<><strong>首次试卖最多 {row.value} 箱{!execute && ` · v${row.version}`}</strong><span className="store-tag">{memoryState[row.status]}</span></>}>
      {!execute && <p>{row.memoryId} · {row.scope}</p>}
      {row.confirmedAt !== undefined && <p>确认时间 {formatSimulationTime(row.confirmedAt)}</p>}
      {!execute && <small>{row.sourceRefs.join(' · ')}</small>}
      {execute && <div className="r2-tabs">
        {row.status === 'candidate' && <button className="button primary small" onClick={() => change(row, 'confirm')}>确认长期约束</button>}
        {row.status === 'active' && <button className="button secondary small" onClick={() => setEdit({ memoryId: row.memoryId, value: String(row.value) })}>纠正箱数</button>}
        {['active', 'candidate'].includes(row.status) && <button className="button subtle small" onClick={() => change(row, 'withdraw')}>撤回记忆</button>}
      </div>}
      {execute && row.status === 'active' && edit?.memoryId === row.memoryId && <>
        <label className="r2-field">纠正后的箱数<input type="number" min="0" max="9999" step="1" value={edit.value} onChange={event => setEdit({ ...edit, value: event.target.value })} /></label>
        <button className="button primary small" disabled={!edit.value || !Number.isSafeInteger(Number(edit.value)) || Number(edit.value) < 0 || Number(edit.value) > 9999} onClick={() => {
          if (change(row, 'correct', Number(edit.value))) setEdit(undefined);
        }}>确认纠正</button>
      </>}
    </StoreDisclosure>)}
    {execute && <div className="r4-panel">
      <label className="r2-field">新品首次试卖上限（箱）<input type="number" min="0" step="1" value={max} onChange={event => setMax(event.target.value)} /></label>
      <label className="r2-field">关联复盘（选填）<select value={basis} onChange={event => setBasis(event.target.value)}>
        <option value="">店主直接提出</option>{ledger.evaluations.map(row => {
          const task = ledger.tasks.find(task => task.taskId === row.taskId);
          const product = state.products.find(product => product.skuId === task?.payload.skuId);
          return <option key={row.evaluationId} value={row.evaluationId}>{product?.name ?? '试卖'} · {formatSimulationTime(row.observationWindow.endsAt)}</option>;
        })}
      </select></label>
      <button className="button secondary small" disabled={!max || !Number.isSafeInteger(Number(max)) || Number(max) < 0} onClick={() =>
        execute({ type: 'propose-trial-memory', storeId, maxPacks: Number(max), evaluationId: basis || undefined, commandId: operationsId() })}>新增候选记忆</button>
    </div>}
    <h3 className="store-section-title">商品需求与试卖空间</h3>
    {ledger.demandSignals.filter(row => row.skuId).map(row => <p key={row.signalId} data-signal-id={row.signalId}>{state.products.find(product => product.skuId === row.skuId)?.name} · 已确认需求{!execute && ` · ${row.signalId}`}</p>)}
    {execute && <div className="r4-panel">
      <label className="r2-field">顾客需求商品<select value={demandSku} onChange={event => setDemandSku(trialProducts.find(row => row.skuId === event.target.value)!.skuId)}>
        {trialProducts.map(row => <option key={row.skuId} value={row.skuId}>{row.name}</option>)}
      </select></label>
      <label className="r2-field">独立预留空间（瓶）<input type="number" min="0" step="1" value={capacity} onChange={event => setCapacity(event.target.value)} /></label>
      <label className="r2-field">单次试卖预算（元）<input type="number" min="0" step="0.01" value={budget} onChange={event => setBudget(event.target.value)} /></label>
      <button className="button primary small" disabled={!capacity || !budget} onClick={() => execute({ type: 'record-trial-demand', storeId, skuId: demandSku,
        capacity: Number(capacity), budgetCents: Math.round(Number(budget) * 100), commandId: operationsId() })}>确认顾客需求和约束</button>
    </div>}
    {execute && <div className="r4-panel">
      <label className="r2-field">日常采购预算（元）<input inputMode="decimal" value={regularBudget} placeholder="待确认"
        onChange={event => { if (/^\d{0,6}(\.\d{0,2})?$/.test(event.target.value)) setRegularBudget(event.target.value); }} /></label>
      <button className="button secondary small" onClick={() => execute({ type: 'set-forecast-settings', storeId, weather: ledger.weather,
        purchaseBudgetCents: regularBudget === '' ? null : Math.round(Number(regularBudget) * 100), commandId: operationsId() })}>保存日常采购预算</button>
    </div>}
    <h3 className="store-section-title">彩华模拟授权</h3>
    {Object.entries(permissions).map(([id, name]) => {
      const scope = id as AuthorizationScope;
      const checked = ledger.store.authorization.includes(scope);
      return <label className="r2-check" key={id}><input type="checkbox" checked={checked} disabled={!execute} onChange={event => execute?.({
        type: 'set-authorization', storeId, scopes: event.target.checked ? [...ledger.store.authorization, scope] : ledger.store.authorization.filter(value => value !== scope),
        commandId: operationsId(),
      })} />{name}</label>;
    })}
  </section>;
}

export function HubTrace({ state, ledger, module }: { state: BusinessState; ledger: StoreLedger; module: 'overview' | 'decisions' | 'memory' | 'evaluation' }) {
  const storeId = ledger.store.storeId;
  const plans = state.plans.filter(plan => plan.matches.some(match => match.storeId === storeId));
  const events = state.events.filter(event => event.type === 'clock-advanced' || ('storeId' in event && event.storeId === storeId) ||
    (event.type === 'platform-recorded' && event.storeId === undefined && plans.some(plan => plan.planId === event.payload.planId && plan.revision === event.payload.revision)));
  const modules = { overview: '运行总览', decisions: '决策与任务追溯', memory: '记忆中枢', evaluation: '效果评估' };
  const decisions = ledger.recommendations.filter(row => row.decision);
  const accepted = decisions.filter(row => row.status === 'accepted' || row.status === 'task-created');
  const modified = accepted.filter(row => row.decision?.selectedPacks !== undefined && row.decision.selectedPacks !== row.decision.originalPacks);
  const completed = ledger.tasks.filter(row => row.status === 'completed').length;
  const openIssues = ledger.issues.filter(row => row.status !== 'resolved' && row.status !== 'excluded').length;
  return <section aria-label={modules[module]}>
    <div className="fact-overview"><h2>{modules[module]}</h2><p>{storeId} · 货盘版本 {ledger.ledgerVersion} · {ledger.store.dataSources.join('、') || '暂无数据源'}</p></div>
    {module === 'overview' && <>
    <dl className="r5-metrics"><div><dt>待处理问题</dt><dd>{openIssues}</dd></div>
      <div><dt>待确认建议</dt><dd>{ledger.recommendations.filter(row => row.status === 'pending').length}</dd></div>
      <div><dt>已完成任务</dt><dd>{completed}/{ledger.tasks.length}</dd></div></dl>
    <details className="r4-panel"><summary>门店档案和约束</summary>
      <p>{ledger.store.name} · {ledger.store.format} · {ledger.store.region} · {ledger.store.areaM2} ㎡</p>
      <p>日常采购预算 {ledger.store.constraints.purchaseBudgetCents === null ? '待核验' : money(ledger.store.constraints.purchaseBudgetCents)} ·
        试卖单次预算 {ledger.store.constraints.trialBudgetCents === null ? '待核验' : money(ledger.store.constraints.trialBudgetCents)}</p>
      {ledger.inventory.map(row => <p key={row.skuId}>{row.skuId} · {row.total.quality} · {row.total.source} · {row.total.quantity ?? '未知'} · {row.total.eventId}</p>)}
    </details>
    <details className="r4-panel"><summary>经营问题池 · {ledger.issues.length}</summary>
      {ledger.issues.map(issue => <div className="r4-simple" key={issue.issueId}><strong>{issue.title} · {issue.status}</strong>
        <p>{issue.detail}</p><small>{[issue.issueId, ...issue.evidenceRefs].join(' · ')}</small></div>)}
    </details>
    </>}
    {module === 'decisions' && <>
    <details className="r4-panel"><summary>建议计算与版本 · {ledger.recommendations.length}</summary>
      {[...ledger.recommendations].reverse().map(row => <details className="r4-panel" key={row.recommendationId} data-trace-recommendation={row.recommendationId}>
        <summary>{row.title} · v{row.revision} · {row.status}</summary>
        <p>{row.payload.planId ? '彩华商业推广' : 'AI 自主经营建议'} · {row.ruleVersion} · 档案 v{row.dataVersion} · {row.confidence}</p>
        {row.rationale.map(text => <p key={text}>{text}</p>)}
        {row.purchase && <p>需求 {row.purchase.demandUnits} · 可售 {row.purchase.saleableUnits} · 在途 {row.purchase.incomingUnits} ·
          预留 {row.purchase.reservedUnits} · 净缺口 {row.purchase.netUnits} · 箱规 {row.purchase.packSize} · 最终 {row.purchase.recommendedPacks} 箱 · {money(row.purchase.amountCents)}</p>}
        {row.purchase?.blockers.length ? <p>{row.purchase.blockers.join('、')}</p> : null}
        {row.decision && <p>店主决策 {formatSimulationTime(row.decision.at)} {row.decision.reason} {row.decision.selectedPacks !== undefined && `选择 ${row.decision.selectedPacks} 箱`}</p>}
        {row.memoryRefs.length > 0 && <p>实际记忆引用 {row.memoryRefs.join('、')}</p>}
        <small>{[row.recommendationId, row.supersedes, ...row.linkedIssueIds, ...row.evidenceRefs].filter(Boolean).join(' · ')}</small>
      </details>)}
    </details>
    <details className="r4-panel"><summary>资源适配与计划版本</summary>
      {state.resources.filter(row => row.initialPacks || row.expansion === 'P2').map(resource => {
        const match = matchResource(state, resource).find(row => row.storeId === storeId);
        return <div className="r4-simple" key={resource.resourceId}><strong>{resource.name} · {resource.resourceId}</strong>
          <p>{match?.reason}</p><small>{match?.evidenceRefs.join(' · ')}</small></div>;
      })}
      {plans.map(plan => <p key={`${plan.planId}/${plan.revision}`}>{plan.planId} · v{plan.revision} · {plan.status} · {plan.responses.find(row => row.storeId === storeId)?.status ?? '未触达'}</p>)}
    </details>
    <details className="r4-panel"><summary>任务轨迹 · {ledger.tasks.length}</summary>
      {ledger.tasks.map(task => <div className="r4-simple" key={task.taskId}><strong>{task.type} · {task.taskId} · {task.status}</strong>
        {task.payload.orderId && <p>关联订单 {task.payload.orderId}</p>}<small>{[...task.linkedRecommendationIds, ...task.dependencies, ...task.resultRefs].join(' · ')}</small></div>)}
    </details>
    </>}
    {(module === 'overview' || module === 'decisions') &&
    <details className="r4-panel"><summary>业务事件时间线 · {events.length}</summary>
      {[...events].reverse().map(event => <div className="r4-simple" key={event.eventId}>
        <strong>{formatSimulationTime(event.occurredAt)} · {'type' in event.payload ? event.payload.type : event.type}</strong>
        <small>{[event.eventId, ...event.entityRefs].join(' · ')}</small>
      </div>)}
    </details>}
    {module === 'memory' && <>
      <div className="r4-panel"><h3>短期经营上下文</h3><p>{formatSimulationTime(state.clock.now)} · {openIssues} 项待处理问题 · 天气 {({ normal: '常态', hot: '炎热', rain: '降雨' })[ledger.weather]}</p></div>
      <details className="r4-panel"><summary>群体参照样本</summary>{state.products.filter(product => state.resources.some(resource => resource.initialPacks && resource.skuIds.includes(product.skuId))).map(product => {
        const sample = peerBenchmark(state, product.skuId, ledger.store.format);
        return <p key={product.skuId}>{product.name} · {sample.operated.length}/{sample.total} 家经营 · 周销中位数 {sample.median ?? '—'}</p>;
      })}</details>
      <StorePreferences state={state} ledger={ledger} />
    </>}
    {module === 'evaluation' && <>
      <dl className="r5-metrics"><div><dt>建议已采纳或成任务</dt><dd>{accepted.length}/{decisions.length}</dd></div>
        <div><dt>采纳后修改采购量</dt><dd>{modified.length}</dd></div><div><dt>任务完成率</dt><dd>{ledger.tasks.length ? `${Math.round(completed * 100 / ledger.tasks.length)}%` : '—'}</dd></div></dl>
      <p className="fact-empty">统计依据为本店模拟业务记录。试卖数值是观察结果。</p>
      <details className="r4-panel"><summary>生效约束的版本变化</summary>{ledger.memories.filter(row => row.confirmedAt !== undefined).map(row =>
        <p key={`${row.memoryId}/${row.version}`}>{row.memoryId} · v{row.version} · {memoryState[row.status]}</p>)}</details>
      <TrialReviews state={state} ledger={ledger} />
    </>}
  </section>;
}
