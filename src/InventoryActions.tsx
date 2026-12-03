import { ArrowRight, Check, ChevronDown, ShoppingCart } from 'lucide-react';
import { storeCampaigns } from './campaign';
import { inventoryActionLabels, items, money, type InventoryActionKind } from './data';
import { PlatformCampaigns } from './PlatformCampaigns';
import { PlatformTrial } from './PlatformTrial';
import { ProductSpecifications } from './ProductSpecifications';
import { Quantity } from './Quantity';
import { executionDraft, executionSourceLabel, inventoryDecisionLabels, inventoryDecisions, inventoryPurchaseLines, inventoryPurchaseNeed, inventoryRecords,
  inventoryScopeLabel, inventorySkuId, isAdoptedDecision, mergeInventoryPurchases, purchaseSourceLabels, retailUnit, withoutPurchaseOverride,
  type InventoryCartLine, type InventoryDecision, type InventorySnapshot, type MergedPurchaseLine } from './storeInventory';
import type { State } from './state';
import { visibleTrialPlan } from './trialPlans';

const formatSaved = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const adjustmentKinds = ['pause', 'clear', 'introduce'] as const;
const adjustmentActions = { pause: '确认暂停', clear: '采纳促销', introduce: '加入试卖' };
const purchasePriceLabels = { replenish: '日常进价', introduce: '试卖进价', holiday: '节日进价' };

function decisionText({ kind, status, campaignId }: InventorySnapshot['decisions'][number]) {
  if (!status) return '';
  if (kind === 'clear' && status === 'adopted') return campaignId ? '有意报名' : '自行清库待执行';
  if (kind === 'pause' && status === 'adopted') return '已确认暂停';
  if (kind === 'introduce' && status === 'adopted') return '已加入试卖';
  return inventoryDecisionLabels[status];
}

export function InventoryCountDetails({ records }: Pick<InventorySnapshot, 'records'>) {
  return <ul className="inventory-record-list">{records.map(row => {
    const unit = retailUnit(row.item);
    const format = (quantity?: number) => quantity === undefined ? '未核实' : `${quantity} ${unit}`;
    return <li key={row.item.id}><strong>{row.item.name}</strong><p>账面 {format(row.facts.onHand)} · 货架 {format(row.shelf)} · 后仓 {format(row.backroom)}</p>
      <p>实盘 {format(row.actual)} · 差异 {format(row.difference)} · 最近到期日 {row.expiresOn ?? '未录入'}</p></li>;
  })}</ul>;
}

export function InventoryDecisionRecord({ snapshot, showStock = false, draftPurchases, updateFinalQuantity }: {
  snapshot: Pick<InventorySnapshot, 'records' | 'decisions' | 'cartDraft'> & { scope?: InventorySnapshot['scope']; savedAt?: number };
  showStock?: boolean; draftPurchases?: MergedPurchaseLine[]; updateFinalQuantity?: (line: MergedPurchaseLine, quantity: number) => void;
}) {
  const selected = snapshot.decisions.filter(isAdoptedDecision);
  const otherChoices = showStock ? snapshot.decisions.filter(row => row.status && !isAdoptedDecision(row)) : [];
  const purchases = snapshot.cartDraft ?? draftPurchases ?? mergeInventoryPurchases(selected);
  const total = purchases.reduce((sum, row) => sum + row.amount, 0);
  const isTrialPurchase = (row: InventoryCartLine) => row.sources?.every(part => part.source === 'introduce') ?? row.source === 'introduce';
  const replenishment = selected.filter(row => row.kind === 'replenish' && !row.purchase);
  const replenishmentPurchases = purchases.filter(row => !isTrialPurchase(row));
  const adjustments = selected.filter(row => row.kind !== 'replenish');
  const verified = snapshot.records.filter(row => row.actual !== undefined).length;
  const renderRow = (row: typeof selected[number]) => <li key={row.id}>
    <strong>{row.name}</strong><span>{decisionText(row)}</span>
    {row.purchase && row.status === 'adopted' && <p>{row.qty ?? row.purchase.qty} {row.purchase.unit} · 预计 {money((row.qty ?? row.purchase.qty) * row.purchase.price)}</p>}
    <p>{row.campaignId && row.campaign ? `彩华活动 ${row.campaign.start} 至 ${row.campaign.end}` : row.proposal}</p>
  </li>;
  const renderPurchase = (row: InventoryCartLine | MergedPurchaseLine) => <li key={row.skuId} className="execution-purchase" aria-label={row.name + '采购汇总'}>
    <strong>{row.name}</strong><span>{money(row.amount)}</span>
    <p>{(row.sources ?? [row]).map(source => `${purchaseSourceLabels[source.source]} ${source.quantity} ${row.unit}`).join(' + ')}</p>
    {row.sources && new Set(row.sources.map(source => source.unitPrice)).size > 1 && <p>{row.sources.map(source =>
      `${purchasePriceLabels[source.source]} ${money(source.unitPrice)}/${row.unit}`).join(' · ')}</p>}
    {updateFinalQuantity && 'signature' in row && row.sources.length > 1 ? <div className="execution-final-quantity">
      <span>最终确认量</span><Quantity item={row} qty={row.quantity} maximum={9999} label={row.name + '最终确认数量'} update={qty => updateFinalQuantity(row, qty)} />
    </div> : <p>最终确认量 {row.quantity} {row.unit}</p>}
    <p>{purchasePriceLabels[row.source]} {money(row.unitPrice)}/{row.unit}</p>
  </li>;
  const replenishCount = replenishment.length + replenishmentPurchases.length;
  return <div className="inventory-record">
    <header className="inventory-work-heading"><h2>{snapshot.savedAt ? '执行清单已保存' : '本次执行清单'}</h2>
      {snapshot.savedAt && <time dateTime={new Date(snapshot.savedAt).toISOString()}>{formatSaved.format(snapshot.savedAt)}</time>}
      <p>{snapshot.scope ? `${inventoryScopeLabel(snapshot.scope)} · 核实 ${verified}/${snapshot.records.length} 款` : executionSourceLabel(snapshot.decisions)}</p></header>
    <div className="inventory-card execution-total" aria-label="预计采购总额"><span>预计采购总额</span><strong>{money(total)}</strong></div>
    <details className="inventory-card execution-drawer" open={replenishCount > 0}>
      <summary><strong>补货单</strong><span>{replenishCount} 项</span><ChevronDown size={16} /></summary>
      {replenishCount ? <ul className="inventory-record-list">{replenishmentPurchases.map(renderPurchase)}{replenishment.map(renderRow)}</ul> : <p>本次没有补货项目。</p>}
    </details>
    <details className="inventory-card execution-drawer" open={adjustments.length > 0}>
      <summary><strong>调整清单</strong><span>{adjustments.length} 项</span><ChevronDown size={16} /></summary>
      {adjustments.length ? adjustmentKinds.map(kind => {
        const group = adjustments.filter(row => row.kind === kind);
        const trialPurchases = kind === 'introduce' ? purchases.filter(isTrialPurchase) : [];
        const local = kind === 'introduce' ? group.filter(row => !row.purchase) : group;
        const combined = kind === 'introduce' ? replenishmentPurchases.filter(row => row.sources?.some(part => part.source === 'introduce')) : [];
        return group.length > 0 && <section className="execution-adjustment-group" key={kind} aria-label={inventoryActionLabels[kind]}>
          <h3>{inventoryActionLabels[kind]}</h3><ul className="inventory-record-list">{trialPurchases.map(renderPurchase)}{local.map(renderRow)}
            {combined.map(row => <li key={row.skuId}><strong>{row.name}</strong><span>已合入补货单</span></li>)}</ul></section>;
      }) : <p>本次没有调整项目。</p>}
    </details>
    {snapshot.cartDraft?.length ? <section className="inventory-card cart-handoff" aria-label="悦合集店主购物车草稿">
      <h3><ShoppingCart size={16} />悦合集店主购物车草稿</h3><span className="badge warm">等待平台对接</span>
      <p>已在本机准备 {snapshot.cartDraft.length} 项商品，预计 {money(total)}。</p>
    </section> : null}
    {showStock && snapshot.scope && <details className="inventory-card inventory-record-detail"><summary>查看当时的盘点明细</summary>
      <InventoryCountDetails records={snapshot.records} />
    </details>}
    {otherChoices.length > 0 && <details className="inventory-card inventory-record-detail"><summary>其他历史反馈（{otherChoices.length} 项）</summary>
      <ul className="inventory-record-list">{otherChoices.map(renderRow)}</ul>
    </details>}
  </div>;
}

export function InventoryActions({ state, commit, page, onReview }: {
  state: State; commit: (next: State) => void; page: InventoryActionKind; onReview: (recordId?: string) => void;
}) {
  const session = state.inventory;
  if (!session?.countedAt) return null;
  const counted = state.inventoryHistory.find(record => record.id === session.id);
  const snapshot = counted?.savedAt ? counted : undefined;
  const suggestions = snapshot?.decisions.filter(row => row.purchaseSource !== 'holiday') ?? inventoryDecisions(state, session);
  const records = counted?.records ?? inventoryRecords(state, session);
  const trial = page === 'introduce' ? visibleTrialPlan(state) : undefined;
  const actions = suggestions.filter(item => item.kind === page && (!item.trialPlanId || item.trialPlanId !== trial?.id));
  const hasDraft = executionDraft(state).decisions.some(isAdoptedDecision);
  const hasPlatform = page === 'clear' && storeCampaigns(state).length > 0;
  const daily = page === 'replenish';
  const tea = daily && !actions.some(action => inventorySkuId(action) === 'daily5') ? records.find(row => row.item.id === 'daily5') : undefined;
  const teaNeed = tea && inventoryPurchaseNeed(tea);
  const dailyPurchases = daily ? inventoryPurchaseLines(actions) : [];
  const selectedTotal = dailyPurchases.reduce((sum, row) => sum + row.amount, 0);
  const decisions = session.decisions ?? {};
  const updateDecision = (id: string, patch: InventoryDecision) => {
    const next = { ...state, inventory: { ...session, decisions: { ...decisions, [id]: { ...decisions[id], ...patch } } } };
    const skuId = actions.find(row => row.id === id)?.skuId;
    const item = items.find(item => item.id === skuId);
    commit(item ? withoutPurchaseOverride(next, item) : next);
  };
  return <section className="inventory-work" aria-label={inventoryActionLabels[page]}>
    {daily && <section className="inventory-card daily-selection" aria-label="已选补货">
      <div><span>已选补货</span><strong>{dailyPurchases.length} 款</strong></div>
      <div><span>实际金额</span><strong role="status">{money(selectedTotal)}</strong></div>
    </section>}
    {hasPlatform && <PlatformCampaigns state={state} commit={commit} />}
    {trial && <PlatformTrial plan={trial} state={state} commit={commit} onRecord={() => onReview(trial.response?.recordId)} />}
    {!actions.length && !hasPlatform && !trial && <p className="inventory-card muted">{snapshot ? '本次没有该类记录。' : '本次盘点暂无此类建议。'}</p>}
    {page === 'clear' && actions.length > 0 && <h2 className="local-clearance-heading">本店促销</h2>}
    {tea && !teaNeed && <p className="inventory-card inventory-tea-finding">统一冰红茶还有位置待核实，暂不建议订货。</p>}
    {teaNeed?.qty === 0 && <p className="inventory-card">统一冰红茶现货与在途足够覆盖预计需求，无需订货。</p>}
    {actions.map(action => {
      const { id, name, proposal, reason, evidence, purchase, campaign } = action;
      const qty = purchase ? action.qty ?? purchase.qty : 0;
      const picked = action.status === 'adopted';
      const skuId = inventorySkuId(action);
      const product = items.find(item => item.id === skuId);
      const record = daily ? records.find(row => row.item.id === skuId) : undefined;
      return <article className={'inventory-card inventory-suggestion' + (picked ? ' inventory-suggestion-picked' : '')} key={id} aria-label={name}>
        <div className="inventory-suggestion-heading"><h2>{name}</h2>
          {daily && !snapshot ? <label className="inventory-choice"><input type="checkbox" aria-label={`${purchase ? '选择' : '选择补架'}${name}`} checked={picked}
            onChange={event => updateDecision(id, { status: event.currentTarget.checked ? 'adopted' : undefined })} />选入</label> :
            (action.status || snapshot) && <span className="badge">{decisionText(action) || '未处理'}</span>}
        </div>
        {product && <ProductSpecifications item={product} />}
        {daily && purchase ? <p className="daily-suggested">建议订 <strong>{purchase.qty} {purchase.unit}</strong></p> : <p className="inventory-suggestion-proposal">{proposal}</p>}
        {record ? <>
          <dl className="daily-stock">{[['货架', record.shelf], ['后仓', record.backroom], ['在途', record.facts.inTransit * record.facts.pack]].map(([label, value]) =>
            <div key={label}><dt>{label}</dt><dd>{value} {retailUnit(record.item)}</dd></div>)}</dl>
          <p>近 28 天售出 {record.facts.sales28} {retailUnit(record.item)}，两天预计需求 {Math.ceil(record.facts.sales28 / 14)} {retailUnit(record.item)}。</p>
        </> : <>
          {reason && <p>{reason}</p>}
          <details className="inventory-record-detail suggestion-evidence"><summary>查看详情</summary><p>{evidence}</p></details>
        </>}
        {campaign && action.campaignId && <p className="inventory-campaign-match">彩华活动 · {campaign.start} 至 {campaign.end} · 参考价 {money(campaign.price)}/件 · {campaign.placement}</p>}
        {snapshot && purchase && picked && <p>已选 {qty} {purchase.unit} · 预计 {money(qty * purchase.price)}</p>}
        {!snapshot && <>
          {purchase && <div className="inventory-suggestion-qty"><div>{daily && <span className="inventory-actual-label">实际进货量</span>}
            <Quantity item={{ name, unit: purchase.unit }} qty={qty} update={value => updateDecision(id, { qty: value })} /></div>
            <span>{daily ? '实际金额' : '预计'} {money(qty * purchase.price)}</span></div>}
          {page !== 'replenish' && <div className="inventory-suggestion-buttons">{([['adopted', adjustmentActions[page]], ['skipped', '跳过']] as const).map(([status, label]) => {
            const chosen = action.status === status;
            return <button key={label} type="button" aria-pressed={chosen} className={'button small ' + (chosen ? 'primary' : 'secondary')}
              onClick={() => updateDecision(id, { status: chosen ? undefined : status, campaignId: undefined })}>
              {chosen && <Check size={14} />}{label}</button>;
          })}</div>}
        </>}
      </article>;
    })}
    {(hasDraft || snapshot?.decisions.some(isAdoptedDecision)) && <footer className="inventory-actions">
      <button className="button primary" onClick={() => onReview(hasDraft ? undefined : snapshot?.id)}>查看执行清单<ArrowRight size={16} /></button>
    </footer>}
  </section>;
}
