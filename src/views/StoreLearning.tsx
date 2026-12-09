import { useState } from 'react';
import { Calculator, ChevronRight, ClipboardList, Database, ScanSearch, Shapes } from 'lucide-react';
import { Quantity } from '../Quantity';
import type { BusinessState } from '../domain/businessState';
import type { BusinessEvent, PlatformCommand } from '../domain/events';
import { promotionEvaluation, trialEvaluation } from '../domain/learning';
import { matchResource } from '../domain/platform';
import { peerBenchmark } from '../domain/trialContext';
import type { AuthorizationScope, DataQuality, FactSource, Issue, Memory, PlatformMatch, PlatformPlan, Recommendation, SalesRecord, SkuId, Store, StoreLedger, Task } from '../domain/types';
import { platformStorePlans } from '../selectors/operations';
import { formatSimulationTime } from '../selectors/storeFacts';
import { ForecastTimeline } from './DecisionBoard';
import { HubEvidence } from './HubEvidence';
import type { ExecuteCommand } from './InventoryWorkbench';
import { money, operationsId } from './OperationsWorkbench';
import StoreDialog, { type RequestStoreConfirmation } from './StoreDialog';
import { StoreDisclosure } from './StoreDisclosure';
import type { ExecuteBatch } from './StoreQuickStock';
import './store-learning.css';
import './hub-trace.css';

const permissions: Record<AuthorizationScope, string> = { operations: '运营活动与复盘', ledger: '经营货盘与诊断', purchase: '采购与收货', onboarding: '门店建档状态' };
const memoryState = { candidate: '待明确确认', active: '已生效', corrected: '历史版本', withdrawn: '已撤回', expired: '已失效' };

export function StoreCampaigns({ state, ledger, execute, onPurchase, plans, requestConfirmation, onStage }: {
  state: BusinessState; ledger: StoreLedger; execute: ExecuteCommand; onPurchase: () => void;
  plans: ReturnType<typeof platformStorePlans>;
  requestConfirmation: RequestStoreConfirmation; onStage: (stage: 'pending' | 'ongoing' | 'done') => void;
}) {
  const [feedback, setFeedback] = useState<{ planId: string; revision: number }>();
  const [reasonTag, setReasonTag] = useState('');
  const [reasonNote, setReasonNote] = useState('');
  const respond = (target: { planId: string; revision: number }, action: Extract<PlatformCommand, { type: 'respond-platform-plan' }>['action'], reason?: string) =>
    execute({ type: 'respond-platform-plan', planId: target.planId, revision: target.revision, storeId: ledger.store.storeId, action, reason, commandId: operationsId() });
  const reason = [reasonTag, reasonNote.trim()].filter(Boolean).join(' · ');
  const closeFeedback = () => { setFeedback(undefined); setReasonTag(''); setReasonNote(''); };
  if (!plans.length && !feedback) return null;
  return <section aria-label="门店活动">
    {plans.length > 0 && <div className="fact-overview"><h2>门店活动</h2></div>}
    {plans.map(({ plan, response, open, canReconsider }) => {
      const resource = state.resources.find(row => row.resourceId === plan.resourceId)!;
      const key = `${plan.planId}/${plan.revision}`;
      return <article className="r4-panel" key={key} data-store-plan={key} data-plan-response={response.status}>
        <h3>{resource.name}</h3><p>彩华商业推广 · {resource.trialDays ?? 7} 天</p>
        <small>{plan.start} 至 {plan.end}</small>
        {!open && <p>{plan.status === 'withdrawn' ? '活动已撤回' : '活动已停止报名'}</p>}
        {response.status === 'unseen' && open && <button className="button primary small" onClick={() => respond(plan, 'view')}>查看计划</button>}
        {response.status !== 'unseen' && <p>{resource.conditions}{resource.packPriceCents ? ` · ${money(resource.packPriceCents)}/箱` : ''}</p>}
        {response.status === 'viewed' && open && <>
          <div className="r2-tabs"><button className="button primary small" onClick={() => { if (respond(plan, 'accept')) onStage(resource.initialPacks ? 'ongoing' : 'pending'); }}>
            {resource.initialPacks ? '采纳试卖' : '采纳活动'}</button>
            <button className="button secondary small" onClick={() => requestConfirmation({
              title: '确认拒绝活动', detail: `确定不参加「${resource.name}」吗？`, confirmLabel: '确认拒绝',
              onConfirm: () => {
                if (!respond(plan, 'decline')) return false;
                setFeedback(plan);
                onStage('done');
                return true;
              },
            })}>拒绝活动</button></div>
        </>}
        {response.status === 'accepted' && <><p>已采纳</p>{resource.initialPacks && <button className="button secondary small" onClick={onPurchase}>查看采购清单</button>}</>}
        {response.status === 'declined' && <><p>已拒绝{response.reason && ` · ${response.reason}`}</p>
          {canReconsider && <button className="button secondary small" onClick={() => { if (respond(plan, 'reconsider')) onStage('pending'); }}>重新考虑</button>}
        </>}
      </article>;
    })}
    {feedback && <StoreDialog label="补充拒绝原因" onClose={closeFeedback}>
      <div className="yue-drawer-body yue-confirmation">
        <div className="capsules activity-reason-tags" aria-label="常用拒绝原因">
          {['本周暂不引入新品', '预算不足', '货架空间不足'].map(tag => <button key={tag} type="button" aria-pressed={reasonTag === tag}
            onClick={() => setReasonTag(reasonTag === tag ? '' : tag)}>{tag}</button>)}
        </div>
        <label className="r2-field">补充说明（选填）<textarea value={reasonNote} maxLength={380} placeholder="例如：在等上一批新品卖完"
          onChange={event => setReasonNote(event.target.value)} /></label>
        <div className="r2-tabs">
          <button type="button" className="button secondary" onClick={closeFeedback}>跳过</button>
          <button type="button" className="button primary" disabled={!reason} onClick={() => {
            if (respond(feedback, 'note-decline-reason', reason)) closeFeedback();
          }}>提交反馈</button>
        </div>
      </div>
    </StoreDialog>}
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
        {!execute && <p>任务 <code>{task.taskId}</code> · {taskStatus[task.status]}</p>}
        <p>{formatSimulationTime(evaluation.observationWindow.startsAt)} 至 {formatSimulationTime(evaluation.observationWindow.endsAt)}</p>
        {trial && <dl className="r5-metrics">
          {Object.entries({ 实收: trial.received, 已售: trial.sold, 余货: trial.remaining, 售罄率: `${Math.round((trial.sellThrough ?? 0) * 100)}%`,
            销售收入: money(trial.revenueCents), 已售毛利: money(trial.grossProfitCents), 余货成本: money(trial.remainingCostCents) }).map(([name, value]) =>
            <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
        </dl>}
        {evaluation.expected !== undefined && trial?.sellThrough != null &&
          <p>目标 {evaluation.expected * 100}% · {targetMet ? '达成' : '未达成'}</p>}
        <p>{evaluation.metricDefinition}</p>
        {!execute && <>
          <p>复盘 <code>{evaluation.evaluationId}</code>{evaluation.planId && <> · 计划 <code>{evaluation.planId}</code></>}</p>
          <HubEvidence refs={evaluation.evidenceRefs} sales={new Map(ledger.sales.map(sale => [sale.eventId, sale]))} />
        </>}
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

export function PromotionReviews({ state, ledger, execute, tasks }: {
  state: BusinessState; ledger: StoreLedger; execute?: ExecuteCommand; tasks: Task[];
}) {
  if (!tasks.length) return null;
  const sales = execute ? undefined : new Map(ledger.sales.map(sale => [sale.eventId, sale]));
  const signed = (value: number) => value > 0 ? '+' + value : String(value);
  const percent = (value: number | null) => value === null ? '—' : `${(value * 100).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}%`;
  return <section aria-label="促销复盘">
    <h3 className="store-section-title">促销复盘</h3>
    {tasks.map(task => {
      const evaluation = promotionEvaluation(ledger, task, state.clock.now);
      const data = evaluation.promotion;
      const product = state.products.find(row => row.skuId === task.payload.skuId);
      const unit = product?.retailUnit ?? '件';
      const status = { observing: '观察中', ready: '待确认', evaluated: '已复盘', insufficient: '数据不足' }[evaluation.status];
      const metrics = data && {
        对照期销量: `${data.baselineUnits} ${unit}`, 活动期售出: `${data.sold} ${unit}`,
        销量变化: `${signed(data.unitChange)} ${unit}`, 销量增长率: percent(data.growthRate),
        开始库存: `${data.startingUnits} ${unit}`, 余货: `${data.endingUnits} ${unit}`,
        库存变化: `${signed(data.inventoryChange)} ${unit}`, 库存减少比例: percent(data.inventoryDecreaseRate),
        销售额: money(data.revenueCents), 已售成本: money(data.costCents), 毛利: money(data.grossProfitCents),
        新增采购: money(data.addedPurchaseCents),
      };
      return <StoreDisclosure key={task.taskId} className="r4-panel promotion-review" data-promotion-review={task.taskId}
        data-evaluation-status={evaluation.status} data-task-id={task.taskId}
        data-task-status={task.status} data-fulfillment-task-type="promotion" defaultOpen={Boolean(execute)}
        title={<><strong>{product?.name ?? '门店商品'}促销</strong><span className="store-tag">{status}</span></>}>
        {typeof task.payload.startedAt === 'number' && <p>观察期 {formatSimulationTime(evaluation.observationWindow.startsAt)} 至 {formatSimulationTime(evaluation.observationWindow.endsAt)}</p>}
        {metrics && <dl className="r5-metrics">{Object.entries(metrics).map(([name, value]) =>
          <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
        {data && (data.receivedUnits !== 0 || data.stockAdjustmentUnits !== 0) &&
          <p>观察期实收 {data.receivedUnits} {unit}，其余库存调整 {signed(data.stockAdjustmentUnits)} {unit}。</p>}
        {evaluation.status === 'observing' && <p>完成 7 天观察并结束促销后可确认复盘。</p>}
        {evaluation.status === 'insufficient' && <p>确认复盘需要完整观察期、促销销售和有效的库存记录。</p>}
        {execute && evaluation.status === 'ready' && <button type="button" className="button primary small" onClick={() =>
          execute({ type: 'review-promotion', storeId: task.storeId, taskId: task.taskId, commandId: operationsId() })}>确认促销复盘</button>}
        {sales && <>
          <p>{evaluation.metricDefinition}</p>
          <p>复盘 <code>{evaluation.evaluationId}</code> · 任务 <code>{task.taskId}</code>{evaluation.planId && <> · 计划 <code>{evaluation.planId}</code></>}</p>
          <HubEvidence refs={evaluation.evidenceRefs} sales={sales} />
        </>}
      </StoreDisclosure>;
    })}
  </section>;
}

const habitLabels = { purchase: '平时进货预算', coverage: '一般备几天的货', limit: '新品第一次进多少', trial: '新品试卖预算' } as const;
type Habit = keyof typeof habitLabels;

export function StorePreferences({ state, ledger, execute, executeBatch }: {
  state: BusinessState; ledger: StoreLedger; execute: ExecuteCommand; executeBatch: ExecuteBatch;
}) {
  const { storeId, constraints } = ledger.store;
  const memory = ledger.memories.find(row => row.status === 'active' && row.scope === 'first_trial' && row.key === 'max_packs' &&
    (row.expiresAt === undefined || row.expiresAt > state.clock.now));
  const [active, setActive] = useState<Habit>();
  const [drafts, setDrafts] = useState<Partial<Record<Habit, string>>>({});
  const [limitEnabled, setLimitEnabled] = useState(Boolean(memory));
  const [demandSku, setDemandSku] = useState<SkuId | ''>('');
  const [capacity, setCapacity] = useState('');
  const [budget, setBudget] = useState('');
  const demandSignals = ledger.demandSignals.filter(row => row.skuId && row.confirmed);
  const trialProducts = state.products.filter(product => state.resources.some(resource => resource.initialPacks && resource.skuIds.includes(product.skuId)) &&
    !demandSignals.some(signal => signal.skuId === product.skuId));
  const startValues = { purchase: constraints.purchaseBudgetCents == null ? '' : String(constraints.purchaseBudgetCents / 100),
    coverage: String(constraints.coverageDays ?? 3), limit: String(memory?.value ?? 1),
    trial: constraints.trialBudgetCents == null ? '' : String(constraints.trialBudgetCents / 100) };
  const habitValues = { purchase: constraints.purchaseBudgetCents == null ? '未设置' : money(constraints.purchaseBudgetCents) + '/次',
    coverage: String(constraints.coverageDays ?? 3) + ' 天', limit: memory ? '最多 ' + String(memory.value) + ' 箱' : '未开启',
    trial: constraints.trialBudgetCents == null ? '未设置' : money(constraints.trialBudgetCents) + '/次' };
  const draft = active ? drafts[active] ?? startValues[active] : '';
  const changeDraft = (value: string) => { if (active) setDrafts({ ...drafts, [active]: value }); };
  const withdraw = () => !memory || execute({ type: 'change-trial-memory', storeId, memoryId: memory.memoryId,
    version: memory.version, action: 'withdraw', commandId: operationsId() });
  const save = () => {
    const result = active === 'limit' ? !limitEnabled ? withdraw() :
      memory ? Number(draft) === memory.value || execute({
        type: 'change-trial-memory', storeId, memoryId: memory.memoryId, version: memory.version,
        action: 'correct', maxPacks: Number(draft), commandId: operationsId(),
      }) : executeBatch([
        { type: 'propose-trial-memory', storeId, maxPacks: Number(draft), commandId: operationsId() },
        updated => {
          const candidate = updated.stores.find(row => row.store.storeId === storeId)!.memories.at(-1)!;
          return { type: 'change-trial-memory', storeId, memoryId: candidate.memoryId, version: candidate.version, action: 'confirm', commandId: operationsId() };
        },
      ]) : execute({
        type: 'set-forecast-settings', storeId, weather: ledger.weather,
        purchaseBudgetCents: active === 'purchase' ? draft === '' ? null : Math.round(Number(draft) * 100) : constraints.purchaseBudgetCents,
        coverageDays: active === 'coverage' ? Number(draft) : undefined,
        trialBudgetCents: active === 'trial' ? draft === '' ? null : Math.round(Number(draft) * 100) : undefined,
        commandId: operationsId(),
      });
    if (result && active) {
      setDrafts({ ...drafts, [active]: undefined });
      setActive(undefined);
    }
  };
  const valid = active === 'limit' || (active === 'coverage' ? /^\d+$/.test(draft) && Number(draft) >= 1 && Number(draft) <= 30 :
    /^\d{0,6}(?:\.\d{1,2})?$/.test(draft));
  const validDemand = demandSku && /^\d+$/.test(capacity) && Number.isSafeInteger(Number(capacity)) &&
    /^\d{1,6}(?:\.\d{1,2})?$/.test(budget);
  return <section className="store-preferences" aria-label="经营习惯">
    <article className="r4-panel habit-card">
      <h2>我的经营习惯</h2>
      {(Object.entries(habitLabels) as [Habit, string][]).map(([key, label]) =>
        <button type="button" className="habit-row" key={key} onClick={() => setActive(key)}>
          <span>{label}</span><strong>{habitValues[key]}</strong><ChevronRight size={16} aria-hidden="true" />
        </button>)}
      {memory && <div className="habit-summary" data-memory-id={memory.memoryId} data-memory-status={memory.status}>
        <p>AI 已了解你的习惯：新品先少量试卖（最多 {memory.value} 箱），卖得好再加订。</p>
        <div className="r2-tabs">
          <button type="button" className="button secondary small" onClick={() => setActive('limit')}>修改</button>
          <button type="button" className="button subtle small" onClick={() => { if (withdraw()) { setLimitEnabled(false); setDrafts({ ...drafts, limit: undefined }); } }}>不再使用</button>
        </div>
      </div>}
    </article>
    <StoreDisclosure className="r4-panel habit-card" title={<h2>想试卖什么新品</h2>}>
      {demandSignals.map(signal => <p key={signal.signalId} data-signal-id={signal.signalId}>
        {state.products.find(product => product.skuId === signal.skuId)?.name} · 已记下
      </p>)}
      {trialProducts.length > 0 && <>
        <label className="r2-field">想试卖的商品<select value={demandSku} onChange={event => setDemandSku(trialProducts.find(row => row.skuId === event.target.value)?.skuId ?? '')}>
          <option value="">请选择商品</option>{trialProducts.map(row => <option key={row.skuId} value={row.skuId}>{row.name}</option>)}
        </select></label>
        <label className="r2-field">留出货架位（瓶）<input type="number" min="0" step="1" placeholder="例如 30 瓶" value={capacity} onChange={event => setCapacity(event.target.value)} /></label>
        <label className="r2-field">单次试卖预算（元）<input type="number" min="0" step="0.01" placeholder="例如 150 元" value={budget} onChange={event => setBudget(event.target.value)} /></label>
        <button type="button" className="button primary small" disabled={!validDemand} onClick={() => {
          if (demandSku && execute({ type: 'record-trial-demand', storeId, skuId: demandSku, capacity: Number(capacity),
            budgetCents: Math.round(Number(budget) * 100), commandId: operationsId() })) {
            setDemandSku(''); setCapacity(''); setBudget('');
          }
        }}>记下来，有合适货源提醒我</button>
      </>}
    </StoreDisclosure>
    <article className="r4-panel habit-card">
      <h2>分享给彩华的数据</h2>
      <p>关闭后，彩华无法查看对应数据。</p>
      {(Object.entries(permissions) as [AuthorizationScope, string][]).map(([scope, label]) => {
        const checked = ledger.store.authorization.includes(scope);
        return <label className="habit-row habit-switch" key={scope}><span>{label}</span>
          <input type="checkbox" role="switch" checked={checked} onChange={event => execute({
            type: 'set-authorization', storeId, scopes: event.target.checked ? [...ledger.store.authorization, scope] : ledger.store.authorization.filter(value => value !== scope),
            commandId: operationsId(),
          })} />
        </label>;
      })}
    </article>
    {active && <StoreDialog label={habitLabels[active]} onClose={() => setActive(undefined)}>
      <div className="yue-drawer-body habit-edit">
        {active === 'limit' ? <>
          <label className="habit-row habit-switch"><span>限制首次试卖箱数</span>
            <input type="checkbox" role="switch" checked={limitEnabled} onChange={event => setLimitEnabled(event.target.checked)} />
          </label>
          {limitEnabled && <Quantity item={{ name: '首次试卖上限', unit: '箱' }} label="首次试卖上限（箱）" qty={Number(draft)} minimum={0} maximum={9999}
            update={value => changeDraft(String(value))} />}
        </> : <label className="r2-field">{active === 'coverage' ? '备货天数（天）' : '每次预算（元）'}
          <input inputMode={active === 'coverage' ? 'numeric' : 'decimal'} placeholder={active === 'coverage' ? '例如 3 天' : active === 'trial' ? '例如 150 元' : '例如 800 元'}
            value={draft} onChange={event => changeDraft(event.target.value)} />
        </label>}
        <button type="button" className="button primary" onClick={save} disabled={!valid}>保存</button>
      </div>
    </StoreDialog>}
  </section>;
}


const modules = { overview: '运行总览', decisions: '决策与任务追溯', memory: '记忆中枢', evaluation: '效果评估' };
const qualityLabel: Record<DataQuality, string> = { effective: '已核验', estimated: '估算', pending: '待核验', stale: '已过期', unknown: '未知' };
const sourceLabel: Record<FactSource, string> = { erp: '系统账面', inventory: '盘点实录', receipt: '收货实录', purchase: '采购记录',
  pos: '销售记录', 'shelf-transfer': '补架记录', owner: '店主报备', missing: '暂无来源' };
const dataSourceLabel: Record<Store['dataSources'][number], string> = { POS: 'POS 销售记录', ERP: 'ERP 库存记录', purchase: '历史采购记录' };
const issueStatus: Record<Issue['status'], string> = { pending: '待核实', confirmed: '已确认', working: '处理中',
  'follow-up': '待复核', resolved: '已解决', excluded: '已排除' };
const recommendationStatus: Record<Recommendation['status'], string> = { pending: '待确认', accepted: '已采纳',
  'task-created': '已转任务', declined: '已拒绝', deferred: '已暂缓', expired: '已失效', superseded: '已被新版替代' };
const confidence: Record<Recommendation['confidence'], string> = { verified: '有事实依据', estimated: '估算参考', pending: '待核验' };
const taskStatus: Record<Task['status'], string> = { pending: '待执行', working: '进行中', completed: '已完成', waiting: '等待前置条件',
  failed: '执行失败', cancelled: '已取消' };
const taskType: Record<string, string> = { purchase: '采购确认', verification: '库存核验', 'shelf-transfer': '从后仓补架',
  'pause-review': '暂停进货复核', trial: '新品试卖', promotion: '彩华推广活动', expiry: '临期核对', quarantine: '过期商品隔离' };
const planStatus: Record<PlatformPlan['status'], string> = { draft: '待发布', published: '已发布', running: '执行中',
  ended: '已结束', withdrawn: '已撤回', expired: '已过期' };
const responseStatus: Record<PlatformPlan['responses'][number]['status'], string> = {
  unseen: '待查看', viewed: '已查看', accepted: '已采纳', declined: '已拒绝',
};
const matchStatus: Record<PlatformMatch['status'], string> = { eligible: '适配', pending: '待补充', excluded: '不适配' };
const memoryScopes: Record<Memory['scope'], string> = { first_trial: '首次试卖', normal_replenishment: '日常补货', store: '门店通用' };

export function HubTrace({ state, ledger, module }: { state: BusinessState; ledger: StoreLedger; module: keyof typeof modules }) {
  const [node, setNode] = useState<'input' | 'issues' | 'suggestions' | 'memory' | 'execution'>('suggestions');
  const { store, issues, recommendations, tasks, memories } = ledger;
  const { storeId } = store;
  const sales = new Map(ledger.sales.map(sale => [sale.eventId, sale]));
  const plans = state.plans.filter(plan => plan.matches.some(match => match.storeId === storeId));
  const events = state.events.filter(event => event.type === 'clock-advanced' || ('storeId' in event && event.storeId === storeId) ||
    (event.type === 'platform-recorded' && event.storeId === undefined && plans.some(plan => plan.planId === event.payload.planId && plan.revision === event.payload.revision)));
  const decisions = recommendations.filter(row => row.decision);
  const accepted = decisions.filter(row => row.status === 'accepted' || row.status === 'task-created');
  const modified = accepted.filter(row => row.decision?.selectedPacks !== undefined && row.decision.selectedPacks !== row.decision.originalPacks);
  const completed = tasks.filter(row => row.status === 'completed').length;
  const openIssues = issues.filter(row => row.status !== 'resolved' && row.status !== 'excluded').length;
  const pending = recommendations.filter(row => row.status === 'pending').length;
  const flow = [
    { key: 'input', label: '数据输入', detail: `${ledger.inventory.length} 款库存记录`, icon: Database },
    { key: 'issues', label: '问题识别', detail: `${openIssues} 项待处理`, icon: ScanSearch },
    { key: 'suggestions', label: '建议计算与版本', detail: `${recommendations.length} 条版本记录`, icon: Calculator },
    { key: 'memory', label: '记忆引用', detail: `${recommendations.filter(row => row.memoryRefs.length).length} 条建议有引用`, icon: Shapes },
    { key: 'execution', label: '执行与事件', detail: `${tasks.length} 项任务 · ${events.length} 个事件`, icon: ClipboardList },
  ] as const;

  return <section className="hub-trace" aria-label={modules[module]}>
    <header className="hub-title"><h2>{modules[module]}</h2>
      <p>{store.name} <code>{storeId}</code><span>货盘版本 {ledger.ledgerVersion}</span></p></header>

    {module === 'overview' && <dl className="r5-metrics hub-kpis">
      <div><dt>待处理问题</dt><dd>{openIssues}</dd></div>
      <div><dt>待确认建议</dt><dd>{pending}</dd></div>
      <div><dt>已完成任务</dt><dd>{completed}/{tasks.length}</dd></div>
    </dl>}
    {module === 'decisions' && <div className="hub-flow" role="group" aria-label="决策追溯链路">
      {flow.map(({ key, label, detail, icon: Icon }, index) => <div className="hub-node" key={key}>
        <button type="button" aria-pressed={node === key} aria-controls="hub-trace-node" onClick={() => setNode(key)}>
          <Icon size={17} aria-hidden="true" /><strong>{label}</strong><small>{detail}</small>
        </button>{index < flow.length - 1 && <ChevronRight size={14} aria-hidden="true" />}
      </div>)}
    </div>}

    <div className="hub-trace-body" id={module === 'decisions' ? 'hub-trace-node' : undefined}>
      {(module === 'overview' || module === 'decisions' && node === 'input') && <section className="hub-panel">
        <h3>门店档案和约束</h3>
        <dl className="hub-facts">
          <div><dt>门店</dt><dd>{store.format} · {store.region} · {store.areaM2} ㎡</dd></div>
          <div><dt>接入数据</dt><dd>{store.dataSources.map(source => dataSourceLabel[source]).join('、') || '暂无数据源'}</dd></div>
          <div><dt>日常采购预算</dt><dd>{store.constraints.purchaseBudgetCents === null ? '待核验' : money(store.constraints.purchaseBudgetCents)}</dd></div>
          <div><dt>试卖单次预算</dt><dd>{store.constraints.trialBudgetCents === null ? '待核验' : money(store.constraints.trialBudgetCents)}</dd></div>
        </dl>
        {ledger.inventory.length ? <div className="hub-table-scroll"><table aria-label="库存事实">
          <thead><tr><th>商品</th><th>总库存</th><th>状态</th><th>来源</th><th>观察时间与版本</th><th>证据编号</th></tr></thead>
          <tbody>{ledger.inventory.map(({ skuId, total }) => {
            const product = state.products.find(row => row.skuId === skuId)!;
            return <tr key={skuId}><td>{product.name}<small><code>{skuId}</code></small></td>
              <td>{total.quantity === null ? '未知' : `${total.quantity} ${product.retailUnit}`}</td>
              <td><span className={`hub-state ${total.quality === 'effective' ? 'is-success' : 'is-warning'}`}>{qualityLabel[total.quality]}</span></td>
              <td>{sourceLabel[total.source]}</td><td>{total.observedAt === null ? '—' : formatSimulationTime(total.observedAt)}<small>货盘版本 {total.ledgerVersion}</small></td>
              <td><code>{total.eventId}</code></td></tr>;
          })}</tbody>
        </table></div> : <p className="hub-empty">暂无库存事实。</p>}
      </section>}

      {(module === 'overview' || module === 'decisions' && node === 'issues') && <section className="hub-panel">
        <h3>经营问题池</h3>
        {issues.length ? <div className="hub-table-scroll"><table aria-label="经营问题池">
          <thead><tr><th>问题</th><th>状态</th><th>识别依据</th><th>最近更新</th></tr></thead>
          <tbody>{issues.map(issue => <tr key={issue.issueId} data-issue-id={issue.issueId}>
            <td>{issue.title}<small><code>{issue.issueId}</code></small></td>
            <td><span className={`hub-state ${issue.status === 'resolved' ? 'is-success' : issue.status === 'pending' ? 'is-warning' : ''}`}>{issueStatus[issue.status]}</span></td>
            <td>{issue.detail}<HubEvidence refs={issue.evidenceRefs} sales={sales} /></td>
            <td>{formatSimulationTime(issue.updatedAt)}</td>
          </tr>)}</tbody>
        </table></div> : <p className="hub-empty">暂无经营问题。</p>}
      </section>}

      {module === 'decisions' && node === 'suggestions' && <section className="hub-panel">
        <h3>建议计算与版本</h3>
        {!recommendations.length && <p className="hub-empty">暂无建议记录。</p>}
        <div className="hub-recommendations">{[...recommendations].reverse().map(row => {
          const { purchase, decision } = row;
          return <StoreDisclosure className="hub-recommendation" key={row.recommendationId} data-trace-recommendation={row.recommendationId}
            title={<><strong>{row.title}</strong><small>第 {row.revision} 版</small>
              <span className={`hub-state ${row.status === 'accepted' || row.status === 'task-created' ? 'is-success' : row.status === 'pending' ? 'is-warning' : ''}`}>
                {recommendationStatus[row.status]}</span></>}>
            <div className="hub-recommendation-body">
              <dl className="hub-facts">
                <div><dt>来源</dt><dd>{row.payload.planId ? '彩华商业推广' : 'AI 自主经营建议'}</dd></div>
                <div><dt>数据可信度</dt><dd><span className={`hub-state ${row.confidence === 'verified' ? 'is-success' : 'is-warning'}`}>{confidence[row.confidence]}</span></dd></div>
                <div><dt>规则版本</dt><dd><code>{row.ruleVersion}</code></dd></div>
                <div><dt>档案版本</dt><dd>{row.dataVersion}</dd></div>
              </dl>
              {row.rationale.map(reason => <p key={reason}>{reason.replace('P2 扩展', '扩展场景')}</p>)}
              {purchase && <>
                <dl className="hub-facts hub-calculation">
                  <div><dt>需求</dt><dd>{purchase.demandUnits}</dd></div>
                  <div><dt>期初库存</dt><dd>{purchase.startingUnits}</dd></div>
                  <div><dt>可售</dt><dd>{purchase.saleableUnits}</dd></div>
                  <div><dt>在途</dt><dd>{purchase.incomingUnits}</dd></div>
                  <div><dt>预留</dt><dd>{purchase.reservedUnits}</dd></div>
                  <div><dt>安全库存</dt><dd>{purchase.safetyUnits}</dd></div>
                  <div><dt>净缺口</dt><dd>{purchase.netUnits}</dd></div>
                  <div><dt>箱规</dt><dd>{purchase.packSize}</dd></div>
                  <div><dt>建议箱数</dt><dd>{purchase.recommendedPacks} 箱</dd></div>
                  <div><dt>计划到货</dt><dd>{purchase.orderPacks ? purchase.deliveryDate : '—'}</dd></div>
                  <div><dt>存储上限</dt><dd>{purchase.capacity ?? '—'}</dd></div>
                  <div><dt>可用预算</dt><dd>{purchase.budgetCents === null ? '待确认' : money(purchase.budgetCents)}</dd></div>
                </dl>
                <p>补货前日终库存 = 上日结余 + 当日在途到货 + 当日采购预留 − 当日需求。</p>
                <p>净缺口取逐日累计短缺的最大值和期末安全库存缺口中的较大值。缺口按箱规向上取整，并应用起订量与试卖约束。</p>
                <p>金额 = {purchase.orderPacks} 箱 × {money(purchase.packPriceCents)}/箱 = <strong>{money(purchase.amountCents)}</strong></p>
                {purchase.blockers.length > 0 && <p className="hub-warning">{purchase.blockers.join('、')}</p>}
                <ForecastTimeline line={purchase} />
              </>}
              {decision && <p>店主决策 {formatSimulationTime(decision.at)}{decision.reason && ` · ${decision.reason}`}
                {decision.selectedPacks !== undefined && ` · 原建议 ${decision.originalPacks ?? '—'} 箱，选择 ${decision.selectedPacks} 箱`}</p>}
              {row.memoryRefs.length > 0 && <p>实际记忆引用 {row.memoryRefs.map(ref => <code key={ref}>{ref}</code>)}</p>}
              <dl className="hub-refs">
                <div><dt>建议编号</dt><dd><code>{row.recommendationId}</code></dd></div>
                {row.supersedes && <div><dt>上一版本</dt><dd><code>{row.supersedes}</code></dd></div>}
                {row.linkedIssueIds.length > 0 && <div><dt>关联问题</dt><dd>{row.linkedIssueIds.map(ref => <code key={ref}>{ref}</code>)}</dd></div>}
                {row.payload.planId && <div><dt>关联计划</dt><dd><code>{row.payload.planId}</code></dd></div>}
              </dl>
              <HubEvidence refs={row.evidenceRefs} sales={sales} />
            </div>
          </StoreDisclosure>;
        })}</div>
      </section>}

      {(module === 'memory' || module === 'decisions' && node === 'memory') && <>
        {module === 'memory' && <section className="hub-panel">
          <h3>短期经营上下文</h3><p>{formatSimulationTime(state.clock.now)} · {openIssues} 项待处理问题 · 天气 {({ normal: '常态', hot: '炎热', rain: '降雨' })[ledger.weather]}</p>
        </section>}
        <MemoryVersions title="经营记忆版本" memories={memories} sales={sales} />
        {module === 'decisions' && <section className="hub-panel">
          <h3>建议实际引用</h3>
          {recommendations.some(row => row.memoryRefs.length) ? <div className="hub-table-scroll"><table aria-label="建议实际引用">
            <thead><tr><th>建议</th><th>实际记忆引用</th></tr></thead><tbody>
              {[...recommendations].reverse().filter(row => row.memoryRefs.length > 0).map(row => <tr key={row.recommendationId}>
                <td>{row.title} · 第 {row.revision} 版<small><code>{row.recommendationId}</code></small></td>
                <td>{row.memoryRefs.map(ref => <code key={ref}>{ref}</code>)}</td>
              </tr>)}
            </tbody></table></div> : <p className="hub-empty">当前建议尚未引用经营记忆。</p>}
        </section>}
        {module === 'memory' && <section className="hub-panel"><h3>群体参照样本</h3>
          <div className="hub-table-scroll"><table aria-label="群体参照样本"><thead><tr><th>商品</th><th>经营样本</th><th>周销中位数</th><th>经营样本编号</th></tr></thead>
            <tbody>{state.products.filter(product => state.resources.some(resource => resource.initialPacks && resource.skuIds.includes(product.skuId))).map(product => {
              const sample = peerBenchmark(state, product.skuId, store.format);
              return <tr key={product.skuId}><td>{product.name}<small><code>{product.skuId}</code></small></td>
                <td>{sample.operated.length}/{sample.total} 家</td><td>{sample.median === null ? '—' : `${sample.median} ${product.retailUnit}`}</td>
                <td>{sample.operated.map(row => <code key={row.sampleId}>{row.sampleId}</code>)}</td></tr>;
            })}</tbody>
          </table></div>
        </section>}
        {module === 'memory' && <section className="hub-panel"><h3>顾客需求与授权</h3>
          <ul>{ledger.demandSignals.filter(signal => signal.skuId).map(signal => <li key={signal.signalId}>
            {state.products.find(product => product.skuId === signal.skuId)?.name} · {signal.confirmed ? '需求已确认' : '需求待确认'} <code>{signal.signalId}</code>
          </li>)}</ul>
          <dl className="hub-facts">{(Object.entries(permissions) as [AuthorizationScope, string][]).map(([scope, label]) => {
            const authorized = store.authorization.includes(scope);
            return <div key={scope}><dt>{label}</dt>
              <dd><span className={`hub-state ${authorized ? 'is-success' : ''}`}>{authorized ? '已授权彩华' : '未授权彩华'}</span></dd></div>;
          })}</dl>
        </section>}
      </>}

      {module === 'decisions' && node === 'execution' && <div className="hub-execution"><div>
        <section className="hub-panel"><h3>任务轨迹</h3>
          {tasks.length ? <div className="hub-table-scroll"><table aria-label="任务轨迹">
            <thead><tr><th>任务</th><th>状态</th><th>计划时间</th><th>关联订单</th><th>上下游记录</th></tr></thead>
            <tbody>{tasks.map(task => {
              const orderId = task.payload.orderId ?? ledger.orders.find(order => order.cartId && order.cartId === task.payload.cartId)?.orderId;
              return <tr key={task.taskId} data-trace-task={task.taskId}>
                <td>{taskType[task.type] ?? '现场任务'}<small><code>{task.taskId}</code></small></td>
                <td><span className={`hub-state ${task.status === 'completed' ? 'is-success' : task.status === 'failed' ? 'is-warning' : ''}`}>{taskStatus[task.status]}</span></td>
                <td>{formatSimulationTime(task.dueAt)}</td><td>{orderId ? <code>{orderId}</code> : '—'}</td>
                <td><HubEvidence refs={[...task.linkedRecommendationIds, ...task.linkedIssueIds, ...task.dependencies, ...task.resultRefs, ...task.evidenceRefs]} sales={sales} /></td>
              </tr>;
            })}</tbody>
          </table></div> : <p className="hub-empty">暂无任务记录。</p>}
        </section>
        <section className="hub-panel"><h3>资源适配与计划版本</h3>
          <div className="hub-table-scroll"><table aria-label="当前资源适配">
            <thead><tr><th>资源</th><th>适配状态</th><th>说明与证据</th></tr></thead>
            <tbody>{state.resources.filter(row => row.initialPacks || row.expansion === 'P2').map(resource => {
              const match = matchResource(state, resource).find(row => row.storeId === storeId);
              return <tr key={resource.resourceId}><td>{resource.name}<small><code>{resource.resourceId}</code></small></td>
                <td><span className={`hub-state ${match?.status === 'eligible' ? 'is-success' : match?.status === 'pending' ? 'is-warning' : ''}`}>{match ? matchStatus[match.status] : '未评估'}</span></td>
                <td>{match?.reason.replace(' P2 ', '扩展场景中的')}{match && <HubEvidence refs={match.evidenceRefs} sales={sales} />}</td></tr>;
            })}</tbody>
          </table></div>
          {plans.length > 0 && <div className="hub-table-scroll"><table aria-label="计划版本">
            <thead><tr><th>计划编号</th><th>版本</th><th>状态</th><th>适配快照</th><th>门店响应</th></tr></thead>
            <tbody>{plans.map(plan => {
              const response = plan.responses.find(row => row.storeId === storeId);
              const snapshot = plan.matches.find(row => row.storeId === storeId)!;
              return <tr key={`${plan.planId}/${plan.revision}`}><td><code>{plan.planId}</code></td>
                <td>{plan.revision}</td><td><span className="hub-state">{planStatus[plan.status]}</span></td>
                <td><span className="hub-state">{matchStatus[snapshot.status]}</span>
                  <HubEvidence refs={snapshot.evidenceRefs} sales={sales} /></td>
                <td><span className="hub-state">{response ? responseStatus[response.status] : '未触达'}</span>
                  {response?.reason && <small>{response.reason}</small>}</td></tr>;
            })}</tbody>
          </table></div>}
        </section>
      </div><HubEventTimeline events={events} /></div>}

      {module === 'overview' && <HubEventTimeline events={events} />}
      {module === 'evaluation' && <>
        <dl className="r5-metrics hub-kpis">
          <div><dt>建议已采纳或成任务</dt><dd>{accepted.length}/{decisions.length}</dd></div>
          <div><dt>采纳后修改采购量</dt><dd>{modified.length}</dd></div>
          <div><dt>任务完成率</dt><dd>{tasks.length ? `${Math.round(completed * 100 / tasks.length)}%` : '—'}</dd></div>
        </dl>
        <p className="hub-empty">指标来自本店模拟记录。试卖和促销数据按各任务的观察期统计。</p>
        <MemoryVersions title="生效约束的版本变化" memories={memories.filter(row => row.confirmedAt !== undefined)} sales={sales} />
        <section className="hub-panel"><TrialReviews state={state} ledger={ledger} /></section>
        <PromotionReviews state={state} ledger={ledger} tasks={ledger.tasks.filter(task => task.type === 'promotion')} />
      </>}
    </div>
  </section>;
}

function MemoryVersions({ title, memories, sales }: { title: string; memories: Memory[]; sales: Map<string, SalesRecord> }) {
  return <section className="hub-panel">
    <h3>{title}</h3>
    {memories.length ? <div className="hub-table-scroll"><table aria-label={title}>
      <thead><tr><th>约束与编号</th><th>版本</th><th>状态</th><th>确认时间</th><th>来源</th></tr></thead>
      <tbody>{[...memories].reverse().map(row => <tr key={`${row.memoryId}/${row.version}`} data-memory-id={row.memoryId} data-memory-status={row.status}>
        <td>{row.key === 'max_packs' ? `${memoryScopes[row.scope]}最多 ${row.value} 箱` : `${memoryScopes[row.scope]} · ${row.value}`}
          <small><code>{row.memoryId}</code></small></td>
        <td>{row.version}</td><td><span className={`hub-state ${row.status === 'active' ? 'is-success' : row.status === 'candidate' ? 'is-warning' : ''}`}>{memoryState[row.status]}</span></td>
        <td>{row.confirmedAt === undefined ? '—' : formatSimulationTime(row.confirmedAt)}</td>
        <td><HubEvidence refs={row.sourceRefs} sales={sales} /></td>
      </tr>)}</tbody>
    </table></div> : <p className="hub-empty">暂无相关记忆。</p>}
  </section>;
}

const eventName: Record<BusinessEvent['type'] | Extract<BusinessEvent['payload'], { type: string }>['type'], string> = {
  'clock-advanced': '推进模拟时间', 'book-stock-synced': '同步账面库存', 'inventory-started': '开始盘点',
  'inventory-draft-saved': '保存盘点草稿', 'inventory-confirmed': '确认盘点', 'simulation-scheduled': '安排模拟履约',
  'scheduled-event-skipped': '跳过排程事件', 'set-forecast-settings': '更新天气或采购预算',
  'set-round-budget': '调整本轮采购预算', 'save-purchase-list': '保存采购子清单',
  'queue-arrangement': '加入店内安排', 'confirm-arrangements': '确认店内安排',
  'resume-purchase': '提前恢复进货', 'restore-recommendation': '重新关注经营建议',
  'decide-recommendation': '处理经营建议', 'add-to-cart': '加入进货清单', 'edit-cart': '调整进货清单',
  'confirm-cart': '确认进货清单', 'confirm-demo-order': '提交悦合集模拟订单', 'cancel-cart': '取消进货清单',
  'set-sales-estimate': '更新销量估算', 'report-external-purchase': '登记其他渠道进货', 'confirm-external-purchase': '确认其他渠道进货',
  'start-delivery': '开始配送', 'record-receipt': '登记收货或缺货', 'schedule-redelivery': '安排补送',
  'cancel-order-lines': '取消未收数量', 'start-task': '开始任务', 'complete-task': '完成任务',
  'record-task-feedback': '记录店主反馈', 'record-sale': '登记模拟销售', 'draft-platform-plan': '创建计划草稿',
  'publish-platform-plan': '发布彩华计划', 'withdraw-platform-plan': '撤回彩华计划',
  'set-authorization': '更新门店授权', 'record-trial-demand': '确认试卖需求', 'propose-trial-memory': '提出候选记忆',
  'review-trial': '确认试卖复盘', 'review-promotion': '确认促销复盘', 'respond-platform-plan': '回应彩华计划', 'change-trial-memory': '调整经营记忆',
  'decision-recorded': '经营决策', 'fulfillment-recorded': '任务履约', 'platform-recorded': '彩华计划', 'learning-recorded': '授权、复盘或记忆',
};
const actorLabel: Record<BusinessEvent['actor'], string> = { simulation: '模拟调度', system: '系统', owner: '店主', platform: '彩华运营' };

export function HubEventTimeline({ events, title = '业务事件时间线' }: { events: BusinessEvent[]; title?: string }) {
  return <section className="hub-panel"><h3>{title}</h3>
    {events.length ? <ol className="hub-timeline">
      {[...events].reverse().sort((a, b) => b.occurredAt - a.occurredAt).map(event => {
        const { payload } = event;
        const label = 'type' in payload ? payload.type === 'respond-platform-plan' ?
          ({ view: '查看彩华计划', accept: '采纳彩华计划', decline: '拒绝彩华计划', 'note-decline-reason': '补充拒绝原因',
            reconsider: '重新考虑彩华活动' })[payload.action] :
          payload.type === 'change-trial-memory' ?
            ({ confirm: '确认记忆', correct: '修改记忆', withdraw: '撤回记忆' })[payload.action] : eventName[payload.type] : eventName[event.type];
        return <li key={event.eventId} data-trace-event={event.eventId}>
          <time dateTime={new Date(event.occurredAt).toISOString()}>{formatSimulationTime(event.occurredAt)}</time>
          <div><strong>{label}</strong> <span className="hub-state">{actorLabel[event.actor]}</span>
            {'reason' in event.payload && event.payload.reason && <p>{event.payload.reason}</p>}
            <dl className="hub-refs"><div><dt>事件编号</dt><dd><code>{event.eventId}</code></dd></div>
              <div><dt>关联操作</dt><dd><code>{event.correlationId}</code></dd></div>
              {event.entityRefs.length > 0 && <div><dt>关联记录</dt><dd>{event.entityRefs.map((ref, index) => <code key={`${ref}/${index}`}>{ref}</code>)}</dd></div>}
            </dl>
          </div>
        </li>;
      })}
    </ol> : <p className="hub-empty">暂无业务事件。</p>}
  </section>;
}
