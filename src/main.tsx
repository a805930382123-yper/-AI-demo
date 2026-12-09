import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ChevronDown, Clock3, SlidersHorizontal } from 'lucide-react';
import type { Command } from './domain/events';
import type { View } from './domain/types';
import { checkpoints, createCheckpoint, type CheckpointId } from './fixtures/checkpoints';
import { baselineTime, dayMs } from './fixtures/demo';
import { pearPromotionScenario, preparePearPromotion, waterHolidayScenario } from './fixtures/simulation';
import { remainingUnits } from './domain/fulfillment';
import { formatSimulationTime, selectStoreFacts } from './selectors/storeFacts';
import { dispatchCommands } from './services/businessService';
import { loadDemoSession, previousDemoStorageKey, saveDemoSession, serializeDemoSession, type DemoSession } from './services/persistence';
import StoreFactView, { type DemoScreen } from './views/StoreFactView';
import { YueBrandMark } from './views/StoreDisclosure';
import type { ExecuteBatch } from './views/StoreQuickStock';
import type { TaskTab } from './views/TaskCenter';
import './style.css';

const views: Record<View, string> = { mobile: '门店手机端', admin: '彩华平台运营', hub: '经营智能体中台' };
const openingScreens: Partial<Record<CheckpointId, DemoScreen>> = { 'platform-trial': 'adminPlans', 'trial-review': 'tasks',
  'water-planning': 'actions', 'local-counts': 'count', 'store-onboarding': 'ledger' };

function App() {
  const [session, setSession] = useState(() => loadDemoSession(window.localStorage));
  const currentSession = useRef(session);
  const [mode, setMode] = useState<View>('mobile');
  const [viewRevision, setViewRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [choice, setChoice] = useState<CheckpointId>('baseline');
  const [toolsOpen, setToolsOpen] = useState(false);
  const [startScreen, setStartScreen] = useState<DemoScreen>();
  const [startTaskTab, setStartTaskTab] = useState<TaskTab>();
  const [previous, setPrevious] = useState<DemoSession>();
  const [canRestore, setCanRestore] = useState(() => {
    try { return window.localStorage.getItem(previousDemoStorageKey) !== null; } catch { return false; }
  });
  const { business, storeId } = session;
  const facts = selectStoreFacts(business, storeId, mode);
  const simulationTime = formatSimulationTime(business.clock.now);
  const ledger = business.stores.find(row => row.store.storeId === storeId)!;
  const nextScheduled = [...business.clock.pendingEvents].sort((a, b) => a.dueAt - b.dueAt)[0];
  const nextProduct = nextScheduled && business.products.find(product => product.skuId === nextScheduled.skuId);
  const nextOrderLine = nextScheduled?.type === 'receipt' ? business.stores.find(row => row.store.storeId === nextScheduled.storeId)
    ?.orders.find(order => order.orderId === nextScheduled.orderId)?.lines.find(line => line.skuId === nextScheduled.skuId) : undefined;
  const promotion = mode === 'mobile' && storeId === 'STORE-001' ?
    ledger.tasks.find(task => task.type === 'promotion' && task.status === 'working') : undefined;
  const canSchedulePromotion = promotion && Array.isArray(preparePearPromotion(business, ledger, promotion.taskId));
  const promotionScheduled = promotion && business.events.some(event => event.type === 'simulation-scheduled' &&
    event.payload.scenarioId === pearPromotionScenario && event.entityRefs.includes(promotion.taskId));
  const waterScheduled = business.events.some(event => event.type === 'simulation-scheduled' && event.storeId === storeId &&
    event.payload.scenarioId === waterHolidayScenario);
  const activeCheckpoint = Object.keys(checkpoints).find(id => id === session.checkpointId) as CheckpointId | undefined;

  const commit = (next: DemoSession, message = '') => {
    currentSession.current = next;
    setSession(next);
    try {
      saveDemoSession(window.localStorage, next);
      setNotice(message);
    } catch {
      setNotice('浏览器未保存这次操作。可以导出演示数据。');
    }
  };

  const executeBatch: ExecuteBatch = steps => {
    const current = currentSession.current;
    const next = dispatchCommands(current.business, steps);
    if (next.status === 'applied') {
      const message = next.commands.some(command => command.type === 'confirm-inventory') ? '盘点结果已保存，货盘已更新。' :
        next.commands.some(command => command.type === 'schedule-s08') ? '已安排 7 笔促销模拟销售，可逐笔推进或推进至活动结束。' :
        next.commands.some(command => command.type === 'schedule-s05') ? '模拟履约已安排，可逐个推进事件。' :
          next.events.find(event => event.type === 'scheduled-event-skipped') ? '部分模拟事件条件未满足。可在执行历史核对原因。' : '';
      commit({ ...current, business: next.state, commands: [...current.commands, ...next.commands] }, message);
      return true;
    }
    if (next.status === 'rejected') setNotice(next.reason ?? '此次操作未保存。');
    return false;
  };
  const execute = (command: Command) => executeBatch([command]);

  const focus = (view: View, screen?: DemoScreen, taskTab?: TaskTab) => {
    setToolsOpen(false);
    setMode(view);
    setStartScreen(screen);
    setStartTaskTab(taskTab);
    setViewRevision(revision => revision + 1);
  };

  const replaceDemo = (next: DemoSession, message: string) => {
    setPrevious(session);
    setCanRestore(true);
    try { saveDemoSession(window.localStorage, session, previousDemoStorageKey); } catch { /* The open tab also retains the previous session. */ }
    commit(next, message);
    const checkpoint = Object.keys(checkpoints).find(id => id === next.checkpointId) as CheckpointId | undefined;
    focus(checkpoint ? checkpoints[checkpoint].view : 'mobile', checkpoint ? openingScreens[checkpoint] : undefined,
      checkpoint === 'trial-review' ? 'history' : undefined);
  };

  const loadCheckpoint = (id: CheckpointId) => {
    if (!window.confirm(`载入「${checkpoints[id].label}」吗？可用「恢复上次进度」返回当前演示。`)) return;
    try { replaceDemo(createCheckpoint(id), `已载入${checkpoints[id].label}。`); }
    catch { setNotice('检查点无法载入，请选择其他场景后重试。'); }
  };

  const exportData = () => {
    const url = URL.createObjectURL(new Blob([serializeDemoSession(session)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = '悦合集门店演示数据.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  return <>
    <header className="demo-shell">
      <div className="sim-controls yue-demo-bar" aria-label="模拟控制台" data-tools-open={toolsOpen}>
        <div className="demo-brand"><YueBrandMark /><strong>悦合集演示</strong></div>
        <div className="sim-mobile-context"><YueBrandMark /><strong>{facts.store.name}</strong>
          <time dateTime={new Date(business.clock.now).toISOString()} aria-label="模拟日期">{simulationTime.slice(5, 10)}</time>
        </div>
        <button type="button" className="button subtle small sim-toggle" aria-expanded={toolsOpen}
          aria-controls="yue-demo-views yue-demo-store yue-demo-checkpoint yue-demo-tools" onClick={() => setToolsOpen(!toolsOpen)}>
          <SlidersHorizontal size={14} />演示工具<ChevronDown size={14} />
        </button>
        <nav id="yue-demo-views" className="demo-views" aria-label="演示视角">
          {(Object.entries(views) as [View, string][]).map(([view, label]) => <button type="button" className="button subtle small" key={view}
            aria-pressed={mode === view} onClick={() => focus(view)}>{label}</button>)}
        </nav>
        <div id="yue-demo-store" className="sim-store"><label htmlFor="simulation-store">样板门店</label>
          <select id="simulation-store" value={storeId} onChange={event => {
            const target = business.stores.find(({ store }) => store.storeId === event.target.value);
            if (target) commit({ ...session, storeId: target.store.storeId });
          }}>{business.stores.map(({ store }) => <option key={store.storeId} value={store.storeId}>{store.name}</option>)}</select>
        </div>
        <time className="sim-desktop-time" dateTime={new Date(business.clock.now).toISOString()} aria-label="模拟日期">{simulationTime}</time>
        <div id="yue-demo-checkpoint" className="sim-checkpoint"><label htmlFor="demo-checkpoint">演示检查点</label><select id="demo-checkpoint" value={choice} onChange={event => setChoice(event.target.value as CheckpointId)}>
          {Object.entries(checkpoints).map(([id, entry]) => <option value={id} key={id}>{entry.label}</option>)}
        </select><button className="button secondary small" onClick={() => loadCheckpoint(choice)}>加载检查点</button></div>
        <div id="yue-demo-tools" className="yue-demo-tools" hidden={!toolsOpen}>
          <span className="sim-origin">模拟数据 · {activeCheckpoint ? `起点 ${checkpoints[activeCheckpoint].label}` : '自由演示'}</span>
          <button className="button secondary small" onClick={() => {
            const targetTime = business.clock.now + dayMs;
            execute({ type: 'advance-clock', targetTime, commandId: 'advance-' + targetTime });
          }}>推进 1 天</button>
          <button className="button subtle small" disabled={!canRestore} onClick={() => {
            const prior = previous ?? loadDemoSession(window.localStorage, previousDemoStorageKey);
            replaceDemo(prior, '已恢复上次演示进度。');
          }}>恢复上次进度</button>
          {business.seasonalForecasts.some(row => row.storeId === storeId) && mode === 'mobile' &&
            <button className="button secondary small" disabled={waterScheduled} onClick={() =>
              execute({ type: 'schedule-s05', storeId, commandId: 's05-' + business.clock.now })}>安排日常与节日履约</button>}
          {mode === 'mobile' && storeId === 'STORE-001' && <button type="button" className="button secondary small" disabled={!canSchedulePromotion} onClick={() => {
            if (promotion) execute({ type: 'schedule-s08', storeId, taskId: promotion.taskId, commandId: 's08-' + promotion.taskId });
          }}>安排 S08 促销模拟销售</button>}
          {promotion && promotionScheduled && business.clock.now < promotion.dueAt &&
            <button type="button" className="button secondary small" onClick={() =>
              execute({ type: 'advance-clock', targetTime: promotion.dueAt, commandId: 'advance-' + promotion.dueAt })}>推进至活动结束（D7）</button>}
          <button className="button subtle small" onClick={() => loadCheckpoint('baseline')}>重置演示数据</button>
          <label htmlFor="sim-weather">模拟天气</label><select id="sim-weather" value={ledger.weather} onChange={event => execute({ type: 'set-forecast-settings',
            storeId, commandId: crypto.getRandomValues(new Uint32Array(4)).join('-'), weather: event.target.value as typeof ledger.weather,
            purchaseBudgetCents: ledger.store.constraints.purchaseBudgetCents })}>
            <option value="normal">常态</option><option value="hot">炎热</option><option value="rain">降雨</option>
          </select><button className="button subtle small" onClick={() => focus('mobile', 'tasks', 'shop')}>模拟销售</button>
          <button className="button subtle small" onClick={() => focus('mobile', 'tasks', 'purchase')}>模拟到货</button>
          {mode === 'hub' && <button className="button subtle small" onClick={exportData}>导出演示数据</button>}
        </div>
      </div>
      {nextScheduled && nextProduct && <div className="next-demo-event" aria-label="下一步事件">
        <Clock3 size={15} aria-hidden="true" /><span>下一步事件 · 第 {Math.floor((nextScheduled.dueAt - baselineTime) / dayMs) + 1} 天 · {nextProduct.name}
          {' '}{nextScheduled.type === 'receipt' ? `预计到货 ${Math.min(nextScheduled.maxUnits, nextOrderLine ? remainingUnits(nextOrderLine) : nextScheduled.maxUnits)}` :
            `${nextScheduled.promotionTaskId ? '促销模拟销售' : '模拟销售'} ${nextScheduled.units}`} {nextProduct.retailUnit}
          {nextScheduled.type === 'sale' && nextScheduled.unitPriceCents !== undefined && ` · ¥${nextScheduled.unitPriceCents / 100}/${nextProduct.retailUnit}`}</span>
        <button className="button secondary small" title={formatSimulationTime(nextScheduled.dueAt)} onClick={() => {
          const targetTime = Math.max(nextScheduled.dueAt, business.clock.now + 1);
          execute({ type: 'advance-clock', targetTime, commandId: 'advance-' + targetTime });
        }}>推进至此事件</button>
      </div>}
      {notice && <p role="status" className="sim-status">{notice}</p>}
    </header>
    <StoreFactView key={mode + viewRevision} view={mode} facts={facts} ledger={ledger} business={business} execute={execute} executeBatch={executeBatch} notice={notice} initialScreen={startScreen} initialTaskTab={startTaskTab}
      onStore={id => commit({ ...session, storeId: id })} />
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
