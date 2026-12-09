import { useState } from 'react';
import type { Command } from '../domain/events';
import { CalendarDays, CloudRain, CloudSun, Sun } from 'lucide-react';
import { dayMs, resolveUpcomingHoliday, simulationDay } from '../domain/dates';
import { allocateHolidayBudget } from '../domain/purchasePlanning';
import type { BusinessState } from '../domain/businessState';
import type { Product, PurchaseCalculation, PurchaseCart, PurchaseSource, Recommendation, RecommendationKind, SalesRecord, SkuId, StoreLedger, Weather } from '../domain/types';
import { Quantity } from '../Quantity';
import { formatSimulationTime } from '../selectors/storeFacts';
import { HubEvidence } from './HubEvidence';
import type { ExecuteCommand } from './InventoryWorkbench';
import { StoreDisclosure } from './StoreDisclosure';
import type { RequestStoreConfirmation } from './StoreDialog';
import { storeRecommendationCopy } from './StoreToday';
import './decision-board.css';

const newCommandId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
const currency = (cents: number) => '¥' + (cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const labels = { replenish: '日常进货', pause: '暂停进货', clear: '促销活动', introduce: '新品试卖', holiday: '国庆备货', cart: '进货清单' };
export type DecisionSection = keyof typeof labels;
type DraftSelection = { skuId: SkuId; packs: number };
export type PurchaseDrafts = Partial<Record<PurchaseSource, DraftSelection[]>>;
export const decisionGroups: Record<Exclude<DecisionSection, 'cart'>, RecommendationKind[]> = {
  replenish: ['verify', 'shelf', 'replenish', 'estimate'], pause: ['pause'], clear: ['quarantine', 'expiry'], introduce: ['trial'], holiday: ['holiday'],
};
const priority: Record<Recommendation['priority'], string> = { urgent: '紧急', today: '今日', plan: '计划', opportunity: '机会' };
const confidence: Record<Recommendation['confidence'], string> = { verified: '有事实依据', estimated: '估算参考', pending: '待核验' };
const weatherLabels: Record<Weather, string> = { normal: '常态', hot: '炎热', rain: '降雨' };
const cartState = { editing: '草稿编辑中', review: '待重新核对', confirmed: '已确认草稿', 'handed-off': '已提交模拟订单', cancelled: '已取消', expired: '已过期' };
const recState = { pending: '待确认', accepted: '已采纳', 'task-created': '已转任务', declined: '已拒绝', deferred: '已暂缓', expired: '已失效', superseded: '已被新版替代' };
const purchaseSourceNames: Record<PurchaseSource, string> = { daily: '日常', holiday: '节日追加', trial: '新品试卖' };
export const cartNeedsAction = (cart: PurchaseCart) => ['editing', 'review', 'confirmed'].includes(cart.status);

export function ResumePurchaseButton({ ledger, skuId, now, execute, recommendationId }: {
  ledger: StoreLedger; skuId: SkuId; now: number; execute: ExecuteCommand; recommendationId?: string;
}) {
  const pause = ledger.purchasePauses.find(row => row.skuId === skuId && row.until > now &&
    (!recommendationId || recommendationId === row.recommendationId));
  if (!pause) return null;
  return <button type="button" className="button secondary small" onClick={() => execute({
    type: 'resume-purchase', storeId: ledger.store.storeId, skuId, recommendationId: pause.recommendationId, commandId: newCommandId(),
  })}>提前恢复进货</button>;
}

function AdviceDecision({ rec, product, execute, requestConfirmation }: {
  rec: Recommendation; product: Product; execute: ExecuteCommand; requestConfirmation: RequestStoreConfirmation;
}) {
  const [reason, setReason] = useState('');
  const [choosing, setChoosing] = useState(false);
  const review = (choice: 'decline' | 'defer') => requestConfirmation({
    title: choice === 'decline' ? '确认拒绝建议' : '确认暂缓建议',
    detail: choice === 'decline' ? `拒绝「${product.name}」的这条经营建议？可在经营记录中重新关注。` :
      `「${product.name}」的这条建议暂缓一天？`,
    confirmLabel: choice === 'decline' ? '确认拒绝' : '确认暂缓',
    onConfirm: () => execute({ type: 'decide-recommendation', storeId: rec.storeId, recommendationId: rec.recommendationId,
      revision: rec.revision, choice, reason, commandId: newCommandId() }),
  });
  return <div className="advice-decision">
    <button type="button" className="button subtle small" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>暂缓或拒绝</button>
    {choosing && <>
      <label className="r2-field">原因（选填）<input placeholder="例如：店内还有存货" value={reason} maxLength={400} onChange={event => setReason(event.target.value)} /></label>
      <div className="r2-tabs"><button type="button" className="button secondary small" onClick={() => review('defer')}>暂缓一天</button>
        <button type="button" className="button secondary small" onClick={() => review('decline')}>拒绝建议</button></div>
    </>}
  </div>;
}

function Quote({ line, product, timeline = false }: { line: PurchaseCalculation; product: Product; timeline?: boolean }) {
  return <>
    <dl className="r3-calculation">
      <div><dt>预计需求</dt><dd>{line.demandUnits} {product.retailUnit}</dd></div>
      {line.safetyUnits > 0 && <div><dt>安全库存</dt><dd>{line.safetyUnits} {product.retailUnit}</dd></div>}
      <div><dt>可售库存</dt><dd>{line.saleableUnits} {product.retailUnit}</dd></div>
      <div><dt>有效在途</dt><dd>{line.incomingUnits} {product.retailUnit}</dd></div>
      <div><dt>采购任务预留</dt><dd>{line.reservedUnits} {product.retailUnit}</dd></div>
      <div><dt>逐日净缺口</dt><dd>{line.netUnits} {product.retailUnit}</dd></div>
      <div><dt>箱规</dt><dd>{line.packSize} {product.retailUnit}/箱</dd></div>
      <div><dt>采购金额</dt><dd>{currency(line.amountCents)}</dd></div>
      <div><dt>计划到货</dt><dd>{line.orderPacks > 0 ? line.deliveryDate : '—'}</dd></div>
      {line.capacity !== null && <div><dt>存储上限</dt><dd>{line.capacity} {product.retailUnit}</dd></div>}
      {line.budgetCents !== null && <div><dt>可用预算</dt><dd>{currency(line.budgetCents)}</dd></div>}
    </dl>
    {line.blockers.map(reason => <p key={reason} className="r3-warning">{reason}</p>)}
    {line.shortages.length > 0 && <p className="r3-warning">预计 {line.shortages[0].date} 出现缺货，缺口 {line.shortages[0].units} {product.retailUnit}。</p>}
    {timeline && <ForecastTimeline line={line} />}
  </>;
}

export function ForecastTimeline({ line }: { line: PurchaseCalculation }) {
  return <details className="r3-forecast"><summary>查看逐日库存推演</summary>
    <table><thead><tr><th>日期</th><th>来源</th><th>需求</th><th>已订</th><th>预留</th><th>日终</th></tr></thead>
      <tbody>{line.forecast.map(row => <tr key={row.date}><td>{row.date.slice(5)}</td>
        <td>{line.demand.find(day => day.date === row.date)?.kind === 'holiday' ? '节日' : line.trial ? '试卖' : row.demand ? '日常' : '—'}</td>
        <td>{row.demand}</td><td>{row.received}</td><td>{row.reserved}</td><td>{row.projected}</td></tr>)}</tbody>
    </table>
  </details>;
}

function RecommendationCard({ rec, product, execute, queued, onVerify, sales, requestConfirmation }: {
  rec: Recommendation; product: Product; execute?: ExecuteCommand; queued: boolean; onVerify?: (skuId: SkuId) => void;
  sales: Map<string, SalesRecord>; requestConfirmation?: RequestStoreConfirmation;
}) {
  const { purchase } = rec;
  const accept = () => execute?.({
    type: 'decide-recommendation', storeId: rec.storeId, recommendationId: rec.recommendationId, revision: rec.revision, choice: 'accept',
    commandId: newCommandId(),
  });
  const title = <>
      <div><strong>{rec.title}</strong><small>{priority[rec.priority]} · {confidence[rec.confidence]}</small></div>
      <div className="r3-card-value">{purchase ? <strong>{purchase.recommendedPacks} 箱 · {currency(purchase.amountCents)}</strong> :
        typeof rec.payload.units === 'number' ? <strong>{rec.payload.units} {product.retailUnit}</strong> : typeof rec.payload.pauseDays === 'number' ? <strong>{rec.payload.pauseDays} 天</strong> : null}
        {rec.payload.expansion === 'P2' && <small>{execute ? '清货参考' : '扩展场景'}</small>}</div>
    </>;
  const content = <>
    <div className="r3-card-body">
      {execute ? <p>{storeRecommendationCopy(rec, product)}</p> : rec.rationale.map(text => <p key={text}>{text.replace('P2 扩展', '扩展场景')}</p>)}
      {purchase && <Quote line={purchase} product={product} timeline />}
      {!execute && <details className="r3-forecast"><summary>建议依据与版本</summary>
        <p>编号 {rec.recommendationId}</p>
        <p>规则 {rec.ruleVersion} · 建议版本 {rec.revision} · 档案版本 {rec.dataVersion}</p>
        {rec.linkedIssueIds.length > 0 && <p>关联问题 {rec.linkedIssueIds.join('、')}</p>}
        {rec.memoryRefs.length > 0 && <p>记忆引用 {rec.memoryRefs.join('、')}</p>}
        <HubEvidence refs={rec.evidenceRefs} sales={sales} />
      </details>}
      {execute && <>
        <div className="r2-tabs">
          {rec.type === 'verify' && onVerify && <button className="button primary small" onClick={() => onVerify(rec.skuId)}>核验此商品</button>}
          {!purchase && rec.type !== 'verify' && <button className="button primary small" onClick={() => {
            if (rec.type === 'pause') requestConfirmation?.({ title: '确认暂停进货', detail: `暂停「${product.name}」进货 ${rec.payload.pauseDays} 天？`,
              confirmLabel: '确认暂停', onConfirm: accept });
            else accept();
          }}>{rec.type === 'pause' ? `暂停进货 ${rec.payload.pauseDays} 天` : '采纳建议'}</button>}
          {!purchase && <button className="button secondary small" disabled={queued} onClick={() => execute({
            type: 'queue-arrangement', storeId: rec.storeId, recommendationId: rec.recommendationId, revision: rec.revision, commandId: newCommandId(),
          })}>{queued ? '已加入经营清单' : '加入店内安排'}</button>}
        </div>
        {requestConfirmation && <AdviceDecision rec={rec} product={product} execute={execute} requestConfirmation={requestConfirmation} />}
      </>}
    </div>
  </>;
  return execute ? <StoreDisclosure className="fact-row r3-card stock-item" data-recommendation-id={rec.recommendationId} data-sku={rec.skuId} data-type={rec.type} title={title}>{content}</StoreDisclosure> :
    <details className="fact-row r3-card" data-recommendation-id={rec.recommendationId} data-sku={rec.skuId} data-type={rec.type}><summary>{title}</summary>{content}</details>;
}

export default function DecisionBoard({ ledger, products, now, execute, onVerify, initialSection = 'replenish', onCheckout, onBag, seasonalForecasts,
  drafts = {}, onDrafts, notice, requestConfirmation }: {
  ledger: StoreLedger; products: Product[]; now: number;
  execute?: ExecuteCommand; onVerify?: (skuId: SkuId) => void; initialSection?: DecisionSection;
  onCheckout?: (cartId: string) => void; onBag?: () => void; seasonalForecasts: BusinessState['seasonalForecasts'];
  drafts?: PurchaseDrafts; onDrafts?: (drafts: PurchaseDrafts) => void; notice?: string; requestConfirmation?: RequestStoreConfirmation;
}) {
  const [section, setSection] = useState<DecisionSection>(initialSection);
  const owner = execute !== undefined;
  const sales = new Map(ledger.sales.map(sale => [sale.eventId, sale]));
  const orderRank = { urgent: 0, today: 1, plan: 2, opportunity: 3 };
  const recommendations = (section === 'cart' ? [] : ledger.recommendations.filter(row => row.status === 'pending' && !row.payload.planId && decisionGroups[section].includes(row.type)))
    .sort((a, b) => orderRank[a.priority] - orderRank[b.priority]);
  const source = section === 'holiday' ? 'holiday' : section === 'replenish' ? 'daily' : section === 'introduce' ? 'trial' : undefined;
  return <section aria-label="经营动作">
    {!owner && <><div className="fact-overview"><h2>决策与采购</h2></div>
    <div className="r2-tabs">
      {(Object.entries(labels) as [keyof typeof labels, string][]).map(([value, title]) =>
        <button type="button" key={value} className="button secondary small" aria-pressed={value === section} onClick={() => setSection(value)}>{title}</button>)}
    </div></>}
    {(section !== 'holiday' || !owner) && <div className="fact-overview"><h3>{labels[section]}</h3></div>}
    {source && execute && onDrafts && <PurchaseList source={source} ledger={ledger} products={products} recommendations={recommendations} now={now}
      seasonalForecasts={seasonalForecasts} execute={execute} drafts={drafts} onDrafts={onDrafts} onBag={onBag} notice={notice} requestConfirmation={requestConfirmation} />}
    {section !== 'cart' && !(source && owner) && !recommendations.length && <p className="fact-empty">当前没有待确认建议。</p>}
    {recommendations.filter(rec => !owner || !source || rec.type === 'estimate' || !rec.purchase).map(rec =>
      <RecommendationCard rec={rec} product={products.find(product => product.skuId === rec.skuId)!}
        key={rec.recommendationId} queued={!!ledger.arrangements?.some(row => row.recommendationId === rec.recommendationId)}
        execute={execute} onVerify={onVerify} sales={sales} requestConfirmation={requestConfirmation} />)}
    {section === 'replenish' && owner && <PurchaseFeedback ledger={ledger} products={products} now={now} execute={execute} />}
    {section === 'cart' && <CartPanel ledger={ledger} products={products} execute={execute} onCheckout={onCheckout} requestConfirmation={requestConfirmation} />}
    {!owner && ledger.recommendations.some(row => row.status !== 'pending') && <details className="r3-history">
      <summary>建议决策与版本记录</summary>
      {[...ledger.recommendations].reverse().filter(row => row.status !== 'pending').map(rec => <div className="r3-record" key={rec.recommendationId}>
        <strong>{rec.title} · {recState[rec.status]}</strong><small>{rec.recommendationId}</small>
        {rec.decision?.reason && <p>{rec.decision.reason}</p>}
        {rec.decision?.until && <p>冷却至 {formatSimulationTime(rec.decision.until)}</p>}
        {rec.decision?.selectedPacks !== undefined && <p>原建议 {rec.decision.originalPacks} 箱，确认 {rec.decision.selectedPacks} 箱</p>}
      </div>)}
    </details>}
  </section>;
}

const weatherIcons = { normal: CloudSun, hot: Sun, rain: CloudRain };
const shortDate = (date: string) => `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日`;

function PurchaseList({ source, ledger, products, recommendations, now, seasonalForecasts, execute, drafts, onDrafts, onBag, notice, requestConfirmation }: {
  source: PurchaseSource; ledger: StoreLedger; products: Product[]; recommendations: Recommendation[]; now: number;
  seasonalForecasts: BusinessState['seasonalForecasts']; execute: ExecuteCommand; drafts: PurchaseDrafts;
  onDrafts: (drafts: PurchaseDrafts) => void; onBag?: () => void; notice?: string; requestConfirmation?: RequestStoreConfirmation;
}) {
  const { storeId } = ledger.store;
  const today = simulationDay(now);
  const holiday = resolveUpcomingHoliday(now);
  const [selectedSku, setSelectedSku] = useState<SkuId>();
  const [budgetInput, setBudgetInput] = useState<string>();
  const [failed, setFailed] = useState(false);
  const cart = ledger.carts.find(row => row.status === 'editing' || row.status === 'review');
  const savedSelection = (kind: PurchaseSource) => {
    const lines = (cart?.lines ?? []).flatMap(line => {
      const packs = line.sourcePacks?.[kind];
      if (packs !== undefined) return [{ skuId: line.skuId, packs }];
      const linked = recommendations.find(rec => rec.skuId === line.skuId && cart?.linkedRecommendationIds.includes(rec.recommendationId));
      if (source === kind && !line.sourcePacks && linked && !linked.payload.planId) return [{ skuId: line.skuId, packs: line.orderPacks }];
      return [];
    });
    return lines.length || cart?.sourceOverrides?.[kind] !== undefined ? lines : undefined;
  };
  const dailySelection = drafts.daily ?? savedSelection('daily');
  const holidaySelection = drafts.holiday ?? savedSelection('holiday');
  const trialSelection = drafts.trial ?? savedSelection('trial');
  const forHoliday = source === 'holiday';
  const forTrial = source === 'trial';
  const currentBudget = ledger.roundBudget?.day === today ? ledger.roundBudget.budgetCents : ledger.store.constraints.purchaseBudgetCents;
  const budget = budgetInput ?? (currentBudget === null ? '' : String(currentBudget / 100));
  const budgetIsValid = /^\d{0,6}(?:\.\d{1,2})?$/.test(budget);
  const draftBudget = budget === '' ? null : Math.round(Number(budget) * 100);
  const preview = budgetInput !== undefined && budgetIsValid ?
    { ...ledger, roundBudget: draftBudget === null ? undefined : { day: today, budgetCents: draftBudget } } : ledger;
  const allocation = allocateHolidayBudget(preview, today, dailySelection, holidaySelection);
  const budgetPlan = forHoliday && holidaySelection ? allocateHolidayBudget(preview, today, dailySelection).holiday : allocation.holiday;
  const activeForecasts = seasonalForecasts.filter(forecast => holiday && forecast.storeId === storeId &&
    forecast.days[0]?.date === holiday.start && forecast.days.at(-1)?.date === holiday.end);
  const forecastAvailable = activeForecasts.length > 0;
  const rows = forHoliday ? allocation.holiday : forTrial ? recommendations.flatMap(recommendation => {
    const quote = recommendation.purchase;
    if (!quote || recommendation.confidence === 'pending' || quote.recommendedPacks <= 0) return [];
    const packs = trialSelection ? trialSelection.find(row => row.skuId === recommendation.skuId)?.packs ?? 0 : quote.recommendedPacks;
    return [{ recommendation, requestedPacks: quote.recommendedPacks, packs, deferredPacks: Math.max(0, quote.recommendedPacks - packs),
      amountCents: packs * quote.packPriceCents }];
  }) : allocation.daily;
  const total = rows.reduce((sum, row) => sum + row.amountCents, 0);
  const chartOptions = forHoliday && forecastAvailable ? recommendations.filter(rec => activeForecasts.some(forecast => forecast.skuId === rec.skuId)) : [];
  const chartRec = chartOptions.find(rec => rec.skuId === selectedSku) ?? chartOptions[0];
  const chartProduct = products.find(product => product.skuId === chartRec?.skuId);
  const chartDays = chartRec?.purchase?.demand ?? [];
  const maxUnits = Math.max(1, ...chartDays.map(day => day.units));
  const categoryNames = [...new Set(allocation.holiday.filter(row => row.requestedPacks > 0).map(row =>
    products.find(product => product.skuId === row.recommendation.skuId)!.categoryId))];
  const changePacks = (skuId: SkuId, packs: number) => onDrafts({ ...drafts,
    [source]: rows.map(row => ({ skuId: row.recommendation.skuId, packs: row.recommendation.skuId === skuId ? packs : row.packs })),
  });
  const saveBudget = (next: number | null) => {
    if (next === currentBudget && next !== null) { setBudgetInput(undefined); return; }
    if (execute({ type: 'set-round-budget', storeId, budgetCents: next, commandId: newCommandId() })) setBudgetInput(undefined);
  };
  const save = () => {
    const selections = rows.map(({ recommendation, packs }) => ({ recommendationId: recommendation.recommendationId, revision: recommendation.revision, packs }));
    const saved = execute({ type: 'save-purchase-list', storeId, source, selections, commandId: newCommandId() });
    setFailed(!saved);
    if (saved) {
      onDrafts({ ...drafts, [source]: undefined });
      onBag?.();
    }
  };

  if (forHoliday && !holiday) return <section className="holiday-plan" aria-label="节日备货">
    <header className="holiday-banner"><CalendarDays size={21} aria-hidden="true" /><h3>节日备货</h3></header>
    <p className="fact-empty">近期没有临近的节日。</p>
  </section>;
  return <section className={forHoliday ? 'holiday-plan' : 'purchase-list'} aria-label={forHoliday ? holiday?.name + '备货' : forTrial ? '新品试卖单' : '日常补货单'}>
    {forHoliday && holiday && <header className="holiday-banner">
      <CalendarDays size={21} aria-hidden="true" /><div><h3>{holiday.name}备货</h3>
        <p>{shortDate(holiday.start)}—{shortDate(holiday.end)} · {today < holiday.start ?
          `距节日还有 ${(Date.parse(holiday.start) - Date.parse(today)) / dayMs} 天` : '假期进行中'}</p>
        {forecastAvailable && <p>{categoryNames.length ? `${holiday.name}期间${categoryNames.join('、')}有备货缺口` : '当前预计库存及到货可覆盖节日需求'}</p>}
      </div>
    </header>}
    {forHoliday && !forecastAvailable ? <p className="fact-empty">暂缺本节日预测数据。</p> : <>
      {!forTrial && <div className="holiday-card holiday-budget" data-over-budget={allocation.overBudgetCents > 0}>
        <form onSubmit={event => { event.preventDefault(); if (budgetIsValid) saveBudget(draftBudget); }}>
          <label>{forHoliday ? '本轮采购预算（元）' : '本次进货预算（元）'}
            <input inputMode="decimal" placeholder="例如 800" value={budget} onBlur={() => { if (budgetInput !== undefined && budgetIsValid) saveBudget(draftBudget); }}
              onChange={event => setBudgetInput(event.target.value)} />
          </label>
        </form>
        <div className="capsules purchase-budget-choices" aria-label="快捷预算">
          {[60000, 80000, 100000].map(cents => <button type="button" key={cents} aria-pressed={allocation.budgetCents === cents} onClick={() => saveBudget(cents)}>{currency(cents)}</button>)}
        </div>
        {forHoliday && <button type="button" className="button secondary small" disabled={!budgetIsValid} onClick={() => {
          if (budgetInput !== undefined) saveBudget(draftBudget);
          onDrafts({ ...drafts, holiday: allocateHolidayBudget(preview, today, dailySelection).holiday.map(row =>
            ({ skuId: row.recommendation.skuId, packs: row.packs })) });
        }}>按预算重排</button>}
        {allocation.budgetCents !== null && <progress aria-label="本轮预算占用" value={Math.min(allocation.totalCents, allocation.budgetCents)} max={allocation.budgetCents || 1} />}
        <dl className="purchase-budget-totals">
          {allocation.spentCents + allocation.reservedCents > (forHoliday ? allocation.dailyCommittedCents : 0) &&
            <div><dt>{forHoliday ? '其他已下单及预留' : '已下单及预留'}</dt>
              <dd>{currency(allocation.spentCents + allocation.reservedCents - (forHoliday ? allocation.dailyCommittedCents : 0))}</dd></div>}
          <div><dt>{forHoliday ? '日常已占' : '日常已选'}</dt><dd>{currency(allocation.dailyAmountCents + (forHoliday ? allocation.dailyCommittedCents : 0))}</dd></div>
          {forHoliday && <div><dt>节日可用</dt><dd>{allocation.holidayAvailableCents === null ? '待填写' : currency(allocation.holidayAvailableCents)}</dd></div>}
          <div><dt>{forHoliday ? '本次已选' : '节日已选'}</dt><dd>{currency(allocation.selectedAmountCents)}</dd></div>
          <div><dt>本轮合计</dt><dd>{currency(allocation.totalCents)}</dd></div>
          {allocation.remainingCents !== null && <div><dt>剩余</dt><dd>{currency(Math.max(0, allocation.remainingCents))}</dd></div>}
        </dl>
        {allocation.overBudgetCents > 0 && <p className="r3-warning" role="alert">超出预算 {currency(allocation.overBudgetCents)}</p>}
        {forHoliday && drafts.daily && <p>日常进货的改动已计入预算，请在日常补货单保存。</p>}
      </div>}
      {forTrial && <div className="holiday-card holiday-budget"><p>新品试卖预算 {ledger.store.constraints.trialBudgetCents === null ? '待设置' : currency(ledger.store.constraints.trialBudgetCents)} · 本次已选 {currency(total)}</p></div>}
      {forHoliday && <>
        <div className="capsules holiday-weather" role="group" aria-label="节日模拟天气">
          {(Object.entries(weatherLabels) as [Weather, string][]).map(([weather, title]) => {
            const Icon = weatherIcons[weather];
            return <button type="button" aria-pressed={weather === ledger.weather} key={weather} onClick={() => {
              if (weather !== ledger.weather) execute({ type: 'set-forecast-settings', storeId, weather,
                purchaseBudgetCents: ledger.store.constraints.purchaseBudgetCents, commandId: newCommandId() });
            }}><Icon size={16} aria-hidden="true" />{title}</button>;
          })}
        </div>
        {chartProduct && <figure className="holiday-card holiday-chart">
          <div className="capsules holiday-chart-products" aria-label="切换预计销量商品">
            {chartOptions.map(rec => <button type="button" key={rec.skuId} aria-pressed={chartRec?.skuId === rec.skuId} onClick={() => setSelectedSku(rec.skuId)}>
              {products.find(product => product.skuId === rec.skuId)?.name}
            </button>)}
          </div>
          <figcaption><h4>{chartProduct.name}预计销量</h4><span>单位 {chartProduct.retailUnit}</span></figcaption>
          <div className="holiday-bars">
            {chartDays.map(day => {
              const Icon = weatherIcons[day.kind === 'holiday' ? ledger.weather : 'normal'];
              return <div className="holiday-day" key={day.date} data-kind={day.kind} data-forecast-date={day.date} data-forecast-units={day.units}>
                <div className="holiday-bar-slot"><div className="holiday-bar" style={{ height: `${day.units / maxUnits * 100}%` }}><strong>{day.units}</strong></div></div>
                <time dateTime={day.date}>{Number(day.date.slice(5, 7))}/{Number(day.date.slice(8))}</time>
                <Icon size={13} aria-label={weatherLabels[day.kind === 'holiday' ? ledger.weather : 'normal']} />
              </div>;
            })}
          </div>
          <div className="holiday-legend"><span>节前</span><span>{holiday?.name}假期</span></div>
        </figure>}
      </>}
      {!rows.length && <p className="fact-empty">当前没有待确认的{forHoliday ? '备货' : forTrial ? '试卖' : '进货'}商品。</p>}
      {rows.map(({ recommendation: rec, packs, requestedPacks, deferredPacks, amountCents }) => {
        const product = products.find(item => item.skuId === rec.skuId)!;
        const quote = rec.purchase!;
        const isSelected = packs > 0;
        return <article className="r3-cart daily-stock-card" key={rec.skuId} data-sku={rec.skuId} data-recommendation-id={rec.recommendationId} data-type={rec.type}
          data-purchase-packs={packs} data-deferred-packs={deferredPacks}>
          <label className="r2-check"><input type="checkbox" aria-label={`选购${product.name}`} checked={isSelected} disabled={!requestedPacks && !isSelected}
            onChange={() => changePacks(rec.skuId, isSelected ? 0 : requestedPacks)} /><strong>{product.name}</strong></label>
          <div className="daily-stock-tags"><span className="store-tag">{product.packSize} {product.retailUnit}/箱</span><span className="store-tag">{currency(quote.packPriceCents)}/箱</span></div>
          <dl className="daily-stock-stats"><div><dt>店里还有</dt><dd>{quote.saleableUnits} {product.retailUnit}</dd></div>
            <div><dt>{forHoliday ? '节日预计缺口' : forTrial ? '试卖天数' : '日均销量'}</dt>
              <dd>{forHoliday ? `${quote.netUnits} ${product.retailUnit}` : forTrial ? `${rec.payload.trialDays ?? 7} 天` : `${rec.payload.dailyUnits} ${product.retailUnit}`}</dd></div>
            <div><dt>{forHoliday ? '节日可追加' : '建议采购'}</dt><dd>{requestedPacks} 箱</dd></div></dl>
          <div className="daily-stock-actions"><Quantity item={{ name: product.name, unit: '箱' }} qty={packs} minimum={0} maximum={9999}
            update={value => changePacks(rec.skuId, value)} /><strong>{currency(amountCents)}</strong></div>
          {forHoliday && deferredPacks > 0 && <p className="r3-warning">
            {budgetPlan.find(row => row.recommendation.skuId === rec.skuId)?.packs === packs ? '超出预算暂缓' : '暂缓'} {deferredPacks} 箱
          </p>}
          {forTrial && <p>{storeRecommendationCopy(rec, product)}</p>}
          {requestConfirmation && <AdviceDecision rec={rec} product={product} execute={execute} requestConfirmation={requestConfirmation} />}
        </article>;
      })}
      {!!rows.length && <div className="daily-checkout"><strong>本单 {currency(total)}</strong>
        <button type="button" className="button primary small" onClick={save}>保存并加入经营清单</button>
      </div>}
      {failed && notice && <p className="r3-warning" role="alert">{notice}</p>}
    </>}
  </section>;
}

export function CartPanel({ ledger, products, execute, onCheckout, activeOnly = false, onFailure, overBudget = false, holidayName, requestConfirmation, showInternal = !execute }: {
  ledger: StoreLedger; products: Product[]; execute?: ExecuteCommand; onCheckout?: (cartId: string) => void; activeOnly?: boolean; onFailure?: () => void;
  overBudget?: boolean; holidayName?: string; requestConfirmation?: RequestStoreConfirmation; showInternal?: boolean;
}) {
  const carts = activeOnly ? ledger.carts.filter(cartNeedsAction) : ledger.carts;
  return <section aria-label="采购清单">
    {!carts.length && <p className="fact-empty">暂无待下单的商品。从经营建议加入商品后可核对数量和金额。</p>}
    {[...carts].reverse().map(cart => {
      const budgetBlocked = overBudget && cart.lines.some(line => !line.trial && line.orderPacks > 0);
      const submit = (type: 'confirm-cart' | 'cancel-cart') => execute?.({
        type, storeId: ledger.store.storeId, cartId: cart.cartId, version: cart.version,
        commandId: newCommandId(),
      });
      return <article key={cart.cartId} className="r3-cart" data-cart-status={cart.status} data-cart-id={cart.cartId}>
        <h4>{cart.status === 'confirmed' ? '待去悦合集下单' : cartState[cart.status]} · {currency(cart.quotedPriceCents)}</h4>
        {cart.status === 'confirmed' && cart.confirmedDataVersion !== ledger.ledgerVersion &&
          <p className="r3-warning">货盘或经营约束已更新。原草稿数量保留，请核对后继续。</p>}
        {cart.blockers.map(reason => <p key={reason} className="r3-warning">{reason}</p>)}
        {cart.lines.map(line => {
          const product = products.find(row => row.skuId === line.skuId)!;
          const sourceParts = (Object.entries(line.sourcePacks ?? {}) as [PurchaseSource, number][]).filter(([, packs]) => packs > 0);
          const edit = (packs: number, allowPause?: boolean) => execute?.({ type: 'edit-cart', storeId: ledger.store.storeId,
            cartId: cart.cartId, version: cart.version, skuId: product.skuId, packs, allowPause,
            commandId: newCommandId() });
          return <div key={line.skuId} className="r3-record" data-cart-sku={line.skuId} data-source-daily={line.sourcePacks?.daily}
            data-source-holiday={line.sourcePacks?.holiday} data-source-trial={line.sourcePacks?.trial}>
            <strong>{product.name} · {line.orderPacks} 箱 · {currency(line.amountCents)}</strong>
            {sourceParts.length > 0 && <p>{sourceParts.map(([source, packs]) => `${source === 'holiday' && holidayName ? holidayName + '追加' : purchaseSourceNames[source]} ${packs} 箱`).join(' + ')}
              {sourceParts.length > 1 && ` = ${line.orderPacks} 箱`}</p>}
            {line.recommendedPacks > line.orderPacks && <p className="r3-warning">还有 {line.recommendedPacks - line.orderPacks} 箱需求未安排</p>}
            {line.planId && <p data-plan-id={line.planId}>彩华商业推广{showInternal && ` · ${line.planId} · v${line.planRevision}`}</p>}
            {execute && !line.sourcePacks && cart.status === 'editing' && <Quantity item={{ name: product.name, unit: '箱' }} qty={line.orderPacks} minimum={0} maximum={9999} update={packs => {
              if (packs !== line.orderPacks) edit(packs);
            }} />}
            {execute && !line.sourcePacks && cart.status === 'editing' && line.orderPacks > 0 && <button type="button" className="button subtle small" onClick={() => edit(0)}>移出商品</button>}
            {execute && cart.status === 'editing' && ledger.purchasePauses.some(pause => pause.skuId === line.skuId) &&
              <label className="r2-check"><input type="checkbox" checked={cart.pauseExceptions.includes(line.skuId)} onChange={event => edit(line.orderPacks, event.target.checked)} />本次采购确认暂停例外</label>}
            {!activeOnly && (execute || showInternal) && <Quote line={line} product={product} />}
          </div>;
        })}
        {execute && <div className="r2-tabs">
          {cart.status === 'editing' && onCheckout && <button className="button primary small" disabled={budgetBlocked || !!cart.blockers.length || !cart.quotedPriceCents}
            onClick={() => { if (submit('confirm-cart')) onCheckout(cart.cartId); else onFailure?.(); }}>确认采购，去悦合集下单</button>}
          {cart.status === 'confirmed' && onCheckout && <button className="button primary small" disabled={budgetBlocked} onClick={() => onCheckout(cart.cartId)}>去悦合集下单</button>}
          {cartNeedsAction(cart) && requestConfirmation && <button className="button subtle small" onClick={() => requestConfirmation({
            title: '取消经营清单', detail: '取消后会释放这份清单的待下单预留。可以回到各子清单重新整理。',
            confirmLabel: '确认取消', cancelLabel: '保留清单', onConfirm: () => {
              const cancelled = submit('cancel-cart');
              if (!cancelled) onFailure?.();
              return cancelled;
            },
          })}>取消这份清单</button>}
        </div>}
        {cartNeedsAction(cart) && <p>这份清单将在悦合集提交后计入在途。</p>}
        {cart.status === 'handed-off' && ledger.orders.filter(row => row.cartId === cart.cartId).map(order =>
          <p key={order.orderId} data-order-id={order.orderId}>{showInternal ? `订单 ${order.orderId}` : '已下单'} · 计划 {formatSimulationTime(order.expectedAt)} 到货</p>)}
      </article>;
    })}
    {showInternal && ledger.tasks.length > 0 && <details className="r3-history"><summary>已确认经营任务</summary>
      {ledger.tasks.map(task => <div key={task.taskId} className="r3-record" data-task-type={task.type}>
        <strong>{task.type === 'pause-review' ? '暂停进货复核' : task.type === 'purchase' ? '采购确认' : task.type === 'shelf-transfer' ? '从后仓补架' : '现场核对'}</strong>
        <p>{task.status === 'pending' ? '待执行' : task.status === 'waiting' ? '等待履约' : task.status === 'cancelled' ? '已取消' : '已记录'} · {formatSimulationTime(task.dueAt)}</p>
      </div>)}
    </details>}
  </section>;
}

function PurchaseFeedback({ ledger, products, now, execute }: { ledger: StoreLedger; products: Product[]; now: number; execute: ExecuteCommand }) {
  const active = ledger.assortment.filter(row => row.status === 'active' || row.status === 'trial');
  const [skuId, setSkuId] = useState<SkuId>(active[0]?.skuId ?? products[0].skuId);
  const [packs, setPacks] = useState('1');
  const [arrived, setArrived] = useState(false);
  const [offset, setOffset] = useState('1');
  const [estimate, setEstimate] = useState('');
  const [noIncoming, setNoIncoming] = useState(false);
  const retailUnit = products.find(product => product.skuId === skuId)?.retailUnit;
  const apply = (body: Command) => execute(body);
  return <>
    <StoreDisclosure className="r3-history" title="其他渠道进货登记（非悦合集下单）">
      <div className="r3-options">
        <label htmlFor="external-sku">商品</label><select id="external-sku" value={skuId} onChange={event => {
          const product = products.find(row => row.skuId === event.target.value);
          if (product) setSkuId(product.skuId);
        }}>{products.map(product => <option key={product.skuId} value={product.skuId}>{product.name}</option>)}</select>
        <label htmlFor="external-packs">采购箱数（箱）</label><input id="external-packs" inputMode="numeric" placeholder="例如 3" value={packs}
          onChange={event => { if (/^\d{0,4}$/.test(event.target.value)) setPacks(event.target.value); }} />
        <label className="r2-check"><input type="checkbox" checked={arrived} onChange={event => setArrived(event.target.checked)} />已到货</label>
        {!arrived && <><label htmlFor="external-arrival">预计几天后到货（天）</label><input id="external-arrival" inputMode="numeric" placeholder="当天到货填 0" value={offset}
          onChange={event => { if (/^\d{0,3}$/.test(event.target.value)) setOffset(event.target.value); }} /></>}
        <button className="button secondary small" disabled={!Number(packs) || (!arrived && offset === '')} onClick={() => execute({
          type: 'report-external-purchase', storeId: ledger.store.storeId, skuId, packs: Number(packs), arrived,
          expectedAt: arrived ? now : now + Number(offset) * dayMs, commandId: newCommandId(),
        })}>保存报备</button>
      </div>
      {ledger.externalPurchases.map(report => <div key={report.reportId} className="r3-record">
        <p>{products.find(row => row.skuId === report.skuId)?.name} · {report.packs} 箱 · {report.arrived ? '已到货' : '在途'} · {report.status === 'pending' ? '待确认' : '已确认'}</p>
        {report.status === 'pending' && <button className="button primary small" onClick={() => execute({
          type: 'confirm-external-purchase', storeId: ledger.store.storeId, reportId: report.reportId,
          commandId: newCommandId(),
        })}>确认报备</button>}
      </div>)}
    </StoreDisclosure>
    {active.length > 0 && !ledger.store.dataSources.includes('POS') && <StoreDisclosure className="r3-history" title="补充估计销量">
      <div className="r3-options">
        <label htmlFor="estimate-sku">在售商品</label><select id="estimate-sku" value={skuId} onChange={event => {
          const product = active.find(row => row.skuId === event.target.value);
          if (product) setSkuId(product.skuId);
        }}>{active.map(row => <option key={row.skuId} value={row.skuId}>{products.find(product => product.skuId === row.skuId)?.name}</option>)}</select>
        <label htmlFor="estimate-units">估计日销量{retailUnit && `（${retailUnit}/天）`}</label><input id="estimate-units" inputMode="numeric" placeholder="例如 10，没卖出填 0" value={estimate}
          onChange={event => { if (/^\d{0,5}$/.test(event.target.value)) setEstimate(event.target.value); }} />
        <label className="r2-check"><input type="checkbox" checked={noIncoming} onChange={event => setNoIncoming(event.target.checked)} />确认当前无在途</label>
        <button className="button secondary small" disabled={estimate === ''} onClick={() => execute({
          type: 'set-sales-estimate', storeId: ledger.store.storeId, skuId, dailyUnits: Number(estimate), noIncoming,
          commandId: newCommandId(),
        })}>保存销量估计</button>
      </div>
    </StoreDisclosure>}
  </>;
}
