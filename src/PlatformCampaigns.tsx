import { Tags } from 'lucide-react';
import { canRespondToCampaign, campaignItem, campaignStatus, recordCampaignResponse, storeCampaigns } from './campaign';
import { money } from './data';
import { ProductSpecifications } from './ProductSpecifications';
import type { State } from './state';

export function PlatformCampaigns({ state, commit }: { state: State; commit: (next: State) => void }) {
  const activities = storeCampaigns(state);
  if (!activities.length) return null;
  return <section className="platform-campaign-list" aria-label="彩华平台活动">
    <h2><Tags size={16} />彩华平台下发</h2>
    {activities.map(({ plan, row }) => {
      const pending = canRespondToCampaign(row);
      const product = campaignItem(plan);
      const { name } = product;
      return <article className="inventory-card" key={plan.id} aria-label={name + '平台活动'}>
        <div className="inventory-suggestion-heading"><h3>{name}</h3><span className="badge">{pending ? '待回应' : campaignStatus(row)}</span></div>
        <ProductSpecifications item={product} />
        <p>{plan.start} 至 {plan.end} · 参考价 {money(plan.price)}/件</p>
        <p>{plan.placement}</p>
        {pending && <div className="inventory-suggestion-buttons">
          <button className="button primary small" onClick={() => commit(recordCampaignResponse(state, plan.id, 'interested'))}>记录有意报名</button>
          <button className="button secondary small" onClick={() => commit(recordCampaignResponse(state, plan.id, 'skipped'))}>跳过活动</button>
        </div>}
      </article>;
    })}
  </section>;
}
