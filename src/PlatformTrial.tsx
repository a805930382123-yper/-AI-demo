import { Sprout } from 'lucide-react';
import { money } from './data';
import { ProductSpecifications } from './ProductSpecifications';
import { Quantity } from './Quantity';
import type { State } from './state';
import { trialPlanFeedback, trialPlanItem, updateTrialResponse, type TrialPlan } from './trialPlans';

export function PlatformTrial({ plan, state, commit, onRecord }: {
  plan: TrialPlan; state: State; commit: (next: State) => void; onRecord: () => void;
}) {
  const item = trialPlanItem(plan);
  const choice = plan.response?.choice;
  const quantity = plan.response?.quantity ?? item.qty;
  return <section className="platform-campaign-list" aria-label="彩华新品试卖">
    <h2><Sprout size={16} />彩华平台下发</h2>
    <article className="inventory-card inventory-suggestion" aria-label={item.name}>
      <div className="inventory-suggestion-heading"><h3>{item.name}</h3><span className="badge">{choice ? trialPlanFeedback(plan) : '华东社区店试卖'}</span></div>
      <ProductSpecifications item={item} />
      <p>{item.reason}</p>
      {choice === 'saved' ? <button className="button secondary small" onClick={onRecord}>查看试卖执行清单</button> : <>
        <div className="inventory-suggestion-qty"><Quantity item={item} qty={quantity} update={value => commit(updateTrialResponse(state, plan.id, { choice, quantity: value }))} />
          <span>预计 {money(quantity * item.price)}</span></div>
        <div className="inventory-suggestion-buttons">
          <button className="button primary small" aria-pressed={choice === 'selected'} onClick={() => commit(updateTrialResponse(state, plan.id,
            { choice: choice === 'selected' ? undefined : 'selected', quantity }))}>加入试卖</button>
          <button className="button secondary small" aria-pressed={choice === 'skipped'} onClick={() => commit(updateTrialResponse(state, plan.id,
            { choice: choice === 'skipped' ? undefined : 'skipped', quantity }))}>跳过</button>
        </div>
      </>}
    </article>
  </section>;
}
