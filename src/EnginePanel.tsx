import { useEffect, useRef } from 'react';
import { Activity, ArrowLeft, ArrowLeftRight, ArrowRight, BrainCircuit, Check, ChevronDown, Database, ListTree, Monitor, ShieldCheck, Smartphone, Terminal } from 'lucide-react';
import { checkNames, items, money, sceneCodes, sceneNames, stores, type Scene } from './data';
import { confidenceBlocks, confidenceOf, currentStoreFacts, type State } from './state';
import { activeFeedback, feedbackSceneNames } from './feedback';

export interface ToolCall {
  id: string;
  name: '读取本店销量和库存' | '筛掉把握不足的建议' | '整理给店主的理由' | '保存本次执行清单' | '通知彩华运营';
  at: number;
  result: string;
  pending?: boolean;
}

export interface EngineFlow {
  id: string;
  direction: 'store' | 'admin' | 'read';
  summary: string;
}

const time = (value: number) => new Date(value).toLocaleTimeString('zh-CN', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});

export default function EnginePanel({ state, scene, calls, flow }: { state: State; scene: Scene; calls: ToolCall[]; flow: EngineFlow | null }) {
  const timeline = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (timeline.current) timeline.current.scrollTop = timeline.current.scrollHeight;
  }, [calls]);
  const store = stores[0];
  const blocked = items.filter(item => item.scene === scene && confidenceBlocks(state, item));
  const writes = activeFeedback(state).map(row => ({
    id: row.key, at: row.at, title: row.name + ' · ' + row.reason,
    detail: feedbackSceneNames[row.scene] + ' · 校准动作：' + row.calibration,
  }));
  for (const entry of state.activity) {
    if (entry.title !== '门店临时报备' && !['adjust', 'delete', 'ignore', 'undo'].includes(entry.kind)) continue;
    writes.push({ id: entry.id, at: entry.at, title: entry.kind === 'adjust' ? entry.detail : entry.title,
      detail: entry.kind === 'adjust' ? time(entry.at) : entry.detail });
  }
  writes.sort((a, b) => b.at - a.at);
  const flowArrow = (position: 'store' | 'admin') => {
    const active = flow && (flow.direction !== 'read' || position === 'store');
    const Icon = !active ? ArrowLeftRight : flow.direction === 'store' ? ArrowRight : ArrowLeft;
    return <span key={active ? position + flow.id : position} className={`engine-arrow${flow?.direction === 'admin' || flow?.direction === 'read' ? ' reverse' : ''}`} aria-hidden="true">
      <ArrowLeftRight size={17} />{active && <Icon className="engine-arrow-motion" size={18} />}
    </span>;
  };

  return <aside className="engine-panel" id="engine-panel" aria-label="经营智能体引擎实时透视面板">
    <header className="engine-header">
      <span className="engine-mark"><BrainCircuit size={23} /></span>
      <div><h2>经营智能体引擎实时透视面板</h2><p>{store.name}</p></div>
      <span className="live"><i />实时</span>
    </header>
    <section className="engine-section engine-status">
        <h3><Activity size={16} />三端联动状态</h3>
        <div className="engine-connection">
          <span className="engine-node"><Smartphone size={15} />门店手机端</span>{flowArrow('store')}
          <span className="engine-node engine-node-core"><BrainCircuit size={15} />智能体引擎</span>{flowArrow('admin')}
          <span className="engine-node"><Monitor size={16} />彩华电脑后台</span>
        </div>
        <p className="engine-flow-summary" role="status">{flow?.summary ?? '三端已连接，等待操作'}</p>
    </section>
    <div className="engine-scroll">
      <section className="engine-section">
        <h3><Terminal size={16} />建议处理进度</h3>
        {calls.length > 0 ? <ol className="engine-timeline" ref={timeline} aria-label="处理记录">
          {calls.map(call => <li key={call.id}>
            <time dateTime={new Date(call.at).toISOString()}>{time(call.at)}</time>
            <div><strong>{call.name}</strong><p>{call.result}</p></div>
            <span className={`badge ${call.pending ? 'warm' : 'positive'}`}>{call.pending ? '待放行' : '完成'}</span>
          </li>)}
        </ol> : <p className="engine-empty">打开日常补货，查看清单整理过程。</p>}
      </section>
      <section className="engine-section">
        <h3><ShieldCheck size={16} />预测推荐 · 内部拦截 <span className="badge warm">{blocked.length} 项拦截</span></h3>
        <p className="engine-section-meta">{sceneCodes[scene]} {sceneNames[scene]} <span>把握度门槛 {state.rules.confidence}%</span></p>
        {blocked.length > 0 ? <><p className="engine-block-note">已自动拦截，未推送给店主</p><ul className="engine-blocks">
          {blocked.map(item => <li key={item.id}>
            <div><strong>{item.name}</strong><span>{confidenceOf(state, item)}% &lt; {state.rules.confidence}%</span></div>
            <p>{item.confidenceReason ?? '当前得分低于彩华运营后台下发的门槛。'}</p>
          </li>)}
        </ul></> : <p className="engine-empty">当前场景没有低于门槛的待推送商品。</p>}
      </section>
      <section className="engine-section">
        <h3><ListTree size={16} />门店记忆 · 实时校准</h3>
        <div className="engine-profile"><span>{store.type}</span><span>预算偏好 {money(state.targetBudget)}</span><span>{store.preference}</span></div>
        {writes.length > 0 ? <ul className="engine-memory" aria-label="记忆写入记录">
          {writes.map((entry, index) => <li key={entry.id} className={index === 0 ? 'engine-memory-latest' : undefined}>
            <div><strong>{entry.title}</strong><p>{entry.detail}</p></div>
            <span className="badge positive">{index === 0 ? '最新写入' : '已同步'}</span>
          </li>)}
        </ul> : <p className="engine-empty">改数量、删行或跳过建议后，记录会同步到彩华后台。</p>}
      </section>
      <details className="engine-section engine-facts">
        <summary><Database size={16} />经营事实快照 <span className="badge positive">日更完整</span><ChevronDown size={16} /></summary>
        <p className="engine-section-meta">数据日期 <span>{state.day}</span></p>
        <dl className="engine-fact-values">{currentStoreFacts(state).map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>
        <ul className="engine-checks">{checkNames.map((name, index) => <li key={name}><span>{name}</span><span><Check size={14} />{store.checks[index]}% 通过</span></li>)}</ul>
      </details>
    </div>
  </aside>;
}
