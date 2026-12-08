import { ArrowRight, ClipboardCheck, ListChecks, Store, Wallet } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import type { BusinessState } from '../domain/businessState';
import { simulationDay } from '../domain/dates';
import { trialEvaluation } from '../domain/learning';
import { latestResourcePlan, matchResource } from '../domain/platform';
import { peerBenchmark, trialInputs } from '../domain/trialContext';
import type { AuthorizationScope, Issue, PlatformPlan, PlatformResource, StoreId } from '../domain/types';
import { planFunnel, platformMatchDetails, platformOverview } from '../selectors/operations';
import { selectStoreFacts } from '../selectors/storeFacts';
import type { ExecuteCommand } from './InventoryWorkbench';
import './operations.css';

export const operationsId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
export const money = (cents: number) => `¥${(cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 });
const planLabel = { draft: '待发布', published: '已发布', withdrawn: '已撤回', running: '执行中', ended: '已结束', expired: '已过期' };
const severityLabel: Record<Issue['severity'], string> = { urgent: '优先处理', today: '今日处理', plan: '安排跟进', opportunity: '经营机会' };
const responseLabel = { unseen: '待查看', viewed: '待决定', accepted: '已采纳', declined: '已拒绝' };
const orderLabel = { confirmed: '待配送', shipping: '配送中', partial: '部分收货', completed: '已收货', cancelled: '已取消', exception: '有收货异常' };
const authorizationLabel = { operations: '运营', ledger: '货盘', purchase: '采购', onboarding: '建档' };
const scopes = Object.keys(authorizationLabel) as AuthorizationScope[];
const dataSourceLabel = { POS: '收银记录', ERP: '库存记录', purchase: '采购记录' };
const tabs = { overview: '运营总览', assets: '门店资产', opportunity: '经营机会', resource: '资源与策略',
  plans: '执行与成效', permissions: '数据与权限' } as const;
export type OperationsTab = keyof typeof tabs;

export default function OperationsWorkbench({ state, execute, onStore, tab, onTab }: {
  state: BusinessState; execute: ExecuteCommand; onStore: (storeId: StoreId) => void;
  tab: OperationsTab; onTab: (tab: OperationsTab) => void;
}) {
  const [selectedPlan, setSelectedPlan] = useState<string>();
  const overview = platformOverview(state);
  const storeName = (storeId: StoreId) => state.stores.find(row => row.store.storeId === storeId)!.store.name;
  const catalog = tab === 'opportunity' || tab === 'resource' ? state.resources.flatMap(resource => {
    const existing = latestResourcePlan(state.plans, resource.resourceId);
    const eligible = matchResource(state, resource).filter(row => row.status === 'eligible').length;
    return tab === 'resource' || (resource.initialPacks && (existing || eligible)) ? [{ resource, existing, eligible }] : [];
  }) : [];
  const draft = (resource: PlatformResource, previous?: PlatformPlan) => {
    if (execute({ type: 'draft-platform-plan', resourceId: resource.resourceId, origin: previous?.origin ?? (tab === 'opportunity' ? 'opportunity' : 'resource'),
      planId: previous?.planId, revision: previous?.revision, commandId: operationsId() })) {
      setSelectedPlan(previous?.planId);
      onTab('plans');
    }
  };
  const openPlan = (plan?: PlatformPlan) => {
    setSelectedPlan(plan?.planId);
    onTab('plans');
  };

  return <section className="ops-workbench" aria-label="彩华运营工作台">
    <header className="ops-heading"><h2>{tabs[tab]}</h2></header>
    {tab === 'overview' && <>
      <dl className="ops-metrics">
        <div><dt><Store />授权接入门店</dt><dd>{overview.connected}<small> 家</small></dd></div>
        <div><dt><ClipboardCheck />已活跃操作门店</dt><dd>{overview.active}<small> 家</small></dd></div>
        <div><dt><ListChecks />待处理问题</dt><dd>{overview.problems.length}<small> 项</small></dd></div>
        <div><dt><Wallet />待确认采购额</dt><dd className="ops-money">{money(overview.purchaseDemand.reduce((sum, row) => sum + row.purchase!.amountCents, 0))}</dd></div>
      </dl>
      <div className="ops-overview-grid">
        <section className="ops-card">
          <h3>问题分布</h3>
          {!overview.problems.length && <p className="ops-muted">暂无待处理问题。</p>}
          {Object.entries(severityLabel).map(([severity, label]) => {
            const issues = overview.problems.filter(row => row.severity === severity);
            return issues.length > 0 && <div className="ops-list-group" key={severity}>
              <h4>{label}<small>{issues.length} 项</small></h4>
              <ul className="ops-list">{issues.map(issue => <li key={issue.issueId}>
                <span>{issue.title}</span><small>{storeName(issue.storeId)}</small>
              </li>)}</ul>
            </div>;
          })}
        </section>
        <div className="ops-stack">
          <section className="ops-card">
            <h3>门店采购需求</h3>
            {!overview.purchaseDemand.length && <p className="ops-muted">暂无待确认的采购需求。</p>}
            <ul className="ops-list">{overview.purchaseDemand.map(row => <li key={row.recommendationId}>
              <div><span>{row.title}</span><small>{storeName(row.storeId)} · {row.purchase!.recommendedPacks} 箱</small></div>
              <strong>{money(row.purchase!.amountCents)}</strong>
            </li>)}</ul>
          </section>
          <section className="ops-card ops-opportunity-link">
            <div><h3>试卖商机</h3><p className="ops-muted">按门店需求筛选可推广的试卖商品。</p></div>
            <button className="button secondary small" onClick={() => onTab('opportunity')}>查看经营机会<ArrowRight size={14} /></button>
          </section>
        </div>
      </div>
    </>}
    {(tab === 'opportunity' || tab === 'resource') && <div className="ops-resource-grid">
      {catalog.map(({ resource, existing, eligible }) => <ResourceCard key={resource.resourceId} state={state} resource={resource}
        existing={existing} eligible={eligible} opportunity={tab === 'opportunity'} onDraft={() => draft(resource)} onOpen={() => openPlan(existing)} />)}
      {!catalog.length && <p className="ops-card ops-muted">{tab === 'opportunity' ? '暂无适配的试卖商机。' : '暂无运营资源。'}</p>}
    </div>}
    {tab === 'plans' && <>
      {!state.plans.length && <p className="ops-card ops-muted">暂无运营计划。可从「经营机会」或「资源与策略」发起试卖。</p>}
      {[...state.plans].reverse().sort((a, b) => Number(b.planId === selectedPlan) - Number(a.planId === selectedPlan)).map(plan => {
        const resource = state.resources.find(row => row.resourceId === plan.resourceId)!;
        return <PlanCard key={`${plan.planId}/${plan.revision}`} state={state} plan={plan} resource={resource} execute={execute}
          latest={plan === latestResourcePlan(state.plans, resource.resourceId)} onRevision={() => draft(resource, plan)} />;
      })}
    </>}
    {tab === 'assets' && <StoreAssets state={state} overview={overview} onStore={onStore} />}
    {tab === 'permissions' && <section className="ops-card">
      <p className="ops-muted">门店可在「我的 → 经营习惯」修改授权。撤回后，相关经营数据会即时隐藏。</p>
      <div className="ops-table-wrap">
        <table className="ops-table" aria-label="门店授权矩阵">
          <thead><tr><th scope="col">门店</th>{scopes.map(scope => <th scope="col" key={scope}>{authorizationLabel[scope]}</th>)}<th scope="col">可见数据</th></tr></thead>
          <tbody>{state.stores.filter(row => row.store.authorization.length > 0).map(row => {
            const { storeId, name, authorization, dataSources } = row.store;
            const facts = selectStoreFacts(state, storeId, 'admin');
            const sources = dataSources.filter(source => source === 'purchase' ? facts.canSeePurchase : facts.canSeeLedger);
            return <tr key={storeId} data-permission-store={storeId}>
              <th scope="row">{name}</th>
              {scopes.map(scope => <td key={scope} data-authorization-scope={scope}>
                <span className="ops-badge" data-tone={authorization.includes(scope) ? 'success' : undefined}>
                  {authorization.includes(scope) ? '已授权' : '未授权'}
                </span>
              </td>)}
              <td><ul className="ops-visible-data">
                {sources.length > 0 && <li>{sources.map(source => dataSourceLabel[source]).join('、')}</li>}
                {facts.canSeeLedger && <li>已核实 {facts.effectiveCount} 款库存</li>}
                {facts.canSeeOnboarding && <li>{row.assortmentComplete ? '已完成货盘建档' : '货盘建档待完善'}</li>}
                {!sources.length && !facts.canSeeLedger && !facts.canSeeOnboarding && <li>暂无可读明细</li>}
              </ul></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </section>}
  </section>;
}

function StoreAssets({ state, overview, onStore }: {
  state: BusinessState; overview: ReturnType<typeof platformOverview>; onStore: (storeId: StoreId) => void;
}) {
  const [region, setRegion] = useState('');
  const [format, setFormat] = useState('');
  const [dataCondition, setDataCondition] = useState('');
  const matchesFilters = (row: { region: string; format: string }) => (!region || row.region === region) && (!format || row.format === format);
  const samples = state.peerSamples.filter(matchesFilters);
  const stores = state.stores.filter(row => row.store.authorization.length && matchesFilters(row.store))
    .map(row => selectStoreFacts(state, row.store.storeId, 'admin'))
    .filter(row => !dataCondition || (dataCondition === 'ready') === (row.assortmentCount !== null && (row.effectiveCount ?? 0) > 0));
  const sampleProducts = state.products.filter(product =>
    state.peerSamples.some(sample => sample.observations.some(row => row.skuId === product.skuId)));
  const locations = [...state.stores.filter(row => row.store.authorization.length).map(row => row.store), ...state.peerSamples];
  const sampleFormat = format || '社区便利店';

  return <>
    <div className="ops-card ops-filters">
      <label className="r2-field">按区域筛选<select value={region} onChange={event => setRegion(event.target.value)}>
        <option value="">全部区域</option>{[...new Set(locations.map(row => row.region))].map(row => <option key={row}>{row}</option>)}
      </select></label>
      <label className="r2-field">按业态筛选<select value={format} onChange={event => setFormat(event.target.value)}>
        <option value="">全部业态</option>{[...new Set(locations.map(row => row.format))].map(row => <option key={row}>{row}</option>)}
      </select></label>
      <label className="r2-field">按数据条件筛选<select value={dataCondition} onChange={event => setDataCondition(event.target.value)}>
        <option value="">全部数据条件</option><option value="ready">有效货盘</option><option value="onboarding">待完善或授权</option>
      </select></label>
    </div>
    <section className="ops-stack">
      <div className="ops-section-heading"><h3>可操作门店</h3><span>{stores.length} 家</span></div>
      {!stores.length && <p className="ops-card ops-muted">没有符合筛选条件的门店。</p>}
      <div className="ops-store-cards">{stores.map(facts => {
        const { storeId, name, authorization } = facts.store;
        const coverage = facts.assortmentCount ? facts.effectiveCount! / facts.assortmentCount : null;
        return <article className="ops-card ops-store-card" key={storeId} data-asset-store={storeId}>
          <header><h4>{name}</h4><p className="ops-muted">{facts.store.region} · {facts.store.format} · {facts.store.areaM2} ㎡</p></header>
          <div className="ops-coverage">
            <div><span>库存核验覆盖率</span><strong>{coverage === null ?
              (facts.canSeeLedger ? '总数待确认' : '货盘未授权') : `${facts.effectiveCount}/${facts.assortmentCount} · ${(coverage * 100).toFixed(1)}%`}</strong></div>
            {coverage !== null ? <progress aria-label={`${name}库存核验覆盖率`} max={1} value={coverage} /> :
              <small>{facts.canSeeLedger ? `已核实 ${facts.effectiveCount} 款库存` : facts.canSeeOnboarding ? '可查看建档状态' : '等待门店授权'}</small>}
          </div>
          <div className="ops-badges" aria-label="门店授权">
            {(['ledger', 'purchase', 'operations'] as const).map(scope => <span className="ops-badge"
              data-tone={authorization.includes(scope) ? 'success' : undefined} key={scope}>
              {authorizationLabel[scope]}{authorization.includes(scope) ? '已授权' : '未授权'}
            </span>)}
          </div>
          <footer><span className="ops-muted">{facts.canSeeLedger ? `待处理问题 ${overview.problems.filter(row => row.storeId === storeId).length} 项` : '问题数未授权'}</span>
            <button className="button secondary small" onClick={() => onStore(storeId)}>查看门店档案<ArrowRight size={14} /></button></footer>
        </article>;
      })}</div>
    </section>
    <section className="ops-card ops-stack">
      <div className="ops-section-heading"><h3>只读合成样本 · {overview.samples} 家</h3>
        {samples.length !== overview.samples && <span>当前符合筛选 {samples.length} 家</span>}</div>
      <dl className="ops-sample-metrics">
        <div><dt>彩华内部</dt><dd>{samples.filter(row => row.source === 'internal').length} 家</dd></div>
        <div><dt>外部可比</dt><dd>{samples.filter(row => row.source === 'external').length} 家</dd></div>
        {sampleProducts.map(product => {
          const result = peerBenchmark({ peerSamples: samples }, product.skuId, sampleFormat);
          return <div key={product.skuId}><dt>{product.name}经营率</dt><dd>
            {result.total ? percent.format(result.operated.length / result.total) : '—'}
            <small>（{result.operated.length}/{result.total} 家）</small></dd>
            <dd className="ops-muted">周销中位数 {result.median === null ? '—' : `${result.median} ${product.retailUnit}`}</dd></div>;
        })}
      </dl>
      <div className="ops-table-wrap">
        <table className="ops-table ops-compact" aria-label="参照门店样本">
          <thead><tr><th scope="col">样本来源</th><th scope="col">区域</th><th scope="col">业态</th><th scope="col">面积</th>
            {sampleProducts.map(product => <th scope="col" key={product.skuId}>{product.name}<small>（周销量）</small></th>)}
          </tr></thead>
          <tbody>{samples.map(row => <tr key={row.sampleId} data-sample-id={row.sampleId}>
            <th scope="row">{row.source === 'internal' ? '彩华内部' : '外部可比'}</th>
            <td>{row.region}</td><td>{row.format}</td><td>{row.areaM2} ㎡</td>
            {sampleProducts.map(product => {
              const observation = row.observations.find(item => item.skuId === product.skuId);
              return <td key={product.skuId}>{!observation ? '暂无记录' : observation.operated ?
                (observation.weeklyUnits === null ? '销量待核验' : `${observation.weeklyUnits} ${product.retailUnit}`) : '未经营'}</td>;
            })}
          </tr>)}</tbody>
        </table>
        {!samples.length && <p className="ops-muted">没有符合筛选条件的样本。</p>}
      </div>
    </section>
  </>;
}

function ResourceCard({ state, resource, eligible, existing, opportunity, onDraft, onOpen }: {
  state: BusinessState; resource: PlatformResource; eligible: number; existing?: PlatformPlan; opportunity: boolean;
  onDraft: () => void; onOpen: () => void;
}) {
  const product = state.products.find(row => row.skuId === resource.skuIds[0]);
  const today = simulationDay(state.clock.now);
  const available = resource.status === 'available' && (!resource.start || today >= resource.start) && (!resource.end || today <= resource.end);
  return <article className="ops-card ops-resource" data-resource-id={resource.resourceId}>
    <header><h3>{resource.name}</h3><span className="ops-badge" data-tone={available ? 'success' : undefined}>{available ? '可用' : '暂不可用'}</span></header>
    {resource.initialPacks && product && <p className="ops-muted">{product.name} · {product.packSize}{product.retailUnit}/箱</p>}
    {opportunity ? <div className="ops-resource-count"><strong>{eligible}</strong> 家适配门店</div> :
      <dl className="ops-resource-values">
        <div><dt>适用条件</dt><dd>{resource.conditions}</dd></div>
        {(resource.start || resource.end) && <div><dt>可用日期</dt><dd>{resource.start && resource.end ?
          `${resource.start} 至 ${resource.end}` : resource.start ? `自 ${resource.start} 起` : `截至 ${resource.end}`}</dd></div>}
        {resource.initialPacks && <div><dt>试卖周期</dt><dd>{resource.trialDays ?? 7} 天</dd></div>}
        {resource.packPriceCents != null && <div><dt>供货价</dt><dd>{money(resource.packPriceCents)}/箱</dd></div>}
        {resource.sellThroughTarget != null && <div><dt>售罄率目标</dt><dd>≥ {percent.format(resource.sellThroughTarget)}</dd></div>}
      </dl>}
    {(resource.initialPacks || resource.expansion === 'P2') && <footer>
      <span className="ops-muted">{existing ? `关联计划${planLabel[existing.status]}` : opportunity ? '' : `${eligible} 家适配门店`}</span>
      <button className={`button ${existing ? 'secondary' : 'primary'} small`} onClick={existing ? onOpen : onDraft}>
        {existing ? '查看已有计划' : '创建计划草稿'}<ArrowRight size={14} />
      </button>
    </footer>}
  </article>;
}

function PlanCard({ state, plan, resource, execute, latest, onRevision }: {
  state: BusinessState; plan: PlatformPlan; resource: PlatformResource; execute: ExecuteCommand; latest: boolean; onRevision: () => void;
}) {
  const [targets, setTargets] = useState(plan.targetStores);
  const { planId, revision } = plan;
  const draft = plan.status === 'draft';
  const product = state.products.find(row => row.skuId === plan.skuIds[0])!;
  const matches = platformMatchDetails(state, resource, latest && draft ? matchResource(state, resource) : plan.matches);
  const eligibleTargets = targets.filter(id => matches.some(row => row.storeId === id && row.status === 'eligible'));
  const trial = Boolean(resource.initialPacks);
  const goal = resource.sellThroughTarget === undefined ? null : percent.format(resource.sellThroughTarget);
  const metrics = planFunnel(state, plan);
  const stages = { 符合: metrics.eligible, 触达: metrics.reached, 查看: metrics.viewed, 待决定: metrics.pendingDecision, 采纳: metrics.accepted, 拒绝: metrics.declined,
    [trial ? '开始试卖' : '开始执行']: metrics.started, 已复盘: metrics.reviewed };
  const totals = { 采纳率: metrics.acceptanceRate === null ? '—' : percent.format(metrics.acceptanceRate), 草稿金额: money(metrics.draftCents),
    已确认采购: money(metrics.confirmedCents), 实收金额: money(metrics.receivedCents) };
  const maxStage = Math.max(1, ...Object.values(stages));

  return <article className="ops-plan" data-plan-id={planId} data-plan-revision={revision}>
    <header className="ops-card ops-plan-header">
      <div className="ops-section-heading"><h3>{resource.name}</h3>
        <div className="ops-badges">
          {!latest && <span className="ops-badge">历史记录</span>}
          <span className="ops-badge" data-tone={draft ? 'warning' : plan.status === 'published' ? 'success' : undefined}>{planLabel[plan.status]}</span>
        </div>
      </div>
      <p className="ops-muted">彩华商业推广 · {plan.start} 至 {plan.end} · {resource.trialDays ?? 7} 天</p>
      <div className="ops-plan-product"><strong>{product.name}</strong>
        {trial && <span>{product.packSize}{product.retailUnit}/箱</span>}
        {resource.packPriceCents != null && <strong className="ops-money">{money(resource.packPriceCents)}/箱</strong>}
        {goal && <span className="ops-plan-goal">售罄率目标 ≥ {goal}</span>}
      </div>
    </header>
    {draft && <dl className="ops-match-totals">
      <div><dt>参照样本</dt><dd>{state.peerSamples.length} 家</dd></div>
      <div><dt>适配门店</dt><dd>{matches.filter(row => row.status === 'eligible').length} 家</dd></div>
      <div><dt>待补充数据</dt><dd>{matches.filter(row => row.status === 'pending').length} 家</dd></div>
    </dl>}
    {!draft && <>
      <dl className="ops-metrics">
        <div><dt>已触达</dt><dd>{metrics.reached}<small> 家</small></dd></div>
        <div><dt>已采纳</dt><dd>{metrics.accepted}<small> 家</small></dd></div>
        <div><dt>采纳率</dt><dd>{totals.采纳率}</dd></div>
        <div><dt>实收</dt><dd className="ops-money">{totals.实收金额}</dd></div>
      </dl>
      <section className="ops-card ops-funnel" aria-label="计划漏斗">
        <h4>转化漏斗</h4>
        <dl className="ops-funnel-stages">{Object.entries(stages).map(([label, value], index) => <div key={label}
          style={{ '--ops-step': `${index * 7}px`, '--ops-stage': `${(value / maxStage) * 100}%` } as CSSProperties}>
          <dt>{label}</dt><dd>{value}<span className="ops-funnel-track" aria-hidden="true"><i /></span></dd>
        </div>)}</dl>
        <dl className="ops-funnel-totals">{Object.entries(totals).map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <small>采纳率按已采纳门店数除以已查看门店数计算。</small>
      </section>
      <section className="ops-card ops-stack">
        <h4>门店执行明细</h4>
        <div className="ops-table-wrap">
          <table className="ops-table" aria-label="门店执行明细">
            <thead><tr><th scope="col">门店</th><th scope="col">当前进度</th><th scope="col">拒绝原因</th><th scope="col">订单金额</th>
              <th scope="col">实收金额</th>{trial && <th scope="col">试卖售罄率</th>}</tr></thead>
            <tbody>{metrics.responses.map(response => {
              const ledger = state.stores.find(row => row.store.storeId === response.storeId)!;
              const detail = metrics.details.find(row => row.storeId === response.storeId)!;
              const canSeePurchase = ledger.store.authorization.includes('purchase');
              const activeTask = detail.tasks.find(row => row.status === 'working' || row.status === 'completed');
              const evaluation = activeTask?.type === 'trial' ? trialEvaluation(ledger, activeTask, state.clock.now) : undefined;
              const progress = evaluation?.status === 'evaluated' ? '已复盘' : evaluation?.status === 'ready' ? '待复盘' :
                activeTask ? (trial ? '已开始试卖' : activeTask.status === 'completed' ? '已完成' : '执行中') : responseLabel[response.status];
              return <tr key={response.storeId} data-execution-store={response.storeId}>
                <th scope="row">{ledger.store.name}</th>
                <td>
                  <span className="ops-badge" data-tone={response.status === 'accepted' ? 'success' : undefined}
                    data-task-id={activeTask?.taskId ?? detail.tasks[0]?.taskId}>{progress}</span>
                  {detail.orders.map(order => <small key={order.orderId} data-order-id={order.orderId}>{orderLabel[order.status]}</small>)}
                </td>
                <td>{response.reason || '—'}</td>
                <td>{canSeePurchase ? (detail.orders.length ? money(detail.confirmedCents) : '—') : '未授权'}</td>
                <td>{canSeePurchase ? (detail.orders.length ? money(detail.receivedCents) : '—') : '未授权'}</td>
                {trial && <td>{canSeePurchase ? (evaluation?.actual != null ? percent.format(evaluation.actual) : '—') : '未授权'}</td>}
              </tr>;
            })}</tbody>
          </table>
        </div>
        {metrics.responses.length === 0 && <p className="ops-muted">暂无可查看的触达记录。</p>}
      </section>
    </>}
    <section className="ops-stack">
      <h4>{draft ? '门店适配与发布范围' : '门店匹配依据'}</h4>
      <div className="ops-store-cards">{matches.map(row => {
        const eligible = row.status === 'eligible';
        const pending = row.status === 'pending';
        const ledger = state.stores.find(entry => entry.store.storeId === row.storeId)!;
        const inputs = eligible && trial && latest && draft ? trialInputs(state, ledger, product, resource) : undefined;
        return <article className="ops-card ops-match-card" key={row.storeId} data-match-status={row.status} data-match-store={row.storeId}>
          <header><h5>{row.storeName}</h5><span className="ops-badge" data-tone={eligible ? 'success' : pending ? 'warning' : undefined}>
            {eligible ? '适配' : pending ? '待补充数据' : '暂不纳入'}
          </span></header>
          {inputs ? <dl className="ops-match-values">
            <div><dt>顾客需求</dt><dd>{row.demandCount} 次</dd></div>
            <div><dt>预算 / 货架空间</dt><dd>{inputs.budget == null ? '待补充' : money(inputs.budget)} / {inputs.capacity ?? '—'}{product.retailUnit}</dd></div>
            <div><dt>样本周销中位数</dt><dd>{row.median} {product.retailUnit}</dd></div>
            <div><dt>建议试卖</dt><dd><strong>{row.packs} 箱</strong></dd></div>
          </dl> : <p className="ops-muted">{eligible && !trial ? '在售商品有实盘库存，可以安排促销或陈列活动。' : row.reason}
            {row.packs ? ` 建议 ${row.packs} 箱。` : ''}</p>}
          {draft && <footer>
            {latest && eligible ? <label className="ops-match-check"><input type="checkbox" checked={eligibleTargets.includes(row.storeId)} onChange={event =>
              setTargets(event.target.checked ? [...targets, row.storeId] : targets.filter(id => id !== row.storeId))} />纳入发布</label> : <span className="ops-muted">暂不纳入发布</span>}
          </footer>}
        </article>;
      })}</div>
    </section>
    {draft && <section className="ops-card ops-publish" aria-label="发布前核对">
      <div><h4>发布前核对</h4>
        <dl>
          <div><dt>预期目标</dt><dd>{goal ? `试卖结束时售罄率至少 ${goal}。` : '该资源未设置量化目标。'}</dd></div>
          <div><dt>反馈指标</dt><dd>{[...Object.keys(stages), ...Object.keys(totals), ...(trial ? ['试卖售罄率'] : [])].join('、')}。</dd></div>
        </dl>
      </div>
      {latest && <button className="button primary" disabled={eligibleTargets.length === 0} onClick={() =>
        execute({ type: 'publish-platform-plan', planId, revision, targetStores: eligibleTargets, commandId: operationsId() })}>确认发布计划</button>}
    </section>}
    {latest && <footer className="ops-plan-actions">
      {(draft || plan.status === 'published') && <button className="button subtle small" onClick={() =>
        execute({ type: 'withdraw-platform-plan', planId, revision, commandId: operationsId() })}>撤回此版本</button>}
      {plan.status === 'withdrawn' && <button className="button secondary small" onClick={onRevision}>创建下一版本</button>}
    </footer>}
  </article>;
}
