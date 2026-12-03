import { useState, type ReactNode } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { items, stores, storeName, regionalTrialItems, money, itemFacts, type Item } from './data';
import {
  currentTrial, eligible,
  releaseHolidayReview,
  setTrialPlan,
  trialAdopted,
  trialExcluded,
  type State,
  type Rules,
} from './state';
import './strategy.css';
import { CampaignAdmin } from './CampaignAdmin';
import { storeItemFacts } from './orders';
import { ProductSpecifications } from './ProductSpecifications';
import { activeTrialPlan, trialPlanFeedback, trialPlanItem } from './trialPlans';

export type StrategyTab = 'rules' | 'opportunity' | 'pool';
type Shared = { state: State; setState: (next: State) => void };
const labels: Record<keyof Rules, string> = {
  stock: '安全库存天数',
  confidence: '把握度门槛',
  weighted: '彩华优势商品推荐加权',
  cooldown: '拒绝后冷却期天数',
  trial: '新品试销留撤规则',
  festival: '首期节日范围',
  review: '高金额备货单人工复核',
  weather: '模拟节前天气突变',
};
const printable = (v: unknown) => (typeof v === 'boolean' ? (v ? '开启' : '关闭') : String(v));
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel">
      <header className="panel-heading">
        <h2>{title}</h2>
      </header>
      {children}
    </section>
  );
}
function Drawer({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="drawer-scrim"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <aside
        className="drawer strategy-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <div>
            <p>彩华商品策略运营</p>
            <h2>{title}</h2>
          </div>
          <button autoFocus className="icon-button" aria-label="关闭详情" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>
  );
}
export function TrialDrawer({ state, setState, onClose }: Shared & { onClose: () => void }) {
  const current = currentTrial(state);
  const active = activeTrialPlan(state);
  const [itemId, setItemId] = useState(current.id);
  const [includeSample, setIncludeSample] = useState(active?.includeSample ?? true);
  const item = regionalTrialItems.find(option => option.id === itemId)!;
  const excluded = trialExcluded(state, item), adopted = trialAdopted(state, item);
  const sampleStatus = active?.itemId === itemId && active.includeSample === includeSample ? trialPlanFeedback(active) :
    !includeSample ? '未覆盖样板店' : excluded || !state.eligibility[0] ? '样板店本次排除' : adopted ? '已有历史试卖记录' : '包含当前样板店';
  return (
    <Drawer title="新品试销计划" onClose={onClose}>
      <label className="trial-item-field">试销商品<select value={itemId} onChange={event => setItemId(event.target.value)}>
        {regionalTrialItems.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select></label>
      <ProductSpecifications item={item} />
      <dl className="strategy-facts">
        {[
          ['固定进价', money(item.price) + '/箱'],
          ['预估单箱毛利', money(item.profit!)],
          ['预计覆盖', '首批 50 家华东高完整度社区店'],
          ['预计新增订货', '¥8.6 万'],
          ['冷却排重', '已自动跳过近 14 天已进过同款或冷却中的门店'],
          [
            '样板店',
            storeName + ' · ' + sampleStatus,
          ],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <label className="trial-sample-field"><input type="checkbox" checked={includeSample} onChange={event => setIncludeSample(event.currentTarget.checked)} />覆盖幸福里社区便利店</label>
      <p className="strategy-note">计划生效后，符合条件的门店可在「新品试卖」查看并决定是否采纳。</p>
      <div className="trial-plan-actions">
        <button className="button primary" disabled={state.ops.trialActive && current.id === itemId && active?.includeSample === includeSample}
          onClick={() => { setState(setTrialPlan(state, true, item, includeSample)); onClose(); }}>
          {state.ops.trialActive ? '确认修改并下发试销计划' : '确认下发试销计划'}
        </button>
        {state.ops.trialActive && <button className="button secondary" onClick={() => { setState(setTrialPlan(state, false)); onClose(); }}>撤回试销计划</button>}
      </div>
      {!!state.ops.trialPlans?.length && <details className="trial-plan-history" open>
        <summary>试卖计划与门店反馈</summary>
        <ul>{state.ops.trialPlans.map(plan => <li key={plan.id}><strong>{trialPlanItem(plan).name}</strong>
          <span>{plan.status === 'active' ? '当前下发' : plan.status === 'replaced' ? '已替换' : '已撤回'} · {trialPlanFeedback(plan)}</span>
          <time dateTime={new Date(plan.publishedAt).toISOString()}>{new Date(plan.publishedAt).toLocaleString('zh-CN')}</time></li>)}</ul>
      </details>}
    </Drawer>
  );
}

type Proposal = { kind: 'rules' } | { kind: 'region' } | { kind: 'pool'; item: Item };
export default function Strategy({
  state,
  setState,
  tab,
  setTab,
  onTrial,
}: Shared & { tab: StrategyTab; setTab: (v: StrategyTab) => void; onTrial: () => void }) {
  const trial = activeTrialPlan(state);
  const [edits, setEdits] = useState<Partial<Rules>>({});
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const fields = { ...state.rules, ...edits };
  function update<K extends keyof Rules>(key: K, value: Rules[K]) {
    setEdits({ ...edits, [key]: value });
  }
  const changed = (Object.keys(edits) as (keyof Rules)[]).filter((k) => state.rules[k] !== fields[k]);
  const proposed = {
    ...state,
    rules: { ...state.rules },
    ops: { ...state.ops, poolWeights: { ...state.ops.poolWeights } },
  };
  let changeText = '';
  if (proposal?.kind === 'rules') {
    proposed.rules = fields;
    changeText = changed
      .map((k) => labels[k] + '：' + printable(state.rules[k]) + ' → ' + printable(fields[k]))
      .join('；');
  }
  if (proposal?.kind === 'region') {
    proposed.ops.regionalBoost = !state.ops.regionalBoost;
    changeText = '华东社区店高温水饮备货系数上调 · ' + printable(proposed.ops.regionalBoost);
  }
  if (proposal?.kind === 'pool') {
    const item = proposal.item;
    proposed.ops.poolWeights[item.id] = !(state.ops.poolWeights[item.id] ?? true);
    changeText = item.name + '推荐加权 · ' + printable(proposed.ops.poolWeights[item.id]);
  }
  const pending = items.filter((i) => state.lines[i.id].status === 'pending');
  const added = pending.filter((i) => !eligible(state, i) && eligible(proposed, i));
  const blocked = pending.filter((i) => eligible(state, i) && !eligible(proposed, i));
  const coverage = stores.filter(
    (s, index) =>
      state.eligibility[index] &&
      (proposal?.kind !== 'region' || (s.region === '华东' && s.type === '社区商圈')),
  );
  const held = items.filter((i) => state.lines[i.id].status === 'held');
  const heldAmount = held.reduce((n, i) => n + state.lines[i.id].qty * i.price, 0);
  const pool = items.filter((i) => i.group === 'introduce');
  return (
    <div className="strategy">
      <nav className="capsules strategy-nav">
        {(
          [
            ['rules', '区域与规则策略'],
            ['opportunity', '促销清库与试销计划'],
            ['pool', '推荐商品池'],
          ] as const
        ).map(([key, label]) => (
          <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </nav>
      {tab === 'rules' ? (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setProposal({ kind: 'rules' });
            }}
          >
            <div className="config-grid">
              <Panel title="通用与商业权重">
                <div className="config-body">
                  {(['stock', 'confidence', 'cooldown'] as const).map((key) => (
                    <label key={key}>
                      {labels[key]}
                      {key === 'confidence' ? '（%）' : ''}
                      <input
                        type="number"
                        required
                        min={key === 'confidence' ? 0 : 1}
                        max={key === 'stock' ? 30 : key === 'cooldown' ? 90 : 100}
                        value={Number.isFinite(fields[key]) ? fields[key] : ''}
                        onChange={(e) => update(key, e.target.valueAsNumber)}
                      />
                    </label>
                  ))}
                  <label className="switch-label">
                    <input
                      role="switch"
                      type="checkbox"
                      checked={fields.weighted}
                      onChange={(e) => update('weighted', e.target.checked)}
                    />
                    {labels.weighted}
                  </label>
                </div>
              </Panel>
              <Panel title="场景规则">
                <div className="config-body">
                  <p>日常补货 · 每日首次进入</p>
                  <p>货盘诊断 · 每周一次</p>
                  <label>
                    {labels.trial}
                    <select value={fields.trial} onChange={(e) => update('trial', e.target.value)}>
                      {['试销 7 天，达标留采', '试销 14 天，达标留采', '运营人工复核后留采'].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {labels.festival}
                    <select value={fields.festival} onChange={(e) => update('festival', e.target.value)}>
                      {['国庆 / 春节 / 中秋', '仅国庆'].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                </div>
              </Panel>
            </div>
            <Panel title="试点风控开关">
              <div className="config-body">
                {(['review', 'weather'] as const).map((k) => (
                  <label className="switch-label" key={k}>
                    <input
                      role="switch"
                      type="checkbox"
                      checked={fields[k]}
                      onChange={(e) => update(k, e.target.checked)}
                    />
                    {labels[k]}
                  </label>
                ))}
                <small>国庆备货金额达到 ¥5,000 时按当前生效规则进入人工复核。</small>
                {(state.rules.review || held.length > 0) && (
                  <div className="review-queue">
                    <h3>待放行队列 · {held.length ? '1' : '0'} 单</h3>
                    {held.length > 0 ? (
                      <p>
                        {storeName} · {money(heldAmount)}{' '}
                        <button type="button" onClick={() => setState(releaseHolidayReview(state))} className="button secondary small">
                          一键放行
                        </button>
                      </p>
                    ) : (
                      <p>暂无待放行单。</p>
                    )}
                  </div>
                )}
              </div>
            </Panel>
            <div className="save-row">
              <button disabled={!changed.length} className="button primary">
                模拟下发预估
              </button>
            </div>
          </form>
          <Panel title="区域策略">
            <div className="strategy-line">
              <div>
                <strong>华东社区店高温水饮备货系数上调</strong>
                <p>华东社区店遇节前高温时，水饮备货系数上调 10%，下次分配预算时生效。</p>
              </div>
              <span className="badge">{state.ops.regionalBoost ? '已生效' : '待启用'}</span>
              <button className="button secondary small" onClick={() => setProposal({ kind: 'region' })}>
                模拟下发预估
              </button>
            </div>
          </Panel>
        </>
      ) : tab === 'opportunity' ? (
        <>
          <CampaignAdmin state={state} commit={setState} />
          <Panel title="华东社区店无糖茶需求上升">
            <div className="strategy-line">
              <div>
                <strong>{currentTrial(state).name}</strong>
                <p>预计匹配 186 家社区店，首批覆盖 50 家。通过小批量试卖跟踪采纳与后续销量。</p>
              </div>
              <span className="badge">{state.ops.trialActive ? '已下发' : '待下发'}</span>
              <button className="button primary small" onClick={onTrial}>
                {state.ops.trialActive ? '查看或修改试销计划' : '生成试销计划'}
                <ChevronRight size={14} />
              </button>
            </div>
            <div className="strategy-progress">
              已采纳门店数 {Number(trialAdopted(state))} / 50 家 · 样板店{' '}
              {trial ? trialPlanFeedback(trial) : trialAdopted(state)
                ? '已采纳'
                : trialExcluded(state)
                  ? '冷却中'
                  : state.ops.trialActive
                    ? '待店主采纳'
                    : '待计划下发'}
            </div>
          </Panel>
          <Panel title="32 款高库存低动销商品止损提醒">
            <div className="strategy-examples">
              {items
                .filter((i) => i.group === 'clear')
                .map((i) => (
                  <article key={i.id}>
                    <strong>{i.name}</strong>
                    <span>
                      现货 {storeItemFacts(state, i).onHand} 件 · 近 28 天基线销量 {itemFacts(i).sales28} 件
                    </span>
                    <span>{i.advice}</span>
                  </article>
                ))}
            </div>
          </Panel>
        </>
      ) : (
        <Panel title="推荐商品池">
          <div className="strategy-table">
            <table>
              <thead>
                <tr>
                  {['商品名称', '品类', '固定进价', '预估单箱毛利', '适用商圈', '是否启用推荐加权'].map(
                    (v) => (
                      <th key={v}>{v}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {pool.map((i) => (
                  <tr key={i.id}>
                    <td>{i.name}</td>
                    <td>
                      {i.name.includes('饭团') ? '鲜食' : i.name.includes('酸奶') ? '低温乳品' : '水饮'}
                    </td>
                    <td>{money(i.price)}</td>
                    <td>{money(i.profit ?? 0)}</td>
                    <td>{i.name.includes('饭团') ? '社区、办公' : '社区商圈'}</td>
                    <td>
                      <button
                        className="button secondary small"
                        role="switch"
                        aria-label={i.name + '推荐加权'}
                        aria-checked={state.ops.poolWeights[i.id] ?? true}
                        onClick={() => setProposal({ kind: 'pool', item: i })}
                      >
                        {(state.ops.poolWeights[i.id] ?? true) ? '已开启' : '已关闭'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      <Panel title="修改留痕日志">
        {state.changes.length ? (
          <ul className="activity-list change-log">
            {state.changes.map((v, i) => (
              <li key={v.at + ':' + i}>
                <span>{v.text}</span>
                <time>{new Date(v.at).toLocaleString('zh-CN')}</time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">暂无已生效的策略变更。</p>
        )}
      </Panel>
      {proposal && (
        <Drawer title="模拟下发预估" onClose={() => setProposal(null)}>
          <h3>拟生效策略</h3>
          <p className="strategy-note">{changeText}</p>
          <dl className="strategy-facts">
            <div>
              <dt>预计覆盖门店</dt>
              <dd>{coverage.length} 家 · 当前试点样本</dd>
            </div>
            <div>
              <dt>样板店新增推荐</dt>
              <dd>{added.length} 项</dd>
            </div>
            <div>
              <dt>样板店新增拦截</dt>
              <dd>{blocked.length} 项</dd>
            </div>
          </dl>
          {[...added, ...blocked].map((i) => (
            <div className="strategy-impact" key={i.id}>
              <b>{i.name}</b>
              <span>{added.includes(i) ? '将进入门店建议' : '将从待处理建议移出'}</span>
            </div>
          ))}
          <button
            className="button primary"
            disabled={!changeText}
            onClick={() => {
              setState({
                ...proposed,
                changes: [{ at: Date.now(), text: changeText }, ...state.changes],
              });
              if (proposal.kind === 'rules') setEdits({});
              setProposal(null);
            }}
          >
            确认下发并生效
          </button>
        </Drawer>
      )}
    </div>
  );
}
