import { useState } from 'react';
import type { Command } from '../domain/events';
import { CalendarDays, CloudRain, CloudSun, Sun } from 'lucide-react';
import { dayMs, resolveUpcomingHoliday, simulationDay } from '../domain/dates';
import { coordinatePurchase } from '../domain/purchasePlanning';
import type { BusinessState } from '../domain/businessState';
import type { Product, PurchaseCalculation, PurchaseCart, Recommendation, RecommendationKind, SalesRecord, SkuId, StoreLedger, Weather } from '../domain/types';
import { Quantity } from '../Quantity';
import { formatSimulationTime } from '../selectors/storeFacts';
import { HubEvidence } from './HubEvidence';
import type { ExecuteCommand } from './InventoryWorkbench';
import { StoreDisclosure } from './StoreDisclosure';
import { storeRecommendationCopy } from './StoreToday';
import './decision-board.css';

const newCommandId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
const currency = (cents: number) => '¥' + (cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const labels = { replenish: '日常进货', pause: '暂停进货', clear: '促销活动', introduce: '新品试卖', holiday: '国庆备货', cart: '进货清单' };
export type DecisionSection = keyof typeof labels;
export const decisionGroups: Record<Exclude<DecisionSection, 'cart'>, RecommendationKind[]> = {
  replenish: ['verify', 'shelf', 'replenish', 'estimate'], pause: ['pause'], clear: ['quarantine', 'expiry'], introduce: ['trial'], holiday: ['holiday'],
};
const priority: Record<Recommendation['priority'], string> = { urgent: '紧急', today: '今日', plan: '计划', opportunity: '机会' };
const confidence: Record<Recommendation['confidence'], string> = { verified: '有事实依据', estimated: '估算参考', pending: '待核验' };
const weatherLabels: Record<Weather, string> = { normal: '常态', hot: '炎热', rain: '降雨' };
const cartState = { editing: '草稿编辑中', review: '待重新核对', confirmed: '已确认草稿', 'handed-off': '已提交模拟订单', cancelled: '已取消', expired: '已过期' };
const recState = { pending: '待确认', accepted: '已采纳', 'task-created': '已转任务', declined: '已拒绝', deferred: '已暂缓', expired: '已失效', superseded: '已被新版替代' };
export const cartNeedsAction = (cart: PurchaseCart) => ['editing', 'review', 'confirmed'].includes(cart.status);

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

function RecommendationCard({ rec, product, execute, checkoutIds, onVerify, sales }: {
  rec: Recommendation; product: Product; execute?: ExecuteCommand; checkoutIds: Set<string>; onVerify?: (skuId: SkuId) => void;
  sales: Map<string, SalesRecord>;
}) {
  const [reason, setReason] = useState('');
  const [choosing, setChoosing] = useState(false);
  const { purchase } = rec;
  const decide = (choice: 'accept' | 'decline' | 'defer') => execute?.({
    type: 'decide-recommendation', storeId: rec.storeId, recommendationId: rec.recommendationId, revision: rec.revision, choice, reason,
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
          {purchase ? purchase.recommendedPacks > 0 && rec.type !== 'estimate' && rec.confidence !== 'pending' &&
            <button className="button primary small" disabled={checkoutIds.has(rec.recommendationId)} onClick={() => execute({
              type: 'add-to-cart', storeId: rec.storeId, recommendationId: rec.recommendationId, revision: rec.revision,
              commandId: newCommandId(),
            })}>{checkoutIds.has(rec.recommendationId) ? '已加入进货清单' : rec.type === 'holiday' ? '加入备货清单' : rec.type === 'trial' ? '加入试卖清单' : '加入进货清单'}</button> :
            rec.type !== 'verify' && <button className="button primary small" onClick={() => decide('accept')}>{rec.type === 'pause' ? '确认暂停 14 天' : '采纳建议'}</button>}
          <button className="button subtle small" onClick={() => setChoosing(!choosing)}>暂缓或拒绝</button>
        </div>
        {choosing && <>
          <label className="r2-field">原因（选填）<input placeholder="例如：店内还有存货" value={reason} onChange={event => setReason(event.target.value)} /></label>
          <div className="r2-tabs"><button className="button secondary small" onClick={() => decide('defer')}>暂缓一天</button>
            <button className="button secondary small" onClick={() => decide('decline')}>拒绝建议</button></div>
        </>}
      </>}
    </div>
  </>;
  return execute ? <StoreDisclosure className="fact-row r3-card stock-item" data-recommendation-id={rec.recommendationId} data-sku={rec.skuId} data-type={rec.type} title={title}>{content}</StoreDisclosure> :
    <details className="fact-row r3-card" data-recommendation-id={rec.recommendationId} data-sku={rec.skuId} data-type={rec.type}><summary>{title}</summary>{content}</details>;
}

export default function DecisionBoard({ ledger, products, now, execute, onVerify, initialSection = 'replenish', onCheckout, onBag, seasonalForecasts }: {
  ledger: StoreLedger; products: Product[]; now: number;
  execute?: ExecuteCommand; onVerify?: (skuId: SkuId) => void; initialSection?: DecisionSection;
  onCheckout?: (cartId: string) => void; onBag?: () => void; seasonalForecasts: BusinessState['seasonalForecasts'];
}) {
  const [section, setSection] = useState<DecisionSection>(initialSection);
  const owner = execute !== undefined;
  const sales = new Map(ledger.sales.map(sale => [sale.eventId, sale]));
  const currentCart = ledger.carts.find(row => row.status === 'editing' || row.status === 'review');
  const cartRecommendationIds = new Set(currentCart?.linkedRecommendationIds);
  const orderRank = { urgent: 0, today: 1, plan: 2, opportunity: 3 };
  const recommendations = (section === 'cart' ? [] : ledger.recommendations.filter(row => row.status === 'pending' && !row.payload.planId && decisionGroups[section].includes(row.type)))
    .sort((a, b) => orderRank[a.priority] - orderRank[b.priority]);
  const shopping = section === 'replenish' && execute ? recommendations.filter(rec => rec.type === 'replenish' && rec.confidence !== 'pending' &&
    (rec.purchase?.recommendedPacks ?? 0) > 0) : [];
  return <section aria-label="经营动作">
    {!owner && <><div className="fact-overview"><h2>决策与采购</h2></div>
    <div className="r2-tabs">
      {(Object.entries(labels) as [keyof typeof labels, string][]).map(([value, title]) =>
        <button type="button" key={value} className="button secondary small" aria-pressed={value === section} onClick={() => setSection(value)}>{title}</button>)}
    </div></>}
    {(section !== 'holiday' || !owner) && <div className="fact-overview"><h3>{labels[section]}</h3></div>}
    {section === 'holiday' && execute && <HolidayPlan ledger={ledger} products={products} recommendations={recommendations} now={now}
      seasonalForecasts={seasonalForecasts} execute={execute} cartRecommendationIds={cartRecommendationIds} onBag={onBag} />}
    {section !== 'cart' && (section !== 'holiday' || !owner) && !recommendations.length && <p className="fact-empty">当前没有待确认建议。</p>}
    {execute && shopping.map(rec => <DailyStockCard key={rec.skuId} rec={rec} product={products.find(product => product.skuId === rec.skuId)!}
      cart={currentCart} execute={execute} />)}
    {(section === 'holiday' && owner ? [] : recommendations.filter(rec => !shopping.includes(rec))).map(rec => <RecommendationCard rec={rec} product={products.find(product => product.skuId === rec.skuId)!}
      key={rec.recommendationId} checkoutIds={cartRecommendationIds} execute={execute} onVerify={onVerify} sales={sales} />)}
    {shopping.length > 0 && currentCart && <div className="daily-checkout"><strong>本次进货 {currency(currentCart.quotedPriceCents)}</strong>
      <button type="button" className="button primary small" onClick={onBag}>核对进货清单</button></div>}
    {section === 'replenish' && owner && <PurchaseFeedback ledger={ledger} products={products} now={now} execute={execute} />}
    {section === 'cart' && <CartPanel ledger={ledger} products={products} execute={execute} onCheckout={onCheckout} />}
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

function DailyStockCard({ rec, product, cart, execute }: { rec: Recommendation; product: Product; cart?: PurchaseCart; execute: ExecuteCommand }) {
  const quote = rec.purchase!;
  const line = cart?.linkedRecommendationIds.includes(rec.recommendationId) ? cart.lines.find(row => row.skuId === rec.skuId) : undefined;
  const selected = Boolean(line && line.orderPacks > 0);
  const edit = (packs: number) => {
    if (!cart || cart.status !== 'editing' || packs === line?.orderPacks) return;
    execute({ type: 'edit-cart', storeId: rec.storeId, cartId: cart.cartId, version: cart.version, skuId: rec.skuId, packs, commandId: newCommandId() });
  };
  const toggle = () => {
    if (line) edit(selected ? 0 : quote.recommendedPacks);
    else execute({ type: 'add-to-cart', storeId: rec.storeId, recommendationId: rec.recommendationId,
      revision: rec.revision, commandId: newCommandId() });
  };
  return <article className="r3-cart daily-stock-card" data-recommendation-id={rec.recommendationId} data-sku={rec.skuId} data-type={rec.type}>
    <label className="r2-check"><input type="checkbox" aria-label={`选购${product.name}`} checked={selected} disabled={Boolean(line && cart?.status !== 'editing')} onChange={toggle} />
      <strong>{product.name}</strong></label>
    <div className="daily-stock-tags"><span className="store-tag">{product.packSize} {product.retailUnit}/箱</span><span className="store-tag">{product.minOrderPacks ?? 1} 箱起订</span></div>
    <dl className="daily-stock-stats"><div><dt>店里还有</dt><dd>{quote.saleableUnits} {product.retailUnit}</dd></div>
      <div><dt>日均销量</dt><dd>{rec.payload.dailyUnits} {product.retailUnit}</dd></div>
      <div><dt>建议进货</dt><dd>{quote.recommendedPacks} 箱</dd></div></dl>
    <div className="daily-stock-actions">
      {line && cart?.status === 'editing' ? <Quantity item={{ name: product.name, unit: '箱' }} qty={line.orderPacks} minimum={0} maximum={9999} update={edit} /> :
        <button type="button" className="button secondary small" onClick={toggle} disabled={Boolean(line)}>加入进货清单</button>}
      <strong>{currency(line?.amountCents ?? quote.amountCents)}</strong>
    </div>
    {(line?.blockers ?? quote.blockers).map(reason => <p className="r3-warning" key={reason}>{reason}</p>)}
  </article>;
}

const weatherIcons = { normal: CloudSun, hot: Sun, rain: CloudRain };
const shortDate = (date: string) => `${Number(date.slice(5, 7))}月${Number(date.slice(8))}日`;

function HolidayPlan({ ledger, products, recommendations, now, seasonalForecasts, execute, cartRecommendationIds, onBag }: {
  ledger: StoreLedger; products: Product[]; recommendations: Recommendation[]; now: number;
  seasonalForecasts: BusinessState['seasonalForecasts']; execute: ExecuteCommand; cartRecommendationIds: Set<string>; onBag?: () => void;
}) {
  const { storeId } = ledger.store;
  const holiday = resolveUpcomingHoliday(now);
  const first = holiday?.start;
  const last = holiday?.end;
  const forecastAvailable = !!holiday && seasonalForecasts.some(forecast =>
    forecast.storeId === storeId && forecast.days[0]?.date === first && forecast.days.at(-1)?.date === last);
  const title = `${holiday?.name ?? '节日'}备货`;
  const today = simulationDay(now);
  const daysUntil = first ? (Date.parse(first) - Date.parse(today)) / dayMs : 0;
  const budgetCents = ledger.store.constraints.purchaseBudgetCents;
  const [budget, setBudget] = useState(budgetCents === null ? '' : (budgetCents / 100).toString());
  const saveSettings = (weather: Weather, purchaseBudgetCents: number | null) => {
    if (weather !== ledger.weather || purchaseBudgetCents !== budgetCents) {
      execute({ type: 'set-forecast-settings', storeId, weather, purchaseBudgetCents, commandId: newCommandId() });
    }
  };
  const saveBudget = () => {
    if (budget !== '.') saveSettings(ledger.weather, budget === '' ? null : Math.round(Number(budget) * 100));
  };
  return <section className="holiday-plan" aria-label={title}>
    <header className="holiday-banner"><CalendarDays size={21} aria-hidden="true" /><div>
      <h3>{title}</h3>
      {first && last && <p>{shortDate(first)}—{shortDate(last)} · {daysUntil > 0 ? `距节日还有 ${daysUntil} 天` : today <= last ? '假期进行中' : '假期已结束'}</p>}
    </div></header>
    {forecastAvailable && <div className="capsules holiday-weather" role="group" aria-label="节日模拟天气">
      {(Object.entries(weatherLabels) as [Weather, string][]).map(([weather, title]) => {
        const Icon = weatherIcons[weather];
        return <button type="button" aria-pressed={weather === ledger.weather} key={weather} onClick={() => saveSettings(weather, budgetCents)}>
          <Icon size={16} aria-hidden="true" />{title}</button>;
      })}
    </div>}
    {!forecastAvailable ? <p className="fact-empty">{holiday ? '暂缺本节日预测数据。' : '近期没有临近的节日。'}</p> :
      !recommendations.length && <p className="fact-empty">本店当前没有备货建议。</p>}
    {forecastAvailable && recommendations.map(rec => {
      const line = rec.purchase!;
      const product = products.find(row => row.skuId === rec.skuId)!;
      const dailyOrders = ledger.orders.filter(order => order.channel === 'platform' && order.status !== 'cancelled' &&
        ledger.carts.some(cart => cart.cartId === order.cartId && cart.lines.some(row => row.skuId === rec.skuId &&
          row.demand.some(day => day.kind === 'daily' && line.demand.some(current => current.date === day.date)) && row.demand.every(day => day.kind === 'daily'))));
      const dailyLines = dailyOrders.flatMap(order => order.lines.filter(row => row.skuId === rec.skuId));
      const dailyPacks = dailyLines.reduce((sum, row) => sum + (row.units - row.cancelledUnits) / row.packSize, 0);
      const dailyAmount = dailyLines.reduce((sum, row) => sum + Math.round((row.units - row.cancelledUnits) / row.packSize * row.packPriceCents), 0);
      const total = coordinatePurchase({ ...ledger, orders: ledger.orders.filter(order => !dailyOrders.includes(order)) }, product, line.demand, now, { useReservations: false });
      const maxUnits = Math.max(1, ...line.demand.map(day => day.units));
      const available = line.budgetCents;
      const overBudget = available !== null && line.amountCents > available;
      const affordable = available === null ? null : Math.floor(available / line.packPriceCents);
      const added = cartRecommendationIds.has(rec.recommendationId);
      return <article className="holiday-product" key={rec.skuId} data-recommendation-id={rec.recommendationId} data-sku={rec.skuId} data-type={rec.type}>
        <figure className="holiday-card holiday-chart">
          <figcaption><h4>{product.name}预计销量</h4><span>单位：{product.retailUnit}</span></figcaption>
          <div className="holiday-bars">
            {line.demand.map(day => {
              const Icon = weatherIcons[day.kind === 'holiday' ? ledger.weather : 'normal'];
              return <div className="holiday-day" key={day.date} data-kind={day.kind} data-forecast-date={day.date} data-forecast-units={day.units}>
                <div className="holiday-bar-slot"><div className="holiday-bar" style={{ height: `${day.units / maxUnits * 100}%` }}><strong>{day.units}</strong></div></div>
                <time dateTime={day.date}>{Number(day.date.slice(5, 7))}/{Number(day.date.slice(8))}</time>
                <Icon size={13} aria-label={weatherLabels[day.kind === 'holiday' ? ledger.weather : 'normal']} />
              </div>;
            })}
          </div>
          <div className="holiday-legend"><span>节前</span><span>{holiday.name}假期</span></div>
        </figure>
        <dl className="holiday-card holiday-comparison">
          <div data-holiday-total><dt>全周期需要</dt><dd>{total.recommendedPacks} 箱<small>{currency(total.amountCents)}</small></dd></div>
          <div data-holiday-daily><dt>日常已下单</dt><dd>{Number(dailyPacks.toFixed(2))} 箱<small>{currency(dailyAmount)}</small></dd></div>
          <div data-holiday-additional><dt>本次节日还需追加</dt><dd>{line.recommendedPacks} 箱<small>{currency(line.amountCents)}</small></dd></div>
        </dl>
        <div className="holiday-card holiday-budget" data-over-budget={overBudget}>
          <form onSubmit={event => { event.preventDefault(); saveBudget(); }}>
            <label>本轮采购预算（元）<input inputMode="decimal" placeholder="例如 800" value={budget} onBlur={saveBudget} onChange={event => {
              if (/^\d{0,6}(\.\d{0,2})?$/.test(event.target.value)) setBudget(event.target.value);
            }} /></label>
          </form>
          {available !== null && <><progress aria-label="本次节日进货占可用预算" value={Math.min(line.amountCents, available)} max={available || 1} />
            <p>本次需 {currency(line.amountCents)} / 剩余可用 {currency(available)}</p></>}
          {line.blockers.map(reason => <p className="r3-warning" key={reason}>{reason}</p>)}
          {overBudget && <p>当前预算最多可买 {affordable} 箱。</p>}
          {line.recommendedPacks > 0 ? <button type="button" className="button primary" disabled={!!line.blockers.length && !added} onClick={() => {
            if (added || execute({ type: 'add-to-cart', storeId, recommendationId: rec.recommendationId, revision: rec.revision, commandId: newCommandId() })) onBag?.();
          }}>{added ? '查看备货清单' : '加入备货清单，去悦合集下单'}</button> : <p>现有库存和到货安排已覆盖当前需求。</p>}
          <ForecastTimeline line={line} />
        </div>
      </article>;
    })}
  </section>;
}

export function CartPanel({ ledger, products, execute, onCheckout, activeOnly = false, onFailure }: {
  ledger: StoreLedger; products: Product[]; execute?: ExecuteCommand; onCheckout?: (cartId: string) => void; activeOnly?: boolean; onFailure?: () => void;
}) {
  const carts = activeOnly ? ledger.carts.filter(cartNeedsAction) : ledger.carts;
  return <section aria-label="采购清单">
    {!carts.length && <p className="fact-empty">暂无待下单的商品。从经营建议加入商品后可核对数量和金额。</p>}
    {[...carts].reverse().map(cart => {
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
          const edit = (packs: number, allowPause?: boolean) => execute?.({ type: 'edit-cart', storeId: ledger.store.storeId,
            cartId: cart.cartId, version: cart.version, skuId: product.skuId, packs, allowPause,
            commandId: newCommandId() });
          return <div key={line.skuId} className="r3-record" data-cart-sku={line.skuId}>
            <strong>{product.name} · {line.orderPacks} 箱</strong><p>建议 {line.recommendedPacks} 箱 · {currency(line.amountCents)}</p>
            {line.planId && <p data-plan-id={line.planId}>彩华商业推广{!execute && ` · ${line.planId} · v${line.planRevision}`}</p>}
            {execute && cart.status === 'editing' && <Quantity item={{ name: product.name, unit: '箱' }} qty={line.orderPacks} minimum={0} maximum={9999} update={packs => {
              if (packs !== line.orderPacks) edit(packs);
            }} />}
            {execute && cart.status === 'editing' && line.orderPacks > 0 && <button type="button" className="button subtle small" onClick={() => edit(0)}>移出商品</button>}
            {execute && cart.status === 'editing' && ledger.purchasePauses.some(pause => pause.skuId === line.skuId) &&
              <label className="r2-check"><input type="checkbox" checked={cart.pauseExceptions.includes(line.skuId)} onChange={event => edit(line.orderPacks, event.target.checked)} />本次采购确认暂停例外</label>}
            <Quote line={line} product={product} />
          </div>;
        })}
        {execute && <div className="r2-tabs">
          {cart.status === 'editing' && onCheckout && <button className="button primary small" disabled={!!cart.blockers.length || !cart.quotedPriceCents}
            onClick={() => { if (submit('confirm-cart')) onCheckout(cart.cartId); else onFailure?.(); }}>确认清单，去悦合集下单</button>}
          {cart.status === 'confirmed' && onCheckout && <button className="button primary small" onClick={() => onCheckout(cart.cartId)}>去悦合集下单</button>}
          {cartNeedsAction(cart) && <button className="button subtle small" onClick={() => { if (!submit('cancel-cart')) onFailure?.(); }}>取消这份清单</button>}
        </div>}
        {cartNeedsAction(cart) && <p>这份清单将在悦合集提交后计入在途。</p>}
        {cart.status === 'handed-off' && ledger.orders.filter(row => row.cartId === cart.cartId).map(order =>
          <p key={order.orderId} data-order-id={order.orderId}>{execute ? '已下单' : `订单 ${order.orderId}`} · 计划 {formatSimulationTime(order.expectedAt)} 到货</p>)}
      </article>;
    })}
    {!execute && ledger.tasks.length > 0 && <details className="r3-history"><summary>已确认经营任务</summary>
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
