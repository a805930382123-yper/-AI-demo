import { Check, ChevronDown, ClipboardCheck, Minus, Plus, ShoppingBasket } from 'lucide-react';
import { campaignItem, campaignSheetRows, defaultPromoPrice, removeCampaignDraft, type Campaign } from './campaign';
import { items, minimum, money, savingThreshold, type Item, type Scene } from './data';
import { mergedPurchases, purchaseEditLimits } from './orders';
import type { State } from './state';
import './executionSummary.css';

export default function ExecutionSummary({ state, source, setQuantity, removeDraft, commit }: {
  state: State;
  source?: Scene;
  setQuantity: (item: Item, qty: number) => void;
  removeDraft: (item: Item) => void;
  commit: (state: State) => void;
}) {
  const { confirmed, appending, savedIds } = state.sheet;
  const draft = items.filter(item => state.lines[item.id].status === 'draft');
  const saved = items.filter(item => savedIds.includes(item.id) && ['done', 'held', 'pushed'].includes(state.lines[item.id].status));
  const selected = [...saved, ...draft];
  const draftCampaigns = campaignSheetRows(state, 'draft');
  const savedCampaigns = campaignSheetRows(state, 'confirmed');
  const editableCampaigns = campaignSheetRows(state, 'editable');
  const campaigns = [...savedCampaigns, ...draftCampaigns];
  if (!selected.length && !campaigns.length) return null;

  const purchases = mergedPurchases(state, selected);
  const parts = new Map(purchases.flatMap(row => row.parts.map(part => [part.item.id, { ...part, row }] as const)));
  const total = purchases.reduce((acc, row) => acc + row.amount, 0);
  const units = (['箱', '提', '件'] as const).flatMap(unit => {
    const qty = purchases.reduce((acc, row) => acc + (row.item.unit === unit ? row.qty : 0), 0);
    return qty ? [qty + ' ' + unit] : [];
  }).join(' · ');
  const daily = selected.filter(item => item.scene === 'daily');
  const holiday = selected.filter(item => item.scene === 'holiday');
  const trials = selected.filter(item => item.group === 'introduce');
  const pauses = selected.filter(item => item.group === 'pause');
  const localDeals = selected.filter(item => item.group === 'clear');
  const promoCount = localDeals.length + campaigns.length;
  const adjustments = trials.length + pauses.length + promoCount;
  const newCount = draft.length + draftCampaigns.length;
  const savedCount = saved.length + savedCampaigns.length;
  const sections = [
    { scene: 'daily', label: '补货单', count: daily.length },
    { scene: 'diagnosis', label: '货盘调整清单', count: adjustments },
    { scene: 'holiday', label: '节日备货单', count: holiday.length },
  ].filter(section => section.count > 0);
  const statusLabel = (item: Item) => state.lines[item.id].status === 'held' ? '待复核' : appending
    ? state.lines[item.id].status === 'draft' ? '新增待确认' : '已确认' : '';
  const removeButton = (name: string, onClick: () => void) =>
    <button type="button" className="execution-remove" aria-label={'移出清单 · ' + name} onClick={onClick}>移出清单</button>;

  const purchaseCard = (item: Item) => {
    const { qty, ordered, coveredElsewhere, row } = parts.get(item.id)!;
    const line = state.lines[item.id];
    const editable = !confirmed && line.status === 'draft';
    const limits = purchaseEditLimits(state, item, row);
    const shared = row.parts.length > 1;
    const quantityText = qty + ' ' + item.unit;
    const verb = coveredElsewhere ? '再补' : '补';
    const quantityLabel = qty === 0 ? '不用再买' : !editable && ordered === qty ? '已订 ' + quantityText : verb + ' ' + quantityText;
    const names = { daily: '补货单', holiday: '节日备货单', diagnosis: '新品试卖' };
    const otherSources = row.parts.filter(part => part.item.id !== item.id && part.qty > 0).map(part => names[part.item.scene]).join('和');
    const demand = coveredElsewhere + qty;
    return <article className="execution-item" key={item.id} data-item-id={item.id}>
      <header><h4>{item.name}</h4><div className="execution-tags">
        {item.group === 'introduce' && <span>{item.regional ? '区域试销' : '彩华优势品'}</span>}
        {statusLabel(item) && <span>{statusLabel(item)}</span>}</div></header>
      <p>{item.spec}</p>
      <p>进价 {money(item.price)} / {item.unit}{item.group === 'introduce' && item.profit !== undefined && ' · 单' + item.unit + '约赚 ' + money(item.profit)}</p>
      <div className="execution-item-total">
        {editable ? <div className="execution-stepper" aria-label={item.name + ' 数量'}>
          <button type="button" aria-label={'减少 ' + item.name} disabled={qty <= ordered || demand <= limits.minimum}
            onClick={() => setQuantity(item, demand - 1)}><Minus size={13}/></button>
          <span>{shared ? quantityLabel : quantityText}</span>
          <button type="button" aria-label={'增加 ' + item.name} disabled={demand >= 999}
            onClick={() => setQuantity(item, demand + 1)}><Plus size={13}/></button>
        </div> : <span className={shared ? 'execution-buy-qty' : undefined}>{shared ? quantityLabel : quantityText}</span>}
        <span>小计 <b>{money(qty * item.price)}</b></span>
      </div>
      {coveredElsewhere > 0 && <p>{qty === 0 ? otherSources + '里已有 ' + row.qty + ' ' + item.unit + '。'
        : '算上' + otherSources + '，一共 ' + row.qty + ' ' + item.unit + '。'}</p>}
      {ordered > 0 && (editable || !shared || ordered < qty) && <p>已订 {ordered} {item.unit}{ordered < qty && '，还要订 ' + (qty - ordered) + ' ' + item.unit}</p>}
      {editable && limits.canRemove && removeButton(item.name, () => removeDraft(item))}
    </article>;
  };

  const purchaseSection = (name: string, source: string, sectionItems: Item[]) => {
    if (!sectionItems.length) return null;
    const subtotal = sectionItems.reduce((acc, item) => acc + parts.get(item.id)!.qty * item.price, 0);
    return <section id={'execution-' + sectionItems[0].scene} className="execution-section" aria-label={name}><header><h2>{name}</h2>
      <p>来自{source} · {sectionItems.length} 项 · 小计 {money(subtotal)}</p></header>
      {sectionItems.map(purchaseCard)}</section>;
  };

  const promoCard = (item: Item, plan?: Campaign) => {
    const savedPlan = plan ?? state.campaignBook.plans.find(p => p.source === '本店清库' && p.itemId === item.id &&
      p.shops.some(shop => shop.index === 0 && shop.adoptedAt));
    const price = savedPlan?.price ?? defaultPromoPrice(item);
    const placement = savedPlan?.placement ?? item.advice;
    const editable = !confirmed && (plan ? draftCampaigns.includes(plan) || editableCampaigns.includes(plan) : state.lines[item.id].status === 'draft');
    return <article className="execution-item" key={plan?.id ?? item.id} data-item-id={item.id}>
      <header><h4>{item.name}</h4><div className="execution-tags">
        <span>{plan ? '彩华下发' : '本店清库'}</span>{appending && <span>{editable ? '新增待确认' : '已确认'}</span>}</div></header>
      <p>{item.spec} · 贴签价 {money(price)} / 件</p>
      <details className="execution-promo-detail"><summary>查看促销方案<ChevronDown size={14}/></summary>
        {savedPlan && <p>活动时间 {savedPlan.start} 至 {savedPlan.end}</p>}<p>陈列与执行：{placement}</p>
      </details>
      {editable && removeButton(item.name, () => plan ? commit(removeCampaignDraft(state, plan.id)) : removeDraft(item))}
    </article>;
  };

  return <div className="execution-summary">
    <div className={'execution-status' + (confirmed ? ' is-confirmed' : '')}>{confirmed ? <Check size={16}/> : <ClipboardCheck size={16}/>}
      <span>{confirmed ? '本次执行清单已确认' : appending ? '已确认 ' + savedCount + ' 项 · 新增待确认 ' + newCount + ' 项'
        : '以下子单已汇总至本次执行清单，核对无误后确认保存'}</span></div>
    <section className="execution-balance" aria-label="采购总账">
      {purchases.some(row => row.qty > 0) ? <>
        <h2><ShoppingBasket size={17}/>预计采购总额</h2><strong className="execution-amount">{money(total)}</strong>
        <p>合并采购 {purchases.filter(row => row.qty > 0).length} 款 · {units}</p>
        <progress value={Math.min(total, savingThreshold)} max={savingThreshold} aria-label="平台采购门槛进度"/>
        <div className="execution-threshold"><span>悦合集起送 {money(minimum)} · {total >= minimum ? '已达到' : '还差 ' + money(minimum - total)}</span>
          <span>满减门槛 {money(savingThreshold)} · {total >= savingThreshold ? '已达到' : '还差 ' + money(savingThreshold - total)}</span></div>
        {(pauses.length > 0 || promoCount > 0) && <p className="execution-extra">另含暂停进货 {pauses.length} 项 · 促销清库 {promoCount} 项</p>}
      </> : <h2>本次不含采购项 · 共 {adjustments} 项货盘调整</h2>}
    </section>
    {sections.length > 1 && <nav className="execution-jumps" aria-label="定位子单">
      {sections.map(section => <button key={section.scene} type="button" aria-current={source === section.scene ? 'location' : undefined}
        onClick={() => document.getElementById('execution-' + section.scene)?.scrollIntoView({ block: 'start' })}>
        {section.label}{source === section.scene && <small>{confirmed ? '当前来源' : '本次汇入'}</small>}
      </button>)}
    </nav>}
    {purchaseSection('补货单', '日常补货', daily)}
    {adjustments > 0 && <section id="execution-diagnosis" className="execution-section" aria-label="货盘调整清单">
      <header><h2>货盘调整清单</h2><p>来自货架诊断 · 共 {adjustments} 项</p></header>
      {trials.length > 0 && <div className="execution-group"><h3>新品试卖 <small>计入采购总额</small></h3>{trials.map(purchaseCard)}</div>}
      {pauses.length > 0 && <div className="execution-group"><h3>暂停进货 <small>暂缓常规进货</small></h3>
        {pauses.map(item => <article key={item.id} className="execution-item" data-item-id={item.id}>
          <header><h4>{item.name}</h4>{statusLabel(item) && <span className="execution-tag">{statusLabel(item)}</span>}</header><p>{item.spec}</p>
          <p>{item.reason}</p>{!confirmed && state.lines[item.id].status === 'draft' && removeButton(item.name, () => removeDraft(item))}
        </article>)}</div>}
      {promoCount > 0 && <div className="execution-group"><h3>促销清库 <small>已采纳促销方案</small></h3>
        {localDeals.map(item => promoCard(item))}{campaigns.map(plan => promoCard(campaignItem(plan), plan))}</div>}
    </section>}
    {purchaseSection('节日备货单', '国庆 7 天备货', holiday)}
  </div>;
}
