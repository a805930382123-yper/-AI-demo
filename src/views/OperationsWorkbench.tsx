import { useState } from 'react';
import type { BusinessState } from '../domain/businessState';
import { latestResourcePlan, matchResource } from '../domain/platform';
import { peerBenchmark } from '../domain/trialContext';
import type { PlatformPlan, PlatformResource, StoreId } from '../domain/types';
import { planFunnel, platformMatchDetails, platformOverview } from '../selectors/operations';
import { selectStoreFacts } from '../selectors/storeFacts';
import type { ExecuteCommand } from './InventoryWorkbench';
import './operations.css';

export const operationsId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
export const money = (cents: number) => `¥${(cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
const planLabel = { draft: '草稿', published: '已发布', withdrawn: '已撤回', running: '执行中', ended: '已结束', expired: '已过期' };
const matchLabel = { eligible: '适配', pending: '待核验', excluded: '排除' };
const responseLabel = { unseen: '待查看', viewed: '已查看', accepted: '已采纳', declined: '已拒绝' };
export type OperationsTab = 'overview' | 'opportunity' | 'resource' | 'plans' | 'assets' | 'permissions';

export default function OperationsWorkbench({ state, execute, onStore, tab, onTab }: {
  state: BusinessState; execute: ExecuteCommand; onStore: (storeId: StoreId) => void;
  tab: OperationsTab; onTab: (tab: OperationsTab) => void;
}) {
  const [region, setRegion] = useState('');
  const [format, setFormat] = useState('');
  const [dataCondition, setDataCondition] = useState('');
  const [selectedPlan, setSelectedPlan] = useState<string>();
  const tabs = { overview: '运营总览', opportunity: '经营机会', resource: '资源与策略', plans: '执行与成效', assets: '门店资产', permissions: '数据与权限' } as const;
  const overview = platformOverview(state);
  const resources = state.resources.filter(row => tab !== 'opportunity' || (row.initialPacks &&
    (latestResourcePlan(state.plans, row.resourceId) || matchResource(state, row).some(match => match.status === 'eligible'))));
  const draft = (resource: PlatformResource, previous?: PlatformPlan) => {
    if (execute({ type: 'draft-platform-plan', resourceId: resource.resourceId, origin: previous?.origin ?? (tab === 'opportunity' ? 'opportunity' : 'resource'),
      planId: previous?.planId, revision: previous?.revision, commandId: operationsId() })) onTab('plans');
  };
  return <section aria-label="彩华运营工作台">
    <div className="fact-overview"><h2>{tabs[tab]}</h2></div>
    {tab === 'overview' && <>
      <dl className="r5-metrics">
        <div><dt>授权接入门店</dt><dd>{overview.connected}</dd></div><div><dt>已实际操作门店</dt><dd>{overview.active}</dd></div>
        <div><dt>可读有效货盘门店</dt><dd>{overview.ready}</dd></div><div><dt>待解决问题</dt><dd>{overview.problems.length}</dd></div>
        <div><dt>待确认采购建议</dt><dd>{overview.purchaseDemand.length}</dd></div><div><dt>只读参照样本</dt><dd>{overview.samples}</dd></div>
      </dl>
      <details className="r4-panel"><summary>问题分布</summary>{overview.problems.map(issue => <p key={issue.issueId}>{issue.title} · {issue.issueId}</p>)}</details>
      <details className="r4-panel"><summary>门店采购需求</summary>{overview.purchaseDemand.map(rec => <p key={rec.recommendationId}>
        {rec.title} · {rec.purchase!.recommendedPacks} 箱 · {money(rec.purchase!.amountCents)} · {rec.recommendationId}
      </p>)}</details>
      <button className="button secondary small" onClick={() => onTab('plans')}>查看计划漏斗</button>
    </>}
    {(tab === 'opportunity' || tab === 'resource') && <>
      {resources.length === 0 && <p className="fact-empty">暂无符合条件的经营机会。</p>}
      {resources.map(resource => {
        const existing = latestResourcePlan(state.plans, resource.resourceId);
        return <details className="r4-panel" key={resource.resourceId} data-resource-id={resource.resourceId}>
          <summary><strong>{resource.name}</strong><span>{resource.expansion === 'P2' ? 'P2' : resource.status === 'available' ? '可用' : '不可用'}</span></summary>
          <p>{resource.resourceId} · {resource.conditions}</p>
          {(resource.initialPacks || resource.expansion === 'P2') && <>
            <MatchRows matches={platformMatchDetails(state, resource, matchResource(state, resource))} />
            {existing ? <button className="button secondary small" onClick={() => { setSelectedPlan(existing.planId); onTab('plans'); }}>查看已有计划</button> :
              <button className="button primary small" onClick={() => draft(resource)}>创建计划草稿</button>}
          </>}
        </details>;
      })}
    </>}
    {tab === 'plans' && <>
      {!state.plans.length && <p className="fact-empty">暂无运营计划，可从机会中心或资源池发起。</p>}
      {[...state.plans].reverse().map(plan => {
        const current = latestResourcePlan(state.plans, plan.resourceId);
        return <PlanCard key={`${plan.planId}/${plan.revision}`} state={state} plan={plan} execute={execute}
          latest={plan === current} selected={plan === current && selectedPlan === plan.planId} historical={plan.planId !== current?.planId}
          onRevision={() => draft(state.resources.find(row => row.resourceId === plan.resourceId)!, plan)} />;
      })}
    </>}
    {tab === 'assets' && <>
      <div className="r6-filters">
        <label className="r2-field">按区域筛选<select value={region} onChange={event => setRegion(event.target.value)}>
          <option value="">全部区域</option>{[...new Set([...state.stores.map(row => row.store.region), ...state.peerSamples.map(row => row.region)])].map(row => <option key={row}>{row}</option>)}
        </select></label>
        <label className="r2-field">按业态筛选<select value={format} onChange={event => setFormat(event.target.value)}>
          <option value="">全部业态</option>{[...new Set(state.stores.map(row => row.store.format))].map(row => <option key={row}>{row}</option>)}
        </select></label>
        <label className="r2-field">按数据条件筛选<select value={dataCondition} onChange={event => setDataCondition(event.target.value)}>
          <option value="">全部数据条件</option><option value="ready">有效货盘</option><option value="onboarding">待完善或授权</option>
        </select></label>
      </div>
      <h3>可操作门店 · {state.stores.length} 家</h3>
      <div className="ops-store-cards">{state.stores.filter(row => row.store.authorization.length && (!region || row.store.region === region) && (!format || row.store.format === format) &&
        (!dataCondition || (dataCondition === 'ready') === (row.store.authorization.includes('ledger') && row.inventory.some(item => item.total.quality === 'effective')))).map(row => {
        const facts = selectStoreFacts(state, row.store.storeId, 'admin');
        return <article className="r4-panel" key={row.store.storeId}><h4>{row.store.name}</h4>
          <small>{row.store.region}</small>
          <p>{row.store.storeId} · {row.store.format} · {row.store.areaM2} ㎡</p>
          <p>{facts.canSeeLedger ? `已核实 ${facts.effectiveCount} 款` : '货盘未授权'} · {facts.canSeePurchase ? '采购已授权' : '采购未授权'} · {facts.canSeeOperations ? '运营已授权' : '运营未授权'}</p>
          <button className="button secondary small" onClick={() => onStore(row.store.storeId)}>查看门店档案</button>
        </article>;
      })}</div>
      <h3>只读合成样本 · {overview.samples} 家</h3>
      <p>彩华内部 {state.peerSamples.filter(row => row.source === 'internal').length} 家，外部可比 {state.peerSamples.filter(row => row.source === 'external').length} 家。</p>
      {state.products.filter(product => state.peerSamples.some(sample => sample.observations.some(row => row.skuId === product.skuId))).map(product => {
        const result = peerBenchmark(state, product.skuId, '社区便利店');
        return <p key={product.skuId}>{product.name} · 经营 {result.operated.length}/{result.total} · 周销量中位数 {result.median ?? '—'} {product.retailUnit}</p>;
      })}
      <details className="r4-panel"><summary>样本数据</summary>{state.peerSamples.filter(row => (!region || row.region === region) && (!format || row.format === format)).map(row =>
        <p className="r4-simple" key={row.sampleId}>{row.sampleId} · {row.source === 'internal' ? '内部' : '外部'} · {row.region} · {row.format} · {row.areaM2} ㎡ · {row.observations.map(item =>
          `${state.products.find(product => product.skuId === item.skuId)?.name} ${item.operated ? (item.weeklyUnits ?? '未知') + '／周' : '未经营'}`).join(' · ')}</p>)}</details>
    </>}
    {tab === 'permissions' && <>
      <p className="fact-empty">模拟授权由门店在「我的」修改。已撤回范围会从彩华明细和相关指标中移除。</p>
      {state.stores.filter(row => row.store.authorization.length > 0).map(row => {
        const facts = selectStoreFacts(state, row.store.storeId, 'admin');
        return <article className="r4-panel" key={row.store.storeId}><h3>{row.store.name}</h3>
          <p>运营 {facts.canSeeOperations ? '已授权' : '未授权'} · 货盘 {facts.canSeeLedger ? '已授权' : '未授权'} · 采购 {facts.canSeePurchase ? '已授权' : '未授权'} · 建档 {facts.canSeeOnboarding ? '已授权' : '未授权'}</p>
          <p>{facts.canSeeLedger ? `${row.store.dataSources.join('、') || '暂无'} · 已核实 ${facts.effectiveCount} 款` :
            facts.canSeeOnboarding ? '仅显示授权的建档状态。' : '当前不可读取建档状态。'}</p>
        </article>;
      })}
    </>}
  </section>;
}

function MatchRows({ matches }: { matches: ReturnType<typeof platformMatchDetails> }) {
  return <div>{matches.map(row => <div className="r4-simple" key={row.storeId} data-match-status={row.status} data-match-store={row.storeId}>
    <strong>{row.storeName} · {matchLabel[row.status]}</strong>
    <p>{row.reason}{row.packs ? ` 建议 ${row.packs} 箱。` : ''}</p>
    {row.evidenceRefs.length > 0 && <small>{row.evidenceRefs.join(' · ')}</small>}
  </div>)}</div>;
}

function PlanCard({ state, plan, execute, latest, selected, historical, onRevision }: {
  state: BusinessState; plan: PlatformPlan; execute: ExecuteCommand; latest: boolean; selected: boolean; historical: boolean; onRevision: () => void;
}) {
  const [targets, setTargets] = useState(plan.targetStores);
  const { planId, revision } = plan;
  const resource = state.resources.find(row => row.resourceId === plan.resourceId)!;
  const matches = platformMatchDetails(state, resource, latest && plan.status === 'draft' ? matchResource(state, resource) : plan.matches);
  const metrics = planFunnel(state, plan);
  const funnel = { 符合: metrics.eligible, 触达: metrics.reached, 查看: metrics.viewed, 采纳: metrics.accepted, 拒绝: metrics.declined,
    [resource.initialPacks ? '开始试卖' : '开始执行']: metrics.started, 已复盘: metrics.reviewed,
    采纳率: metrics.acceptanceRate === null ? '—' : `${metrics.acceptanceRate * 100}%`,
    草稿金额: money(metrics.draftCents), 已确认采购: money(metrics.confirmedCents), 实收金额: money(metrics.receivedCents) };
  return <details className="r4-panel" open={selected || (latest && plan.status === 'draft') ? true : undefined} data-plan-id={planId} data-plan-revision={revision}>
    <summary><strong>{resource.name} · v{revision}</strong><span>{historical ? '历史记录' : planLabel[plan.status]}</span></summary>
    <p>{planId} · {plan.origin === 'opportunity' ? '需求驱动' : '资源驱动'} · {plan.start} 至 {plan.end}</p>
    <p>彩华商业推广 · {resource.trialDays ?? 7} 天{resource.packPriceCents ? ` · ${money(resource.packPriceCents)}/箱` : ''}</p>
    <MatchRows matches={matches} />
    {latest && plan.status === 'draft' && <>
      <fieldset className="r5-fieldset"><legend>发布目标门店</legend>{matches.filter(row => row.status === 'eligible').map(row =>
        <label className="r2-check" key={row.storeId}><input type="checkbox" checked={targets.includes(row.storeId)} onChange={event =>
          setTargets(event.target.checked ? [...targets, row.storeId] : targets.filter(id => id !== row.storeId))} />
          {state.stores.find(ledger => ledger.store.storeId === row.storeId)!.store.name}</label>)}</fieldset>
      <section className="r4-simple" aria-label="发布前核对">
        <h3>发布前核对</h3>
        <p><strong>预期目标</strong> · {resource.sellThroughTarget === undefined ? '该资源未设置量化目标。' :
          `试卖结束时售罄率至少 ${new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 2 }).format(resource.sellThroughTarget)}。`}</p>
        <p><strong>反馈指标</strong> · {Object.keys(funnel).join('、')}{resource.initialPacks ? '、试卖售罄率' : ''}。</p>
        <small>采纳率按已采纳门店数除以已查看门店数计算。</small>
      </section>
      <button className="button primary small" disabled={!targets.some(id => matches.some(row => row.storeId === id && row.status === 'eligible'))} onClick={() =>
        execute({ type: 'publish-platform-plan', planId, revision, targetStores: targets.filter(id => matches.some(row => row.storeId === id && row.status === 'eligible')),
          commandId: operationsId() })}>确认发布</button>
    </>}
    {latest && (plan.status === 'draft' || plan.status === 'published') && <button className="button subtle small" onClick={() =>
      execute({ type: 'withdraw-platform-plan', planId, revision, commandId: operationsId() })}>撤回此版本</button>}
    {latest && plan.status === 'withdrawn' && <button className="button secondary small" onClick={onRevision}>创建下一版本</button>}
    {plan.status !== 'draft' && <>
      <dl className="r5-metrics" aria-label="计划漏斗">
        {Object.entries(funnel).map(([name, value]) =>
          <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      <details className="r4-panel"><summary>触达与执行明细</summary>{metrics.responses.map(response => {
        const detail = metrics.details.find(row => row.storeId === response.storeId);
        return <div className="r4-simple" key={response.storeId}><strong>{response.storeId} · {responseLabel[response.status]}</strong>
          {response.reason && <p>{response.reason}</p>}<small>{[response.viewedEventId, response.eventId].filter(Boolean).join(' · ')}</small>
          {detail?.orders.map(row => <p key={row.orderId}>订单 {row.orderId} · {row.status}</p>)}
          {detail?.tasks.map(row => <p key={row.taskId}>任务 {row.taskId} · {row.status}</p>)}
          {detail?.evaluations.map(row => <p key={row.evaluationId}>复盘 {row.evaluationId} · 售罄 {row.actual === null ? '—' : `${row.actual * 100}%`}</p>)}
        </div>;
      })}</details>
    </>}
  </details>;
}
