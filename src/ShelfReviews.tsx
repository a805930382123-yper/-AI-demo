import { useState } from 'react';
import { items, type Item } from './data';
import { stockId, storeItemFacts } from './orders';
import { activity, apply, type State } from './state';

interface FollowUp {
  key: string;
  item: Item;
  started: number;
  days: number;
}

export function shelfReviewTasks(state: State, schedule = false) {
  const tasks: FollowUp[] = [];
  for (const entry of state.activity) {
    if (entry.kind !== 'order' || entry.superseded) continue;
    for (const decision of entry.decisions ?? []) {
      if (decision.section !== '暂停') continue;
      const item = items.find(row => row.id === decision.itemId)!;
      tasks.push({ key: entry.id + item.id, item, started: entry.at, days: state.rules.cooldown });
    }
  }
  for (const order of state.orderBook.orders) {
    for (const line of order.lines) {
      const item = items.find(row => row.group === 'introduce' && line.sourceItemIds?.includes(row.id));
      if (!item) continue;
      const arrival = order.receipts.find(receipt => receipt.lines.some(product => product.itemId === stockId(item) && product.qty > 0));
      if (!arrival) continue;
      tasks.push({ key: order.id + item.id, item, started: arrival.at, days: Number(state.rules.trial.match(/\d+/)?.[0] ?? 0) });
    }
  }
  return tasks.flatMap(task => {
    const last = state.shelfReviews[task.key];
    const due = new Date(last?.decision === '继续暂停' ? last.at : task.started);
    due.setDate(due.getDate() + task.days);
    const ready = due.getTime() <= Date.now() && (!last || last.decision === '继续暂停');
    return ready || schedule ? [{ ...task, due, ready, last }] : [];
  });
}

export function ShelfReviews({ state, commit, schedule = false, visible = shelfReviewTasks(state, schedule) }: {
  state: State; commit: (next: State) => void; schedule?: boolean; visible?: ReturnType<typeof shelfReviewTasks>;
}) {
  const [sales, setSales] = useState<Record<string, string>>({});
  if (!visible.length) return null;
  return <section className="shelf-review-list" aria-label={schedule ? '停采与试卖记录' : '到期复查'}>
    <h2>{schedule ? '停采与试卖记录' : '到期复查'}</h2>
    {visible.map(({ key, item, due, ready, last }) => {
      const trial = item.group === 'introduce';
      const finish = (decision: string) => {
        const detail = trial ? `试卖期售出 ${Number(sales[key])} 件 · ${decision}` : decision;
        const next = { ...state, shelfReviews: { ...state.shelfReviews, [key]: { at: Date.now(), decision: detail } } };
        commit(apply(next, {}, [activity('diagnosis', 'adjust', '到期复查｜' + item.name, detail)]));
      };
      return <article key={key}><strong>{item.name}</strong>
        <p>{last && last.decision !== '继续暂停' ? last.decision :
          `${trial ? '试卖' : '暂停进货'} · ${due.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })} 复查`}</p>
        {ready && <>{trial ? <label className="shelf-transit">试卖期实售 <input aria-label={item.name + '试卖期实售'} inputMode="numeric" value={sales[key] ?? ''}
          onChange={e => { if (/^\d{0,5}$/.test(e.target.value)) setSales({ ...sales, [key]: e.target.value }); }} /> 件</label> :
          <p>当前库存 {storeItemFacts(state, item).onHand} 件</p>}
          <div className="product-action">{(trial ? ['愿意续进', '结束试卖'] : ['继续暂停', '恢复进货']).map(decision =>
            <button key={decision} className="button secondary small" disabled={trial && !sales[key]} onClick={() => finish(decision)}>{decision}</button>)}</div></>}
      </article>;
    })}
  </section>;
}
