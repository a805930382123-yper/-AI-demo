import { useState } from 'react';
import { ArrowLeft, Boxes, ChartNoAxesCombined, Megaphone, Store } from 'lucide-react';
import { matchResource, selectOperatorPlan, selectOperatorPlans, selectPlanFunnel } from '../domain/platform';
import { addDays, businessDate } from '../domain/time';
import { selectTrialAssessment } from '../domain/trial';
import type { BusinessState, PlatformPlan, PlatformResource, SkuId, StoreId } from '../domain/types';
import { operatorStoreLabel } from '../selectors/business';
import { TrialAssessmentCard } from './EvaluationView';
import type { Run } from './InventoryView';
import { Alert, Badge, Empty, RowButton, Stat, formatCents, newCommandId } from './shared';

type Entry = 'demand' | 'resource' | 'execution';
type ActionNotice = { text: string; error?: boolean };
const resourceTypes: Record<PlatformResource['type'], string> = { regular: '日常订货', seasonal: '节日资源', trial: '新品试卖', promotion: '促销资源' };
const planStatus: Record<PlatformPlan['status'], string> = {
  draft: '草稿', published: '已发布', active: '执行中', complete: '已结束', withdrawn: '已撤回', expired: '已过期',
};
const matchLabels = { eligible: '适配', verify: '待核验', ineligible: '暂不适配' } as const;
const responseLabels = {
  unseen: '待查看', seen: '已查看', accepted: '已采纳', active: '试卖中', complete: '已完成',
  declined: '已拒绝', deferred: '已暂缓', cancelled: '已取消',
};
const sourceLabels = { demand: '需求驱动', resource: '资源驱动' };
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
const displayedAmount = (amount: number | null) => amount === null ? '—' : formatCents(amount);
type PlanTerms = NonNullable<PlatformPlan['terms']>;

const termsFields = [
  { name: 'boxPriceCents', label: '试卖箱报价（元）', monetary: true },
  { name: 'promoPriceCents', label: '促销活动价（元）', monetary: true },
  { name: 'requiredBudgetCents', label: '活动预算要求（元）', monetary: true },
  { name: 'requiredSpaceUnits', label: '活动空间要求（件）', monetary: false },
  { name: 'targetPercent', label: '售罄率目标（%）', monetary: false },
] as const;

function ResourceFacts({ state, resource, terms }: { state: BusinessState; resource: PlatformResource; terms?: PlanTerms }) {
  const boxes = terms?.boxPriceCents ?? resource.costPerPackCents;
  const target = terms?.targetPercent ?? resource.salesTargetPercent;
  return <dl className="demo-data-list">
    <div><dt>关联商品</dt><dd>{(terms?.skuId ? [terms.skuId] : resource.skuIds).map(id => state.products[id].name).join('、')}</dd></div>
    {boxes !== undefined && <div><dt>资源价格</dt><dd>{formatCents(boxes)} / 箱</dd></div>}
    {terms?.promoPriceCents !== undefined && <div><dt>促销活动价</dt><dd>{formatCents(terms.promoPriceCents)}</dd></div>}
    {terms?.requiredBudgetCents !== undefined && <div><dt>活动预算要求</dt><dd>{formatCents(terms.requiredBudgetCents)}</dd></div>}
    {terms?.requiredSpaceUnits !== undefined && <div><dt>活动空间要求</dt><dd>{terms.requiredSpaceUnits} 件</dd></div>}
    {resource.trialDays !== undefined && <div><dt>试卖周期</dt><dd>{resource.trialDays} 天</dd></div>}
    {resource.firstTrialPacks !== undefined && <div><dt>首次试卖参考</dt><dd>{resource.firstTrialPacks} 箱</dd></div>}
    {target !== undefined && <div><dt>售罄率目标</dt><dd>{target}%</dd></div>}
    {resource.conditions?.map(condition => <div key={condition}><dt>参与条件</dt><dd>{condition}</dd></div>)}
    {terms?.participationNotes && <div><dt>补充参与条件</dt><dd>{terms.participationNotes}</dd></div>}
    {terms?.feedbackMetric && <div><dt>复盘反馈指标</dt><dd>{terms.feedbackMetric}</dd></div>}
  </dl>;
}

function PlanMatches({ matches, selected, change }: {
  matches: ReturnType<typeof matchResource>; selected: StoreId[]; change: (id: StoreId, checked: boolean) => void;
}) {
  return <div className="demo-stack" aria-label="适配结果">
    <div className="demo-heading"><h3>适配结果</h3><Badge tone="neutral">{matches.filter(item => item.status === 'eligible').length} 家适配</Badge></div>
    <ul className="demo-row-list demo-plain-list">
      {matches.map(item => <li className="demo-stack" key={item.storeId} aria-label={item.storeName}>
        <div className="demo-heading">
          <label className="demo-inline"><input type="checkbox" checked={selected.includes(item.storeId)} disabled={item.status !== 'eligible'}
            onChange={event => change(item.storeId, event.currentTarget.checked)} /> {item.storeName}</label>
          <Badge tone={item.status === 'eligible' ? '' : item.status === 'verify' ? 'warning' : 'neutral'}>{matchLabels[item.status]}</Badge>
        </div>
        {item.evidence.length > 0 && <dl className="demo-data-list">{item.evidence.map(({ label, value }, index) =>
          <div key={`${label}:${index}`}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
        {item.reasons.map(reason => <p key={reason}>{reason}</p>)}
        {item.packs !== undefined && item.amountCents !== undefined && <p>建议试卖 {item.packs} 箱 · {formatCents(item.amountCents)}</p>}
      </li>)}
    </ul>
  </div>;
}

function PlanComposer({ state, resource, entry, plan, run, onBack, onSaved }: {
  state: BusinessState; resource: PlatformResource; entry: 'demand' | 'resource'; plan?: PlatformPlan; run: Run;
  onBack: () => void; onSaved: (id: string) => void;
}) {
  const nextDay = businessDate(addDays(state.clock.now, 1));
  const [name, setName] = useState(plan?.name ?? resource.name);
  const [start, setStart] = useState(plan?.startsOn ?? (resource.startsOn && resource.startsOn > nextDay ? resource.startsOn : nextDay));
  const [end, setEnd] = useState(plan?.endsOn ?? resource.endsOn ?? businessDate(addDays(state.clock.now, resource.trialDays ?? 7)));
  const [notice, setNotice] = useState<ActionNotice>();
  const [sku, setSku] = useState<SkuId | ''>(plan?.terms?.skuId ?? '');
  const [participationNotes, setParticipationNotes] = useState(plan?.terms?.participationNotes ?? '');
  const [feedbackMetric, setFeedbackMetric] = useState(plan?.terms?.feedbackMetric ?? '');
  const shownFields = termsFields.filter(field => field.name === 'promoPriceCents' ? resource.type === 'promotion' : resource.type === 'trial');
  const [termInput, setTermInput] = useState(() => Object.fromEntries(shownFields.map(field => {
    const value = plan?.terms?.[field.name];
    return [field.name, value === undefined ? '' : String(field.monetary ? value / 100 : value)];
  })));
  const numericTerms: PlanTerms = {};
  const invalidTerms = shownFields.some(field => {
    const value = termInput[field.name]?.trim();
    if (!value) return false;
    if (!(field.monetary ? /^\d+(?:\.\d{1,2})?$/u : /^\d+$/u).test(value)) return true;
    const amount = Math.round(Number(value) * (field.monetary ? 100 : 1));
    if (!Number.isSafeInteger(amount) || field.name === 'targetPercent' && amount > 100) return true;
    numericTerms[field.name] = amount;
    return false;
  });
  const terms: PlanTerms = {
    ...numericTerms, ...(sku && { skuId: sku }), ...(participationNotes.trim() && { participationNotes: participationNotes.trim() }),
    ...(feedbackMetric.trim() && { feedbackMetric: feedbackMetric.trim() }),
  };
  const matches = matchResource(state, resource.id, terms);
  const [selected, setSelected] = useState<StoreId[]>(plan?.targetStoreIds ?? matches.filter(row => row.status === 'eligible').map(row => row.storeId));
  const eligibleSelected = selected.filter(id => matches.some(match => match.storeId === id && match.status === 'eligible'));
  const save = () => {
    const planId = plan?.id ?? newCommandId('plan');
    const result = run({
      type: 'draft_plan', id: newCommandId('draft-plan'), planId, resourceId: resource.id, name: name.trim(),
      startsOn: start, endsOn: end, launchSource: entry, targetStoreIds: eligibleSelected, revision: plan?.revision,
      ...(Object.keys(terms).length > 0 && { terms }),
    });
    if (!result.ok) {
      setNotice({ text: result.error, error: true });
      return;
    }
    const persisted = result.state.plans.find(item => item.id === planId);
    if (persisted) onSaved(persisted.id);
  };

  return <section className="demo-card demo-stack" aria-label="计划匹配预览">
    <div><button type="button" className="demo-button plain compact" onClick={onBack}><ArrowLeft size={15} /> 返回{entry === 'demand' ? '经营机会' : '资源池'}</button></div>
    <div className="demo-heading"><h2>计划匹配预览</h2><Badge tone="neutral">{sourceLabels[entry]}</Badge></div>
    {resource.p2 && <Badge tone="warning">P2 扩展</Badge>}
    <ResourceFacts state={state} resource={resource} terms={terms} />
    <div className="demo-form-grid">
      <label className="demo-field">计划名称<input className="demo-input" value={name} onChange={event => setName(event.currentTarget.value)} /></label>
      <label className="demo-field">计划开始<input type="date" className="demo-input" value={start} onChange={event => setStart(event.currentTarget.value)} /></label>
      <label className="demo-field">计划结束<input type="date" className="demo-input" value={end} onChange={event => setEnd(event.currentTarget.value)} /></label>
    </div>
    <details className="demo-disclosure">
      <summary>配置活动条件</summary>
      <div className="demo-form-grid">
        <label className="demo-field">计划商品
          <select className="demo-select" value={sku} onChange={event => setSku(event.currentTarget.value as SkuId | '')}>
            <option value="">使用资源商品范围</option>{resource.skuIds.map(id => <option value={id} key={id}>{state.products[id].name}</option>)}
          </select>
        </label>
        {shownFields.map(field => <label className="demo-field" key={field.name}>{field.label}
          <input className="demo-input" inputMode={field.monetary ? 'decimal' : 'numeric'} value={termInput[field.name] ?? ''}
            placeholder="沿用资源条件" onChange={event => {
              const value = event.currentTarget.value;
              setTermInput(current => ({ ...current, [field.name]: value }));
            }} />
        </label>)}
        <label className="demo-field">补充参与条件<input className="demo-input" value={participationNotes} onChange={event => setParticipationNotes(event.currentTarget.value)} /></label>
        <label className="demo-field">复盘反馈指标<input className="demo-input" value={feedbackMetric} onChange={event => setFeedbackMetric(event.currentTarget.value)} /></label>
      </div>
      {invalidTerms && <Alert error>请核对价格、预算、数量和售罄率目标。</Alert>}
    </details>
    <PlanMatches matches={matches} selected={eligibleSelected} change={(id, checked) => setSelected(current => checked ? [...current, id] : current.filter(store => store !== id))} />
    {notice && <Alert error={notice.error}>{notice.text}</Alert>}
    <div><button type="button" className="demo-button primary" disabled={!eligibleSelected.length || !name.trim() || !start || !end || invalidTerms} onClick={save}>保存计划草稿</button></div>
  </section>;
}

function PlanDetail({ state, plan, run, onBack, onEdit }: {
  state: BusinessState; plan: PlatformPlan; run: Run; onBack: () => void; onEdit: () => void;
}) {
  const [confirmation, setConfirmation] = useState<'publish' | 'withdraw'>();
  const [notice, setNotice] = useState<ActionNotice>();
  const resource = state.resources.find(item => item.id === plan.resourceId);
  const metrics = selectPlanFunnel(state, plan.id, plan.revision);
  const targets = plan.targetStoreIds.map(storeId => {
    const store = state.stores[storeId]?.store;
    return { storeId, name: store ? operatorStoreLabel(store) : storeId, response: plan.responses[storeId] };
  });
  const publish = () => {
    const result = run({ type: 'publish_plan', id: newCommandId('plan-publish'), planId: plan.id, revision: plan.revision, targetStoreIds: plan.targetStoreIds });
    setNotice(result.ok ? { text: '计划已发布，适配门店可在活动中查看。' } : { text: result.error, error: true });
    if (result.ok) setConfirmation(undefined);
  };
  const withdraw = () => {
    const result = run({ type: 'withdraw_plan', id: newCommandId('plan-withdraw'), planId: plan.id, revision: plan.revision });
    setNotice(result.ok ? { text: '计划已撤回。' } : { text: result.error, error: true });
    if (result.ok) setConfirmation(undefined);
  };
  return <div className="demo-stack">
    <div><button type="button" className="demo-button plain compact" onClick={onBack}><ArrowLeft size={15} /> 返回计划列表</button></div>
    <section className="demo-card demo-stack" aria-label="运营计划详情">
      <div className="demo-heading"><div><h2>{plan.name}</h2><span className="demo-data-id">{plan.id} · V{plan.revision}</span></div>
        <Badge tone="neutral">{planStatus[plan.status]}</Badge>
      </div>
      <p>{sourceLabels[plan.launchSource]} · {plan.startsOn} 至 {plan.endsOn}</p>
      {resource && <ResourceFacts state={state} resource={resource} terms={plan.terms} />}
      <div className="demo-stack">
        <h3>目标门店</h3>
        {targets.length === 0 ? <Empty>暂无门店。</Empty> : <dl className="demo-data-list">
          {targets.map(({ storeId, name, response }) => <div key={storeId}><dt>{name}</dt><dd>{response ? responseLabels[response.status] : '待发布'}{response?.reason && <> · {response.reason}</>}</dd></div>)}
        </dl>}
      </div>
      {notice && <Alert error={notice.error}>{notice.text}</Alert>}
      <div className="demo-actions">
        {plan.status === 'draft' && <>
          <button type="button" className="demo-button primary" onClick={() => setConfirmation('publish')}>发布计划</button>
          <button type="button" className="demo-button compact" onClick={onEdit}>编辑计划草稿</button>
        </>}
        {['published', 'active'].includes(plan.status) && <button type="button" className="demo-button compact" onClick={() => setConfirmation('withdraw')}>撤回计划</button>}
      </div>
      {confirmation && <div className="demo-stack demo-disclosure">
        <p>{confirmation === 'publish' ? `发布后，所选的 ${targets.length} 家门店会收到此版本的彩华推广。` : '撤回将停止尚未执行的计划触达。'}</p>
        <div className="demo-actions">
          <button type="button" className="demo-button compact" onClick={() => setConfirmation(undefined)}>返回计划详情</button>
          <button type="button" className={`demo-button ${confirmation === 'publish' ? 'primary' : 'danger'}`} onClick={confirmation === 'publish' ? publish : withdraw}>
            {confirmation === 'publish' ? '确认发布计划' : '确认撤回计划'}
          </button>
        </div>
      </div>}
    </section>
    {metrics && <section className="demo-card demo-stack" aria-label="运营漏斗">
      <div className="demo-heading"><h2><ChartNoAxesCombined size={17} /> 运营漏斗</h2><Badge tone="neutral">版本 V{plan.revision}</Badge></div>
      <div className="demo-stat-grid">
        <Stat label="符合" value={metrics.eligible} /><Stat label="触达" value={metrics.reached} />
        <Stat label="查看" value={metrics.viewed} /><Stat label="采纳" value={metrics.accepted} />
        <Stat label="拒绝" value={metrics.declined} /><Stat label="开始试卖" value={metrics.started} />
        <Stat label="执行完成" value={metrics.completed} /><Stat label="采纳率" value={metrics.acceptanceRate === null ? '—' : percent.format(metrics.acceptanceRate)} />
      </div>
      <p>采纳率按已采纳门店数与已查看门店数计算。</p>
      <dl className="demo-data-list">
        <div><dt>采购草稿金额</dt><dd>{displayedAmount(metrics.draftAmountCents)}</dd></div>
        <div><dt>确认采购草稿</dt><dd>{displayedAmount(metrics.confirmedCartAmountCents)}</dd></div>
        <div><dt>已确认订单金额</dt><dd>{displayedAmount(metrics.orderAmountCents)}</dd></div>
        <div><dt>实际收货金额</dt><dd>{displayedAmount(metrics.receivedAmountCents)}</dd></div>
      </dl>
    </section>}
    {targets.map(({ storeId, response, name }) => {
      const assessment = response?.taskId ? selectTrialAssessment(state, storeId, response.taskId) : null;
      return assessment ? <div key={storeId} className="demo-stack">
        <h3>{name}</h3><TrialAssessmentCard state={state} assessment={assessment} showPurchase={state.stores[storeId].store.authorization.purchasing} operatorStoreId={storeId} />
      </div> : null;
    })}
  </div>;
}

export function PlatformView({ state, entry, run }: { state: BusinessState; entry: Entry; run: Run }) {
  const [resourceId, setResourceId] = useState<string>();
  const [planId, setPlanId] = useState<string>();
  const [editing, setEditing] = useState(false);
  const plan = planId ? selectOperatorPlan(state, planId) ?? undefined : undefined;
  const plans = selectOperatorPlans(state);
  const resource = state.resources.find(item => item.id === (resourceId ?? plan?.resourceId));
  const launch = entry === 'execution' ? plan?.launchSource ?? 'resource' : entry;
  const reset = () => { setResourceId(undefined); setPlanId(undefined); setEditing(false); };
  if (resource && (!plan || editing)) return <PlanComposer state={state} resource={resource} entry={launch} plan={editing ? plan : undefined} run={run}
    onBack={reset} onSaved={id => { setPlanId(id); setEditing(false); }} />;
  if (plan) return <PlanDetail key={plan.id} state={state} plan={plan} run={run} onBack={reset} onEdit={() => setEditing(true)} />;

  const resources = entry === 'demand' ? state.resources.filter(item => item.type === 'trial' || item.type === 'promotion') : state.resources;
  const internalSamples = state.peerSamples.filter(item => item.source === '彩华内部').length;
  return <div className="demo-stack">
    {entry === 'demand' && <section className="demo-card demo-stack" aria-label="参照样本">
      <div className="demo-heading"><h2><Store size={17} /> 同类门店参照</h2><Badge tone="neutral">只读样本</Badge></div>
      <div className="demo-stat-grid">
        <Stat label="可操作样板店" value={Object.values(state.stores).filter(data => data.store.authorization.assets).length} />
        <Stat label="参照样本" value={state.peerSamples.length} /><Stat label="彩华样本" value={internalSamples} />
        <Stat label="外部参照" value={state.peerSamples.length - internalSamples} />
      </div>
    </section>}
    {entry !== 'execution' && <section className="demo-card demo-stack">
      <div className="demo-heading"><h2><Boxes size={17} /> {entry === 'demand' ? '按需求匹配' : '彩华资源池'}</h2></div>
      {resources.length === 0 ? <Empty>暂无适用于当前入口的资源。</Empty> : <ul className="demo-row-list">
        {resources.map(item => <li key={item.id}><RowButton title={item.name} detail={`${item.id} · ${resourceTypes[item.type]}`}
          right={item.p2 ? <Badge tone="warning">P2 扩展</Badge> : undefined} onClick={() => setResourceId(item.id)} /></li>)}
      </ul>}
    </section>}
    <section className="demo-card demo-stack">
      <div className="demo-heading"><h2><Megaphone size={17} /> 运营计划</h2><Badge tone="neutral">{plans.length} 项</Badge></div>
      {plans.length === 0 ? <Empty>暂无运营计划。</Empty> : <ul className="demo-row-list">
        {[...plans].reverse().map(item => <li key={`${item.id}:${item.revision}`}><RowButton title={item.name} detail={`${item.id} · V${item.revision} · ${sourceLabels[item.launchSource]}`}
          right={<Badge tone="neutral">{planStatus[item.status]}</Badge>} onClick={() => setPlanId(item.id)} /></li>)}
      </ul>}
    </section>
  </div>;
}

export function ResourceEvidence({ state, storeId }: { state: BusinessState; storeId: StoreId }) {
  const rows = state.resources.flatMap(resource => {
    const match = matchResource(state, resource.id).find(item => item.storeId === storeId);
    return match ? [{ resource, match }] : [];
  });
  return <section className="demo-card demo-stack" aria-label="彩华资源适配">
    <div className="demo-heading"><h2><Boxes size={16} /> 彩华资源适配</h2></div>
    {rows.length === 0 ? <Empty>暂无资源适配记录。</Empty> : rows.map(({ resource, match }) => <details key={resource.id} className="demo-disclosure">
      <summary>{resource.name} · {matchLabels[match.status]}</summary>
      <span className="demo-data-id">{resource.id}</span>
      <dl className="demo-data-list">{match.evidence.map(({ label, value }, index) => <div key={`${label}:${index}`}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {match.reasons.map(reason => <p key={reason}>{reason}</p>)}
    </details>)}
  </section>;
}
