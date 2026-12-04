import { BatteryFull, ClipboardList, House, LayoutGrid, Store, UserRound, Wifi } from 'lucide-react';
import { useState } from 'react';
import type { BusinessState } from '../domain/businessState';
import { selectDiagnosis } from '../domain/diagnosis';
import type { DataQuality, FactSource, InventoryFact, LocationId, SkuId, StoreId, StoreLedger, Task, View } from '../domain/types';
import { formatSimulationTime, type selectStoreFacts } from '../selectors/storeFacts';
import { DiagnosisPanel } from './DiagnosisPanel';
import DecisionBoard from './DecisionBoard';
import InventoryWorkbench, { startCount, type ExecuteCommand } from './InventoryWorkbench';
import OperationsWorkbench, { type OperationsTab } from './OperationsWorkbench';
import { HubTrace, StoreCampaigns, StorePreferences } from './StoreLearning';
import StoreQuestions from './StoreQuestions';
import TaskCenter, { type TaskTab } from './TaskCenter';
import './store-facts.css';

const labels: Record<DataQuality, string> = {
  effective: '已核验', estimated: '估算', pending: '待核验', stale: '记录过期', unknown: '未知',
};

const sources: Record<FactSource, string> = {
  erp: 'ERP', inventory: '库存核验', receipt: '收货', purchase: '采购记录', pos: '销售', 'shelf-transfer': '补架', owner: '店主报备', missing: '暂无记录',
};

const headings = { mobile: '门店经营助手', hub: '经营智能体中台', admin: '彩华平台运营' };
const stockText = (units: number | null, unit: string) => units === null ? '未知' : `${units} ${unit}`;

function InventoryValue({ fact, unit }: { fact: InventoryFact | null; unit: string }) {
  const awaitingRecheck = fact?.source !== 'erp' && (fact?.quality === 'pending' || fact?.quality === 'stale');
  return <>
    <strong>{stockText(awaitingRecheck ? null : fact?.quantity ?? null, unit)}</strong>
    {fact && <small>{sources[fact.source]} · {fact.source === 'erp' && fact.quality === 'effective' ? '账面记录' : labels[fact.quality]}</small>}
    {awaitingRecheck && fact?.quantity != null && <small>上次记录 {stockText(fact.quantity, unit)}</small>}
    {fact?.observedAt != null && <small>{formatSimulationTime(fact.observedAt)}</small>}
  </>;
}

const screens = { today: '今日简报', ask: '经营问答', ledger: '货盘档案', count: '现场盘点', diagnosis: '经营诊断', actions: '经营动作',
  tasks: '任务中心', campaigns: '门店活动', profile: '门店资料', preferences: '记忆与授权', hubOverview: '运行总览', trace: '决策追溯',
  hubMemory: '记忆中枢', hubEvaluation: '效果评估', adminOverview: '运营总览', adminAssets: '门店列表', adminOpportunity: '经营机会',
  adminResource: '资源与策略', adminPlans: '执行与成效', adminPermissions: '数据与权限' } as const;
export type DemoScreen = keyof typeof screens;
const modules: Record<View, { label: string; screens: DemoScreen[] }[]> = {
  mobile: [{ label: '今日', screens: ['today', 'ask'] }, { label: '货盘', screens: ['ledger', 'count', 'diagnosis'] },
    { label: '任务', screens: ['tasks', 'actions', 'campaigns'] }, { label: '我的', screens: ['profile', 'preferences'] }],
  hub: [{ label: '运行总览', screens: ['hubOverview'] }, { label: '数据与货盘', screens: ['ledger'] }, { label: '经营诊断', screens: ['diagnosis'] },
    { label: '决策与任务', screens: ['trace', 'actions', 'tasks'] }, { label: '记忆中枢', screens: ['hubMemory'] }, { label: '效果评估', screens: ['hubEvaluation'] }],
  admin: [{ label: '运营总览', screens: ['adminOverview'] }, { label: '门店资产', screens: ['adminAssets', 'ledger', 'diagnosis', 'actions', 'tasks'] },
    { label: '经营机会', screens: ['adminOpportunity'] }, { label: '资源与策略', screens: ['adminResource'] },
    { label: '执行与成效', screens: ['adminPlans'] }, { label: '数据与权限', screens: ['adminPermissions'] }],
};
const operationScreens: Record<OperationsTab, DemoScreen> = { overview: 'adminOverview', opportunity: 'adminOpportunity', resource: 'adminResource',
  plans: 'adminPlans', assets: 'adminAssets', permissions: 'adminPermissions' };
const mobileIcons = [House, LayoutGrid, ClipboardList, UserRound];
const taskTabs: Record<string, TaskTab> = { purchase: 'purchase', 'shelf-transfer': 'shop', verification: 'verification', 'pause-review': 'followup' };
const taskLabels: Record<string, string> = { purchase: '确认采购或查看订单', 'shelf-transfer': '去补架', verification: '核对库存', 'pause-review': '进货暂停复核',
  trial: '跟进新品试卖', promotion: '跟进彩华推广', expiry: '核对临期商品', quarantine: '隔离过期商品' };

export default function StoreFactView({ view, facts, ledger, business, execute, onStore, initialScreen, initialTaskTab }: {
  view: View; facts: ReturnType<typeof selectStoreFacts>; ledger: StoreLedger; business: BusinessState; execute: ExecuteCommand;
  onStore: (storeId: StoreId) => void; initialScreen?: DemoScreen; initialTaskTab?: TaskTab;
}) {
  const [section, setSection] = useState<DemoScreen>(initialScreen ?? modules[view][0].screens[0]);
  const [initialCart, setInitialCart] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [area, setArea] = useState<LocationId | ''>();
  const [issueId, setIssueId] = useState<string>();
  const [openTask, setOpenTask] = useState<{ tab?: TaskTab; id?: string }>({ tab: initialTaskTab });
  const [search, setSearch] = useState('');
  const { products, events } = business;
  const showFullTasks = facts.canSeeOperations && facts.canSeeLedger;
  const visible = (screen: DemoScreen) => screen === 'diagnosis' ? facts.canSeeLedger : screen === 'actions' ? facts.canSeeLedger && facts.canSeePurchase :
    screen === 'tasks' ? showFullTasks || facts.canSeePurchase : true;
  const activeModule = modules[view].find(row => row.screens.includes(section)) ?? modules[view][0];
  const chosen = visible(section) ? section : activeModule.screens[0];
  const operationsTab = (Object.keys(operationScreens) as OperationsTab[]).find(key => operationScreens[key] === chosen);
  const navigate = (target: DemoScreen) => {
    setInitialCart(false); setArea(undefined); setIssueId(undefined); setOpenTask({}); setSection(target);
  };
  const onVerify = (skuId: SkuId) => {
    const current = ledger.sessions.find(row => row.status === 'draft' && row.scope === 'focus' && row.targetIds.length === 1 && row.targetIds[0] === skuId);
    const sessionId = current?.sessionId ?? startCount(execute, ledger.store.storeId, 'focus', [skuId]);
    if (sessionId) { setSelected(sessionId); navigate('count'); }
  };
  const issues = selectDiagnosis(ledger, 'full');
  const tasks = ledger.tasks.filter(task => task.status === 'pending' || task.status === 'working' || task.status === 'waiting')
    .sort((left, right) => left.dueAt - right.dueAt);
  const chooseTask = (task: Task) => { navigate('tasks'); setOpenTask({ tab: taskTabs[task.type] ?? 'activity', id: task.taskId }); };
  const searchText = search.trim().toLocaleLowerCase();
  const rows = facts.rows.filter(row => `${row.product.skuId} ${row.product.name} ${row.positions.map(position => position.name).join(' ')}`.toLocaleLowerCase().includes(searchText));
  const ledgerPanel = <>
      <div className="fact-overview">
        <h2>货盘档案</h2>
        {facts.canSeeLedger && <p aria-label="库存核验覆盖">
          {facts.assortmentCount === null ? `已核实 ${facts.effectiveCount} 款 · 总数待确认` :
            `有效库存覆盖 ${facts.effectiveCount}/${facts.assortmentCount}`}
        </p>}
      </div>
      {!facts.canSeeLedger && <p className="fact-empty">经营货盘未授权。{facts.canSeeOnboarding && (ledger.assortment.some(row => row.status === 'active' || row.status === 'trial') ? '货盘正在建档。' : '经营货盘待建档。')}</p>}
      {facts.canSeeLedger && <label className="r2-field">查找商品或位置<input value={search} onChange={event => setSearch(event.target.value)} /></label>}
      {facts.canSeeLedger && !rows.length && <p className="fact-empty">{searchText ? '没有匹配的已建档商品。' : '暂无已建档商品。'}</p>}
      {rows.map(row => {
        const { skuId, name, retailUnit, packSize } = row.product;
        return <details className="fact-row" key={skuId} data-sku={skuId}>
          <summary>
            <div><strong>{name}</strong><small>{skuId} · {packSize} {retailUnit}/箱</small></div>
            <div><strong>{stockText(row.total?.quality === 'effective' || row.total?.quality === 'estimated' ? row.total.quantity : null, retailUnit)}</strong>
              <small>{row.status === 'historical' ? '历史采购关联' : labels[row.total?.quality ?? 'unknown']}</small></div>
          </summary>
          <dl className="fact-values">
            <div><dt>有效库存</dt><dd data-fact="effective"><InventoryValue fact={row.total} unit={retailUnit} /></dd></div>
            <div><dt>ERP 账面</dt><dd data-fact="book"><InventoryValue fact={row.book} unit={retailUnit} /></dd></div>
            <div><dt>已确认在途</dt><dd data-fact="incoming"><strong>{stockText(row.incomingUnits, retailUnit)}</strong></dd></div>
            <div><dt>近 28 天销售</dt><dd data-fact="sales"><strong>{stockText(row.salesUnits, retailUnit)}</strong>
              <small>{row.salesDays ? `记录覆盖 ${row.salesDays}/28 天` : '暂无销售记录'}</small></dd></div>
            {row.positions.map(position => <div key={position.locationId} data-position-id={position.locationId}>
              <dt>{position.name}</dt><dd><InventoryValue fact={position} unit={retailUnit} /></dd>
            </div>)}
          </dl>
          {view === 'mobile' && <button className="button subtle small" onClick={() => onVerify(skuId)}>核对或纠正库存</button>}
          {row.batches.length > 0 && <ul className="fact-batches" aria-label="已核实批次">
            {row.batches.map(batch => <li key={batch.batchId}>
              {batch.expiresAt} 到期 · {batch.quantity} {retailUnit} · {row.positions.find(position => position.locationId === batch.locationId)?.name}
            </li>)}
          </ul>}
        </details>;
      })}
      {facts.history.length > 0 && <section className="fact-history">
        <h2>历史采购</h2>
        <ul>{facts.history.map(row => <li key={row.purchaseId}>
          <span>{row.product.name}</span><strong>{row.packs} 箱 / {row.units} {row.product.retailUnit}</strong>
        </li>)}</ul>
      </section>}
      {facts.canSeeLedger && ledger.locations.length > 0 && <section className="fact-space" aria-label="空间档案">
        <div className="fact-overview"><h2>空间档案</h2></div>
        {ledger.locations.map(location => <details className="fact-row" key={location.locationId}>
          <summary><strong>{location.name}</strong><small>{location.locationId}</small></summary>
          <dl className="fact-values">{facts.rows.flatMap(row => row.positions.filter(position => position.locationId === location.locationId).map(position =>
            <div key={row.product.skuId}><dt>{row.product.name}</dt><dd><InventoryValue fact={position} unit={row.product.retailUnit} /></dd></div>))}</dl>
          {!facts.rows.some(row => row.positions.some(position => position.locationId === location.locationId)) && <p className="fact-empty">暂无关联商品。</p>}
        </details>)}
      </section>}
      {view === 'hub' && <details className="r4-panel"><summary>模拟盘点及交易变动</summary>
        {events.filter(event => 'storeId' in event && event.storeId === ledger.store.storeId &&
          (event.type === 'inventory-confirmed' || event.type === 'book-stock-synced' || event.type === 'fulfillment-recorded')).map(event =>
          <p key={event.eventId}>{formatSimulationTime(event.occurredAt)} · {event.eventId} · {event.entityRefs.join(' · ')}</p>)}
      </details>}
  </>;
  const heading = <header className="fact-heading">
      <h1>{headings[view]}</h1>
      <p><Store size={15} aria-hidden="true" />{facts.store.name} <span>{facts.store.storeId}</span></p>
      <time dateTime={new Date(facts.clock).toISOString()}>模拟时间 {formatSimulationTime(facts.clock)}</time>
    </header>;
  const primary = <nav className="r6-primary" aria-label={view === 'mobile' ? '门店主导航' : '工作台主导航'}>
    {modules[view].map((row, index) => {
      const Icon = mobileIcons[index];
      return <button type="button" key={row.label} aria-pressed={row === activeModule} onClick={() => navigate(row.screens[0])}>
        {view === 'mobile' && <Icon size={19} aria-hidden="true" />}<span>{row.label}</span></button>;
    })}
  </nav>;
  const secondary = activeModule.screens.length > 1 && <nav className="fact-navigation" aria-label="模块页面">
    {activeModule.screens.filter(visible).map(key => <button type="button" className="button subtle small" aria-pressed={chosen === key}
      key={key} onClick={() => navigate(key)}>{screens[key]}</button>)}
  </nav>;
  const content = <>
    {secondary}
    <div className="fact-body" key={(operationsTab ? 'operations' : chosen) + ledger.store.storeId}>
      {chosen === 'today' && <section aria-label="今日经营简报">
        <div className="fact-overview"><h2>今日经营简报</h2><p>{facts.effectiveCount} 款库存已核实</p></div>
        <p className="fact-empty">{issues.length || tasks.length ? `${issues.length} 项待处理问题 · ${tasks.length} 项执行中或待执行任务` : '暂无待处理事项，门店正常经营。'}</p>
        {issues.slice(0, 3).map(issue => <article className="r4-panel r6-priority" key={issue.issueId}>
          <strong>{issue.title}</strong><p>{issue.detail}</p><div className="r2-tabs">
            {issue.skuId && issue.status === 'pending' && <button className="button primary small" onClick={() => onVerify(issue.skuId!)}>去核验 {products.find(row => row.skuId === issue.skuId)?.name}</button>}
            <button className="button secondary small" onClick={() => { navigate('diagnosis'); setIssueId(issue.issueId); }}>查看问题详情</button>
          </div></article>)}
        {tasks.slice(0, 2).map(task => <button key={task.taskId} className="button secondary small" onClick={() => chooseTask(task)}>
          {taskLabels[task.type] ?? '查看待办'} {products.find(row => row.skuId === task.payload.skuId)?.name}
        </button>)}
        <nav className="r2-tabs" aria-label="快捷工具">
          <button className="button primary small" onClick={() => navigate('actions')}>查看经营建议</button>
          <button className="button secondary small" onClick={() => navigate('count')}>发起盘点</button>
          <button className="button secondary small" onClick={() => navigate('campaigns')}>经营机会与活动</button>
        </nav>
      </section>}
      {chosen === 'ask' && <StoreQuestions ledger={ledger} products={products} now={facts.clock} execute={execute}
        onDiagnosis={location => { navigate('diagnosis'); setArea(location); }} onPurchase={() => navigate('actions')} />}
      {chosen === 'ledger' && ledgerPanel}
      {chosen === 'count' && <InventoryWorkbench ledger={ledger} products={products} execute={execute} selected={selected} onSelect={setSelected} now={facts.clock} />}
      {chosen === 'diagnosis' && <DiagnosisPanel ledger={ledger} facts={facts} initialArea={area} issueId={issueId} onVerify={view === 'mobile' ? onVerify : undefined} />}
      {chosen === 'actions' && <DecisionBoard ledger={ledger} products={products} now={facts.clock} initialCart={initialCart}
        execute={view === 'mobile' ? execute : undefined} onVerify={view === 'mobile' ? onVerify : undefined} />}
      {chosen === 'tasks' && <TaskCenter ledger={ledger} products={products} events={events} now={facts.clock} initialTab={openTask.tab} taskId={openTask.id}
        execute={view === 'mobile' ? execute : undefined} onVerify={view === 'mobile' ? onVerify : undefined}
        onSuggestions={visible('actions') ? () => navigate('actions') : undefined} limited={!showFullTasks} canSeePurchase={facts.canSeePurchase} />}
      {chosen === 'campaigns' && <StoreCampaigns state={business} ledger={ledger} execute={execute} onPurchase={() => { navigate('actions'); setInitialCart(true); }} />}
      {chosen === 'profile' && <section aria-label="门店资料"><div className="fact-overview"><h2>我的门店</h2></div>
        <dl className="fact-values"><div><dt>业态与区域</dt><dd>{ledger.store.format} · {ledger.store.region}</dd></div>
          <div><dt>面积</dt><dd>{ledger.store.areaM2} ㎡</dd></div><div><dt>营业时间</dt><dd>{ledger.store.businessHours.opens}–{ledger.store.businessHours.closes}</dd></div>
          <div><dt>接入数据源</dt><dd>{ledger.store.dataSources.join('、') || '暂无'}</dd></div><div><dt>数据状态</dt><dd>货盘版本 {ledger.ledgerVersion} · 已核实 {facts.effectiveCount} 款</dd></div>
          <div><dt>账号与服务</dt><dd>模拟店主账号 · 演示服务</dd></div></dl>
        <p className="fact-empty">模拟识别与采购在本演示中运行。可在记忆与授权中调整经营约束和数据范围。</p>
      </section>}
      {chosen === 'preferences' && <StorePreferences state={business} ledger={ledger} execute={execute} />}
      {operationsTab && <OperationsWorkbench state={business} execute={execute} tab={operationsTab} onTab={key => setSection(operationScreens[key])}
        onStore={id => { onStore(id); navigate('ledger'); }} />}
      {(chosen === 'hubOverview' || chosen === 'trace' || chosen === 'hubMemory' || chosen === 'hubEvaluation') && <HubTrace state={business} ledger={ledger}
        module={chosen === 'hubOverview' ? 'overview' : chosen === 'trace' ? 'decisions' : chosen === 'hubMemory' ? 'memory' : 'evaluation'} />}
    </div>
  </>;

  return view === 'mobile' ? <main className="mobile-stage">
    <div className="phone fact-phone">
      <div className="fact-system-bar" aria-hidden="true"><span>{formatSimulationTime(facts.clock).slice(-5)}</span><span><Wifi size={14} /><BatteryFull size={17} /></span></div>
      {heading}
      {content}
      {primary}
    </div>
  </main> : <main className="fact-desktop">{heading}<div className="r6-desktop-grid">{primary}<div className="r6-desktop-content">{content}</div></div></main>;
}
