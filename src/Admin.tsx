import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Activity, ArrowDown, CalendarDays, ChartNoAxesCombined, ChevronRight, CircleCheck, ClipboardList, Database, Download, LayoutDashboard, PanelRightClose, Settings2, ShieldAlert } from 'lucide-react';
import { checkNames, items, money, reviewRows, storeName, stores, type AdminPage } from './data';
import { releaseHolidayReview, statusOf, type State } from './state';
import { activeFeedback, feedbackSceneNames, type FeedbackScene } from './feedback';
import Overview, { allAssets, alertLabels, assetAlert, assetTier, layers, scopedStores, ScopeFilters, storeFormat, timestamp, type Alert, type AssetFilter, type Scope, type StrategyTab } from './AdminOverview';
import Strategy, { TrialDrawer } from './Strategy';
import { StoreLedger } from './CampaignAdmin';
import './admin.css';
import { recommendationChecks } from './AdminOverview';

const navItems = [
  { page: 'overview', label: '门店总览', icon: LayoutDashboard },
  { page: 'stores', label: '数据健康与门店资产', icon: Database },
  { page: 'rules', label: '策略运营与商品机会', icon: Settings2 },
  { page: 'monitor', label: '节日备货监控', icon: CalendarDays },
] as const;
const assetPresets: { label: string; filter: AssetFilter }[] = [
  { label: '全部试点店', filter: allAssets },
  { label: '数据中断待修复', filter: { ...allAssets, alert: 'data' } },
  { label: '活跃但采纳偏低', filter: { ...allAssets, layer: layers[1] } },
  { label: '高慢销风险', filter: { ...allAssets, alert: 'slow' } },
];

function Panel({ title, detail, children }: { title: string; detail?: ReactNode; children: ReactNode }) {
  return <section className="panel"><div className="panel-heading"><h2>{title}</h2>{detail}</div>{children}</section>;
}

function Drawer({ title, top, close, children }: { title: string; top: string; close: () => void; children: ReactNode }) {
  return <div className="drawer-scrim ops-scrim" onClick={close} onKeyDown={event => { if (event.key === 'Escape') close(); }}>
    <aside className="drawer ops-drawer" role="dialog" aria-modal="true" aria-label={title} onClick={event => event.stopPropagation()}>
      <header><div><p>{top}</p><h2>{title}</h2></div>
        <button autoFocus className="icon-button" aria-label="关闭详情" onClick={close}><PanelRightClose size={21} /></button>
      </header>
      <div className="drawer-body">{children}</div>
    </aside>
  </div>;
}

function Subscription({ close }: { close: () => void }) {
  const [count, setCount] = useState(300);
  const [fee, setFee] = useState(99);
  const monthlyBenefit = (6 - 3) * 30 + (300 - 180);
  const annualRevenue = count * fee * 12;
  return <Drawer title="价值与订阅测算" top="模拟测算" close={close}>
    <p className="ops-calc-note">当前处于试点验证期（先验活跃与采纳，暂不产生真实扣费）</p>
    <div className="ops-calc-choices">
      <label>订阅门店数<select aria-label="订阅门店数" value={count} onChange={event => setCount(Number(event.target.value))}>
        {[300, 1000, 2000].map(value => <option value={value} key={value}>{value.toLocaleString()} 家</option>)}
      </select></label>
      <label>按月订阅价<select aria-label="按月订阅价" value={fee} onChange={event => setFee(Number(event.target.value))}>
        {[99, 199].map(value => <option value={value} key={value}>{money(value)} / 店 / 月</option>)}
      </select></label>
    </div>
    <section className="ops-calc-section">
      <h3>试点店 vs 对照组</h3>
      <div className="table-wrap"><table><thead><tr><th>经营指标</th><th>试点店</th><th>对照组</th></tr></thead>
        <tbody><tr><td>缺货率</td><td>5.7%</td><td>8.9%</td></tr>
        <tr><td>慢销库存天数</td><td>19 天</td><td>25 天</td></tr>
        <tr><td>月均采纳订货额（草稿）</td><td>{money(2300)}</td><td>{money(1800)}</td></tr></tbody></table></div>
      <p className="ops-calc-hint">表内指标为模拟对照假设，订货额按采购草稿计量。</p>
    </section>
    <section className="ops-calc-section">
      <h3>单店月度价值假设</h3>
      <p className="ops-calc-hint">按每小时 {money(30)} 估算人工成本。月度改善 = 3 小时 × {money(30)} + {money(120)} 缺货损失改善。</p>
    </section>
    <dl className="ops-calc-metrics" aria-live="polite">
      <div><dt>单店预计月改善</dt><dd>{money(monthlyBenefit)}</dd></div>
      <div><dt>单店月 ROI</dt><dd>{((monthlyBenefit - fee) / fee * 100).toFixed(1)}%</dd></div>
      <div><dt>预计订阅年收入</dt><dd>{money(annualRevenue)}</dd></div>
    </dl>
    <p className="ops-calc-hint">ROI = (单店月改善 − 月订阅价) ÷ 月订阅价。年收入 = 订阅门店数 × 月订阅价 × 12，按全年同一档位测算。</p>
  </Drawer>;
}

function Stores({ state, setState, scope, setScope, filter, setFilter }: {
  state: State; setState: (state: State) => void; scope: Scope; setScope: (scope: Scope) => void;
  filter: AssetFilter; setFilter: (filter: AssetFilter) => void;
}) {
  const [drawer, setDrawer] = useState<number | null>(null);
  const [tab, setTab] = useState<'health' | 'memory' | 'ledger'>('ledger');
  const [reasonScene, setReasonScene] = useState<FeedbackScene | 'all'>('all');
  const visible = scopedStores(scope).filter(index => {
    const alert = assetAlert(state, index);
    return (filter.layer === '全部' || assetTier(index) === filter.layer) &&
      (filter.alert === '全部' || (filter.alert === '健康预警' ? !!alert : alert === filter.alert));
  });
  const store = drawer === null ? null : stores[drawer];
  const repaired = drawer !== null && state.ops.repaired.includes(drawer);
  const alert = drawer === null ? null : assetAlert(state, drawer);
  const feedback = drawer === null ? [] : activeFeedback(state, drawer);
  const scopedReasons = reasonScene === 'all' ? feedback : feedback.filter(row => row.scene === reasonScene);
  const reasonCounts = new Map<string, number>();
  for (const { reason } of scopedReasons) reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
  const log = feedback.map(row => ({
    id: row.key, at: row.at, title: row.name + ' · ' + row.reason,
    detail: feedbackSceneNames[row.scene] + ' · 校准动作：' + row.calibration,
  }));
  if (drawer === 0) {
    for (const entry of state.activity) {
      if (!['confirm', 'adjust', 'delete', 'ignore', 'undo'].includes(entry.kind)) continue;
      log.push({ id: entry.id, at: entry.at, title: entry.kind === 'adjust' ? entry.detail : entry.title,
        detail: entry.kind === 'adjust' ? '已记入校准模型' : entry.detail });
    }
  }
  log.sort((a, b) => b.at - a.at);
  const repair = (index: number) => {
    if (assetAlert(state, index) !== 'data') return;
    setState({ ...state, ops: { ...state.ops, repaired: [...state.ops.repaired, index] },
      changes: [{ at: Date.now(), text: `标记已修复并重检｜${stores[index].name}` }, ...state.changes],
    });
  };
  const open = (index: number) => { setDrawer(index); setTab('ledger'); setReasonScene('all'); };
  return <>
    <div className="ops-asset-note"><Database size={20} /><div><strong>代表门店样本</strong><p>从 2.5 万+ 月活门店中圈选约 2,000 家数据较完整的门店。本表展示首批试点的代表样本。</p></div></div>
    <div className="capsules ops-asset-presets" aria-label="门店资产快捷筛选">
      {assetPresets.map(preset => <button key={preset.label} aria-pressed={preset.filter.layer === filter.layer && preset.filter.alert === filter.alert}
        onClick={() => setFilter(preset.filter)}>{preset.label}</button>)}
    </div>
    <div className="ops-filter" aria-label="门店资产筛选">
      <ScopeFilters scope={scope} change={setScope} />
      <label>门店分层<select aria-label="门店分层" value={filter.layer} onChange={event => setFilter({ ...filter, layer: event.target.value as AssetFilter['layer'] })}>
        {['全部', ...layers].map(value => <option key={value}>{value}</option>)}</select></label>
      <label>预警类型<select aria-label="预警类型" value={filter.alert} onChange={event => setFilter({ ...filter, alert: event.target.value as AssetFilter['alert'] })}>
        <option>全部</option><option>健康预警</option>{(Object.keys(alertLabels) as Alert[]).map(value => <option key={value} value={value}>{alertLabels[value]}</option>)}
      </select></label>
      <span>{visible.length} 家代表门店</span>
    </div>
    <Panel title="门店资产样本" detail={<span className="badge">{visible.length} 家</span>}>
      {visible.length ? <div className="table-wrap"><table><thead><tr><th>门店名称</th><th>业态</th><th>经营分层</th><th>五项体检总评</th><th>健康状态 / 数据缺失原因</th><th>BD 跟进</th><th>推送资格</th><th>操作</th></tr></thead>
        <tbody>{visible.map(index => {
          const entry = stores[index];
          const issue = assetAlert(state, index);
          const fixed = state.ops.repaired.includes(index);
          const scores = fixed ? entry.checks.map(value => Math.max(value, 95)) : entry.checks;
          const average = Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length);
          const missing = issue === 'data' ? '部分日期缺日结记录' : issue === 'anomaly' ? '有价格或盘点异常待核对' : '';
          const bd = index === 0 && state.activity.filter(event => event.kind === 'ignore' || event.kind === 'delete').length >= 3 ? '高忽略率待跟进' : entry.bd;
          return <tr key={entry.name} className="row-open" onClick={() => open(index)}>
            <td><button className="row-name" onClick={event => { event.stopPropagation(); open(index); }}><strong>{entry.name}</strong><small>{entry.region}</small></button></td>
            <td>{storeFormat(entry)}</td><td>{assetTier(index)}</td><td><span className="badge">{average} 分</span></td>
            <td><span className={`badge ${issue ? 'warm' : 'positive'}`}>{issue ? alertLabels[issue] : fixed ? '已模拟修复' : '健康'}</span>{missing && <small className="ops-asset-missing">{missing}</small>}</td>
            <td>{bd}</td>
            <td><label className="switch-label" onClick={event => event.stopPropagation()}>
              <input type="checkbox" role="switch" aria-label={entry.name + '推送资格'} checked={state.eligibility[index]} onChange={event => setState({
                ...state, eligibility: { ...state.eligibility, [index]: event.target.checked },
                changes: [{ at: Date.now(), text: `${entry.name}的推送资格改为${event.target.checked ? '允许推送' : '暂不推送'}` }, ...state.changes],
              })} />{state.eligibility[index] ? '允许推送' : '暂不推送'}</label></td>
            <td>{issue === 'data' ? <button className="button secondary small" onClick={event => { event.stopPropagation(); repair(index); }}>标记已修复并重检</button> :
              <button className="ops-row-action" onClick={event => { event.stopPropagation(); open(index); }}>查看档案<ChevronRight size={15} /></button>}</td>
          </tr>;
        })}</tbody></table></div> : <div className="empty"><Database size={24} /><p>当前筛选没有匹配的代表门店。</p></div>}
    </Panel>
    {store && <Drawer title={store.name + '详情'} top={`${store.region} · ${store.type}`} close={() => setDrawer(null)}>
      <div className="capsules ops-drawer-tabs">
        <button aria-pressed={tab === 'ledger'} onClick={() => setTab('ledger')}>经营账本与简报</button>
        <button aria-pressed={tab === 'health'} onClick={() => setTab('health')}>五项体检明细</button>
        <button aria-pressed={tab === 'memory'} onClick={() => setTab('memory')}>门店画像档案</button>
      </div>
      {tab === 'ledger' ? <StoreLedger state={state} index={drawer!} /> : tab === 'health' ? <>
        {alert && <div className="ops-repair"><span><ShieldAlert size={17} />{alertLabels[alert]}</span>
          {alert === 'data' && <button className="button secondary small" onClick={() => repair(drawer!)}>标记已修复并重检</button>}</div>}
        {repaired && <p className="ops-repair ops-repaired" role="status"><CircleCheck size={17} />已模拟修复，试点汇总预警减 1 家</p>}
        {checkNames.map((name, index) => {
          const score = repaired ? Math.max(store.checks[index], 95) : store.checks[index];
          const details = [
            score >= 95 ? '销售、采购和库存资料基本齐全。' : '部分鲜食缺供应商进价与采购规格。',
            score >= 95 ? '平台商品码与门店内部商品码匹配良好。' : '部分组合商品需要核对门店编码。',
            score >= 95 ? '近四周有连续的日销售与进货记录。' : '有少数日期缺日结记录，请补录。',
            score >= 95 ? '异常记录占比较低，已标记待核对。' : '存在明显跳变的价格或盘点记录。',
            `抽查 100 条商品库存，账面与货架实物一致 ${score} 条。`,
          ];
          return <article key={name} className={`health-row ${index === 4 ? 'health-important' : ''}`}><div><h3>{name}</h3><strong>{score}%</strong></div>
            <div className="progress" role="progressbar" aria-label={name} aria-valuenow={score}><span style={{ width: score + '%' }} /></div><p>{details[index]}</p>
          </article>;
        })}
      </> : <>
        <dl className="memory-profile">
          <div><dt>商圈画像</dt><dd>{store.type}</dd></div>
          <div><dt>{drawer === 0 ? '国庆目标预算' : '参考预算'}</dt><dd>{money(drawer === 0 ? state.targetBudget : store.budget)}</dd></div>
          <div><dt>品类偏好</dt><dd>{store.preference}</dd></div>
        </dl>
        <section className="ops-memory"><h3>长期经营记忆</h3>
          {drawer === 0 && state.learnedRules.length ? <ul>{state.learnedRules.map(rule => <li key={rule.eventId}>
            <strong>{rule.title}</strong><p>{rule.basis}</p><p>{rule.effect}</p><time>{timestamp(rule.at)}</time>
          </li>)}</ul> : <p>暂无经运营确认的长期记忆。</p>}
        </section>
        <section className="ops-reason-distribution" aria-label="本店拒绝原因数据资产分布">
          <header><h3>本店拒绝原因数据资产分布</h3>
            <select aria-label="拒绝原因场景" value={reasonScene} onChange={event => setReasonScene(event.target.value as typeof reasonScene)}>
              <option value="all">全部场景</option>
              {Object.entries(feedbackSceneNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </header>
          {scopedReasons.length ? <>
            <p>已填写原因 {scopedReasons.length} 条</p>
            <table><thead><tr><th>拒绝原因</th><th>数量</th><th>占比</th></tr></thead>
              <tbody>{[...reasonCounts].sort((a, b) => b[1] - a[1]).map(([reason, count]) =>
                <tr key={reason}><td>{reason}</td><td>{count} 条</td><td>{(count / scopedReasons.length * 100).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}%</td></tr>
              )}</tbody></table>
          </> : <p>{reasonScene === 'all' ? '本店' : feedbackSceneNames[reasonScene]}暂无已填写的拒绝原因。</p>}
        </section>
        <div className="memory-log"><h3>学习校准记录 <span className="live"><i />实时更新</span></h3>
          {log.length ? <ul className="activity-list">{log.map(entry => <li key={entry.id}>
            <div className="activity-icon"><Activity size={15} /></div><div><strong>{entry.title}</strong><p>{entry.detail}</p></div>
            <time>{timestamp(entry.at)}</time>
          </li>)}</ul> : <div className="empty"><ClipboardList size={23} /><p>当前暂无新增校准记录。</p></div>}
        </div>
      </>}
    </Drawer>}
  </>;
}

function Monitor({ state, setState, focusQueue }: { state: State; setState: (state: State) => void; focusQueue: boolean }) {
  const [downloaded, setDownloaded] = useState(false);
  const queue = useRef<HTMLElement>(null);
  const held = items.filter(item => item.scene === 'holiday' && state.lines[item.id].status === 'held');
  const heldAmount = held.reduce((sum, item) => sum + item.price * state.lines[item.id].qty, 0);
  const holidayActivity = state.activity.some(event => event.scene === 'holiday' && event.kind === 'order' && !event.superseded);
  const status = statusOf(state, 'holiday');
  const statuses = stores.map((store, index) => index === 0 ? held.length ? '待人工放行' : holidayActivity ? '已确认执行清单' :
    status === 'draft' ? '草稿待确认' : status === 'done' ? '已处理' : '待确认' : store.holiday === '已推送采购车' ? '已确认执行清单' : store.holiday);
  const completed = statuses.filter(value => value === '已确认执行清单').length;
  const alerts = statuses.filter(value => value === '缺口预警').length;
  const showQueue = () => { queue.current?.scrollIntoView({ block: 'center' }); queue.current?.focus({ preventScroll: true }); };
  useEffect(() => { if (focusQueue) showQueue(); }, [focusQueue]);
  const exportReview = () => {
    const csv = '\uFEFF品类,备货量,实际销量,实际销量减备货量\r\n' + reviewRows.map(([name, planned, sold]) => [name, planned, sold, sold - planned].join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = '国庆备货复盘报告-示例.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDownloaded(true);
  };
  return <>
    <div className="ops-kpi-grid ops-monitor-grid">
      <div className="ops-kpi ops-card"><span>国庆备货试点样本</span><strong>{stores.length} 家</strong><small>代表门店</small></div>
      <div className="ops-kpi ops-card"><span>已确认执行清单占比</span><strong>{(completed / stores.length * 100).toFixed(1)}%</strong><small>{completed} 家已确认</small></div>
      <div className="ops-kpi ops-card ops-kpi-warm"><span>缺口预警门店</span><strong>{alerts} 家</strong><small>待跟进</small></div>
      <button className="ops-kpi ops-card" onClick={showQueue}><span>大额备货单待放行 <ArrowDown size={16} /></span><strong>{held.length ? 1 : 0} 单</strong><small>查看放行队列</small></button>
    </div>
    <section ref={queue} tabIndex={-1} className="panel ops-review-queue" aria-label="大额备货单待放行队列">
      <div className="panel-heading"><h2>大额备货单待放行队列</h2><span className={`badge ${held.length ? 'warm' : 'neutral'}`}>{held.length ? '1 单待放行' : '0 单'}</span></div>
      {held.length ? <div className="ops-held-order"><div><strong>{storeName}</strong><p>{held.length} 项 · 采购草稿 {money(heldAmount)}</p></div><button className="button primary small" onClick={() => setState(releaseHolidayReview(state))}>一键放行</button></div> :
        <p className="ops-calc-hint ops-queue-note">暂无待放行单。开启人工复核规则后，大额备货执行清单会进队列。</p>}
    </section>
    <Panel title="推荐异常待复核">
      {recommendationChecks.map(check => <div key={check.id} className="ops-held-order"><div><strong>{stores[check.store].name}</strong><p>{check.text}</p></div>
        {state.ops.reviewedChecks?.includes(check.id) ? <span className="badge positive">已复核</span> :
          <button className="button secondary small" onClick={() => setState({ ...state, ops: { ...state.ops, reviewedChecks: [...(state.ops.reviewedChecks ?? []), check.id] },
            changes: [{ at: Date.now(), text: '已复核 · ' + check.text }, ...state.changes] })}>标记已复核</button>}</div>)}
    </Panel>
    <Panel title="备货进度" detail={<span className="live"><i />实时同步</span>}>
      <div className="table-wrap"><table><thead><tr><th>门店名称</th><th>区域</th><th>业态</th><th>备货状态</th></tr></thead>
        <tbody>{stores.map((store, index) => <tr key={store.name}><td><strong>{store.name}</strong></td><td>{store.region}</td><td>{storeFormat(store)}</td>
          <td><span className={`badge ${statuses[index] === '已确认执行清单' ? 'positive' : ['缺口预警', '待人工放行'].includes(statuses[index]) ? 'warm' : 'neutral'}`}>{statuses[index]}</span></td></tr>)}</tbody></table></div>
    </Panel>
    <Panel title="节后复盘" detail={<button className="button secondary small" onClick={exportReview}><Download size={16} />导出复盘报告（示例）</button>}>
      {downloaded && <p className="export-status positive-text" role="status"><CircleCheck size={15} />已导出示例报告</p>}
      <div className="table-wrap"><table><thead><tr><th>品类</th><th>备货量（件）</th><th>实际销量（件）</th><th>备货偏差</th></tr></thead>
        <tbody>{reviewRows.map(([name, planned, sold]) => <tr key={name}><td><strong>{name}</strong></td><td>{planned.toLocaleString()}</td><td>{sold.toLocaleString()}</td>
          <td><span className={`badge ${sold > planned ? 'warm' : 'neutral'}`}>{sold > planned ? '备少' : '备多'} {Math.abs(sold - planned)} 件</span></td></tr>)}</tbody></table></div>
    </Panel>
  </>;
}

export default function Admin({ state, page, navigate, setState }: { state: State; page: AdminPage; navigate: (page: AdminPage) => void; setState: (state: State) => void }) {
  const [scope, setScope] = useState<Scope>({ region: '全部', format: '全部' });
  const [filter, setFilter] = useState<AssetFilter>(allAssets);
  const [strategyTab, setStrategyTab] = useState<StrategyTab>('rules');
  const [drawer, setDrawer] = useState<'subscription' | 'trial' | null>(null);
  const [focusQueue, setFocusQueue] = useState(false);
  const label = navItems.find(item => item.page === page)?.label;
  const showAssets = (filters: Partial<AssetFilter>) => { setFilter({ ...allAssets, ...filters }); navigate('stores'); };
  const showStrategy = (tab: StrategyTab) => { setStrategyTab(tab); navigate('rules'); };
  return <div className="ops-admin">
    <header className="ops-topbar">
      <div className="ops-topbar-brand"><span><ChartNoAxesCombined size={20} /></span><strong>彩华门店 AI 运营平台</strong><small>平台运营视角</small></div>
      <nav aria-label="运营后台导航">{navItems.map(({ page: value, label: title, icon: Icon }) => <button key={value}
        aria-current={value === page ? 'page' : undefined} onClick={() => { setFocusQueue(false); if (value === 'stores') setFilter(allAssets); navigate(value); }}>
        <Icon size={16} />{title}
      </button>)}</nav>
    </header>
    <main className="ops-main" key={page}>
      <div className="ops-page-heading"><h1>{label}</h1><span className="ops-environment">试点验证期</span></div>
      {page === 'overview' && <Overview state={state} scope={scope} setScope={setScope} showAssets={showAssets} showStrategy={showStrategy}
        openTrial={() => setDrawer('trial')} openSubscription={() => setDrawer('subscription')}
        showMonitor={() => { setFocusQueue(true); navigate('monitor'); }} />}
      {page === 'stores' && <Stores state={state} setState={setState} scope={scope} setScope={setScope} filter={filter} setFilter={setFilter} />}
      {page === 'rules' && <Strategy state={state} setState={setState} tab={strategyTab} setTab={setStrategyTab} onTrial={() => setDrawer('trial')} />}
      {page === 'monitor' && <Monitor state={state} setState={setState} focusQueue={focusQueue} />}
    </main>
    {drawer === 'subscription' && <Subscription close={() => setDrawer(null)} />}
    {drawer === 'trial' && <TrialDrawer state={state} setState={setState} onClose={() => setDrawer(null)} />}
  </div>;
}
