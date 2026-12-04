import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrainCircuit, ChevronDown, Monitor, RotateCcw, Smartphone, Store } from 'lucide-react';
import type { Command } from './domain/events';
import type { View } from './domain/types';
import { checkpoints, createCheckpoint, type CheckpointId } from './fixtures/checkpoints';
import { dayMs } from './fixtures/demo';
import { formatSimulationTime, selectStoreFacts } from './selectors/storeFacts';
import { dispatchCommand } from './services/businessService';
import { loadDemoSession, previousDemoStorageKey, saveDemoSession, serializeDemoSession, type DemoSession } from './services/persistence';
import StoreFactView, { type DemoScreen } from './views/StoreFactView';
import type { TaskTab } from './views/TaskCenter';
import './style.css';

const secondaryViews = [
  { mode: 'admin', label: '彩华平台运营', icon: Monitor },
  { mode: 'hub', label: '经营智能体中台', icon: BrainCircuit },
] as const;
const openingScreens: Partial<Record<CheckpointId, DemoScreen>> = { 'platform-trial': 'adminPlans', 'trial-review': 'campaigns',
  'water-planning': 'actions', 'local-counts': 'count', 'store-onboarding': 'ledger' };

function App() {
  const [session, setSession] = useState(() => loadDemoSession(window.localStorage));
  const [mode, setMode] = useState<View>('mobile');
  const [viewRevision, setViewRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const [choice, setChoice] = useState<CheckpointId>('baseline');
  const [startScreen, setStartScreen] = useState<DemoScreen>();
  const [startTaskTab, setStartTaskTab] = useState<TaskTab>();
  const [previous, setPrevious] = useState<DemoSession>();
  const [canRestore, setCanRestore] = useState(() => {
    try { return window.localStorage.getItem(previousDemoStorageKey) !== null; } catch { return false; }
  });
  const { business, storeId, commands } = session;
  const facts = selectStoreFacts(business, storeId, mode);
  const ledger = business.stores.find(row => row.store.storeId === storeId)!;
  const nextScheduled = [...business.clock.pendingEvents].sort((a, b) => a.dueAt - b.dueAt)[0];
  const activeCheckpoint = Object.keys(checkpoints).find(id => id === session.checkpointId) as CheckpointId | undefined;

  const commit = (next: DemoSession, message = '') => {
    setSession(next);
    try {
      saveDemoSession(window.localStorage, next);
      setNotice(message);
    } catch {
      setNotice('浏览器未保存这次操作。可以导出演示数据。');
    }
  };

  const execute = (command: Command) => {
    const next = dispatchCommand(business, command);
    if (next.status === 'applied') {
      const message = command.type === 'confirm-inventory' ? '已提交勾选观察，货盘已更新' :
        command.type === 'schedule-s05' ? '模拟履约已安排，可逐个推进事件。' :
          next.events.find(event => event.type === 'scheduled-event-skipped') ? '部分模拟事件条件未满足。可在执行历史核对原因。' : '';
      commit({ ...session, business: next.state, commands: [...commands, command] }, message);
      return true;
    }
    if (next.status === 'rejected') setNotice(next.reason ?? '此次操作未保存。');
    return false;
  };

  const focus = (view: View, screen?: DemoScreen, taskTab?: TaskTab) => {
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
    focus(checkpoint ? checkpoints[checkpoint].view : 'mobile', checkpoint ? openingScreens[checkpoint] : undefined);
  };

  const loadCheckpoint = (id: CheckpointId) => {
    if (!window.confirm(`载入「${checkpoints[id].label}」吗？可用「恢复上次进度」返回当前演示。`)) return;
    try { replaceDemo(createCheckpoint(id), `已载入${checkpoints[id].label}。`); }
    catch (error) { setNotice(error instanceof Error ? error.message : '检查点无法载入。'); }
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
      <div className="shell-top">
        <div className="demo-brand"><span className="brand-mark"><Store size={22} strokeWidth={2} /></span><div><strong>悦合集门店 AI 经营助手</strong><small>觅果 × 彩华</small></div></div>
        <nav className="mode-switch demo-views" aria-label="演示视角">
          <button className="button secondary small" aria-pressed={mode === 'mobile'} onClick={() => focus('mobile')}>
            <Smartphone size={16} />门店手机端
          </button>
          <details className="demo-secondary">
            <summary>辅助视角<ChevronDown size={14} /></summary>
            <div className="demo-secondary-menu">{secondaryViews.map(({ mode: value, label, icon: Icon }) =>
              <button className="button subtle small" key={value} aria-pressed={mode === value} onClick={event => {
                focus(value);
                event.currentTarget.closest('details')!.open = false;
              }}><Icon size={16} />{label}</button>)}</div>
          </details>
        </nav>
        <div className="shell-actions"><span className="badge neutral">模拟数据</span>
          <button className="button subtle small demo-reset" aria-label="重置演示数据" title="重置演示数据" onClick={() => loadCheckpoint('baseline')}>
            <RotateCcw size={15} /><span>重置演示数据</span></button>
        </div>
      </div>
      <div className="sim-controls" aria-label="模拟控制台">
        <div><label htmlFor="simulation-store">样板门店</label>
          <select id="simulation-store" value={storeId} onChange={event => {
            const target = business.stores.find(({ store }) => store.storeId === event.target.value);
            if (target) commit({ ...session, storeId: target.store.storeId });
          }}>{business.stores.map(({ store }) => <option key={store.storeId} value={store.storeId}>{store.name}</option>)}</select>
        </div>
        <time dateTime={new Date(business.clock.now).toISOString()}>{formatSimulationTime(business.clock.now)}</time>
        <button className="button secondary small" onClick={() => {
          const targetTime = business.clock.now + dayMs;
          execute({ type: 'advance-clock', targetTime, commandId: 'advance-' + targetTime });
        }}>推进 1 天</button>
        {business.seasonalForecasts.some(row => row.storeId === storeId) && mode === 'mobile' &&
          <button className="button secondary small" disabled={business.clock.scenarioId === 'water-holiday'} onClick={() =>
            execute({ type: 'schedule-s05', storeId, commandId: 's05-' + business.clock.now })}>安排日常与节日履约</button>}
        {nextScheduled && <button className="button secondary small" title={formatSimulationTime(nextScheduled.dueAt)} onClick={() => {
          const targetTime = Math.max(nextScheduled.dueAt, business.clock.now + 1);
          execute({ type: 'advance-clock', targetTime, commandId: 'advance-' + targetTime });
        }}>推进至下一事件</button>}
        <div><label htmlFor="demo-checkpoint">演示检查点</label><select id="demo-checkpoint" value={choice} onChange={event => setChoice(event.target.value as CheckpointId)}>
          {Object.entries(checkpoints).map(([id, entry]) => <option value={id} key={id}>{entry.label}</option>)}
        </select><button className="button secondary small" onClick={() => loadCheckpoint(choice)}>加载检查点</button></div>
        <button className="button subtle small" disabled={!canRestore} onClick={() => {
          const prior = previous ?? loadDemoSession(window.localStorage, previousDemoStorageKey);
          replaceDemo(prior, '已恢复上次演示进度。');
        }}>恢复上次进度</button>
        <span className="sim-origin">{activeCheckpoint ? `起点 ${checkpoints[activeCheckpoint].label}` : '自由演示'}</span>
        <details className="r6-sim-tools"><summary>模拟经营事件</summary><div className="r6-sim-menu">
          <label htmlFor="sim-weather">模拟天气</label><select id="sim-weather" value={ledger.weather} onChange={event => execute({ type: 'set-forecast-settings',
            storeId, commandId: crypto.getRandomValues(new Uint32Array(4)).join('-'), weather: event.target.value as typeof ledger.weather,
            purchaseBudgetCents: ledger.store.constraints.purchaseBudgetCents })}>
            <option value="normal">常态</option><option value="hot">炎热</option><option value="rain">降雨</option>
          </select><button className="button subtle small" onClick={() => focus('mobile', 'tasks', 'shop')}>模拟销售</button>
          <button className="button subtle small" onClick={() => focus('mobile', 'tasks', 'purchase')}>模拟到货</button>
        </div></details>
        {mode === 'hub' && <button className="button subtle small" onClick={exportData}>导出演示数据</button>}
      </div>
      {notice && <p role="status" className="sim-status">{notice}</p>}
    </header>
    <StoreFactView key={mode + viewRevision} view={mode} facts={facts} ledger={ledger} business={business} execute={execute} initialScreen={startScreen} initialTaskTab={startTaskTab}
      onStore={id => commit({ ...session, storeId: id })} />
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
