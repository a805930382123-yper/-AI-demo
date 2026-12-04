import { useRef, useState } from 'react';
import {
  Archive, Boxes, BrainCircuit, Building2, ChartNoAxesCombined, ClipboardList, Clock3, Download, House, MessageCircle, Monitor, RotateCcw, Smartphone, Store, UserRound,
  type LucideIcon,
} from 'lucide-react';
import type { BusinessState, Issue, LocationId, SkuId, StoreId } from '../domain/types';
import { selectStorePlans } from '../domain/platform';
import { addDays, businessDate, formatClock } from '../domain/time';
import type { BusinessCommand, CommandResult } from '../services/businessService';
import { demoCheckpoints, type CheckpointId } from '../services/checkpoints';
import { operatorStoreLabel, selectOperatorFacts, selectStoreFacts } from '../selectors/business';
import { DecisionShortcuts, DecisionView, type DecisionTarget } from './DecisionView';
import { DiagnosisView, Priorities } from './DiagnosisView';
import { EvaluationView } from './EvaluationView';
import { EventTimeline } from './EventTimeline';
import { InventoryView, type InventoryTarget } from './InventoryView';
import { CoverageSection, LedgerView, type StoreFacts } from './LedgerView';
import { MemoryView } from './MemoryView';
import { OperatingConstraints } from './OperatingConstraints';
import { OperatorDirectory, OperatorOverview } from './OperatorDirectory';
import { PlatformView, ResourceEvidence } from './PlatformView';
import { QuestionsView } from './QuestionsView';
import { SimulationConsole } from './SimulationConsole';
import { SpacesView } from './SpacesView';
import { Alert, Badge, Empty, RowButton, newCommandId } from './shared';
import './demo.css';

type View = 'mobile' | 'engine' | 'admin';
type Page = 'overview' | 'ledger' | 'profile' | 'inventory' | 'diagnosis' | 'spaces' | 'decisions' | 'memory' | 'evaluation' | 'resources' | 'execution' | 'questions';
type PageLink = { id: Page; label: string; icon: LucideIcon };
type EnvironmentChange = { type: 'reset' } | { type: 'checkpoint'; id: CheckpointId } | { type: 'restore'; raw: string; name: string };

const views = [
  { id: 'mobile', label: '门店手机端', icon: Smartphone },
  { id: 'engine', label: '经营智能体中台', icon: BrainCircuit },
  { id: 'admin', label: '彩华运营端', icon: Monitor },
] as const;
const menu: Record<View, PageLink[]> = {
  mobile: [
    { id: 'overview', label: '今日', icon: House },
    { id: 'ledger', label: '货盘', icon: Boxes },
    { id: 'decisions', label: '任务', icon: ClipboardList },
    { id: 'profile', label: '我的', icon: UserRound },
  ],
  engine: [
    { id: 'overview', label: '运行总览', icon: House },
    { id: 'ledger', label: '数据与货盘', icon: Boxes },
    { id: 'diagnosis', label: '经营诊断', icon: BrainCircuit },
    { id: 'decisions', label: '决策与任务', icon: ClipboardList },
    { id: 'memory', label: '记忆中枢', icon: BrainCircuit },
    { id: 'evaluation', label: '效果评估', icon: ChartNoAxesCombined },
  ],
  admin: [
    { id: 'overview', label: '运营总览', icon: House },
    { id: 'ledger', label: '门店资产', icon: Archive },
    { id: 'decisions', label: '经营机会', icon: ClipboardList },
    { id: 'resources', label: '资源与策略', icon: Boxes },
    { id: 'execution', label: '执行与成效', icon: ChartNoAxesCombined },
    { id: 'profile', label: '数据与权限', icon: UserRound },
  ],
};

interface Props {
  state: BusinessState;
  run: (command: BusinessCommand) => CommandResult;
  onReset: () => string | undefined;
  onLoadCheckpoint: (id: CheckpointId) => string | undefined;
  onRestore: (raw: string) => string | undefined;
  legacyPresent: boolean;
  storageError?: string;
}

const authorizationNames = { assets: '门店及建档状态', purchasing: '采购记录', operationSummary: '经营汇总', operationDetail: '经营明细' } as const;

function AuthorizationEditor({ facts, run }: { facts: StoreFacts; run: Props['run'] }) {
  const [authorization, setAuthorization] = useState(facts.store.authorization);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  return <details className="demo-disclosure">
    <summary>管理彩华授权</summary>
    <div className="demo-stack">
      <fieldset className="demo-check-list"><legend>查看范围</legend>
        {(Object.entries(authorizationNames) as [keyof typeof authorizationNames, string][]).map(([key, name]) => <label key={key}>
          <input type="checkbox" checked={authorization[key]} onChange={event => {
            const checked = event.currentTarget.checked;
            setAuthorization(current => ({ ...current, [key]: checked }));
          }} />{name}
        </label>)}
      </fieldset>
      <div><button type="button" className="demo-button compact" onClick={() => {
        const result = run({ type: 'set_authorization', id: newCommandId('authorization'), storeId: facts.store.id, authorization });
        setNotice(result.ok ? { text: '模拟授权已更新。' } : { text: result.error, error: true });
      }}>确认授权范围</button></div>
      {notice && <Alert error={notice.error}>{notice.text}</Alert>}
    </div>
  </details>;
}

function Profile({ facts, view, run, onMemory }: { facts: StoreFacts; view: View; run: Props['run']; onMemory: () => void }) {
  const { store } = facts;
  return <div className="demo-stack">
    {(view !== 'admin' || store.authorization.assets) && <section className="demo-card demo-stack">
      <h2>门店档案</h2>
      <dl className="demo-data-list">
        <div><dt>门店</dt><dd>{store.name}</dd></div>
        <div><dt>门店编号</dt><dd>{store.id}</dd></div>
        <div><dt>区域 / 业态</dt><dd>{store.region} / {store.format}</dd></div>
        <div><dt>经营面积</dt><dd>{store.areaM2} m²</dd></div>
        <div><dt>营业时间</dt><dd>{store.businessHours}</dd></div>
        {facts.assetStatus && <div><dt>建档状态</dt><dd>{facts.assetStatus}</dd></div>}
        {view !== 'admin' && <div><dt>数据来源</dt><dd>{store.dataSources.join('、') || '暂无数据来源'}</dd></div>}
      </dl>
    </section>}
    {view === 'mobile' && <section className="demo-card"><RowButton title="门店记忆" detail="店主确认的经营约束与顾客需求" onClick={onMemory} /></section>}
    {view === 'mobile' && <OperatingConstraints key={store.id} facts={facts} run={run} />}
    <section className="demo-card demo-stack">
      <div className="demo-heading"><h2>彩华查看授权</h2><Badge tone="neutral">模拟</Badge></div>
      <dl className="demo-data-list">
        <div><dt>门店及建档状态</dt><dd>{store.authorization.assets ? '已授权' : '未授权'}</dd></div>
        <div><dt>采购记录</dt><dd>{store.authorization.purchasing ? '已授权' : '未授权'}</dd></div>
        <div><dt>经营汇总</dt><dd>{store.authorization.operationSummary ? '已授权' : '未授权'}</dd></div>
        <div><dt>经营明细</dt><dd>{store.authorization.operationDetail ? '已授权' : '未授权'}</dd></div>
      </dl>
      {view === 'mobile' && <AuthorizationEditor key={store.id} facts={facts} run={run} />}
    </section>
  </div>;
}

function exportSnapshot(state: BusinessState) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = '悦合集经营演示快照.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function DemoApp({ state, run, onReset, onLoadCheckpoint, onRestore, legacyPresent, storageError }: Props) {
  const stores = Object.values(state.stores).map(row => row.store);
  const [selectedStore, setSelectedStore] = useState<StoreId | undefined>(stores[0]?.id);
  const [view, setView] = useState<View>('mobile');
  const [page, setPage] = useState<Page>('overview');
  const [inventoryTarget, setInventoryTarget] = useState<InventoryTarget>();
  const [issueId, setIssueId] = useState<string>();
  const [diagnosisLocation, setDiagnosisLocation] = useState<LocationId>();
  const [productId, setProductId] = useState<SkuId>();
  const [decisionTarget, setDecisionTarget] = useState<DecisionTarget>();
  const [notice, setNotice] = useState<{ message: string; error?: boolean } | null>(null);
  const [environmentChange, setEnvironmentChange] = useState<EnvironmentChange>({ type: 'reset' });
  const [environmentError, setEnvironmentError] = useState<string>();
  const [environmentVersion, setEnvironmentVersion] = useState(0);
  const resetDialog = useRef<HTMLDialogElement>(null);
  const store = stores.find(row => row.id === selectedStore) ?? stores[0];
  const facts = store ? view === 'admin' ? selectOperatorFacts(state, store.id) : selectStoreFacts(state, store.id) : null;
  const isMobile = view === 'mobile';
  const viewInfo = views.find(item => item.id === view)!;
  const ViewIcon = viewInfo.icon;
  const selectedPage = page === 'inventory' || page === 'spaces' || (isMobile && page === 'diagnosis') ? 'ledger'
    : page === 'questions' ? 'overview' : isMobile && page === 'memory' ? 'profile' : page;
  const pageTitle = menu[view].find(item => item.id === page)?.label ?? (page === 'spaces' ? '空间档案' : menu[view][0].label);

  const navigate = (next: Page) => {
    setInventoryTarget(undefined);
    setIssueId(undefined);
    setDiagnosisLocation(undefined);
    setProductId(undefined);
    setDecisionTarget(undefined);
    setPage(next);
  };
  const openInventory = (target?: InventoryTarget) => {
    setInventoryTarget(target);
    setPage('inventory');
  };
  const openIssue = (issue: Issue) => {
    setDiagnosisLocation(undefined);
    setIssueId(issue.id);
    setPage('diagnosis');
  };
  const openProduct = (id: SkuId) => {
    setProductId(id);
    setPage('ledger');
  };
  const openDecision = (target: DecisionTarget) => {
    setDecisionTarget(target);
    setPage('decisions');
  };

  const advance = () => {
    const targetTime = addDays(state.clock.now, 1);
    const result = run({ type: 'advance_clock', id: `clock:${targetTime}`, targetTime });
    setNotice(result.ok ? null : { message: result.error, error: true });
  };
  const armHoliday = () => {
    if (!store) return;
    const result = run({ type: 'arm_scenario', id: newCommandId('scenario'), storeId: store.id, scenarioId: 's05' });
    setNotice(result.ok ? { message: '国庆履约演示已安排。推进模拟时钟查看收货与销量回流。' } : { message: result.error, error: true });
  };
  const changeView = (next: View) => {
    setView(next);
    navigate('overview');
    setNotice(null);
  };
  const changeStore = (next: StoreId) => {
    setSelectedStore(next);
    setInventoryTarget(undefined);
    setIssueId(undefined);
    setDiagnosisLocation(undefined);
    setProductId(undefined);
    setDecisionTarget(undefined);
    setNotice(null);
  };
  const askAction = (action: 'daily' | 'diagnosis' | 'ledger' | 'tasks', locationId?: LocationId) => {
    if (action === 'daily') openDecision({ type: 'replenish' });
    else if (action === 'tasks') openDecision({ tab: 'tasks' });
    else {
      navigate(action);
      if (action === 'diagnosis') setDiagnosisLocation(locationId);
    }
  };
  const showEnvironmentChange = (next: EnvironmentChange) => {
    setEnvironmentChange(next);
    setEnvironmentError(undefined);
    resetDialog.current?.showModal();
  };
  const importSnapshot = async (file: File) => {
    try {
      showEnvironmentChange({ type: 'restore', raw: await file.text(), name: file.name });
    } catch {
      setNotice({ message: '无法读取此快照文件。', error: true });
    }
  };
  const selectedCheckpoint = environmentChange.type === 'checkpoint' ? demoCheckpoints.find(item => item.id === environmentChange.id) : undefined;
  const commitEnvironment = () => {
    const error = environmentChange.type === 'reset' ? onReset()
      : environmentChange.type === 'checkpoint' ? onLoadCheckpoint(environmentChange.id)
      : onRestore(environmentChange.raw);
    if (error) {
      setEnvironmentError(error);
      return;
    }
    resetDialog.current?.close();
    setEnvironmentVersion(value => value + 1);
    setSelectedStore(selectedCheckpoint?.storeId ?? stores[0]?.id);
    changeView(selectedCheckpoint?.view ?? 'mobile');
    if (selectedCheckpoint?.id === 'b-verification') openInventory();
    if (selectedCheckpoint?.id === 'a-procurement') openDecision({ type: 'seasonal' });
    if (selectedCheckpoint?.id === 'platform-trial') navigate('execution');
    if (selectedCheckpoint?.id === 'trial-review') openDecision({ tab: 'review' });
    setNotice({ message: environmentChange.type === 'reset' ? '已恢复新版演示初始数据。'
      : selectedCheckpoint ? `已加载检查点 · ${selectedCheckpoint.label}` : '已恢复此快照。' });
  };

  const navigation = <nav className={isMobile ? 'demo-phone-nav' : ''} aria-label={isMobile ? '门店导航' : '工作台导航'}>
    {menu[view].map(({ id, label, icon: Icon }) => <button key={id} type="button" className="demo-tab" aria-pressed={selectedPage === id} onClick={() => navigate(id)}><Icon size={16} aria-hidden="true" />{label}</button>)}
  </nav>;
  const content = page === 'resources' || page === 'execution'
    ? <PlatformView key={page} state={state} entry={page === 'resources' ? 'resource' : 'execution'} run={run} />
    : !facts ? (view === 'admin' && page === 'decisions'
    ? <PlatformView key="demand" state={state} entry="demand" run={run} />
    : view === 'admin' && page === 'ledger' ? <OperatorDirectory state={state} selectedId={store?.id} onSelect={changeStore} run={run} />
    : <Empty>{view === 'admin' ? '该门店未开放资产查看授权。' : '没有可用的门店档案。'}</Empty>)
    : page === 'ledger' ? <div className="demo-stack">
      {view === 'admin' && <OperatorDirectory state={state} selectedId={store?.id} onSelect={changeStore} run={run} />}
      {view !== 'admin' && <div className="demo-actions">
        {isMobile && <button type="button" className="demo-button compact" onClick={() => openInventory()}>智能盘点</button>}
        <button type="button" className="demo-button compact" onClick={() => navigate('spaces')}>空间档案</button>
        {isMobile && <button type="button" className="demo-button compact" onClick={() => navigate('diagnosis')}>经营诊断</button>}
      </div>}
      <LedgerView key={`${view}:${store?.id}:${productId ?? ''}`} facts={facts} mobile={isMobile} initialSkuId={productId}
      onCount={isMobile ? skuId => openInventory({ skuId }) : undefined}
      today={businessDate(state.clock.now)} run={isMobile ? run : undefined}
      showOperation={view !== 'admin' || facts.store.authorization.operationDetail}
      showPurchasing={view !== 'admin' || facts.store.authorization.purchasing} /></div>
    : page === 'spaces' ? <SpacesView key={facts.store.id} facts={facts} onProduct={openProduct}
      onCount={isMobile ? locationId => openInventory({ locationId }) : undefined} />
    : page === 'inventory' ? <InventoryView state={state} facts={facts} run={run} initialTarget={inventoryTarget} />
    : page === 'diagnosis' ? <DiagnosisView key={`${view}:${facts.store.id}:${issueId ?? diagnosisLocation ?? ''}`} state={state} facts={facts} mobile={isMobile}
      initialIssueId={issueId} initialLocationId={diagnosisLocation} onCount={skuId => openInventory({ skuId })}
      onRecommendation={recommendation => openDecision({ recommendationId: recommendation.id, type: recommendation.type })} />
    : page === 'decisions' ? <div className="demo-stack">
      {view === 'admin' && <PlatformView key="demand" state={state} entry="demand" run={run} />}
      {view === 'admin' && !(facts.store.authorization.operationDetail || facts.store.authorization.purchasing)
        ? <Empty>本店未授权查看经营建议及履约。</Empty>
        : <DecisionView key={`${view}:${facts.store.id}:${decisionTarget?.recommendationId ?? decisionTarget?.type ?? decisionTarget?.taskId ?? decisionTarget?.orderId ?? decisionTarget?.tab ?? ''}`}
        state={state} facts={facts} target={decisionTarget} run={isMobile ? run : undefined} onCount={skuId => openInventory({ skuId })}
        showRecommendations={view !== 'admin' || facts.store.authorization.operationDetail} showPurchasing={view !== 'admin' || facts.store.authorization.purchasing} operator={view === 'admin'} />}</div>
    : page === 'profile' ? <Profile facts={facts} view={view} run={run} onMemory={() => navigate('memory')} />
    : page === 'memory' ? <MemoryView key={facts.store.id} state={state} facts={facts} run={isMobile ? run : undefined} onOpen={openDecision} />
    : page === 'evaluation' ? <EvaluationView facts={facts} state={state} />
    : page === 'questions' ? <div className="demo-stack">
      <div><button type="button" className="demo-button plain compact" onClick={() => navigate('overview')}>返回今日经营</button></div>
      <QuestionsView state={state} storeId={facts.store.id} run={run} onRead={askAction} onExternal={() => openDecision({ tab: 'external' })} />
    </div>
    : <div className="demo-stack">
      {view === 'admin' && <OperatorOverview state={state} onLedger={() => navigate('ledger')} onPlans={() => navigate('execution')} onOpportunities={() => navigate('decisions')} />}
      {isMobile && <section className="demo-card demo-hero">
        <div className="demo-heading"><h1>今日经营</h1><button type="button" className="demo-button compact" onClick={() => navigate('questions')}><MessageCircle size={15} />经营问答</button></div>
        <p>{facts.store.region} · {facts.store.format}</p>
      </section>}
      {isMobile && <DecisionShortcuts state={state} facts={facts} onOpen={openDecision} />}
      {isMobile && selectStorePlans(state, facts.store.id).length > 0 && <section className="demo-card">
        <RowButton title="彩华活动" detail="查看本店收到的推广和试卖计划" onClick={() => openDecision({ tab: 'plans' })} />
      </section>}
      {isMobile && <Priorities state={state} facts={facts} openIssue={openIssue} onCount={issue => openInventory({ skuId: issue.skuId })} />}
      {isMobile && facts.data.tasks.some(task => ['pending', 'active', 'waiting'].includes(task.status)) && <section className="demo-card demo-stack">
        <h2>任务进度</h2>
        <RowButton title="查看执行任务" detail={`${facts.data.tasks.filter(task => ['pending', 'active', 'waiting'].includes(task.status)).length} 项待执行或跟进`}
          onClick={() => openDecision({ tab: 'tasks' })} />
      </section>}
      <CoverageSection facts={facts} allowed={view !== 'admin' || facts.store.authorization.operationSummary} />
      {!isMobile && <EventTimeline state={state} facts={facts} operator={view === 'admin'} />}
      {view === 'engine' && <ResourceEvidence state={state} storeId={facts.store.id} />}
      <section className="demo-card demo-stack">
        <h2>{isMobile ? '经营工具' : '门店档案入口'}</h2>
        <RowButton title={view === 'admin' ? '查看门店资产' : '查看货盘档案'} detail="商品、库存和在途" onClick={() => navigate('ledger')} />
        {isMobile && <RowButton title="经营诊断" detail="按重点、区域或全店查看" onClick={() => navigate('diagnosis')} />}
        {isMobile && <RowButton title="智能盘点" detail="选择商品与区域" onClick={() => openInventory()} />}
      </section>
    </div>;

  return <div className="demo-app">
    <header className="demo-bar">
      <div className="demo-bar-inner">
        <div className="demo-brand-v2"><span className="demo-brand-icon"><Store size={21} aria-hidden="true" /></span>
          <div><strong>悦合集门店 AI 经营助手</strong><small>觅决 × 彩华</small></div>
        </div>
        <nav className="demo-tabs" aria-label="演示视角">
          {views.map(({ id, label, icon: Icon }) => <button type="button" className="demo-tab" key={id} aria-pressed={view === id}
            onClick={() => changeView(id)}><Icon size={15} aria-hidden="true" />{label}</button>)}
        </nav>
      </div>
      <div className="demo-control-strip">
        <div className="demo-bar-inner">
          <div className="demo-control-group">
            <Badge tone="neutral">模拟数据</Badge>
            <label htmlFor="demo-store">样板门店</label>
            <select id="demo-store" className="demo-select" value={store?.id ?? ''} onChange={event => changeStore(event.currentTarget.value as StoreId)}>
              {stores.map(item => <option key={item.id} value={item.id}>{view === 'admin' ? operatorStoreLabel(item) : item.name}</option>)}
            </select>
          </div>
          <div className="demo-control-group">
            <span className="demo-control-label">模拟时钟</span>
            <time className="demo-clock" dateTime={state.clock.now} aria-live="polite"><Clock3 size={14} aria-hidden="true" />{formatClock(state.clock.now)}</time>
            <button type="button" className="demo-button compact" onClick={advance}>推进 1 天</button>
          </div>
          <div className="demo-control-group">
            <label htmlFor="demo-weather">模拟天气</label>
            <select id="demo-weather" className="demo-select" value={state.clock.weather ?? 'normal'} onChange={event => {
              const weather = event.currentTarget.value as 'normal' | 'heat' | 'rain';
              const result = run({ type: 'set_weather', id: `weather:${state.revision}:${weather}`, weather });
              setNotice(result.ok ? null : { message: result.error, error: true });
            }}>
              <option value="normal">常态</option><option value="heat">高温</option><option value="rain">降雨</option>
            </select>
          </div>
          {store?.id === 'STORE-001' && <button type="button" className="demo-button compact" onClick={armHoliday}>安排国庆履约演示</button>}
          <button type="button" className="demo-button plain compact" onClick={() => showEnvironmentChange({ type: 'reset' })}><RotateCcw size={14} />重置演示</button>
          <SimulationConsole key={environmentVersion} state={state} run={run} storeId={store?.id} allowSnapshots={view !== 'admin'} onExport={() => exportSnapshot(state)}
            onImport={file => { void importSnapshot(file); }} onCheckpoint={id => showEnvironmentChange({ type: 'checkpoint', id })} />
        </div>
      </div>
    </header>
    {(storageError || notice) && <Alert error={Boolean(storageError || notice?.error)}>{storageError || notice?.message}</Alert>}
    {legacyPresent && <Alert>已载入新版演示。此浏览器中的旧版演示记录仍可保留。</Alert>}
    {isMobile ? <main className="demo-mobile-stage">
      <section className="demo-phone" aria-label="门店手机端">
        <header className="demo-phone-header">
          <div><p>我的门店</p><strong>{store?.name}</strong></div><Badge tone="neutral">{store?.id}</Badge>
        </header>
        <div key={`${environmentVersion}:${store?.id}:${page}`} className="demo-phone-body">{content}</div>
        {navigation}
      </section>
    </main> : <div className="demo-desktop">
      <aside className="demo-sidebar">
        <div className="demo-sidebar-title"><ViewIcon size={18} />{viewInfo.label}</div>
        {navigation}
      </aside>
      <main className="demo-desktop-body">
        <header className="demo-desktop-heading">
          <div><h1>{pageTitle}</h1><p>{facts ? facts.store.name : '资产未授权'}</p></div>
          {facts && <Badge tone="neutral"><Building2 size={13} />{facts.store.id}</Badge>}
        </header>
        <div key={`${environmentVersion}:${view}:${page}`}>{content}</div>
      </main>
    </div>}
    <dialog ref={resetDialog} className="demo-modal" aria-labelledby="reset-heading">
      <h2 id="reset-heading">{environmentChange.type === 'reset' ? '重置新版演示？' : environmentChange.type === 'checkpoint' ? '加载故事线检查点？' : '恢复本地快照？'}</h2>
      {selectedCheckpoint && <p><strong>{selectedCheckpoint.label}</strong> · {selectedCheckpoint.description}</p>}
      {environmentChange.type === 'restore' && <p>{environmentChange.name}</p>}
      <p>确认后会替换当前演示。{view !== 'admin' && '你可以先导出当前快照。'}</p>
      {environmentError && <Alert error>{environmentError}</Alert>}
      <div className="demo-actions">
        <button type="button" className="demo-button" onClick={() => resetDialog.current?.close()} autoFocus>取消</button>
        {view !== 'admin' && <button type="button" className="demo-button" onClick={() => exportSnapshot(state)}><Download size={15} />导出快照</button>}
        <button type="button" className="demo-button danger" onClick={commitEnvironment}>{environmentChange.type === 'reset' ? '确认重置' : environmentChange.type === 'checkpoint' ? '确认加载检查点' : '确认恢复快照'}</button>
      </div>
    </dialog>
  </div>;
}
