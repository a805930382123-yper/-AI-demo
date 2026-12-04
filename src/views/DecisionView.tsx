import { useState } from 'react';
import { ArrowLeft, Calculator, CalendarDays, ClipboardList, PackageOpen, ShoppingBasket, TrendingUp, Truck } from 'lucide-react';
import type { BusinessState, Product, PurchaseCart, Recommendation } from '../domain/types';
import { ProductSpecifications } from '../ProductSpecifications';
import { Quantity } from '../Quantity';
import { EvaluationView } from './EvaluationView';
import { FulfillmentView } from './FulfillmentView';
import type { Run } from './InventoryView';
import type { StoreFacts } from './LedgerView';
import { EstimateInput, ExternalPurchaseView } from './PurchaseInputs';
import { StorePlans } from './StorePlans';
import { TasksView } from './TasksView';
import { Alert, Badge, Empty, RowButton, formatCents, formatDate, formatQuantity, newCommandId } from './shared';

export type DecisionTab = 'recommendations' | 'carts' | 'external' | 'tasks' | 'orders' | 'review' | 'plans';
export type DecisionTarget = { type?: Recommendation['type']; recommendationId?: string; tab?: DecisionTab; taskId?: string; orderId?: string };
type Category = Recommendation['type'] | 'all';
type Notify = { text: string; error?: boolean };

export const recommendationNames: Record<Recommendation['type'], string> = {
  verify: '库存核验', replenish: '日常补货', shelf_transfer: '店内补架', pause: '暂停进货',
  expiry: '批次效期', trial: '新品试卖', seasonal: '节日备货', campaign: '活动建议',
};
const recommendationStatus: Record<Recommendation['status'], string> = {
  pending: '待确认', accepted: '已采纳', task: '已转任务', declined: '已拒绝', deferred: '已暂缓', superseded: '已失效',
};
const cartStatus: Record<PurchaseCart['status'], string> = {
  editing: '编辑中', confirmed: '已确认 · 待下单', ordered: '已下单', cancelled: '已取消', expired: '已过期', review: '待重新核对',
};
const dateWindowLabels = { daily: '日常', seasonal: '节日', trial: '试卖' };
const weatherLabels = { normal: '常态', heat: '高温', rain: '降雨' };

function ProductSpec({ product, costPerPackCents }: { product: Product; costPerPackCents?: number }) {
  return <ProductSpecifications item={{
    spec: `1${product.retailUnit} × ${product.packSize}${product.retailUnit}`,
    unit: product.purchaseUnit, price: (costPerPackCents ?? product.costPerPackCents) / 100,
  }} />;
}

function suggestionTitle(recommendation: Recommendation, product: Product): string {
  return `${product.name} · ${recommendationNames[recommendation.type]}`;
}

function PlannedQuantity({ recommendation, product }: { recommendation: Recommendation; product: Product }) {
  const { packs, amountCents, days, units } = recommendation.payload;
  if (packs !== undefined) return <span className="demo-quote">{packs} 箱{amountCents !== undefined && <> · {formatCents(amountCents)}</>}</span>;
  if (days !== undefined) return <span className="demo-quote">{days} 天</span>;
  if (units !== undefined) return <span className="demo-quote">{formatQuantity(units, product.retailUnit)}</span>;
  return null;
}

export function DecisionShortcuts({ state, facts, onOpen }: {
  state: BusinessState; facts: StoreFacts; onOpen: (target: DecisionTarget) => void;
}) {
  const daily = facts.data.recommendations.find(recommendation => recommendation.type === 'replenish' && recommendation.status === 'pending' && !recommendation.payload.estimateOnly);
  return <section className="demo-card demo-stack">
    <div className="demo-heading"><h2><TrendingUp size={17} /> 经营建议</h2></div>
    {daily && <RowButton title={suggestionTitle(daily, state.products[daily.skuId])} right={<PlannedQuantity recommendation={daily} product={state.products[daily.skuId]} />}
      onClick={() => onOpen({ recommendationId: daily.id, type: 'replenish' })} />}
    <div className="demo-actions">
      <button type="button" className="demo-button compact" onClick={() => onOpen({ type: 'replenish' })}><ShoppingBasket size={15} /> 日常补货</button>
      <button type="button" className="demo-button compact" onClick={() => onOpen({ type: 'seasonal' })}><CalendarDays size={15} /> 节日备货</button>
    </div>
  </section>;
}

function DecisionTrace({ recommendation, product }: { recommendation: Recommendation; product: Product }) {
  const trace = recommendation.trace;
  if (!trace) return null;
  const qty = (quantity: number | null) => formatQuantity(quantity, product.retailUnit);
  return <div className="demo-stack">
    <dl className="demo-data-list">
      <div><dt>数据条件</dt><dd>{trace.estimateOnly ? '店主估算' : '按已确认事实与需求预测'}</dd></div>
      <div><dt>模拟天气</dt><dd>{weatherLabels[trace.weather]}</dd></div>
      <div><dt>需求 / 可售 / 净需求</dt><dd>{qty(trace.totalDemand)} / {qty(trace.onHand)} / {qty(trace.rawDemand)}</dd></div>
      <div><dt>已确认在途 / 本期可用</dt><dd>{qty(trace.confirmedInTransit)} / {qty(trace.timelyInTransit)}</dd></div>
      <div><dt>内部采购承诺</dt><dd>{qty(trace.committedUnits)}</dd></div>
      <div><dt>采购预算 / 已预留</dt><dd>{trace.budgetCents === null ? '待核实' : formatCents(trace.budgetCents)} / {formatCents(trace.reservedBudgetCents)}</dd></div>
      <div><dt>库存峰值 / 存储上限</dt><dd>{qty(trace.projectedPeak)} / {qty(trace.capacity)}</dd></div>
    </dl>
    {trace.timeline.length > 0 && <div className="demo-table-wrap"><table className="demo-table" aria-label="逐日库存预测">
      <thead><tr>{['日期', '需求', '预计到货', '需求后到货', '已承诺', '本方案', '期末库存', '预计缺口'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{trace.timeline.map(row => <tr key={row.date}>
        <th scope="row" className="demo-nowrap">{row.date}</th><td>{row.demand}</td><td>{row.arrivals}</td><td>{row.arrivalsAfterDemand}</td><td>{row.committed}</td>
        <td>{row.proposed}</td><td>{row.stockAfterDemand ?? '—'}</td><td>{row.shortage ?? '—'}</td>
      </tr>)}</tbody>
    </table></div>}
    {trace.arrivalPlan.length > 0 && <div className="demo-stack">
      <h3>到货依据</h3>
      <ul className="demo-row-list demo-plain-list">{trace.arrivalPlan.map(item => <li key={item.id}>
        {item.kind === 'order' ? '已确认订单' : '内部采购承诺'} · {formatDate(item.expectedAt)} · {qty(item.units)} · {item.usable ? '计入本期' : '本期不可用'}<br />
        <span className="demo-data-id">{item.id}</span>
      </li>)}</ul>
    </div>}
  </div>;
}

function PurchaseBudget({ facts, run }: { facts: StoreFacts; run: Run }) {
  const persistedBudget = facts.store.constraints.purchaseBudgetCents;
  const [amount, setAmount] = useState(persistedBudget === null ? '' : String(persistedBudget / 100));
  const [notice, setNotice] = useState<Notify>();
  return <details className="demo-card demo-disclosure">
    <summary>采购预算 · {persistedBudget === null ? '待补充' : formatCents(persistedBudget)}</summary>
    <form className="demo-stack" onSubmit={event => {
      event.preventDefault();
      const trimmed = amount.trim();
      if (trimmed && !/^\d{1,8}(?:\.\d{1,2})?$/u.test(trimmed)) {
        setNotice({ error: true, text: '请输入非负金额，最多保留两位小数。' });
        return;
      }
      const budgetCents = trimmed ? Math.round(Number(trimmed) * 100) : null;
      const result = run({ type: 'set_purchase_budget', id: newCommandId('budget'), storeId: facts.store.id, budgetCents });
      setNotice(result.ok ? { text: '预算已保存，待确认建议已刷新。' } : { error: true, text: result.error });
    }}>
      <label className="demo-field">采购预算（元）<input inputMode="decimal" className="demo-input" value={amount} onChange={event => setAmount(event.currentTarget.value)} placeholder="未确认预算" /></label>
      <div><button type="submit" className="demo-button compact">保存采购预算</button></div>
      {notice && <Alert error={notice.error}>{notice.text}</Alert>}
    </form>
  </details>;
}

function DecisionDetails({ state, facts, recommendation, run, onBack, onOpen, onCount }: {
  state: BusinessState; facts: StoreFacts; recommendation: Recommendation; run?: Run; onBack: () => void;
  onOpen: (target: DecisionTarget) => void; onCount: (skuId: Product['id']) => void;
}) {
  const product = state.products[recommendation.skuId];
  const { payload } = recommendation;
  const [packs, setPacks] = useState(payload.packs ?? 0);
  const [reason, setReason] = useState('');
  const [defer, setDefer] = useState(1);
  const [allowPauseException, setAllowPauseException] = useState(false);
  const [notice, setNotice] = useState<Notify>();
  const pending = recommendation.status === 'pending';
  const buying = payload.packs !== undefined && ['replenish', 'seasonal', 'trial', 'campaign'].includes(recommendation.type);
  const purchasing = buying && (payload.packs ?? 0) > 0;
  const accept = () => {
    if (!run) return;
    const result = run({
      type: 'accept_recommendation', id: newCommandId('accept'), storeId: facts.store.id,
      recommendationId: recommendation.id, revision: recommendation.revision,
      ...(purchasing && packs !== payload.packs && { packs }),
      ...(payload.pauseExceptionRequired && allowPauseException && { allowPauseException: true }),
    });
    setNotice(result.ok ? { text: purchasing ? '采纳已记录，采购草稿已更新。' : '已记录采纳。' } : { error: true, text: result.error });
  };
  const decline = (deferDays?: number) => {
    if (!run) return;
    const result = run({
      type: 'decline_recommendation', id: newCommandId('decline'), storeId: facts.store.id,
      recommendationId: recommendation.id, revision: recommendation.revision, reason: reason.trim() || undefined, deferDays,
    });
    setNotice(result.ok ? { text: deferDays ? '已暂缓此建议。' : '已记录拒绝。' } : { error: true, text: result.error });
  };
  const replacement = recommendation.status === 'superseded' ? facts.data.recommendations.find(item =>
    item.skuId === recommendation.skuId && item.type === recommendation.type && item.status === 'pending') : undefined;
  const relatedCarts = facts.data.carts.filter(item => item.recommendationIds.includes(recommendation.id));
  const linkedTasks = facts.data.tasks.filter(task => task.recommendationIds.includes(recommendation.id));
  const followUps = linkedTasks.filter(task => task.type === 'follow_up');
  return <div className="demo-stack">
    <div><button type="button" className="demo-button plain compact" onClick={onBack}><ArrowLeft size={16} /> 返回建议列表</button></div>
    <section className="demo-card demo-stack" aria-label="建议详情">
      <div className="demo-heading">
        <div><h2>{suggestionTitle(recommendation, product)}</h2><span className="demo-data-id">{recommendation.id}</span></div>
        <Badge tone={pending ? '' : 'neutral'}>{recommendationStatus[recommendation.status]}</Badge>
      </div>
      <div className="demo-actions">
        <Badge tone={recommendation.source === 'platform' ? 'warning' : 'neutral'}>{recommendation.source === 'platform' ? '彩华商业推广' : 'AI 经营建议'}</Badge>
        {payload.p2 && <Badge tone="warning">P2 扩展</Badge>}
        {payload.estimateOnly && <Badge tone="warning">估算参考</Badge>}
        {!payload.estimateOnly && recommendation.trace?.blocked && <Badge tone="warning">采购条件待调整</Badge>}
      </div>
      <dl className="demo-data-list">
        {payload.packs !== undefined && <div><dt>建议采购</dt><dd>{payload.packs} 箱</dd></div>}
        {payload.units !== undefined && <div><dt>{buying ? '对应零售数量' : '涉及数量'}</dt><dd>{payload.units}{product.retailUnit}</dd></div>}
        {payload.amountCents !== undefined && <div><dt>建议金额</dt><dd>{formatCents(payload.amountCents)}</dd></div>}
        {payload.days !== undefined && <div><dt>建议周期</dt><dd>{payload.days} 天</dd></div>}
        {payload.fromLocationId && <div><dt>补架来源</dt><dd>{facts.data.locations.find(location => location.id === payload.fromLocationId)?.name ?? payload.fromLocationId}</dd></div>}
        {payload.locationId && <div><dt>目标位置</dt><dd>{facts.data.locations.find(location => location.id === payload.locationId)?.name ?? payload.locationId}</dd></div>}
        {payload.window && <div><dt>需求窗口</dt><dd>{payload.window.from} 至 {payload.window.to}</dd></div>}
        <div><dt>建议有效至</dt><dd>{formatDate(recommendation.validUntil)}</dd></div>
      </dl>
      {buying && <ProductSpec product={product} costPerPackCents={payload.packs && payload.amountCents !== undefined ? Math.round(payload.amountCents / payload.packs) : undefined} />}
      {payload.warnings?.map(warning => <Alert key={warning}>{warning}</Alert>)}
      <div className="demo-stack">
        <h3>判断依据</h3>
        {recommendation.rationale.length > 0 ? <ul className="demo-row-list demo-plain-list">
          {recommendation.rationale.map((line, index) => <li key={`${index}:${line}`}>{line}</li>)}
        </ul> : <Empty>暂无更多依据</Empty>}
      </div>
      <details className="demo-disclosure" open={!run ? true : undefined}>
        <summary><Calculator size={15} /> 计算与版本</summary>
        <dl className="demo-data-list">
          <div><dt>建议版本</dt><dd>V{recommendation.revision}</dd></div>
          <div><dt>规则版本</dt><dd>{recommendation.ruleVersion}</dd></div>
          <div><dt>事实版本</dt><dd>{recommendation.dataVersion}</dd></div>
          {recommendation.issueIds.length > 0 && <div><dt>关联问题</dt><dd className="demo-data-id">{recommendation.issueIds.join('、')}</dd></div>}
          {recommendation.memoryRefs.length > 0 && <div><dt>调用记忆</dt><dd className="demo-data-id">{recommendation.memoryRefs.join('、')}</dd></div>}
        </dl>
        <DecisionTrace recommendation={recommendation} product={product} />
      </details>
      {recommendation.decision && <section className="demo-stack" aria-label="店主决策">
        <h3>店主决策</h3>
        <dl className="demo-data-list">
          <div><dt>操作时间</dt><dd>{formatDate(recommendation.decision.at)}</dd></div>
          {recommendation.decision.packs !== undefined && <div><dt>确认采购</dt><dd>{recommendation.decision.packs} 箱</dd></div>}
          {recommendation.decision.reason && <div><dt>原因</dt><dd>{recommendation.decision.reason}</dd></div>}
          {recommendation.decision.deferUntil && <div><dt>暂缓至</dt><dd>{formatDate(recommendation.decision.deferUntil)}</dd></div>}
        </dl>
      </section>}
      {notice && <Alert error={notice.error}>{notice.text}</Alert>}
      {replacement && <div><button type="button" className="demo-button compact" onClick={() => onOpen({ recommendationId: replacement.id, type: replacement.type })}>查看最新版本</button></div>}
      {relatedCarts.length > 0 && <div><button type="button" className="demo-button compact" onClick={() => onOpen({ tab: 'carts' })}>查看采购草稿</button></div>}
      {followUps.map(task => <div key={task.id}>
        <h3>到期复核 · {formatDate(task.dueAt)}</h3>
        <span className="demo-data-id">{task.id}</span>
      </div>)}
      {linkedTasks.length > 0 && <div><button type="button" className="demo-button compact"
        onClick={() => onOpen({ tab: 'tasks', taskId: linkedTasks[0].id })}>查看关联任务</button></div>}
    </section>
    {pending && run && !payload.estimateOnly && <section className="demo-card demo-stack">
      <h2>店主确认</h2>
      {purchasing && <>
        <Quantity item={{ name: product.name, unit: product.purchaseUnit }} qty={packs} label="调整采购箱数" update={setPacks} />
        {packs !== payload.packs && payload.amountCents !== undefined && payload.packs && <p>调整金额参考 {formatCents(Math.round(payload.amountCents / payload.packs) * packs)}</p>}
      </>}
      {payload.pauseExceptionRequired && <label className="demo-inline demo-muted"><input type="checkbox" checked={allowPauseException}
        onChange={event => setAllowPauseException(event.currentTarget.checked)} /> 仅本次采购例外，保留暂停及复核</label>}
      <div className="demo-actions">
        {recommendation.type === 'verify'
          ? <><button type="button" className="demo-button primary" onClick={accept}>建立核验任务</button>
            <button type="button" className="demo-button compact" onClick={() => onCount(product.id)}>去核验库存</button></>
          : (!buying || purchasing) && <button type="button" className="demo-button primary" disabled={payload.pauseExceptionRequired && !allowPauseException}
            onClick={accept}>{purchasing ? '采纳并加入采购草稿' : '采纳建议'}</button>}
      </div>
      <details className="demo-disclosure">
        <summary>暂缓或拒绝</summary>
        <div className="demo-stack">
          <label className="demo-field">原因（可选）<textarea className="demo-textarea" value={reason} onChange={event => setReason(event.currentTarget.value)} /></label>
          <label className="demo-field">暂缓时间
            <select className="demo-select" value={defer} onChange={event => setDefer(Number(event.currentTarget.value))}>
              {[1, 3, 7].map(days => <option key={days} value={days}>{days} 天</option>)}
            </select>
          </label>
          <div className="demo-actions">
            <button type="button" className="demo-button compact" onClick={() => decline(defer)}>确认暂缓</button>
            <button type="button" className="demo-button danger compact" onClick={() => decline()}>确认拒绝</button>
          </div>
        </div>
      </details>
    </section>}
  </div>;
}

function CartCard({ cart, state, run, onOpen }: { cart: PurchaseCart; state: BusinessState; run?: Run; onOpen: (target: DecisionTarget) => void }) {
  const [notice, setNotice] = useState<Notify>();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [allowedExceptions, setAllowedExceptions] = useState<Product['id'][]>([]);
  const [orderPreview, setOrderPreview] = useState(false);
  const [expectedAt, setExpectedAt] = useState('');
  const editable = cart.status === 'editing';
  const canCancel = editable || cart.status === 'confirmed';
  const linkedOrder = state.stores[cart.storeId]?.orders.find(order => order.cartId === cart.id);
  const setQuantity = (skuId: Product['id'], packs: number) => {
    if (!run) return;
    const result = run({ type: 'set_cart_quantity', id: newCommandId('cart-quantity'), storeId: cart.storeId, cartId: cart.id, version: cart.version, skuId, packs,
      ...(allowedExceptions.includes(skuId) && { allowPauseException: true }),
    });
    setNotice(result.ok ? undefined : { error: true, text: result.error });
  };
  const confirm = () => {
    if (!run) return;
    const result = run({ type: 'confirm_cart', id: newCommandId('cart-confirm'), storeId: cart.storeId, cartId: cart.id, version: cart.version });
    setNotice(result.ok ? { text: '店主已确认采购草稿。' } : { error: true, text: result.error });
  };
  const cancel = () => {
    if (!run) return;
    const result = run({ type: 'cancel_cart', id: newCommandId('cart-cancel'), storeId: cart.storeId, cartId: cart.id, version: cart.version });
    setNotice(result.ok ? { text: '已取消采购草稿，相关采购需求已重新计算。' } : { error: true, text: result.error });
    if (result.ok) setConfirmCancel(false);
  };
  const order = () => {
    if (!run) return;
    const result = run({ type: 'confirm_order', id: newCommandId('order-confirm'), storeId: cart.storeId, cartId: cart.id, version: cart.version,
      ...(expectedAt && { expectedAt: `${expectedAt}+08:00` }),
    });
    setNotice(result.ok ? { text: '模拟下单已确认，未收数量已计入在途。' } : { error: true, text: result.error });
    if (result.ok) {
      setOrderPreview(false);
      const created = result.state.stores[cart.storeId].orders.find(item => item.cartId === cart.id);
      if (created) onOpen({ tab: 'orders', orderId: created.id });
    }
  };
  return <article className="demo-card demo-stack" aria-label="采购草稿详情">
    <div className="demo-heading"><h2>采购草稿</h2><Badge tone={cart.status === 'review' ? 'warning' : 'neutral'}>{cartStatus[cart.status]}</Badge></div>
    <span className="demo-data-id">{cart.id} · V{cart.version}</span>
    {cart.demandWindows.length > 0 && <dl className="demo-data-list">
      {cart.demandWindows.map((window, index) => <div key={`${window.skuId ?? ''}:${window.source}:${window.from}:${index}`}><dt>{dateWindowLabels[window.source]}需求期</dt><dd>{window.from} 至 {window.to}</dd></div>)}
    </dl>}
    <ul className="demo-row-list demo-plain-list">
      {cart.lines.map(line => {
        const product = state.products[line.skuId];
        const packs = line.units / line.packSize;
        const paused = state.stores[cart.storeId]?.pauses?.some(pause => pause.skuId === line.skuId && Date.parse(pause.until) > Date.parse(state.clock.now));
        const windows = cart.lineWindows?.[line.skuId] ?? cart.demandWindows.filter(window => window.skuId === line.skuId);
        const exceptionRecorded = cart.pauseExceptions?.includes(line.skuId);
        const needsException = paused && !exceptionRecorded && windows.some(window => window.source === 'daily');
        const canRecheck = !needsException || allowedExceptions.includes(line.skuId);
        return <li key={line.skuId} className="demo-stack">
          <div className="demo-heading"><h3>{product.name}</h3><strong>{formatCents(packs * line.costPerPackCents)}</strong></div>
          <p>{packs} 箱 · {line.units}{product.retailUnit} · {line.packSize}{product.retailUnit}/箱</p>
          {run && editable && <>
            {paused && exceptionRecorded && <Badge tone="warning">已确认本次采购例外</Badge>}
            {needsException && <label className="demo-inline demo-muted"><input type="checkbox" checked={allowedExceptions.includes(line.skuId)}
              aria-label={`${product.name}仅本次采购例外，保留暂停及复核`} onChange={event => {
                const checked = event.currentTarget.checked;
                setAllowedExceptions(current => checked ? [...current, product.id] : current.filter(id => id !== product.id));
              }} /> 仅本次采购例外，保留暂停及复核</label>}
            <div className="demo-actions">
              {canRecheck && <Quantity item={{ name: product.name, unit: product.purchaseUnit }} qty={packs}
                label={`草稿${product.name}箱数`} update={value => setQuantity(product.id, value)} />}
              <button type="button" className="demo-button plain compact" disabled={!canRecheck}
                onClick={() => setQuantity(product.id, packs)}>重新核对并保留原量</button>
            </div>
          </>}
        </li>;
      })}
    </ul>
    <dl className="demo-data-list"><div><dt>草稿总金额</dt><dd><strong>{formatCents(cart.quoteCents)}</strong></dd></div></dl>
    {cart.alerts?.map(alert => <Alert key={alert}>{alert}</Alert>)}
    {cart.status === 'confirmed' && <p>下单确认后计入在途。</p>}
    {notice && <Alert error={notice.error}>{notice.text}</Alert>}
    {linkedOrder && <div><button type="button" className="demo-button compact" onClick={() => onOpen({ tab: 'orders', orderId: linkedOrder.id })}>查看关联订单</button></div>}
    {run && cart.status === 'confirmed' && (orderPreview ? <div className="demo-stack demo-disclosure" aria-label="模拟订单预览">
      <h3>确认模拟下单</h3>
      <p>订单确认金额 {formatCents(cart.quoteCents)}。确认后开始跟踪配送和收货。</p>
      <label className="demo-field">预计到货（北京时间，可选）
        <input type="datetime-local" className="demo-input" value={expectedAt} onChange={event => setExpectedAt(event.currentTarget.value)} />
      </label>
      <div className="demo-actions">
        <button type="button" className="demo-button primary" onClick={order}>确认模拟下单</button>
        <button type="button" className="demo-button compact" onClick={() => setOrderPreview(false)}>保留已确认草稿</button>
      </div>
    </div> : <div><button type="button" className="demo-button primary" onClick={() => setOrderPreview(true)}>模拟平台下单</button></div>)}
    {run && canCancel && (confirmCancel ? <div className="demo-stack">
      <p>取消后，当前草稿的采购承诺将被释放。</p>
      <div className="demo-actions">
        <button type="button" className="demo-button compact" onClick={() => setConfirmCancel(false)}>保留草稿</button>
        <button type="button" className="demo-button compact danger" onClick={cancel}>确认取消草稿</button>
      </div>
    </div> : <div className="demo-actions">
      {editable && <button type="button" className="demo-button primary" onClick={confirm}>店主确认草稿</button>}
      <button type="button" className="demo-button compact" onClick={() => setConfirmCancel(true)}>取消此草稿</button>
    </div>)}
  </article>;
}

export function DecisionView({ state, facts, target, run, onCount, showRecommendations = true, showPurchasing = true, operator = false }: {
  state: BusinessState; facts: StoreFacts; target?: DecisionTarget; run?: Run; onCount: (skuId: Product['id']) => void;
  showRecommendations?: boolean; showPurchasing?: boolean; operator?: boolean;
}) {
  const [tab, setTab] = useState<DecisionTab>(target?.tab ?? (showRecommendations ? 'recommendations' : 'orders'));
  const [category, setCategory] = useState<Category>(target?.type ?? 'all');
  const [selectedId, setSelectedId] = useState(target?.recommendationId);
  const [orderId, setOrderId] = useState(target?.orderId);
  const [taskId, setTaskId] = useState(target?.taskId);
  const [history, setHistory] = useState(false);
  const recommendations = facts.data.recommendations;
  const recommendation = recommendations.find(item => item.id === selectedId);
  const relevant = recommendations.filter(item => (history ? item.status !== 'pending' : item.status === 'pending') && (category === 'all' || item.type === category));
  const navigate = (next: DecisionTarget) => {
    setTab(next.tab ?? 'recommendations');
    setCategory(next.type ?? 'all');
    setSelectedId(next.recommendationId);
    setOrderId(next.orderId);
    setTaskId(next.taskId);
  };

  return <div className="demo-stack">
    <div className="demo-tabs demo-decision-tabs" role="group" aria-label="经营决策导航">
      {showRecommendations && <>
        <button type="button" className="demo-tab" aria-pressed={tab === 'recommendations'} onClick={() => navigate({})}><ClipboardList size={16} /> 经营建议</button>
        <button type="button" className="demo-tab" aria-pressed={tab === 'tasks'} onClick={() => navigate({ tab: 'tasks' })}><ClipboardList size={16} /> 执行任务</button>
        <button type="button" className="demo-tab" aria-pressed={tab === 'review'} onClick={() => navigate({ tab: 'review' })}><TrendingUp size={16} /> 经营复盘</button>
      </>}
      {showPurchasing && <>
        <button type="button" className="demo-tab" aria-pressed={tab === 'carts'} onClick={() => navigate({ tab: 'carts' })}><PackageOpen size={16} /> 采购草稿</button>
        <button type="button" className="demo-tab" aria-pressed={tab === 'orders'} onClick={() => navigate({ tab: 'orders' })}><Truck size={16} /> 采购履约</button>
      </>}
      {run && <button type="button" className="demo-tab" aria-pressed={tab === 'external'} onClick={() => navigate({ tab: 'external' })}><Truck size={16} /> 外部采购</button>}
      {run && <button type="button" className="demo-tab" aria-pressed={tab === 'plans'} onClick={() => navigate({ tab: 'plans' })}><CalendarDays size={16} /> 彩华活动</button>}
    </div>
    {tab === 'orders' ? <FulfillmentView key={orderId ?? ''} state={state} facts={facts} initialOrderId={orderId} run={run} />
      : tab === 'tasks' ? <TasksView key={taskId ?? ''} state={state} facts={facts} initialTaskId={taskId} run={run} onOpen={navigate} onCount={onCount} />
      : tab === 'review' ? <EvaluationView facts={facts} state={state} showPurchase={showPurchasing} operator={operator} />
      : tab === 'plans' && run ? <StorePlans state={state} facts={facts} run={run} onOpen={navigate} />
      : tab === 'external' && run ? <ExternalPurchaseView state={state} facts={facts} run={run} /> : tab === 'carts' ? (facts.data.carts.length > 0
      ? [...facts.data.carts].reverse().map(cart => <CartCard key={cart.id} cart={cart} state={state} run={run} onOpen={navigate} />)
      : <section className="demo-card demo-stack"><h2>采购草稿</h2><Empty>采纳相关经营建议后，可以在这里确认采购清单。</Empty></section>)
      : recommendation ? <DecisionDetails key={recommendation.id} state={state} facts={facts} recommendation={recommendation} run={run}
        onBack={() => setSelectedId(undefined)} onOpen={navigate} onCount={onCount} />
      : <>
        {run && category === 'seasonal' && <PurchaseBudget facts={facts} run={run} />}
        {run && (category === 'all' || category === 'replenish') && <EstimateInput facts={facts} run={run} />}
        <section className="demo-card demo-stack">
          <div className="demo-heading"><h2>{category === 'all' ? '统一经营建议' : recommendationNames[category]}</h2><Badge tone="neutral">{relevant.length} 项</Badge></div>
          <div className="demo-form-grid">
            <label className="demo-field">建议类别
              <select className="demo-select" value={category} onChange={event => setCategory(event.currentTarget.value as Category)}>
                <option value="all">全部建议</option>
                {Object.entries(recommendationNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
              </select>
            </label>
            <label className="demo-field">建议状态
              <select className="demo-select" value={history ? 'history' : 'pending'} onChange={event => setHistory(event.currentTarget.value === 'history')}>
                <option value="pending">待确认建议</option><option value="history">建议历史</option>
              </select>
            </label>
          </div>
          {relevant.length === 0 ? <Empty>{history ? '暂无已处理的建议。' : '当前没有需要确认的建议。'}</Empty> : <ul className="demo-row-list">
            {relevant.map(item => <li key={item.id}>
              <RowButton title={suggestionTitle(item, state.products[item.skuId])} detail={recommendationStatus[item.status]}
                right={<PlannedQuantity recommendation={item} product={state.products[item.skuId]} />} onClick={() => setSelectedId(item.id)} />
            </li>)}
          </ul>}
        </section>
      </>}
  </div>;
}
