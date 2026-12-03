import { useState } from 'react';
import { Activity, ArrowRight, ArrowUpRight, ChartNoAxesCombined, ChevronDown, CircleAlert, ClipboardList, Database, Package, Settings2, Store, Tags, TrendingUp } from 'lucide-react';
import { items, money, sceneCodes, stores, type AdminPage } from './data';
import { trialAdopted, type Activity as StoreActivity, type State } from './state';
import { activeTrialPlan, trialPlanFeedback } from './trialPlans';

export const layers = ['活跃且效果良好', '活跃但采纳偏低', '低活跃 / 待唤醒'] as const;
export const alertLabels = { data: '数据中断', slow: '高慢销/积压风险门店', anomaly: '推荐异常待复核' } as const;
export type Alert = keyof typeof alertLabels;
export const recommendationChecks = [
  { id: 'price', store: 2, text: '核对新品试卖进价与本周报价' },
  { id: 'stock', store: 4, text: '核对鲜食到货数与库存记录' },
  { id: 'demand', store: 4, text: '复查节前水饮需求增幅' },
];
export type Layer = typeof layers[number];
export interface Scope { region: string; format: string; }
export interface AssetFilter { layer: Layer | '全部'; alert: Alert | '健康预警' | '全部'; }
export const allAssets: AssetFilter = { layer: '全部', alert: '全部' };
export type StrategyTab = 'rules' | 'opportunity' | 'pool';

// Each representative store anchors one group in the trial summary.
const trialSummary = [
  { size: 86, layers: [48, 20, 14], shown: 63, adopted: 46, amount: 380000, warnings: 5, alert: 'slow' },
  { size: 57, layers: [28, 16, 9], shown: 40, adopted: 27, amount: 242000, warnings: 3, alert: 'slow' },
  { size: 52, layers: [30, 12, 7], shown: 38, adopted: 25, amount: 250000, warnings: 2, alert: 'anomaly' },
  { size: 48, layers: [17, 18, 10], shown: 33, adopted: 20, amount: 158000, warnings: 4, alert: 'data' },
  { size: 33, layers: [13, 9, 8], shown: 25, adopted: 17, amount: 155000, warnings: 2, alert: 'anomaly' },
  { size: 24, layers: [6, 1, 14], shown: 18, adopted: 11, amount: 95000, warnings: 2, alert: 'data' },
] satisfies { size: number; layers: [number, number, number]; shown: number; adopted: number; amount: number; warnings: number; alert: Alert }[];
const tiers: [Layer, Layer, Layer, Layer, Layer, Layer] = [layers[0], layers[0], layers[0], layers[1], layers[1], layers[2]];
export const assetTier = (index: number) => tiers[index];
export const assetAlert = (state: State, index: number) => state.ops.repaired.includes(index) ? null : trialSummary[index].alert;
export const storeFormat = (store: typeof stores[number]) => store.type.replace('商圈', '便利店');
export const scopedStores = (scope: Scope) => stores.flatMap((store, index) =>
  (scope.region === '全部' || store.region === scope.region) && (scope.format === '全部' || storeFormat(store) === scope.format) ? [index] : []);
export const timestamp = (value: number) => new Date(value).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const logLabels = { confirm: '采纳', adjust: '改数', delete: '拒绝', ignore: '忽略', undo: '恢复', order: '确认执行清单', review: '待放行' };
const smallMoney = (value: number) => value >= 10000 ? '¥' + new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 }).format(value / 10000) + '万' : money(value);

export function ScopeFilters({ scope, change }: { scope: Scope; change: (scope: Scope) => void }) {
  return <>
    <label>区域<select aria-label="区域" value={scope.region} onChange={event => change({ ...scope, region: event.target.value })}>
      {['全部', ...new Set(stores.map(store => store.region))].map(region => <option key={region}>{region}</option>)}
    </select></label>
    <label>业态<select aria-label="业态" value={scope.format} onChange={event => change({ ...scope, format: event.target.value })}>
      {['全部', ...new Set(stores.map(storeFormat))].map(format => <option key={format}>{format}</option>)}
    </select></label>
  </>;
}

function Feedback({ records }: { records: StoreActivity[] }) {
  return <details className="ops-card ops-feedback">
    <summary><span><Activity size={18} />实时门店操作回流</span><small>{records.length} 条 · 实时同步</small><ChevronDown size={16} /></summary>
    {records.length ? <ul className="activity-list">{records.map(record => <li key={record.id}>
      <div className="activity-icon"><Activity size={15} /></div><div><strong>{record.title}</strong><p>{record.detail}{record.amount > 0 && ` · ${money(record.amount)}`}</p>
        <small>{sceneCodes[record.scene]} · {logLabels[record.kind]}</small></div><time>{timestamp(record.at)}</time>
    </li>)}</ul> : <div className="empty"><ClipboardList size={24} /><p>门店改数、采纳、跳过及确认执行清单后会显示在这里。</p></div>}
  </details>;
}

export default function Overview({ state, scope, setScope, showAssets, showStrategy, openTrial, openSubscription, showMonitor }: {
  state: State; scope: Scope; setScope: (scope: Scope) => void; showAssets: (filter: Partial<AssetFilter>) => void;
  showStrategy: (tab: StrategyTab) => void; openTrial: () => void; openSubscription: () => void; showMonitor: () => void;
}) {
  const [explainAdoption, setExplainAdoption] = useState(false);
  const scopeIndexes = scopedStores(scope);
  const bases = scopeIndexes.map(index => trialSummary[index]);
  const sum = (key: 'size' | 'adopted' | 'shown' | 'amount') => bases.reduce((total, row) => total + row[key], 0);
  const counts = layers.map((_, index) => bases.reduce((total, row) => total + row.layers[index], 0));
  const waiting = sum('size') - counts.reduce((total, count) => total + count, 0);
  const records = scopeIndexes.includes(0) ? state.activity : [];
  const realOrders = records.filter(event => !event.superseded && (event.kind === 'order' || event.kind === 'review'));
  const incrementalAmount = realOrders.reduce((sum, event) => sum + event.amount, 0);
  const latestAmount = realOrders[0]?.amount ?? 0;
  const trial = activeTrialPlan(state);
  const receivedPlans = state.campaignBook.plans.filter(plan => plan.source === '彩华下发')
    .flatMap(plan => plan.shops.filter(shop => scopeIndexes.includes(shop.index)));
  const localDecisions = realOrders.reduce((n, entry) => n + (entry.decisions
    ? entry.decisions.filter(row => items.some(item => item.id === row.itemId)).length : entry.count), 0);
  const accepted = localDecisions + receivedPlans.filter(shop => shop.adoptedAt).length;
  const adoption = sum('shown') + localDecisions + receivedPlans.filter(shop => shop.seenAt).length;
  const alertCounts = (Object.keys(alertLabels) as Alert[]).map(alert => ({
    alert, count: alert === 'anomaly' ? recommendationChecks.filter(check => scopeIndexes.includes(check.store) && !state.ops.reviewedChecks?.includes(check.id)).length :
      scopeIndexes.reduce((total, index) => total + (trialSummary[index].alert === alert ? [16, 10, 0, 5, 0, 3][index] - Number(state.ops.repaired.includes(index)) : 0), 0),
  }));
  const alerts = scopeIndexes.reduce((total, index) => total + trialSummary[index].warnings - Number(state.ops.repaired.includes(index)), 0);
  const held = scopeIndexes.includes(0) && items.some(item => item.scene === 'holiday' && state.lines[item.id].status === 'held');

  return <>
    <div className="ops-filter"><ScopeFilters scope={scope} change={setScope} /><span>试点汇总 · {scopeIndexes.length} 家代表门店样本</span></div>
    <div className="ops-kpi-grid">
      <button className="ops-kpi ops-card" onClick={() => showAssets({})}><span><Store size={17} />试点门店 <ArrowUpRight size={15} /></span>
        <strong>{sum('size')} 家</strong><small>本周活跃 {counts[0] + counts[1]} 家 · 试点汇总</small></button>
      <button className="ops-kpi ops-card" aria-expanded={explainAdoption} onClick={() => setExplainAdoption(!explainAdoption)}><span><CircleAlert size={17} />建议采纳率 <ChevronDown size={15} /></span>
        <strong>{adoption ? ((sum('adopted') + accepted) / adoption * 100).toFixed(1) + '%' : '—'}</strong><small>较上周模拟基准 {adoption ? ((sum('adopted') + accepted) / adoption * 100 - 64).toFixed(1) : 0} 个百分点</small></button>
      <div className="ops-kpi ops-card"><span><TrendingUp size={17} />AI 带动订货额</span><strong title={money(sum('amount') + incrementalAmount)}>{smallMoney(sum('amount') + incrementalAmount)}</strong>
        <small>已确认采购草稿口径 · 最新增量 +{money(latestAmount)}</small></div>
      <button className="ops-kpi ops-card ops-kpi-warm" onClick={() => showAssets({ alert: '健康预警' })}><span><Database size={17} />数据健康预警 <ArrowUpRight size={15} /></span><strong>{alerts} 家</strong><small>前往代表门店样本排查</small></button>
    </div>
    {explainAdoption && <p className="ops-adoption-note">试点基线叠加已确认的经营决定。彩华活动以门店实际查看计入分母，以每个方案版本的门店确认计入采纳。草稿和重复确认不增加采纳数。</p>}
    <div className="ops-overview-grid">
      <section className="ops-card ops-overview-panel"><header><h2>门店经营与使用分层</h2><small>{waiting} 家尚未分层</small></header>
        {layers.map((layer, index) => <button key={layer} className="ops-layer" onClick={() => showAssets({ layer })}>
          <span><b>{layer}</b><small>{counts[index]} 家 <ChevronDown size={14} /></small></span>
          <span className={'ops-layer-track ops-layer-' + index}><i style={{ width: (sum('size') ? counts[index] / sum('size') * 100 : 0) + '%' }} /></span>
        </button>)}
      </section>
      <section className="ops-card ops-overview-panel"><header><h2>今日预警与人工干预</h2><span className="badge warm">{alerts} 家预警</span></header>
        {alertCounts.map(({ alert, count }) => <button key={alert} className="ops-alert" onClick={alert === 'anomaly' ? showMonitor : () => showAssets({ alert })}>
          <span className={'ops-alert-mark ops-alert-' + alert}><CircleAlert size={15} /></span><strong>{alertLabels[alert]}</strong><small>{count} {alert === 'anomaly' ? '项 · 复核' : alert === 'data' ? '家 · 处理' : '家 · 查看'}</small><ArrowRight size={15} />
        </button>)}
        {held && <button className="ops-alert" onClick={showMonitor}>
          <span className="ops-alert-mark"><ClipboardList size={15} /></span><strong>大额备货单待放行</strong><small>1 单</small><ArrowRight size={15} />
        </button>}
      </section>
    </div>
    <section className="ops-card ops-overview-panel ops-opportunities"><header><h2>商品机会洞察</h2><Tags size={18} /></header>
      <div>
        <article><b>华东社区店无糖茶需求上升</b><p>匹配 186 家 · 首批 50 家，按近期进货记录筛查 · 预计新增订货 ¥8.6 万</p>
          {state.ops.trialActive && <p>{trial ? trialPlanFeedback(trial) :
            trialAdopted(state) ? '样板店已确认试销' : '等待样板店确认'}</p>}
          <button className="button primary small" onClick={openTrial}>{state.ops.trialActive ? '查看或修改试销计划' : '生成试销计划'}<ArrowRight size={14} /></button></article>
        <article><b>慢销商品促销清库</b><p>从积压商品发起方案，跟进门店摆货、促销售出和库存变化。</p>
          <button className="button primary small" onClick={() => showStrategy('opportunity')}>促销方案与效果<ArrowRight size={14} /></button></article>
      </div>
    </section>
    <section className="ops-card ops-shortcuts"><div><h2>运营快捷动作</h2><small>所有批量触达先模拟覆盖范围与预计影响</small></div>
      <button className="button secondary small" onClick={() => showStrategy('rules')}><Settings2 size={16} />发布区域策略</button>
      <button className="button secondary small" onClick={() => showStrategy('pool')}><Package size={16} />配置推荐商品池</button>
      <button className="button primary small" onClick={openSubscription}><ChartNoAxesCombined size={16} />查看价值与订阅测算</button>
    </section>
    <Feedback records={records} />
    <p className="ops-principle">后台同时观察平台转化与门店经营改善，避免只追求卖货</p>
  </>;
}
