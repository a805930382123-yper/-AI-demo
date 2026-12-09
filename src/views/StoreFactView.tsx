import { BatteryFull, CalendarDays, ChevronRight, ClipboardList, House, LayoutGrid, Megaphone, MessageCircle, Package, PackagePlus, PauseCircle, Store, UserRound, Wifi } from 'lucide-react';
import { useState } from 'react';
import type { BusinessState } from '../domain/businessState';
import { holidayStockLabel, resolveUpcomingHoliday, simulationDay } from '../domain/dates';
import { isOpenOrder, remainingUnits } from '../domain/fulfillment';
import type { DataQuality, FactSource, InventoryFact, LocationId, SkuId, StoreId, StoreLedger, Task, View } from '../domain/types';
import { selectOperatingStoreProfile, type OperationsWindow } from '../selectors/operations';
import { formatSimulationTime, selectStoreFacts } from '../selectors/storeFacts';
import { DiagnosisPanel } from './DiagnosisPanel';
import DecisionBoard, { cartNeedsAction, decisionGroups, ResumePurchaseButton, type DecisionSection, type PurchaseDrafts } from './DecisionBoard';
import InventoryWorkbench, { startCount, type ExecuteCommand } from './InventoryWorkbench';
import OperationsWorkbench, { type OperationsPlan, type OperationsTab } from './OperationsWorkbench';
import OperatingStoreProfile, { type StoreProfileTab } from './OperatingStoreProfile';
import { HubEventTimeline, HubTrace, StorePreferences } from './StoreLearning';
import StoreQuestions from './StoreQuestions';
import StoreCheckout, { StoreBag } from './StoreCheckout';
import StoreDialog, { type StoreConfirmation } from './StoreDialog';
import StoreQuickStock, { type ExecuteBatch } from './StoreQuickStock';
import { StoreDisclosure, YueBrandMark } from './StoreDisclosure';
import StoreToday from './StoreToday';
import TaskCenter, { type TaskTab } from './TaskCenter';
import './store-facts.css';

const labels: Record<DataQuality, string> = {
  effective: '已核验', estimated: '估算', pending: '待核验', stale: '记录过期', unknown: '未知',
};

const sources: Record<FactSource, string> = {
  erp: '系统记录', inventory: '库存核验', receipt: '收货', purchase: '采购记录', pos: '销售', 'shelf-transfer': '补架', owner: '店主报备', missing: '暂无记录',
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

const screens = { today: '首页', quickCount: '快速核对库存', ledger: '货盘档案', count: '现场盘点', diagnosis: '经营诊断', actions: '经营动作', taskMenu: '我要办的',
  tasks: '任务中心', campaigns: '门店活动', profile: '门店资料', preferences: '经营习惯', hubOverview: '运行总览', trace: '决策追溯',
  hubMemory: '记忆中枢', hubEvaluation: '效果评估', adminOverview: '运营总览', adminAssets: '门店列表', adminOpportunity: '经营机会',
  adminResource: '资源与策略', adminPlans: '执行与成效', adminPermissions: '数据与权限', adminOrders: '采购与订单明细',
  adminStoreOverview: '经营概况', adminStoreHabits: '经营习惯', adminStoreHistory: '活动及历史成效' } as const;
export type DemoScreen = keyof typeof screens;
const modules: Record<View, { label: string; screens: DemoScreen[] }[]> = {
  mobile: [{ label: '首页', screens: ['today', 'quickCount'] }, { label: '货盘', screens: ['ledger', 'count', 'diagnosis'] },
    { label: '任务', screens: ['taskMenu', 'tasks', 'actions', 'campaigns'] }, { label: '我的', screens: ['profile', 'preferences'] }],
  hub: [{ label: '运行总览', screens: ['hubOverview'] }, { label: '数据与货盘', screens: ['ledger'] }, { label: '经营诊断', screens: ['diagnosis'] },
    { label: '决策与任务', screens: ['trace', 'actions', 'tasks'] }, { label: '记忆中枢', screens: ['hubMemory'] }, { label: '效果评估', screens: ['hubEvaluation'] }],
  admin: [{ label: '运营总览', screens: ['adminOverview', 'adminOrders'] },
    { label: '门店资产', screens: ['adminAssets', 'adminStoreOverview', 'ledger', 'diagnosis', 'tasks', 'adminStoreHabits', 'adminStoreHistory'] },
    { label: '经营机会', screens: ['adminOpportunity'] }, { label: '资源与策略', screens: ['adminResource'] },
    { label: '执行与成效', screens: ['adminPlans'] }, { label: '数据与权限', screens: ['adminPermissions'] }],
};
const operationScreens: Record<OperationsTab, DemoScreen> = { overview: 'adminOverview', opportunity: 'adminOpportunity', resource: 'adminResource',
  plans: 'adminPlans', assets: 'adminAssets', permissions: 'adminPermissions', orders: 'adminOrders' };
const adminPlatformScreens = new Set(Object.values(operationScreens));
const profileScreens: Record<StoreProfileTab, DemoScreen> = { overview: 'adminStoreOverview', stock: 'ledger', purchase: 'tasks',
  habits: 'adminStoreHabits', history: 'adminStoreHistory' };
const mobileIcons = [House, LayoutGrid, ClipboardList, UserRound];
const taskTabs: Record<string, TaskTab> = { purchase: 'purchase', 'shelf-transfer': 'shop', verification: 'verification', 'pause-review': 'followup' };
const stockFilters = { all: '全部商品', focus: '待处理异常', area: '按区域看', full: '全店体检' } as const;
const actionTiles = [
  ['replenish', '日常进货', Package], ['holiday', '节日备货', CalendarDays], ['pause', '暂停进货', PauseCircle],
  ['clear', '促销活动', Megaphone], ['introduce', '新品试卖', PackagePlus], ['cart', '经营清单', ClipboardList],
] as const;

export default function StoreFactView({ view, facts: selectedFacts, ledger: selectedLedger, business, execute, executeBatch, notice, onStore, initialScreen, initialTaskTab }: {
  view: View; facts: ReturnType<typeof selectStoreFacts>; ledger: StoreLedger; business: BusinessState; execute: ExecuteCommand;
  executeBatch: ExecuteBatch; notice: string;
  onStore: (storeId: StoreId) => void; initialScreen?: DemoScreen; initialTaskTab?: TaskTab;
}) {
  const [section, setSection] = useState<DemoScreen>(initialScreen ?? modules[view][0].screens[0]);
  const [adminStoreId, setAdminStoreId] = useState<StoreId>();
  const [operationPlan, setOperationPlan] = useState<OperationsPlan | undefined>(() =>
    view === 'admin' && initialScreen === 'adminPlans' ? [...business.plans].reverse().find(plan => plan.status === 'draft') : undefined);
  const [operationsWindow, setOperationsWindow] = useState<OperationsWindow>(7);
  const [decisionSection, setDecisionSection] = useState<DecisionSection>('replenish');
  const [selected, setSelected] = useState<string | null>(null);
  const [area, setArea] = useState<LocationId | ''>();
  const [openTask, setOpenTask] = useState<{ tab?: TaskTab; id?: string; orderId?: string }>({ tab: initialTaskTab });
  const [search, setSearch] = useState('');
  const [quickSku, setQuickSku] = useState<SkuId>();
  const [overlay, setOverlay] = useState<{ kind: 'ask' | 'bag' | 'checkout'; cartId?: string }>();
  const [confirmation, setConfirmation] = useState<StoreConfirmation & { returnFocus: Element | null }>();
  const [confirmationFailed, setConfirmationFailed] = useState(false);
  const [stockFilter, setStockFilter] = useState<keyof typeof stockFilters>('all');
  const [historyOnly, setHistoryOnly] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, PurchaseDrafts>>({});
  const adminProfile = view === 'admin' && adminStoreId && !adminPlatformScreens.has(section) ? selectOperatingStoreProfile(business, adminStoreId) : null;
  const adminLedger = adminProfile ? business.stores.find(row => row.store.storeId === adminProfile.store.storeId) : undefined;
  const ledger = adminLedger ?? selectedLedger;
  const facts = adminLedger ? selectStoreFacts(business, adminLedger.store.storeId, 'admin') : selectedFacts;
  const draftKey = `${ledger.store.storeId}/${simulationDay(facts.clock)}`;
  const owner = view === 'mobile';
  const { products, events } = business;
  const showFullTasks = facts.canSeeOperations && facts.canSeeLedger;
  const visible = (screen: DemoScreen) => screen === 'diagnosis' ? facts.canSeeLedger : screen === 'actions' ? facts.canSeeLedger && facts.canSeePurchase :
    screen === 'tasks' ? showFullTasks || facts.canSeePurchase : true;
  const activeModule = modules[view].find(row => row.screens.includes(section)) ?? modules[view][0];
  const chosen = view === 'admin' ? (adminProfile || adminPlatformScreens.has(section) ? section : 'adminAssets') :
    visible(section) ? section : activeModule.screens[0];
  const operationsTab = (Object.keys(operationScreens) as OperationsTab[]).find(key => operationScreens[key] === chosen);
  const profileTab = chosen === 'diagnosis' ? 'stock' :
    (Object.keys(profileScreens) as StoreProfileTab[]).find(key => profileScreens[key] === chosen) ?? 'overview';
  const navigate = (target: DemoScreen) => {
    if (view === 'admin' && adminPlatformScreens.has(target)) {
      setAdminStoreId(undefined);
      setOperationPlan(undefined);
    }
    setDecisionSection('replenish'); setArea(undefined); setOpenTask({}); setHistoryOnly(false); setSection(target);
  };
  const openAdminPlan = (plan: OperationsPlan) => {
    navigate('adminPlans');
    setOperationPlan(plan);
  };
  const onVerify = (skuId: SkuId) => {
    const current = ledger.sessions.find(row => row.status === 'draft' && row.scope === 'focus' && row.targetIds.length === 1 && row.targetIds[0] === skuId);
    const sessionId = current?.sessionId ?? startCount(execute, ledger.store.storeId, 'focus', [skuId]);
    if (sessionId) { setSelected(sessionId); navigate('count'); }
  };
  const chooseTask = (task?: Task, tab?: TaskTab, orderId?: string) => { navigate('tasks'); setOpenTask({ tab: tab ?? (task ? taskTabs[task.type] ?? 'activity' : undefined), id: task?.taskId, orderId }); };
  const openBag = () => setOverlay({ kind: 'bag' });
  const requestConfirmation = (action: StoreConfirmation) => {
    setConfirmationFailed(false);
    setConfirmation({ ...action, returnFocus: document.activeElement });
  };
  const onCheckout = (cartId: string) => setOverlay({ kind: 'checkout', cartId });
  const openItems = (group: DecisionSection) => {
    if (owner && group === 'cart') return openBag();
    navigate('actions'); setDecisionSection(group);
  };
  const searchText = search.trim().toLocaleLowerCase();
  const rows = facts.rows.filter(row => `${view === 'hub' ? row.product.skuId : ''} ${row.product.name} ${row.positions.map(position => position.name).join(' ')}`.toLocaleLowerCase().includes(searchText) &&
    (!owner || stockFilter !== 'area' || !area || row.positions.some(position => position.locationId === area)));
  const coverage = facts.assortmentCount ? (facts.effectiveCount ?? 0) / facts.assortmentCount * 100 : null;
  const showProducts = !owner || stockFilter === 'all' || stockFilter === 'area';
  const historicalPurchases = facts.history.length > 0 && <section className="fact-history">
    <h2>历史采购</h2>
    <ul>{facts.history.map(row => <li key={row.purchaseId}>
      <span>{row.product.name}</span><strong>{row.packs} 箱 / {row.units} {row.product.retailUnit}</strong>
    </li>)}</ul>
  </section>;
  const ledgerPanel = <>
      <div className={owner ? 'stock-brief' : 'fact-overview'}>
        <div className="stock-heading"><h2>{owner ? '门店货盘' : '货盘档案'}</h2>{owner && <button className="button subtle small" onClick={() => { navigate('count'); setHistoryOnly(true); }}>盘点记录</button>}</div>
        {facts.canSeeLedger && <p aria-label="库存核验覆盖">
          {facts.assortmentCount === null ? `已核实 ${facts.effectiveCount} 款 · 全店总数待确认` :
            owner ? `已核实 ${facts.effectiveCount}/${facts.assortmentCount} 款 · ${coverage?.toFixed(1)}%` : `有效库存覆盖 ${facts.effectiveCount}/${facts.assortmentCount}`}
        </p>}
        {owner && coverage !== null && <progress className="stock-progress" aria-label="库存核验进度" max={100} value={coverage} />}
        {owner && <button className="button primary small" onClick={() => { setSelected(null); navigate('count'); }}>主动盘点</button>}
      </div>
      {owner && <nav className="capsules stock-filters" aria-label="货盘筛选">{(Object.entries(stockFilters) as [keyof typeof stockFilters, string][]).map(([key, label]) =>
        <button type="button" key={key} aria-pressed={stockFilter === key} onClick={() => { setStockFilter(key); setArea(undefined); }}>{label}</button>)}</nav>}
      {owner && stockFilter !== 'all' && <DiagnosisPanel key={stockFilter} ledger={ledger} facts={facts} onVerify={onVerify} embeddedView={stockFilter}
        initialArea={area} onAreaChange={setArea} onAreaCount={id => { const sessionId = startCount(execute, ledger.store.storeId, 'area', [id]);
          if (sessionId) { setSelected(sessionId); navigate('count'); } }} />}
      {!facts.canSeeLedger && <p className="fact-empty">经营货盘未授权。{facts.canSeeOnboarding && (ledger.assortment.some(row => row.status === 'active' || row.status === 'trial') ? '货盘正在建档。' : '经营货盘待建档。')}</p>}
      {facts.canSeeLedger && showProducts && <label className="r2-field stock-search">查找商品或位置<input placeholder="例如：饮用水、后仓" value={search} onChange={event => setSearch(event.target.value)} /></label>}
      {facts.canSeeLedger && showProducts && !rows.length && <p className="fact-empty">{searchText ? '没有匹配的已建档商品。' : '暂无已建档商品。'}</p>}
      {showProducts && rows.map(row => {
        const { skuId, name, retailUnit, packSize } = row.product;
        const inventoryUnits = row.total?.quality === 'effective' || row.total?.quality === 'estimated' ? row.total.quantity : null;
        const salesEstimate = ledger.salesEstimates.find(item => item.skuId === skuId)?.dailyUnits;
        const daily = row.salesDays && row.salesUnits !== null ? Number((row.salesUnits / row.salesDays).toFixed(1)) : salesEstimate ?? null;
        const awaiting = row.total?.quality === 'stale' || row.total?.quality === 'pending' || row.total?.quality === 'estimated';
        const tags = [awaiting ? '待核对' : inventoryUnits === null ? '库存未知' : '', salesEstimate !== undefined && !row.salesDays || row.salesDays > 0 && row.salesDays < 28 ? '销量估算' : ''].filter(Boolean);
        const needsRestock = ledger.recommendations.some(rec => rec.skuId === skuId && rec.type === 'replenish' &&
          rec.status === 'pending' && rec.validUntil > facts.clock && (rec.purchase?.recommendedPacks ?? 0) > 0);
        const different = row.book?.quantity != null && inventoryUnits !== null && inventoryUnits !== row.book.quantity;
        const title = owner ? <div className="stock-item-heading">
          <div><strong>{name}</strong><small>{packSize} {retailUnit}/箱</small></div>
          <div className="stock-item-total"><small>店里还有</small><strong>{stockText(inventoryUnits, retailUnit)}</strong></div>
          <div className="stock-item-summary"><small>平均日销 {stockText(daily, retailUnit)} · 在途 {stockText(row.incomingUnits, retailUnit)}</small>
            {tags.map(tag => <span className="store-tag warning" key={tag}>{tag}</span>)}
            {needsRestock && <small className="stock-item-attention">库存偏少，建议补货</small>}
          </div>
        </div> : <>
            <div><strong>{name}</strong><small>{view === 'hub' && <>{skuId} · </>}{packSize} {retailUnit}/箱</small></div>
            <div><strong>{stockText(row.total?.quality === 'effective' || row.total?.quality === 'estimated' ? row.total.quantity : null, retailUnit)}</strong>
              <small>{row.status === 'historical' ? '历史采购关联' : labels[row.total?.quality ?? 'unknown']}</small></div>
          </>;
        const content = owner ? <>
          <dl className="fact-values">
            <div><dt>店里还有</dt><dd data-fact="effective"><strong>{stockText(inventoryUnits, retailUnit)}</strong>
              {row.positions.length > 0 && <small>{row.positions.map(position => `${position.name} ${stockText(
                position.quality === 'effective' || position.quality === 'estimated' ? position.quantity : null, retailUnit)}`).join(' · ')}</small>}</dd></div>
            <div><dt>在途</dt><dd data-fact="incoming"><strong>{stockText(row.incomingUnits, retailUnit)}</strong>
              {ledger.orders.filter(order => isOpenOrder(order) && order.lines.some(line => line.skuId === skuId && remainingUnits(line) > 0))
                .map(order => <small key={order.orderId}>预计 {formatSimulationTime(order.expectedAt)} 到货</small>)}</dd></div>
            <div><dt>近 28 天销量</dt><dd data-fact="sales"><strong>{stockText(row.salesUnits, retailUnit)}</strong></dd></div>
            <div><dt>系统记录</dt><dd data-fact="book"><strong>{stockText(row.book?.quantity ?? null, retailUnit)}</strong>
              {different && <small className="stock-item-discrepancy">与店内库存相差 {Math.abs(inventoryUnits - (row.book?.quantity ?? 0))} {retailUnit}</small>}</dd></div>
          </dl>
          {row.batches.length > 0 && <ul className="fact-batches" aria-label="已核实批次">{row.batches.map(batch => <li key={batch.batchId}>
            {batch.expiresAt} 到期 · {batch.quantity} {retailUnit} · {row.positions.find(position => position.locationId === batch.locationId)?.name}
          </li>)}</ul>}
          <button className="button subtle small" onClick={() => onVerify(skuId)}>核对或纠正库存</button>
          <ResumePurchaseButton ledger={ledger} skuId={skuId} now={facts.clock} execute={execute} />
          {row.total?.observedAt != null && <small className="stock-item-source">{sources[row.total.source]} · {formatSimulationTime(row.total.observedAt)}</small>}
        </> : <>
          <dl className="fact-values">
            <div><dt>{owner ? '店里还有' : '有效库存'}</dt><dd data-fact="effective"><InventoryValue fact={row.total} unit={retailUnit} /></dd></div>
            <div><dt>{owner ? '系统记录库存' : 'ERP 账面'}</dt><dd data-fact="book"><InventoryValue fact={row.book} unit={retailUnit} /></dd></div>
            <div><dt>已确认在途</dt><dd data-fact="incoming"><strong>{stockText(row.incomingUnits, retailUnit)}</strong></dd></div>
            <div><dt>近 28 天销售</dt><dd data-fact="sales"><strong>{stockText(row.salesUnits, retailUnit)}</strong>
              <small>{row.salesDays ? `记录覆盖 ${row.salesDays}/28 天` : '暂无销售记录'}</small></dd></div>
            {row.positions.map(position => <div key={position.locationId} data-position-id={position.locationId}>
              <dt>{position.name}</dt><dd><InventoryValue fact={position} unit={retailUnit} /></dd>
            </div>)}
          </dl>
          {row.batches.length > 0 && <ul className="fact-batches" aria-label="已核实批次">
            {row.batches.map(batch => <li key={batch.batchId}>
              {batch.expiresAt} 到期 · {batch.quantity} {retailUnit} · {row.positions.find(position => position.locationId === batch.locationId)?.name}
            </li>)}
          </ul>}
          </>;
        return view !== 'hub' ? <StoreDisclosure className="fact-row stock-item" key={skuId} data-sku={skuId} title={title}>{content}</StoreDisclosure> :
          <details className="fact-row" key={skuId} data-sku={skuId}><summary>{title}</summary>{content}</details>;
      })}
      {showProducts && historicalPurchases}
      {!owner && facts.canSeeLedger && ledger.locations.length > 0 && <section className="fact-space" aria-label="空间档案">
        <div className="fact-overview"><h2>空间档案</h2></div>
        {ledger.locations.map(location => <details className="fact-row" key={location.locationId}>
          <summary><strong>{location.name}</strong>{view === 'hub' && <small>{location.locationId}</small>}</summary>
          <dl className="fact-values">{facts.rows.flatMap(row => row.positions.filter(position => position.locationId === location.locationId).map(position =>
            <div key={row.product.skuId}><dt>{row.product.name}</dt><dd><InventoryValue fact={position} unit={row.product.retailUnit} /></dd></div>))}</dl>
          {!facts.rows.some(row => row.positions.some(position => position.locationId === location.locationId)) && <p className="fact-empty">暂无关联商品。</p>}
        </details>)}
      </section>}
      {view === 'hub' && <HubEventTimeline title="模拟盘点及交易变动" events={events.filter(event => 'storeId' in event && event.storeId === ledger.store.storeId &&
        (event.type === 'inventory-confirmed' || event.type === 'book-stock-synced' || event.type === 'fulfillment-recorded'))} />}
  </>;
  const taskCenter = <TaskCenter key={openTask.id ?? openTask.orderId ?? openTask.tab} ledger={ledger} state={business} initialTab={openTask.tab}
    taskId={openTask.id} orderId={openTask.orderId} execute={owner ? execute : undefined} executeBatch={owner ? executeBatch : undefined}
    onVerify={owner ? onVerify : undefined} limited={!showFullTasks} canSeePurchase={facts.canSeePurchase}
    showInternal={view === 'hub'} onPurchase={owner ? openBag : undefined} requestConfirmation={owner ? requestConfirmation : undefined} />;
  const heading = <header className="fact-heading">
      <h1>{owner ? <><YueBrandMark />悦合集 · AI 经营助手</> : headings[view]}</h1>
      {!adminProfile && <p><Store size={15} aria-hidden="true" />{view === 'admin' ?
        `全部授权门店（${business.stores.filter(row => row.store.authorization.length > 0).length} 家）` : facts.store.name}
        {view === 'hub' && <span>{facts.store.storeId}</span>}</p>}
      <time dateTime={new Date(facts.clock).toISOString()}>模拟时间 {formatSimulationTime(facts.clock)}</time>
    </header>;
  const primary = <nav className="r6-primary" aria-label={view === 'mobile' ? '门店主导航' : '工作台主导航'}>
    {modules[view].map((row, index) => {
      const Icon = mobileIcons[index];
      return <button type="button" key={row.label} aria-pressed={row === activeModule} onClick={() => navigate(row.screens[0])}>
        {view === 'mobile' && <Icon size={19} aria-hidden="true" />}<span>{row.label}</span></button>;
    })}
  </nav>;
  const secondary = view !== 'admin' && (!owner || activeModule.screens[0] === 'profile') &&
    activeModule.screens.length > 1 && <nav className="fact-navigation" aria-label="模块页面">
    {activeModule.screens.filter(visible).map(key => <button type="button" className="button subtle small" aria-pressed={chosen === key}
      key={key} onClick={() => navigate(key)}>{screens[key]}</button>)}
  </nav>;
  const content = <>
    {secondary}
    <div className="fact-body" key={adminProfile ? `profile-${adminProfile.store.storeId}` : operationsTab ? 'operations' : chosen + ledger.store.storeId}>
      {adminProfile && <OperatingStoreProfile profile={adminProfile} activeTab={profileTab} onTab={tab => navigate(profileScreens[tab])}
        onBack={() => navigate('adminAssets')} onPlan={openAdminPlan} onAlert={alert => {
          const task = ledger.tasks.find(row => row.taskId === alert.taskId);
          if (task) chooseTask(task);
          else navigate('diagnosis');
        }}>
        {profileTab === 'stock' && <>
          <nav className="fact-navigation" aria-label="模块页面">
            {(['ledger', 'diagnosis'] as const).map(key => <button type="button" className="button subtle small" aria-pressed={chosen === key}
              key={key} onClick={() => navigate(key)}>{screens[key]}</button>)}
          </nav>
          {chosen === 'ledger' ? ledgerPanel : facts.canSeeLedger ? <DiagnosisPanel ledger={ledger} facts={facts} showInternal={false} /> :
            <p className="fact-empty">经营诊断未授权。</p>}
        </>}
        {profileTab === 'purchase' && (showFullTasks || facts.canSeePurchase ? <>{taskCenter}{historicalPurchases}</> :
          <p className="fact-empty">采购与任务明细未授权。</p>)}
      </OperatingStoreProfile>}
      {chosen === 'today' && <StoreToday state={business} ledger={ledger} products={products} now={facts.clock} execute={execute} onVerify={sku => { setQuickSku(sku); navigate('quickCount'); }} onItems={openItems}
        onTasks={chooseTask} onStock={() => { navigate('ledger'); setStockFilter('focus'); }} onCount={() => { setSelected(null); navigate('count'); }} />}
      {chosen === 'quickCount' && quickSku && <><button type="button" className="button subtle small" onClick={() => navigate('today')}>返回首页</button>
        <StoreQuickStock key={quickSku} ledger={ledger} product={products.find(product => product.skuId === quickSku)!} now={facts.clock}
          executeBatch={executeBatch} notice={notice} onReturn={() => navigate('today')} /></>}
      {!adminProfile && chosen === 'ledger' && ledgerPanel}
      {chosen === 'count' && owner && <button className="button subtle small" onClick={() => navigate('ledger')}>返回货盘</button>}
      {chosen === 'count' && <InventoryWorkbench ledger={ledger} products={products} execute={execute} selected={selected} onSelect={setSelected} now={facts.clock}
        historyOnly={historyOnly} onResume={() => setHistoryOnly(false)} />}
      {!adminProfile && chosen === 'diagnosis' && <DiagnosisPanel ledger={ledger} facts={facts} />}
      {owner && ['taskMenu', 'tasks', 'campaigns'].includes(chosen) && <nav className="capsules task-perspectives" aria-label="任务视角">
        <button type="button" aria-pressed={chosen === 'taskMenu'} onClick={() => navigate('taskMenu')}>我要办的</button>
        <button type="button" aria-pressed={chosen !== 'taskMenu'} onClick={() => navigate('tasks')}>进度与订单</button>
      </nav>}
      {chosen === 'taskMenu' && <div className="task-action-grid" aria-label="经营动作">
        {actionTiles.map(([group, name, Icon]) => {
          const holiday = group === 'holiday' ? resolveUpcomingHoliday(facts.clock) : undefined;
          const count = group === 'cart' ? ledger.carts.filter(cartNeedsAction).length + (ledger.arrangements?.length ?? 0) :
            group === 'holiday' && !business.seasonalForecasts.some(forecast => holiday && forecast.storeId === ledger.store.storeId &&
              forecast.days[0]?.date === holiday.start && forecast.days.at(-1)?.date === holiday.end) ? 0 :
              ledger.recommendations.filter(rec => rec.status === 'pending' && rec.validUntil > facts.clock && !rec.payload.planId &&
                decisionGroups[group].includes(rec.type)).length;
          const title = group === 'holiday' ? holidayStockLabel(facts.clock) : name;
          return <button type="button" key={group} onClick={() => openItems(group)}>
            <Icon size={22} aria-hidden="true" /><span>{title}</span>{count > 0 && <span className="task-action-count" aria-label={`${count} 项待处理`}>{count}</span>}
          </button>;
        })}
      </div>}
      {owner && chosen === 'actions' && <button type="button" className="button subtle small" onClick={() => navigate('taskMenu')}>‹ 返回我要办的</button>}
      {chosen === 'actions' && <DecisionBoard key={decisionSection} ledger={ledger} products={products} now={facts.clock} initialSection={decisionSection}
        seasonalForecasts={business.seasonalForecasts}
        drafts={drafts[draftKey]} onDrafts={next => setDrafts(current => ({ ...current, [draftKey]: next }))} notice={notice} requestConfirmation={owner ? requestConfirmation : undefined}
        execute={owner ? execute : undefined} onVerify={owner ? onVerify : undefined} onCheckout={owner ? onCheckout : undefined} onBag={owner ? openBag : undefined} />}
      {!adminProfile && (chosen === 'tasks' || chosen === 'campaigns') && taskCenter}
      {chosen === 'profile' && <section aria-label="门店资料"><div className="fact-overview"><h2>我的门店</h2></div>
        <dl className="fact-values"><div><dt>业态与区域</dt><dd>{ledger.store.format} · {ledger.store.region}</dd></div>
          <div><dt>面积</dt><dd>{ledger.store.areaM2} ㎡</dd></div><div><dt>营业时间</dt><dd>{ledger.store.businessHours.opens}–{ledger.store.businessHours.closes}</dd></div>
          <div><dt>接入数据</dt><dd>{ledger.store.dataSources.map(source => ({ POS: '收银记录', ERP: '库存记录', purchase: '采购记录' })[source]).join('、') || '暂无'}</dd></div><div><dt>数据状态</dt><dd>已核实 {facts.effectiveCount} 款库存</dd></div>
          <div><dt>账号与服务</dt><dd>模拟店主账号 · 演示服务</dd></div></dl>
        <p className="fact-empty">可在经营习惯中调整首次试卖箱数和授权范围。</p>
      </section>}
      {chosen === 'preferences' && <StorePreferences state={business} ledger={ledger} execute={execute} executeBatch={executeBatch} />}
      {operationsTab && <OperationsWorkbench state={business} execute={execute} tab={operationsTab} onTab={key => navigate(operationScreens[key])}
        planSelection={operationPlan} onPlan={openAdminPlan} windowDays={operationsWindow} onWindow={setOperationsWindow}
        onStore={(id, focus) => {
          setAdminStoreId(id);
          onStore(id);
          navigate(focus?.section ?? 'adminStoreOverview');
          if (focus?.orderId) setOpenTask({ tab: 'purchase', orderId: focus.orderId });
          if (focus?.taskId) {
            const task = business.stores.find(row => row.store.storeId === id)?.tasks.find(row => row.taskId === focus.taskId);
            if (task) setOpenTask({ tab: taskTabs[task.type] ?? 'activity', id: task.taskId });
          }
        }} />}
      {(chosen === 'hubOverview' || chosen === 'trace' || chosen === 'hubMemory' || chosen === 'hubEvaluation') && <HubTrace state={business} ledger={ledger}
        module={chosen === 'hubOverview' ? 'overview' : chosen === 'trace' ? 'decisions' : chosen === 'hubMemory' ? 'memory' : 'evaluation'} />}
    </div>
  </>;

  return view === 'mobile' ? <main className="mobile-stage">
    <div className="phone fact-phone">
      <div className="fact-system-bar" aria-hidden="true"><span>{formatSimulationTime(facts.clock).slice(-5)}</span><span><Wifi size={14} /><BatteryFull size={17} /></span></div>
      {heading}
      {content}
      {chosen === 'today' && <div className="today-assistant-dock"><button className="today-ask" onClick={() => setOverlay({ kind: 'ask' })}>
        <MessageCircle size={17} aria-hidden="true" />问一问 AI 助手<ChevronRight size={16} aria-hidden="true" /></button></div>}
      <StoreBag ledger={ledger} onOpen={openBag} />
      {primary}
      <StoreDialog label="问一问 AI 助手" open={overlay?.kind === 'ask'} inert={!!confirmation} onClose={() => setOverlay(undefined)}>
        <div className="yue-drawer-body"><StoreQuestions key={ledger.store.storeId} ledger={ledger} products={products} now={facts.clock} forecasts={business.seasonalForecasts}
          execute={execute} notice={notice} onBag={openBag} requestConfirmation={requestConfirmation}
          onDiagnosis={location => { setOverlay(undefined); navigate('ledger'); setStockFilter('area'); setArea(location); }}
          onItems={group => { setOverlay(undefined); openItems(group); }} onVerify={sku => { setOverlay(undefined); onVerify(sku); }}
          onTasks={(task, orderId) => { setOverlay(undefined); chooseTask(task, orderId ? 'purchase' : undefined, orderId); }}
          onCount={() => { setOverlay(undefined); setSelected(null); navigate('count'); }} /></div>
      </StoreDialog>
      {overlay && overlay.kind !== 'ask' && <StoreCheckout ledger={ledger} products={products} now={facts.clock} execute={execute} notice={notice} cartId={overlay.cartId}
        requestConfirmation={requestConfirmation} inert={!!confirmation}
        onCheckout={onCheckout} onClose={() => setOverlay(undefined)} onOrders={orderId => { setOverlay(undefined); chooseTask(undefined, 'purchase', orderId); }} />}
      {confirmation && <StoreDialog label={confirmation.title} onClose={() => setConfirmation(undefined)} returnFocus={confirmation.returnFocus}>
        <div className="yue-drawer-body yue-confirmation">
          <p>{confirmation.detail}</p>
          {confirmationFailed && notice && <p className="r3-warning" role="alert">{notice}</p>}
          <div className="r2-tabs"><button type="button" className="button secondary" onClick={() => setConfirmation(undefined)}>{confirmation.cancelLabel ?? '再想想'}</button>
            <button type="button" className="button primary" onClick={() => {
              if (confirmation.onConfirm() === false) setConfirmationFailed(true);
              else setConfirmation(undefined);
            }}>{confirmation.confirmLabel}</button></div>
        </div>
      </StoreDialog>}
    </div>
  </main> : <main className="fact-desktop">{heading}<div className="r6-desktop-grid">{primary}<div className="r6-desktop-content">{content}</div></div></main>;
}
