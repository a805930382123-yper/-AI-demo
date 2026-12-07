import { useState } from 'react';
import type { Command } from '../domain/events';
import { dayMs } from '../domain/dates';
import type { Product, PurchaseCalculation, PurchaseCart, Recommendation, RecommendationKind, SkuId, StoreLedger, Weather } from '../domain/types';
import { Quantity } from '../Quantity';
import { formatSimulationTime } from '../selectors/storeFacts';
import type { ExecuteCommand } from './InventoryWorkbench';
import { StoreDisclosure } from './StoreDisclosure';
import { storeRecommendationCopy } from './StoreToday';
import './decision-board.css';

const newCommandId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
const currency = (cents: number) => '¥' + (cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
const labels = { replenish: '日常进货', pause: '暂停进货', clear: '促销活动', introduce: '新品试卖', holiday: '节日与天气', cart: '进货清单' };
export type DecisionSection = keyof typeof labels;
const groups: Record<Exclude<keyof typeof labels, 'cart'>, RecommendationKind[]> = {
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
    {timeline && <details className="r3-forecast"><summary>查看逐日测算</summary>
      <table><thead><tr><th>日期</th><th>来源</th><th>需求</th><th>已订</th><th>预留</th><th>日终</th></tr></thead>
        <tbody>{line.forecast.map(row => <tr key={row.date}><td>{row.date.slice(5)}</td>
          <td>{line.demand.find(day => day.date === row.date)?.kind === 'holiday' ? '节日' : line.trial ? '试卖' : row.demand ? '日常' : '—'}</td>
          <td>{row.demand}</td><td>{row.received}</td><td>{row.reserved}</td><td>{row.projected}</td></tr>)}</tbody>
      </table>
    </details>}
  </>;
}

function RecommendationCard({ rec, product, execute, checkoutIds, onVerify }: {
  rec: Recommendation; product: Product; execute?: ExecuteCommand; checkoutIds: Set<string>; onVerify?: (skuId: SkuId) => void;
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
        {rec.payload.expansion === 'P2' && <small>{execute ? '清货参考' : 'P2 扩展'}</small>}</div>
    </>;
  const content = <>
    <div className="r3-card-body">
      {execute ? <p>{storeRecommendationCopy(rec, product)}</p> : rec.rationale.map(text => <p key={text}>{text}</p>)}
      {purchase && <Quote line={purchase} product={product} timeline />}
      {!execute && <details className="r3-forecast"><summary>建议依据与版本</summary>
        <p>编号 {rec.recommendationId}</p>
        <p>规则 {rec.ruleVersion} · 建议版本 {rec.revision} · 档案版本 {rec.dataVersion}</p>
        {rec.linkedIssueIds.length > 0 && <p>关联问题 {rec.linkedIssueIds.join('、')}</p>}
        {rec.memoryRefs.length > 0 && <p>记忆引用 {rec.memoryRefs.join('、')}</p>}
        <p>证据 {rec.evidenceRefs.join('、') || '暂无'}</p>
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
          <label className="r2-field">原因（选填）<input value={reason} onChange={event => setReason(event.target.value)} /></label>
          <div className="r2-tabs"><button className="button secondary small" onClick={() => decide('defer')}>暂缓一天</button>
            <button className="button secondary small" onClick={() => decide('decline')}>拒绝建议</button></div>
        </>}
      </>}
    </div>
  </>;
  return execute ? <StoreDisclosure className="fact-row r3-card stock-item" data-recommendation-id={rec.recommendationId} data-sku={rec.skuId} data-type={rec.type} title={title}>{content}</StoreDisclosure> :
    <details className="fact-row r3-card" data-recommendation-id={rec.recommendationId} data-sku={rec.skuId} data-type={rec.type}><summary>{title}</summary>{content}</details>;
}

export default function DecisionBoard({ ledger, products, now, execute, onVerify, initialSection = 'replenish', onCheckout, onBag }: {
  ledger: StoreLedger; products: Product[]; now: number;
  execute?: ExecuteCommand; onVerify?: (skuId: SkuId) => void; initialSection?: DecisionSection;
  onCheckout?: (cartId: string) => void; onBag?: () => void;
}) {
  const [section, setSection] = useState<DecisionSection>(initialSection);
  const owner = execute !== undefined;
  const currentCart = ledger.carts.find(row => row.status === 'editing' || row.status === 'review');
  const cartRecommendationIds = new Set(currentCart?.linkedRecommendationIds);
  const orderRank = { urgent: 0, today: 1, plan: 2, opportunity: 3 };
  const recommendations = (section === 'cart' ? [] : ledger.recommendations.filter(row => row.status === 'pending' && !row.payload.planId && groups[section].includes(row.type)))
    .sort((a, b) => orderRank[a.priority] - orderRank[b.priority]);
  const shopping = section === 'replenish' && execute ? recommendations.filter(rec => rec.type === 'replenish' && rec.confidence !== 'pending' &&
    (rec.purchase?.recommendedPacks ?? 0) > 0) : [];
  return <section aria-label="经营动作">
    <div className="fact-overview"><h2>{owner ? '经营动作' : '决策与采购'}</h2></div>
    <div className="r2-tabs">
      {(Object.entries(labels) as [keyof typeof labels, string][]).map(([value, title]) =>
        <button type="button" key={value} className="button secondary small" aria-pressed={value === section} onClick={() => setSection(value)}>{title}</button>)}
    </div>
    <div className="fact-overview"><h3>{labels[section]}</h3></div>
    {section === 'holiday' && <ForecastSettings key={ledger.weather + ':' + ledger.store.constraints.purchaseBudgetCents} ledger={ledger} execute={execute} />}
    {section !== 'cart' && !recommendations.length && <p className="fact-empty">当前没有待确认建议。</p>}
    {execute && shopping.map(rec => <DailyStockCard key={rec.skuId} rec={rec} product={products.find(product => product.skuId === rec.skuId)!}
      cart={currentCart} execute={execute} />)}
    {recommendations.filter(rec => !shopping.includes(rec)).map(rec => <RecommendationCard rec={rec} product={products.find(product => product.skuId === rec.skuId)!}
      key={rec.recommendationId} checkoutIds={cartRecommendationIds} execute={execute} onVerify={onVerify} />)}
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

function ForecastSettings({ ledger, execute }: { ledger: StoreLedger; execute?: ExecuteCommand }) {
  const [weather, setWeather] = useState(ledger.weather);
  const budgetCents = ledger.store.constraints.purchaseBudgetCents;
  const [budget, setBudget] = useState(budgetCents === null ? '' : (budgetCents / 100).toString());
  const storeId = ledger.store.storeId;
  return execute ? <div className="r3-options">
    <label htmlFor="forecast-weather">模拟天气</label><select id="forecast-weather" value={weather} onChange={event => {
      const selected = Object.keys(weatherLabels).find(key => key === event.target.value) as Weather | undefined;
      if (selected) setWeather(selected);
    }}>{(Object.entries(weatherLabels) as [Weather, string][]).map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select>
    <label htmlFor="purchase-budget">采购周期预算（元）</label><input id="purchase-budget" inputMode="decimal" value={budget}
      onChange={event => { if (/^\d{0,6}(\.\d{0,2})?$/.test(event.target.value)) setBudget(event.target.value); }} />
    <button className="button primary small" onClick={() => execute({
      type: 'set-forecast-settings', storeId, weather, purchaseBudgetCents: budget === '' ? null : Math.round(Number(budget) * 100),
      commandId: newCommandId(),
    })}>更新天气与预算</button>
  </div> : <p className="fact-empty">模拟天气 {weatherLabels[ledger.weather]} · 采购周期预算 {budgetCents === null ? '待确认' : currency(budgetCents)}</p>;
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
  const apply = (body: Command) => execute(body);
  return <>
    <StoreDisclosure className="r3-history" title="其他渠道进货登记（非悦合集下单）">
      <div className="r3-options">
        <label htmlFor="external-sku">商品</label><select id="external-sku" value={skuId} onChange={event => {
          const product = products.find(row => row.skuId === event.target.value);
          if (product) setSkuId(product.skuId);
        }}>{products.map(product => <option key={product.skuId} value={product.skuId}>{product.name}</option>)}</select>
        <label htmlFor="external-packs">采购箱数</label><input id="external-packs" inputMode="numeric" value={packs}
          onChange={event => { if (/^\d{0,4}$/.test(event.target.value)) setPacks(event.target.value); }} />
        <label className="r2-check"><input type="checkbox" checked={arrived} onChange={event => setArrived(event.target.checked)} />已到货</label>
        {!arrived && <><label htmlFor="external-arrival">预计几天后到货</label><input id="external-arrival" inputMode="numeric" value={offset}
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
        <label htmlFor="estimate-units">估计日销量</label><input id="estimate-units" inputMode="numeric" value={estimate}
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
