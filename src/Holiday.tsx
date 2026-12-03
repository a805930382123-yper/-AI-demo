import { useState } from 'react';
import { ArrowRight, CloudSun } from 'lucide-react';
import { forecast, money, type Item } from './data';
import { allocateBudget, holidaySections, type Line, type State } from './state';
import { Quantity } from './Quantity';
import { ProductSpecifications } from './ProductSpecifications';
import { reconcileHolidayExecution, replaceHolidayExecutionSelection, updateHolidayExecutionSelection } from './storeInventory';

const budgets = [4000, 6000, 8000];

export function Holiday({ state, commit, onReview }: { state: State; commit: (next: State) => void; onReview: () => void }) {
  const [editingBudget, setEditingBudget] = useState<string | null>(null);
  const [changedSelection, setChangedSelection] = useState(false);
  const { in_plan: selected, over_budget: deferred } = holidaySections(state);
  const total = selected.reduce((sum, item) => sum + item.price * state.lines[item.id].qty, 0);
  const budget = state.targetBudget;
  const days = forecast(state.rules.weather);
  const peak = Math.max(...days.map(day => day.sales));
  const inExecution = selected.filter(item => state.holidayExecutionSelection?.[item.id] === state.lines[item.id].qty).length;
  const updateMeasurement = (next: State) => {
    const updated = reconcileHolidayExecution(next);
    if (updated !== next) setChangedSelection(true);
    commit(updated);
  };
  const updateLine = (item: Item, changes: Partial<Line>) => {
    updateMeasurement({ ...state, lines: { ...state.lines, [item.id]: { ...state.lines[item.id], ...changes } } });
  };
  const row = (item: Item, included: boolean) => {
    const qty = state.lines[item.id].qty;
    const added = state.holidayExecutionSelection?.[item.id] === qty;
    return <article key={item.id} className="product-row" aria-label={item.name}>
      <div className="product-title"><h3>{item.name}</h3></div>
      <ProductSpecifications item={item} /><p className="product-reason">{item.reason}</p>
      <div className="product-action mobile-holiday-row">
        {included && <Quantity item={item} qty={qty} update={value => updateLine(item, { qty: value })} />}
        <button className="button secondary small" onClick={() => updateLine(item, { holidaySection: included ? 'over_budget' : 'in_plan' })}>
          {included ? '移出测算' : '纳入测算'}</button>
      </div>
      {included && <div className="holiday-execution-choice"><p className="product-subtotal">测算 <strong>{money(qty * item.price)}</strong></p>
        <button className={'button small ' + (added ? 'secondary' : 'primary')} aria-pressed={added}
          aria-label={`${added ? '移出' : '加入'}${item.name}${added ? '的节日执行选择' : '到执行清单'}`} onClick={() => {
            commit(updateHolidayExecutionSelection(state, item, added ? undefined : qty));
            setChangedSelection(false);
          }}>{added ? '已加入 · 移出' : '加入执行清单'}</button></div>}
    </article>;
  };
  return <>
    <figure className="mobile-trend">
      <figcaption><span><CloudSun size={17} />国庆 7 天销售趋势</span><small>预计销量</small></figcaption>
      <div className="mobile-trend-days">{days.map(day =>
        <div key={day.date} aria-label={`${day.date} ${day.temperature} 度，预计销量 ${day.sales} 件`}>
          <strong>{day.sales}</strong><span className="mobile-trend-bar" style={{ height: Math.max(4, day.sales / peak * 48) }} />
          <span>{day.date}</span><small>{day.temperature}°</small>
        </div>)}</div>
      <p>{state.rules.weather ? '节前升温，水饮预计卖得更快。' : '假期中段偏热，水饮可以优先多备些。'}</p>
    </figure>
    <section className={`phone-summary ${total > budget ? 'over-budget' : ''}`}>
      <div className="mobile-budget-control">
        <label>备货预算 <span><i>¥</i><input aria-label="备货预算" inputMode="numeric" value={editingBudget ?? budget}
          onFocus={event => event.currentTarget.select()}
          onChange={event => { if (/^\d*$/.test(event.currentTarget.value)) setEditingBudget(event.currentTarget.value); }}
          onBlur={() => {
            const amount = Number(editingBudget);
            if (Number.isSafeInteger(amount) && amount > 0 && amount !== budget) updateMeasurement(allocateBudget(state, amount));
            setEditingBudget(null);
          }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} /></span></label>
        <div className="mobile-budget-options" aria-label="快捷备货预算">{budgets.map(amount =>
          <button key={amount} aria-pressed={amount === budget} onClick={() => updateMeasurement(allocateBudget(state, amount))}>{money(amount)}</button>)}</div>
      </div>
      <p>本次测算金额</p><h2>{money(total)}</h2>
      <div className="progress" role="progressbar" aria-label="备货预算使用" aria-valuenow={Math.min(total, budget)} aria-valuemax={budget}>
        <span style={{ width: Math.min(total / budget * 100, 100) + '%' }} /></div>
      <div className="summary-split"><span>{selected.length} 款纳入测算</span><span>{total > budget ? `超出预算 ${money(total - budget)}` : `预算剩余 ${money(budget - total)}`}</span></div>
    </section>
    <section className="phone-section" aria-label="节日备货测算">
      <div className="phone-section-title"><h2>优先保供</h2><span>可逐款或整单加入</span></div>
      {changedSelection && <p className="holiday-selection-note" role="status">测算数量已更新。受影响商品已从执行清单移出，可按新数量重新加入。</p>}
      {selected.length ? selected.map(item => row(item, true)) : <p className="muted">可从备选商品中纳入测算。</p>}
      {deferred.length > 0 && <details className="holiday-alternatives"><summary>备选商品（{deferred.length} 款）</summary>{deferred.map(item => row(item, false))}</details>}
    </section>
    {selected.length > 0 && <footer className="inventory-actions holiday-review-footer">
      {inExecution > 0 && <div className="holiday-selected-summary"><span>已加入 {inExecution} 款节日商品</span>
        <button className="button secondary small" onClick={onReview}>查看执行清单</button></div>}
      <button className="button primary holiday-add-all" onClick={() => {
        commit(replaceHolidayExecutionSelection(state, selected));
        onReview();
      }}>加入本次执行清单 · {selected.length} 款 · {money(total)}<ArrowRight size={16} /></button>
    </footer>}
  </>;
}
