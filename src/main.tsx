import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrainCircuit, ChevronDown, Monitor, RotateCcw, Smartphone, Store } from 'lucide-react';
import type { Command } from './domain/events';
import type { View } from './domain/types';
import { dayMs } from './fixtures/demo';
import { formatSimulationTime, selectStoreFacts } from './selectors/storeFacts';
import { dispatchCommand } from './services/businessService';
import { initialDemoSession, loadDemoSession, saveDemoSession, serializeDemoSession, type DemoSession } from './services/persistence';
import StoreFactView from './views/StoreFactView';
import './style.css';

const secondaryViews = [
  { mode: 'admin', label: '彩华平台运营', icon: Monitor },
  { mode: 'hub', label: '经营智能体中台', icon: BrainCircuit },
] as const;

function App() {
  const [session, setSession] = useState(() => loadDemoSession(window.localStorage));
  const [mode, setMode] = useState<View>('mobile');
  const [viewRevision, setViewRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const { business, storeId, commands } = session;
  const facts = selectStoreFacts(business, storeId, mode);
  const ledger = business.stores.find(row => row.store.storeId === storeId)!;
  const nextScheduled = [...business.clock.pendingEvents].sort((a, b) => a.dueAt - b.dueAt)[0];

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
          <button className="button secondary small" aria-pressed={mode === 'mobile'} onClick={() => setMode('mobile')}>
            <Smartphone size={16} />门店手机端
          </button>
          <details className="demo-secondary">
            <summary>辅助视角<ChevronDown size={14} /></summary>
            <div className="demo-secondary-menu">{secondaryViews.map(({ mode: value, label, icon: Icon }) =>
              <button className="button subtle small" key={value} aria-pressed={mode === value} onClick={event => {
                setMode(value);
                event.currentTarget.closest('details')!.open = false;
              }}><Icon size={16} />{label}</button>)}</div>
          </details>
        </nav>
        <div className="shell-actions"><span className="badge neutral">示例数据</span>
          <button className="button subtle small demo-reset" aria-label="重置演示数据" title="重置演示数据" onClick={() => {
            if (window.confirm('将恢复新版演示的初始门店和日期。需要保留当前数据时，可先取消并导出。')) {
              commit(initialDemoSession(), '演示数据已重置');
              setMode('mobile');
              setViewRevision(revision => revision + 1);
            }
          }}><RotateCcw size={15} /><span>重置演示数据</span></button>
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
        {mode === 'hub' && <button className="button subtle small" onClick={exportData}>导出演示数据</button>}
      </div>
      {notice && <p role="status" className="sim-status">{notice}</p>}
    </header>
    <StoreFactView key={mode + storeId + viewRevision} view={mode} facts={facts} ledger={ledger} business={business} execute={execute}
      onStore={id => commit({ ...session, storeId: id })} />
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
