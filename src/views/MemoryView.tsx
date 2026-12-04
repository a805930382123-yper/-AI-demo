import { useState } from 'react';
import { BrainCircuit, MessageSquarePlus } from 'lucide-react';
import type { BusinessState, Memory, SkuId } from '../domain/types';
import { businessDate } from '../domain/time';
import type { DecisionTarget } from './DecisionView';
import type { Run } from './InventoryView';
import type { StoreFacts } from './LedgerView';
import { Alert, Badge, Empty, formatDate, newCommandId } from './shared';

const memoryStatus: Record<Memory['status'], string> = {
  candidate: '待店主确认', active: '生效中', corrected: '已有后续版本', expired: '已到期', withdrawn: '已撤回',
};

function memoryName(memory: Memory): string {
  return memory.scope === 'first_trial' && memory.key === 'max_packs' ? '新品首次试卖最多箱数' : memory.key;
}

function MemoryCard({ memory, facts, run, onOpen }: {
  memory: Memory; facts: StoreFacts; run?: Run; onOpen: (target: DecisionTarget) => void;
}) {
  const [value, setValue] = useState(String(memory.value));
  const [withdraw, setWithdraw] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const editable = memory.status === 'candidate' || memory.status === 'active';
  const reference = `${memory.id}@${memory.version}`;
  const usedBy = facts.data.recommendations.filter(item => item.memoryRefs.includes(reference));
  const save = () => {
    if (!run) return;
    if (!/^\d+$/u.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) {
      setNotice({ text: '请填写正整数箱数。', error: true });
      return;
    }
    const result = run({ type: memory.status === 'candidate' ? 'confirm_memory' : 'correct_memory',
      id: newCommandId('memory-set'), storeId: facts.store.id, memoryId: memory.id, value: Number(value) });
    setNotice(result.ok ? { text: '已保存店主确认的经营记忆，待确认建议已刷新。' } : { text: result.error, error: true });
  };
  return <article className="demo-card demo-stack" aria-label="记忆详情">
    <div className="demo-heading"><h3>{memoryName(memory)}</h3><Badge tone={memory.status === 'candidate' ? 'warning' : 'neutral'}>{memoryStatus[memory.status]}</Badge></div>
    <dl className="demo-data-list">
      <div><dt>约束值</dt><dd>{String(memory.value)} 箱</dd></div>
      <div><dt>适用范围</dt><dd>{memory.scope === 'first_trial' ? '首次试卖' : '全部适用场景'}</dd></div>
      {memory.confirmedAt && <div><dt>店主确认</dt><dd>{formatDate(memory.confirmedAt)}</dd></div>}
      {memory.expiresAt && <div><dt>有效至</dt><dd>{formatDate(memory.expiresAt)}</dd></div>}
    </dl>
    <span className="demo-data-id">{reference}</span>
    {memory.sourceRefs.length > 0 && <details className="demo-disclosure">
      <summary>记忆来源</summary>
      <ul className="demo-row-list demo-plain-list">{memory.sourceRefs.map(ref => <li className="demo-data-id" key={ref}>{ref}</li>)}</ul>
    </details>}
    {usedBy.length > 0 && <details className="demo-disclosure">
      <summary>实际建议引用 · {usedBy.length} 条</summary>
      <ul className="demo-row-list demo-plain-list">{usedBy.map(item => <li key={item.id}>
        <button type="button" className="demo-button compact plain" onClick={() => onOpen({ type: item.type, recommendationId: item.id })}>{item.id}</button>
      </li>)}</ul>
    </details>}
    {notice && <Alert error={notice.error}>{notice.text}</Alert>}
    {run && editable && <div className="demo-stack">
      <label className="demo-field">首次试卖上限（箱）
        <input className="demo-input" inputMode="numeric" value={value} onChange={event => setValue(event.currentTarget.value)} />
      </label>
      <div className="demo-actions">
        <button type="button" className="demo-button compact primary" onClick={save}>{memory.status === 'candidate' ? '确认长期记忆' : '保存记忆更正'}</button>
        {memory.status === 'active' && <button type="button" className="demo-button compact" onClick={() => setWithdraw(true)}>撤回长期记忆</button>}
      </div>
      {withdraw && <div className="demo-stack">
        <p>撤回后，未来首次试卖建议将重新计算。</p>
        <div className="demo-actions">
          <button type="button" className="demo-button compact" onClick={() => setWithdraw(false)}>保留记忆</button>
          <button type="button" className="demo-button compact danger" onClick={() => {
            const result = run({ type: 'withdraw_memory', id: newCommandId('memory-withdraw'), storeId: facts.store.id, memoryId: memory.id });
            setNotice(result.ok ? { text: '已撤回长期记忆，待确认建议已刷新。' } : { text: result.error, error: true });
            if (result.ok) setWithdraw(false);
          }}>确认撤回记忆</button>
        </div>
      </div>}
    </div>}
  </article>;
}

export function DemandSignalInput({ state, facts, run }: { state: BusinessState; facts: StoreFacts; run: Run }) {
  const candidates = Object.values(state.products).filter(product => !facts.rows.some(row => row.product.id === product.id &&
    (row.assortment.status === 'active' || row.assortment.status === 'trial')));
  const [sku, setSku] = useState<SkuId | undefined>(candidates[0]?.id);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  if (!candidates.length) return null;
  return <section className="demo-card demo-stack">
    <div className="demo-heading"><h2><MessageSquarePlus size={16} /> 顾客新品需求</h2></div>
    <label className="demo-field">顾客询问的商品
      <select className="demo-select" value={candidates.some(item => item.id === sku) ? sku : candidates[0].id} onChange={event => setSku(event.currentTarget.value as SkuId)}>
        {candidates.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}
      </select>
    </label>
    <div><button type="button" className="demo-button compact" onClick={() => {
      const resolvedSku = candidates.find(item => item.id === sku)?.id ?? candidates[0].id;
      const result = run({ type: 'record_demand_signal', id: newCommandId('demand'), storeId: facts.store.id, skuId: resolvedSku });
      setNotice(result.ok ? { text: '已确认顾客需求，可进入经营建议查看试卖参考。' } : { text: result.error, error: true });
    }}>确认顾客需求</button></div>
    {notice && <Alert error={notice.error}>{notice.text}</Alert>}
  </section>;
}

export function MemoryView({ state, facts, run, onOpen }: {
  state: BusinessState; facts: StoreFacts; run?: Run; onOpen: (target: DecisionTarget) => void;
}) {
  const memories = facts.data.memories;
  const currentDay = businessDate(state.clock.now);
  const recentDemand = facts.data.demandSignals.filter(item => item.confirmed && businessDate(item.occurredAt) === currentDay);
  const pendingPurchases = (facts.data.externalPurchases ?? []).filter(item => item.status === 'pending');
  const peers = state.peerSamples.filter(item => item.format === facts.store.format && item.region === facts.store.region);
  return <div className="demo-stack">
    <section className="demo-card demo-stack">
      <div className="demo-heading"><h2><BrainCircuit size={17} /> 门店记忆</h2><Badge tone="neutral">{memories.length} 条</Badge></div>
      {memories.length === 0 ? <Empty>经营复盘后可查看候选记忆。</Empty> : <p>长期约束由店主确认后应用到适用场景。</p>}
    </section>
    {[...memories].reverse().map(memory => <MemoryCard key={`${memory.id}:${memory.version}`} memory={memory} facts={facts} run={run} onOpen={onOpen} />)}
    <section className="demo-card demo-stack" aria-label="短期经营上下文">
      <div className="demo-heading"><h2>短期经营上下文</h2><Badge tone="neutral">{currentDay}</Badge></div>
      {recentDemand.length === 0 && pendingPurchases.length === 0 ? <Empty>今日暂无新增需求或待确认外采。</Empty> : <ul className="demo-row-list demo-plain-list">
        {recentDemand.map(signal => <li key={signal.id}>顾客已确认需求 · {state.products[signal.subject as SkuId]?.name ?? signal.subject} · {formatDate(signal.occurredAt)}</li>)}
        {pendingPurchases.map(report => <li key={report.id}>外采待确认 · {state.products[report.skuId].name} · {report.units}{state.products[report.skuId].retailUnit}</li>)}
      </ul>}
    </section>
    <section className="demo-card demo-stack" aria-label="可比样本">
      <div className="demo-heading"><h2>可比样本</h2><Badge tone="neutral">只读参照</Badge></div>
      {peers.length === 0 ? <Empty>当前暂无同地区、同业态的经营参照。</Empty> : <dl className="demo-data-list">
        <div><dt>同地区及业态</dt><dd>{peers.length} 家</dd></div>
        <div><dt>彩华内部参照</dt><dd>{peers.filter(item => item.source === '彩华内部').length} 家</dd></div>
        <div><dt>外部参照</dt><dd>{peers.filter(item => item.source === '外部参照').length} 家</dd></div>
      </dl>}
    </section>
    {run && <DemandSignalInput state={state} facts={facts} run={run} />}
  </div>;
}
