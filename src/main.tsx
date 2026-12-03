import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrainCircuit, ChevronDown, CircleDot, Monitor, RotateCcw, Smartphone, Store } from 'lucide-react';
import Admin from './Admin';
import EngineHub from './EngineHub';
import Mobile from './Mobile';
import { isInventoryActionKind, type AdminPage, type Page } from './data';
import { expireReports } from './reports';
import { initialState, loadState, storageKey, type State } from './state';
import './style.css';

const steps: { label: string; page: Page; tip: string }[] = [
  { label: '今日经营', page: 'today', tip: '先盘点，再根据店内实盘做经营决定。' },
  { label: '现场盘点', page: 'inventory', tip: '按重点商品、门店区域或全店选择盘点范围。' },
  { label: '盘点复核', page: 'inventory-review', tip: '对照账面和实盘，补核或更正有疑问的商品。' },
  { label: '经营动作', page: 'replenish', tip: '从首页进入四类经营动作，选择后查看执行清单。' },
];
const secondaryViews = [
  { mode: 'admin', label: '彩华平台运营', icon: Monitor },
  { mode: 'hub', label: '经营智能体中台', icon: BrainCircuit },
] as const;

function App() {
  const [state, setState] = useState(() => loadState(localStorage.getItem(storageKey)));
  const [mode, setMode] = useState<'mobile' | 'hub' | 'admin'>('mobile');
  const [requestedPage, setMobilePage] = useState<Page>('today');
  const [adminPage, setAdminPage] = useState<AdminPage>('overview');
  const [collapsed, setCollapsed] = useState(() => window.matchMedia('(max-width: 500px)').matches);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const actionPage = isInventoryActionKind(requestedPage);
  const needsSession = actionPage || requestedPage === 'inventory' || requestedPage === 'inventory-review';
  const mobilePage = needsSession && !state.inventory ? 'inventory-scope' : actionPage && !state.inventory?.countedAt ? 'inventory' : requestedPage;
  const stepPage = mobilePage === 'inventory-scope' ? 'inventory' : isInventoryActionKind(mobilePage) || mobilePage === 'inventory-decision-review' ? 'replenish' : mobilePage;
  const tip = steps.find(step => step.page === stepPage)?.tip ?? (mobilePage === 'platform-campaigns' ? '查看发给本店的彩华活动。' :
    mobilePage === 'platform-trial' ? '查看发给本店的彩华新品计划。' : '用节日销量样例测算备货预算和选品。');

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setState(loadState(event.newValue));
    };
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('storage', sync);
      clearTimeout(noticeTimer.current);
    };
  }, []);

  const commit = (next: State) => {
    setState(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
  };
  useEffect(() => {
    const due = state.reports.filter(memo => !memo.expired).map(memo => memo.expiresAt);
    const tomorrow = new Date();
    tomorrow.setHours(24, 0, 0, 0);
    const next = Math.min(tomorrow.getTime(), ...due);
    const timer = setTimeout(() => {
      const raw = localStorage.getItem(storageKey);
      commit(raw ? loadState(raw) : expireReports(state));
    }, Math.max(1, next - Date.now() + 20));
    return () => clearTimeout(timer);
  }, [state]);

  const reset = () => {
    clearTimeout(noticeTimer.current);
    commit(initialState());
    setMode('mobile');
    setMobilePage('today');
    setAdminPage('overview');
    setRevision(previous => previous + 1);
    setNotice('演示数据已重置');
    noticeTimer.current = setTimeout(() => setNotice(''), 4500);
  };

  return <>
    <header className="demo-shell">
      <div className="shell-top">
        <div className="demo-brand"><span className="brand-mark"><Store size={22} strokeWidth={2} /></span><div><strong>悦合集门店 AI 经营助手</strong><small>觅果 × 彩华</small></div></div>
        <nav className="mode-switch demo-views" aria-label="演示视角">
          <button className="button secondary small" aria-pressed={mode === 'mobile'} onClick={() => {
            if (mode !== 'mobile') setMobilePage('today');
            setMode('mobile');
          }}><Smartphone size={16} />门店手机端</button>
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
          <button className="button subtle small demo-reset" aria-label="重置演示数据" title="重置演示数据" onClick={reset}><RotateCcw size={15} /><span>重置演示数据</span></button>
          {mode === 'mobile' && <button className="icon-button" aria-label={collapsed ? '展开演示导航' : '收起演示导航'} aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}><ChevronDown size={19} className={collapsed ? '' : 'flipped'} /></button>}
        </div>
      </div>
      {mode === 'mobile' && !collapsed && <div className="walkthrough">
        <nav aria-label="演示步骤">{steps.map(({ page, label }) => <button key={page} className={page === stepPage ? 'selected' : ''}
          aria-current={page === stepPage ? 'step' : undefined} onClick={() => setMobilePage(page)}>{label}</button>)}</nav>
        <p><CircleDot size={14} />{tip}</p>
      </div>}
    </header>
    <main hidden={mode !== 'mobile'} className="mobile-stage">
      <Mobile key={revision} state={state} commit={commit} page={mobilePage} navigate={setMobilePage} notice={notice} closeNotice={() => setNotice('')} />
    </main>
    <div hidden={mode !== 'admin'}><Admin key={revision} state={state} page={adminPage} navigate={setAdminPage} setState={commit} /></div>
    <div hidden={mode !== 'hub'}><EngineHub key={revision} state={state} onPromote={entry => {
      const latest = loadState(localStorage.getItem(storageKey));
      if (entry.kind !== 'adjust' || latest.learnedRules.some(rule => rule.eventId === entry.id)) return;
      const product = entry.title.split('｜')[1];
      const rule = {
        eventId: entry.id, at: Date.now(), title: product ? product + '的进货数量偏好' : '国庆备货预算偏好',
        basis: entry.detail + '，本次模拟复盘已通过。',
        effect: '下次制定' + (product ? product + '进货建议' : '节日预算') + '时，参考这次经评估的选择。',
      };
      commit({ ...latest, learnedRules: [rule, ...latest.learnedRules] });
    }} /></div>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
