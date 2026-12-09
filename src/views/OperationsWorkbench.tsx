import { ArrowRight, ClipboardCheck, ListChecks, Megaphone, Package, Store, Truck, Wallet } from 'lucide-react';
import { useCallback, useState, type CSSProperties } from 'react';
import type { BusinessState } from '../domain/businessState';
import { simulationDay } from '../domain/dates';
import { promotionEvaluation, trialEvaluation } from '../domain/learning';
import { latestResourcePlan, matchResource } from '../domain/platform';
import { peerBenchmark, trialInputs } from '../domain/trialContext';
import type { AuthorizationScope, Issue, PlatformPlan, PlatformResource, StoreId } from '../domain/types';
import { planFunnel, platformMatchDetails, platformOverview, selectOperatingOpportunities, type OperatingOpportunityKind, type OperatingSegment, type OperationsWindow } from '../selectors/operations';
import { formatSimulationTime, selectStoreFacts } from '../selectors/storeFacts';
import { StoreDisclosure } from './StoreDisclosure';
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
const segmentLabels: Record<OperatingSegment, string> = { onboarding: '待建档/待核验', risk: '待跟进风险', active: '经营活跃', dormant: '待唤醒' };
const segmentTone = { onboarding: 'warning', risk: 'warning', active: 'success', dormant: undefined };
const opportunityLabels: Record<OperatingOpportunityKind, string> = {
  inventory: '库存优化', 'new-product': '品类与新品机会', holiday: '节日保供需求', replenish: '日常补货缺口',
};
const scopes = Object.keys(authorizationLabel) as AuthorizationScope[];
const dataSourceLabel = { POS: '收银记录', ERP: '库存记录', purchase: '采购记录' };
const tabs = { overview: '运营总览', assets: '门店资产', opportunity: '经营机会', resource: '资源与策略',
  plans: '执行与成效', permissions: '数据与权限', orders: '采购与订单明细' } as const;
export type OperationsTab = keyof typeof tabs;
export type OperationsPlan = { planId: string; revision: number } | { resourceId: string };
type StoreFocus = { section: 'ledger' | 'diagnosis' | 'tasks'; taskId?: string; orderId?: string };
type AssetFilter = { segment?: OperatingSegment | 'follow-up'; problemType?: string };
type Overview = ReturnType<typeof platformOverview>;
type Funnel = Overview['funnel'];

export default function OperationsWorkbench({ state, execute, onStore, tab, onTab, planSelection, onPlan, windowDays, onWindow }: {
  state: BusinessState; execute: ExecuteCommand; onStore: (storeId: StoreId, focus?: StoreFocus) => void;
  tab: OperationsTab; onTab: (tab: OperationsTab) => void; planSelection?: OperationsPlan; onPlan: (plan: OperationsPlan) => void;
  windowDays: OperationsWindow; onWindow: (days: OperationsWindow) => void;
}) {
  const [assetFilter, setAssetFilter] = useState<AssetFilter>({});
  const [highlightedResource, setHighlightedResource] = useState<string>();
  const focusResource = useCallback((node: HTMLElement | null) => { node?.focus(); }, []);
  const overview = platformOverview(state, windowDays);
  const storeName = (storeId: StoreId) => state.stores.find(row => row.store.storeId === storeId)!.store.name;
  const selectedPlan = planSelection && ('planId' in planSelection ?
    state.plans.find(plan => plan.planId === planSelection.planId && plan.revision === planSelection.revision) :
    latestResourcePlan(state.plans, planSelection.resourceId));
  const catalog = tab === 'resource' ? state.resources.map(resource => {
    const existing = latestResourcePlan(state.plans, resource.resourceId);
    const eligible = resource.initialPacks || resource.expansion === 'P2' ? matchResource(state, resource).filter(row => row.status === 'eligible').length : 0;
    return { resource, existing, eligible };
  }) : [];
  const opportunities = tab === 'overview' || tab === 'opportunity' ? selectOperatingOpportunities(state) : [];
  const draft = (resource: PlatformResource, previous?: PlatformPlan) => {
    if (execute({ type: 'draft-platform-plan', resourceId: resource.resourceId, origin: previous?.origin ?? (tab === 'opportunity' ? 'opportunity' : 'resource'),
      planId: previous?.planId, revision: previous?.revision, commandId: operationsId() })) {
      onPlan({ resourceId: resource.resourceId });
    }
  };
  const openAssets = (filter: AssetFilter) => {
    setAssetFilter(filter);
    onTab('assets');
  };
  const recent = overview.latestPlan;
  const recentResource = recent && state.resources.find(row => row.resourceId === recent.resourceId);
  const recentMetrics = recent && planFunnel(state, recent);

  return <section className="ops-workbench" aria-label="彩华运营工作台">
    <header className="ops-heading">
      <div>{((tab === 'plans' && selectedPlan) || tab === 'orders') && <button type="button" className="button subtle small ops-back"
        onClick={() => onTab(tab === 'plans' ? 'plans' : 'overview')}>{tab === 'plans' ? '‹ 返回计划列表' : '‹ 返回运营总览'}</button>}
        <h2>{tabs[tab]}</h2></div>
      {tab === 'overview' && <div className="ops-heading-controls"><span className="ops-badge">全部授权门店</span>
        <div className="ops-window" role="group" aria-label="统计窗口">{([7, 28] as const).map(days => <button type="button"
          key={days} aria-pressed={windowDays === days} onClick={() => onWindow(days)}>近 {days} 天</button>)}</div>
      </div>}
    </header>
    {tab === 'overview' && <>
      <div className="ops-metrics ops-kpis" aria-label="平台运营指标">
        <button type="button" className="ops-card" onClick={() => openAssets({})}>
          <span><Store />接入门店<ArrowRight className="ops-drill-arrow" /></span><strong>{overview.connected}<small> 家</small></strong>
          <small>近 {windowDays} 天活跃 {overview.active} 家</small>
        </button>
        <button type="button" className="ops-card" onClick={() => onTab('plans')}>
          <span><ClipboardCheck />活动采纳率<ArrowRight className="ops-drill-arrow" /></span><strong>{overview.acceptanceRate === null ? '—' : percent.format(overview.acceptanceRate)}</strong>
          <small>{overview.plans.length ? `已采纳 ${overview.funnel.accepted} 次 · 已查看 ${overview.funnel.viewed} 次` : '暂无已发布活动 · 去发起'}</small>
        </button>
        <button type="button" className="ops-card" onClick={() => onTab('orders')}>
          <span><Wallet />AI 关联订货额<ArrowRight className="ops-drill-arrow" /></span><strong className="ops-money">{money(overview.confirmedOrderCents)}</strong>
          <small>去重后待确认 {money(overview.pendingDemandCents)}</small>
        </button>
        <button type="button" className="ops-card" onClick={() => openAssets({ segment: 'follow-up' })}>
          <span><ListChecks />待跟进门店<ArrowRight className="ops-drill-arrow" /></span><strong>{overview.followUpStores}<small> 家</small></strong>
          <small>共 {overview.followUpItems} 项问题</small>
        </button>
      </div>
      <div className="ops-overview-grid">
        <section className="ops-card ops-stack"><h3>门店经营与使用分层</h3>
          <div className="ops-segment-bar" aria-hidden="true">{Object.keys(segmentLabels).map(segment => {
            const count = overview.stores.filter(row => row.segment === segment).length;
            return count > 0 && <span key={segment} data-segment={segment} style={{ flexGrow: count }} />;
          })}</div>
          <ul className="ops-link-list">{(Object.keys(segmentLabels) as OperatingSegment[]).map(segment => <li key={segment}>
            <button type="button" onClick={() => openAssets({ segment })}><span className="ops-segment-dot" data-segment={segment} />
              <span>{segmentLabels[segment]}</span><strong>{overview.stores.filter(row => row.segment === segment).length} 家</strong><ArrowRight /></button>
          </li>)}</ul>
        </section>
        <section className="ops-card ops-stack"><div className="ops-section-heading"><h3>今日预警与人工跟进</h3>
          {overview.alerts.length > 0 && <button type="button" className="button subtle small" onClick={() => openAssets({ segment: 'follow-up' })}>查看待跟进门店</button>}</div>
          {!overview.alerts.length && <p className="ops-muted">暂无待人工跟进的预警。</p>}
          <ul className="ops-link-list">{overview.alerts.slice(0, 4).map(row => <li key={row.issueId ?? row.taskId}>
            <button type="button" data-issue-id={row.issueId} data-task-id={row.taskId} onClick={() => onStore(row.storeId,
              row.taskId ? { section: 'tasks', taskId: row.taskId } : { section: 'diagnosis' })}>
              <span className="ops-badge" data-tone={row.urgency !== 'plan' ? 'warning' : undefined}>{severityLabel[row.urgency]}</span>
              <span><strong>{row.title}</strong><small>{storeName(row.storeId)}</small></span><ArrowRight />
            </button>
          </li>)}</ul>
        </section>
        <section className="ops-card ops-stack"><h3>经营问题分布</h3>
          {!overview.problemDistribution.length && <p className="ops-muted">暂无待处理问题。</p>}
          <ul className="ops-distribution">{overview.problemDistribution.map(row => <li key={row.type}>
            <button type="button" onClick={() => openAssets({ problemType: row.type })}>
              <span>{row.label}</span><span className="ops-distribution-track" aria-hidden="true"><i style={{
                width: percent.format(row.items / overview.problemDistribution[0].items),
              }} /></span><strong>{row.items} 项 / {row.stores} 家</strong><ArrowRight />
            </button>
          </li>)}</ul>
        </section>
        <section className="ops-card ops-stack" aria-label="运营计划转化"><div className="ops-section-heading"><h3>运营计划转化</h3>
          {overview.plans.length > 0 && <span>{overview.plans.length} 项计划</span>}</div>
          {overview.plans.length ? <FunnelStages metrics={overview.funnel} /> : <>
            <p className="ops-muted">近 {windowDays} 天暂无已发布或执行中的活动。</p>
            <button className="button secondary small ops-start" onClick={() => onTab('opportunity')}>去经营机会发起<ArrowRight size={14} /></button>
          </>}
        </section>
        <section className="ops-card ops-stack"><h3>商品机会洞察</h3>
          {opportunities.length ? <ul className="ops-list">{Object.entries(opportunityLabels).map(([kind, label]) => {
            const visible = opportunities.filter(row => row.kind === kind);
            return visible.length > 0 && <li key={kind}><div><span>{label}</span>
              <small>{visible.map(row => row.product.name).join('、')}</small></div>
              <strong>{new Set(visible.flatMap(row => row.stores.map(store => store.storeId))).size} 家有需求</strong></li>;
          })}</ul> : <p className="ops-muted">暂无新的商品经营需求。</p>}
          <button className="button secondary small ops-start" onClick={() => onTab('opportunity')}>查看经营机会<ArrowRight size={14} /></button>
        </section>
        <section className="ops-card ops-stack"><h3>最新运营计划</h3>
          {recent && recentResource && recentMetrics ? <>
            <div className="ops-section-heading"><strong>{recentResource.name}</strong><span className="ops-badge">{planLabel[recent.status]}</span></div>
            {recent.status !== 'draft' && <div className="ops-coverage"><div><span>已进入执行</span>
              <strong>{recentMetrics.started} / {recentMetrics.reached} 家</strong></div>
              <progress max={recentMetrics.reached || 1} value={recentMetrics.started} aria-label="最新运营计划执行进度" />
            </div>}
            <button className="button secondary small ops-start" onClick={() => onPlan(recent)}>查看最新计划<ArrowRight size={14} /></button>
          </> : <p className="ops-muted">暂无运营计划。</p>}
        </section>
      </div>
    </>}
    {tab === 'opportunity' && <>
      {!opportunities.length && <p className="ops-card ops-muted">暂无新的商品经营需求。</p>}
      {Object.entries(opportunityLabels).map(([kind, label]) => {
        const group = opportunities.filter(row => row.kind === kind);
        if (!group.length) return null;
        return <section className="ops-stack" key={kind} aria-label={label}>
          <div className="ops-section-heading"><h3>{label}</h3><span>{group.length} 款商品</span></div>
          <div className="ops-resource-grid">{group.map(({ product, stores, resource, eligibleStores, plan }) => {
            const campaign = kind === 'inventory' || kind === 'new-product';
            return <article className="ops-card ops-resource ops-need" key={product.skuId} data-opportunity-kind={kind}
              data-sku={product.skuId} data-resource-id={resource?.resourceId}>
              <header><h4>{product.name}</h4><span className="ops-badge">{stores.length} 家有需求</span></header>
              <ul className="ops-link-list">{stores.map(store => <li key={store.storeId}>
                <button type="button" data-issue-id={store.issueId} onClick={() => onStore(store.storeId, kind === 'inventory' ? { section: 'diagnosis' } : undefined)}>
                  <span><strong>{store.name}</strong><small>{store.detail}</small></span><ArrowRight /></button>
              </li>)}</ul>
              <footer>
                <span className="ops-muted">{resource ? resource.name : '暂无适配资源，待运营安排'}
                  {campaign && resource && <small>{eligibleStores.length} 家适配活动</small>}</span>
                {resource && (campaign ?
                  <button className={`button ${plan ? 'secondary' : 'primary'} small`} disabled={!plan && !eligibleStores.length}
                    onClick={() => plan ? onPlan(plan) : draft(resource)}>{plan ? '查看已有计划' : '创建计划草稿'}<ArrowRight size={14} /></button> :
                  <button className="button secondary small" onClick={() => {
                    setHighlightedResource(resource.resourceId); onTab('resource');
                  }}>{kind === 'holiday' ? '查看保供服务' : '查看订货服务'}<ArrowRight size={14} /></button>)}
              </footer>
            </article>;
          })}</div>
        </section>;
      })}
    </>}
    {tab === 'resource' && <>
      <section className="ops-stack"><h3>基础供应服务</h3><div className="ops-service-grid">
        {catalog.filter(({ resource }) => !resource.initialPacks && !resource.expansion).map(({ resource }) =>
          <article className="ops-card ops-service" key={resource.resourceId} data-resource-id={resource.resourceId}
            data-highlighted={highlightedResource === resource.resourceId || undefined} tabIndex={-1}
            ref={highlightedResource === resource.resourceId ? focusResource : undefined}>
            <Truck size={20} aria-hidden="true" /><div><h4>{resource.name}</h4><p className="ops-muted">{resource.conditions}</p>
              <small>{resource.start && resource.end ? `${resource.start} 至 ${resource.end}` :
                resource.start ? `自 ${resource.start} 起` : resource.end ? `截至 ${resource.end}` : '常规供应'}</small>
            </div>
          </article>)}
      </div></section>
      <section className="ops-stack"><h3>专项运营资源</h3><div className="ops-resource-grid">
        {catalog.filter(({ resource }) => resource.initialPacks || resource.expansion === 'P2').map(({ resource, existing, eligible }) =>
          <ResourceCard key={resource.resourceId} state={state} resource={resource} existing={existing} eligible={eligible}
            onDraft={() => draft(resource)} onOpen={() => existing && onPlan(existing)} />)}
      </div></section>
    </>}
    {tab === 'plans' && (selectedPlan ? <PlanCard key={`${selectedPlan.planId}/${selectedPlan.revision}`}
      state={state} plan={selectedPlan} resource={state.resources.find(row => row.resourceId === selectedPlan.resourceId)!} execute={execute}
      latest={selectedPlan === latestResourcePlan(state.plans, selectedPlan.resourceId)}
      onRevision={() => draft(state.resources.find(row => row.resourceId === selectedPlan.resourceId)!, selectedPlan)} /> :
      <section className="ops-card ops-stack">
        {state.plans.length ? <div className="ops-table-wrap">
          <table className="ops-table ops-plan-list" aria-label="计划列表">
            <thead><tr><th scope="col">运营计划</th><th scope="col">周期</th><th scope="col">触达</th><th scope="col">采纳</th>
              <th scope="col">执行</th><th scope="col">复盘</th><th scope="col">操作</th></tr></thead>
            <tbody>{[...state.plans].reverse().map(plan => {
              const resource = state.resources.find(row => row.resourceId === plan.resourceId)!;
              const product = state.products.find(row => row.skuId === plan.skuIds[0]);
              const metrics = planFunnel(state, plan);
              const latest = plan === latestResourcePlan(state.plans, plan.resourceId);
              return <tr key={`${plan.planId}/${plan.revision}`} data-plan-row={plan.planId} data-plan-revision={plan.revision}>
                <th scope="row"><strong>{resource.name}</strong><small>{product?.name}</small>
                  <span className="ops-badge" data-tone={plan.status === 'draft' ? 'warning' : plan.status === 'published' ? 'success' : undefined}>
                    {planLabel[plan.status]}</span>{!latest && <span className="ops-badge">历史记录</span>}
                </th>
                <td>{plan.start}<small>至 {plan.end}</small></td>
                <td>{metrics.reached}</td><td>{metrics.accepted}</td><td>{metrics.started}</td><td>{metrics.reviewed}</td>
                <td><button className="button secondary small" onClick={() => onPlan(plan)}>查看详情<ArrowRight size={14} /></button></td>
              </tr>;
            })}</tbody>
          </table>
        </div> : <p className="ops-muted">暂无运营计划。可从「经营机会」或「资源与策略」发起活动。</p>}
        <button className="button secondary small ops-start" onClick={() => onTab('opportunity')}>查看经营机会<ArrowRight size={14} /></button>
      </section>)}
    {tab === 'assets' && <StoreAssets state={state} overview={overview} onStore={onStore} filter={assetFilter}
      onFilter={setAssetFilter} onPlan={onPlan} />}
    {tab === 'orders' && <>
      <section className="ops-card ops-stack">
        <div className="ops-section-heading"><h3>已确认 AI 关联订单</h3><strong className="ops-money">{money(overview.confirmedOrderCents)}</strong></div>
        <p className="ops-muted">近 {windowDays} 天 · 按未取消的关联商品行统计</p>
        {!overview.orderDetails.length ? <p className="ops-muted">当前窗口暂无已确认的关联订单。</p> : <div className="ops-table-wrap">
          <table className="ops-table" aria-label="已确认 AI 关联订单">
            <thead><tr><th scope="col">门店</th><th scope="col">确认时间</th><th scope="col">关联商品</th>
              <th scope="col">状态</th><th scope="col">金额</th><th scope="col">操作</th></tr></thead>
            <tbody>{overview.orderDetails.map(row => <tr key={row.orderId} data-order-id={row.orderId}>
              <th scope="row">{storeName(row.storeId)}</th><td>{formatSimulationTime(row.confirmedAt)}</td>
              <td>{row.lines.map(line => {
                const product = state.products.find(item => item.skuId === line.skuId)!;
                return <div key={line.skuId}>{product.name} {line.units - line.cancelledUnits} {product.retailUnit}</div>;
              })}</td>
              <td>{orderLabel[row.status]}</td><td>{money(row.amountCents)}</td>
              <td><button className="button secondary small" onClick={() => onStore(row.storeId, { section: 'tasks', orderId: row.orderId })}>查看订单</button></td>
            </tr>)}</tbody>
          </table>
        </div>}
      </section>
      <section className="ops-card ops-stack">
        <div className="ops-section-heading"><h3>去重后待确认需求</h3><strong className="ops-money">{money(overview.pendingDemandCents)}</strong></div>
        {!overview.purchaseDemand.length ? <p className="ops-muted">暂无待确认的采购需求。</p> : <div className="ops-table-wrap">
          <table className="ops-table" aria-label="去重后待确认需求">
            <thead><tr><th scope="col">门店</th><th scope="col">建议</th><th scope="col">建议数量</th><th scope="col">金额</th></tr></thead>
            <tbody>{overview.purchaseDemand.map(row => <tr key={row.recommendationId} data-recommendation-id={row.recommendationId}>
              <th scope="row">{storeName(row.storeId)}</th><td>{row.title}</td><td>{row.purchase.recommendedPacks} 箱</td><td>{money(row.purchase.amountCents)}</td>
            </tr>)}</tbody>
          </table>
        </div>}
      </section>
    </>}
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

function StoreAssets({ state, overview, onStore, filter, onFilter, onPlan }: {
  state: BusinessState; overview: Overview; onStore: (storeId: StoreId) => void; filter: AssetFilter;
  onFilter: (filter: AssetFilter) => void; onPlan: (plan: OperationsPlan) => void;
}) {
  const [region, setRegion] = useState('');
  const [format, setFormat] = useState('');
  const [dataCondition, setDataCondition] = useState('');
  const matchesFilters = (row: { region: string; format: string }) => (!region || row.region === region) && (!format || row.format === format);
  const samples = state.peerSamples.filter(matchesFilters);
  const stores = overview.stores
    .filter(status => (!filter.segment || (filter.segment === 'follow-up' ? status.followUp : status.segment === filter.segment)) &&
      (!filter.problemType || overview.alerts.some(row => row.kind === filter.problemType && row.storeId === status.storeId)))
    .map(status => ({ ...selectStoreFacts(state, status.storeId, 'admin'), status }))
    .filter(row => matchesFilters(row.store) &&
      (!dataCondition || (dataCondition === 'ready') === (row.assortmentCount !== null && (row.effectiveCount ?? 0) > 0)));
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
      <label className="r2-field">按经营分层筛选<select value={filter.segment ?? ''} onChange={event =>
        onFilter({ segment: (event.target.value || undefined) as AssetFilter['segment'] })}>
        <option value="">全部分层</option><option value="follow-up">有待跟进问题</option>
        {Object.entries(segmentLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      {filter.problemType && <div className="ops-asset-problem"><span>经营问题：{overview.problemDistribution.find(row => row.type === filter.problemType)?.label ?? '当前没有匹配问题'}</span>
        <button type="button" className="button subtle small" onClick={() => onFilter({ segment: filter.segment })}>清除问题筛选</button></div>}
    </div>
    <section className="ops-stack">
      <div className="ops-section-heading"><h3>可操作门店</h3><span>{stores.length} 家</span></div>
      {!stores.length && <p className="ops-card ops-muted">没有符合筛选条件的门店。</p>}
      <div className="ops-store-cards">{stores.map(facts => {
        const { storeId, name, authorization } = facts.store;
        const { segment, latestActivity, alertCount } = facts.status;
        const coverage = facts.assortmentCount ? facts.effectiveCount! / facts.assortmentCount : null;
        return <article className="ops-card ops-store-card" key={storeId} data-asset-store={storeId} data-segment={segment}>
          <header><div className="ops-section-heading"><h4>{name}</h4><span className="ops-badge" data-tone={segmentTone[segment]}>{segmentLabels[segment]}</span></div>
            <p className="ops-muted">{facts.store.region} · {facts.store.format} · {facts.store.areaM2} ㎡</p></header>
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
          <div className="ops-store-activity"><span className="ops-muted">最近活动</span>
            {latestActivity ? <button className="ops-inline-link" type="button" onClick={() => onPlan(latestActivity)}>
              {latestActivity.name} · {responseLabel[latestActivity.status]}</button> :
              <span>{facts.canSeeOperations && facts.canSeeLedger ? '暂无参与记录' : '活动明细未授权'}</span>}
          </div>
          <footer><span className="ops-muted">{facts.canSeeLedger || alertCount ? `待跟进 ${alertCount} 项` : '问题数未授权'}</span>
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
      <StoreDisclosure className="ops-sample-disclosure" title="参照门店样本明细">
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
      </StoreDisclosure>
    </section>
  </>;
}

function ResourceCard({ state, resource, eligible, existing, onDraft, onOpen }: {
  state: BusinessState; resource: PlatformResource; eligible: number; existing?: PlatformPlan;
  onDraft: () => void; onOpen: () => void;
}) {
  const product = state.products.find(row => row.skuId === resource.skuIds[0]);
  const today = simulationDay(state.clock.now);
  const available = resource.status === 'available' && (!resource.start || today >= resource.start) && (!resource.end || today <= resource.end);
  const Icon = resource.initialPacks ? Package : Megaphone;
  return <article className="ops-card ops-resource" data-resource-id={resource.resourceId}>
    <header><div className="ops-resource-title"><Icon size={18} aria-hidden="true" /><h4>{resource.name}</h4></div>
      <div className="ops-badges"><span className="ops-badge">{resource.initialPacks ? '新品试卖' : '促销扩展'}</span>
        <span className="ops-badge" data-tone={available ? 'success' : undefined}>{available ? '可用' : '暂不可用'}</span></div></header>
    <p className="ops-muted">{product?.name} · {resource.conditions}</p>
    <dl className="ops-resource-values">
        {(resource.start || resource.end) && <div><dt>可用日期</dt><dd>{resource.start && resource.end ?
          `${resource.start} 至 ${resource.end}` : resource.start ? `自 ${resource.start} 起` : `截至 ${resource.end}`}</dd></div>}
        <div><dt>周期</dt><dd>{resource.trialDays ?? 7} 天</dd></div>
        {resource.packPriceCents != null && <div><dt>供货价</dt><dd>{money(resource.packPriceCents)}/箱</dd></div>}
        {resource.sellThroughTarget != null && <div><dt>售罄率目标</dt><dd>≥ {percent.format(resource.sellThroughTarget)}</dd></div>}
    </dl>
    {(resource.initialPacks || resource.expansion === 'P2') && <footer>
      <span className="ops-muted">{eligible} 家适配门店{existing && ` · 关联计划${planLabel[existing.status]}`}</span>
      <button className={`button ${existing ? 'secondary' : 'primary'} small`} onClick={existing ? onOpen : onDraft} disabled={!existing && !available}>
        {existing ? '查看已有计划' : '创建计划草稿'}<ArrowRight size={14} />
      </button>
    </footer>}
  </article>;
}

function FunnelStages({ metrics }: { metrics: Funnel }) {
  const stages = { 触达: metrics.reached, 查看: metrics.viewed, 采纳: metrics.accepted, 执行: metrics.started, 完成: metrics.completed, 复盘: metrics.reviewed };
  const maxStage = Math.max(1, ...Object.values(stages));
  return <>
    <dl className="ops-funnel-stages" aria-label="主转化漏斗">{Object.entries(stages).map(([label, value], index) => <div key={label}
      style={{ '--ops-step': `${index * 6}px`, '--ops-stage': `${(value / maxStage) * 100}%` } as CSSProperties}>
      <dt>{label}</dt><dd>{value}<span className="ops-funnel-track" aria-hidden="true"><i /></span></dd>
    </div>)}</dl>
    <div className="ops-funnel-branch" aria-label="查看后分支"><span>查看后分支</span>
      <span className="ops-badge" data-tone="warning">待决定 {metrics.pendingDecision}</span><span className="ops-badge">已拒绝 {metrics.declined}</span></div>
  </>;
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
  const promotion = resource.expansion === 'P2';
  const goal = resource.sellThroughTarget === undefined ? null : percent.format(resource.sellThroughTarget);
  const metrics = planFunnel(state, plan);
  const promotionReviews = promotion ? metrics.details.flatMap(detail => detail.evaluations.flatMap(evaluation => {
    const store = state.stores.find(row => row.store.storeId === detail.storeId)!.store;
    return evaluation.status === 'evaluated' && evaluation.promotion ?
      [{ store, taskId: evaluation.taskId, result: evaluation.promotion }] : [];
  })) : [];
  const totals = { 采纳率: metrics.acceptanceRate === null ? '—' : percent.format(metrics.acceptanceRate), 草稿金额: money(metrics.draftCents),
    已确认采购: money(metrics.confirmedCents), 实收金额: money(metrics.receivedCents) };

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
        <div className="ops-section-heading"><h4>转化漏斗</h4><span aria-label="匹配与实际触达">符合匹配 {metrics.eligible} 家 · 实际触达 {metrics.reached} 家</span></div>
        <FunnelStages metrics={metrics} />
        <dl className="ops-funnel-totals">{Object.entries(totals).map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <small>采纳率按已采纳门店数除以已查看门店数计算。</small>
      </section>
      <section className="ops-card ops-stack">
        <h4>门店执行明细</h4>
        <div className="ops-table-wrap">
          <table className="ops-table" aria-label="门店执行明细">
            <thead><tr><th scope="col">门店</th><th scope="col">当前进度</th><th scope="col">拒绝原因</th><th scope="col">订单金额</th>
              <th scope="col">实收金额</th>{trial && <th scope="col">试卖售罄率</th>}{promotion && <th scope="col">促销销量</th>}</tr></thead>
            <tbody>{metrics.responses.map(response => {
              const ledger = state.stores.find(row => row.store.storeId === response.storeId)!;
              const detail = metrics.details.find(row => row.storeId === response.storeId)!;
              const canSeePurchase = ledger.store.authorization.includes('purchase');
              const activeTask = detail.tasks.find(row => row.status === 'working' || row.status === 'completed');
              const evaluation = activeTask?.type === 'trial' ? trialEvaluation(ledger, activeTask, state.clock.now) :
                activeTask?.type === 'promotion' ? promotionEvaluation(ledger, activeTask, state.clock.now) : undefined;
              const progress = evaluation?.status === 'evaluated' ? '已复盘' : evaluation?.status === 'ready' ? '待复盘' :
                activeTask ? (trial ? '已开始试卖' : activeTask.status === 'completed' ?
                  evaluation?.status === 'observing' ? '已完成 · 观察中' : '已完成' : '执行中') : responseLabel[response.status];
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
                {promotion && <td>{evaluation?.status === 'evaluated' && evaluation.promotion ?
                  `${evaluation.promotion.sold} ${product.retailUnit}` : '—'}</td>}
              </tr>;
            })}</tbody>
          </table>
        </div>
        {metrics.responses.length === 0 && <p className="ops-muted">暂无可查看的触达记录。</p>}
      </section>
      {promotion && promotionReviews.length > 0 && <section className="ops-card ops-stack" aria-label="促销复盘成效">
        <h4>促销复盘成效</h4>
        {promotionReviews.map(({ store, taskId, result }) => <article className="ops-stack ops-promotion-result" key={taskId} data-promotion-store={store.storeId}>
          <strong>{store.name} · {product.name}</strong>
          <dl className="ops-review-values">
            <div><dt>对照期销量</dt><dd>{result.baselineUnits} {product.retailUnit}</dd></div>
            <div><dt>活动期销量</dt><dd>{result.sold} {product.retailUnit}</dd></div>
            <div><dt>销量变化</dt><dd>{result.unitChange > 0 && '+'}{result.unitChange} {product.retailUnit}</dd></div>
            <div><dt>增长率</dt><dd>{result.growthRate === null ? '—' : percent.format(result.growthRate)}</dd></div>
            <div><dt>库存变化</dt><dd>{result.startingUnits} → {result.endingUnits} {product.retailUnit}</dd></div>
            <div><dt>库存减少比例</dt><dd>{result.inventoryDecreaseRate === null ? '—' : percent.format(result.inventoryDecreaseRate)}</dd></div>
            <div><dt>销售额</dt><dd>{money(result.revenueCents)}</dd></div>
            {result.costCents !== undefined && <div><dt>已售商品成本</dt><dd>{money(result.costCents)}</dd></div>}
            {result.grossProfitCents !== undefined && <div><dt>已售毛利</dt><dd>{money(result.grossProfitCents)}</dd></div>}
            {result.addedPurchaseCents !== undefined && <div><dt>新增采购</dt><dd>{money(result.addedPurchaseCents)}</dd></div>}
          </dl>
          {!!result.receivedUnits && <p className="ops-muted">观察期入库 {result.receivedUnits} {product.retailUnit}</p>}
          {!!result.stockAdjustmentUnits && <p className="ops-muted">观察期另有库存调整 {result.stockAdjustmentUnits > 0 && '+'}{result.stockAdjustmentUnits} {product.retailUnit}</p>}
        </article>)}
      </section>}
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
          </dl> : <p className="ops-muted">{row.reason}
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
          <div><dt>反馈指标</dt><dd>{['符合匹配', '触达', '查看', '采纳', trial ? '开始试卖' : '开始执行', '完成', '已复盘',
            '待决定', '拒绝', ...Object.keys(totals), ...(trial ? ['试卖售罄率'] : [])].join('、')}。</dd></div>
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
