import { useState } from 'react';
import type { BusinessState } from '../domain/businessState';
import { dayMs } from '../domain/dates';
import { canRestoreRecommendation } from '../domain/decisionCommands';
import type { BusinessEvent } from '../domain/events';
import { isOpenOrder, remainingUnits } from '../domain/fulfillment';
import type { Order, Product, SkuId, StoreLedger, Task } from '../domain/types';
import { formatSimulationTime } from '../selectors/storeFacts';
import { CartPanel, ResumePurchaseButton } from './DecisionBoard';
import type { ExecuteCommand } from './InventoryWorkbench';
import { StoreDisclosure } from './StoreDisclosure';
import type { RequestStoreConfirmation } from './StoreDialog';
import { PromotionReviews, StoreCampaigns, TrialReviews } from './StoreLearning';
import { platformStorePlans } from '../selectors/operations';
import type { ExecuteBatch } from './StoreQuickStock';
import './task-center.css';

const tabs = { suggestions: '待确认建议', purchase: '采购与订单', shop: '店内任务', verification: '库存核验', activity: '活动与试卖', followup: '跟进复核', history: '执行历史' };
export type TaskTab = keyof typeof tabs;
const taskStages = { pending: '待处理', ongoing: '进行中', done: '已完成' };
const orderLabels: Record<Order['status'], string> = { confirmed: '等待配送', shipping: '配送中', partial: '已收部分商品', completed: '已全部收货', cancelled: '已取消', exception: '缺货待补' };
const taskLabels: Record<Task['status'], string> = { pending: '待执行', working: '进行中', completed: '已完成', waiting: '等待前置条件', failed: '失败', cancelled: '已取消' };
const taskNames: Record<string, string> = { purchase: '采购确认', verification: '库存核验', 'shelf-transfer': '从后仓补架', 'pause-review': '暂停进货复核',
  trial: '新品试卖', promotion: '促销', expiry: '临期核对', quarantine: '过期商品隔离' };
const nextId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');
const isDone = (task: Task) => ['completed', 'cancelled', 'failed'].includes(task.status);
const activityTasks: Task['type'][] = ['trial', 'promotion', 'expiry', 'quarantine'];

export default function TaskCenter({ ledger, state, execute, executeBatch, onVerify, limited = false, canSeePurchase = true,
  initialTab, taskId, orderId, onCheckout, onPurchase, requestConfirmation, showInternal = !execute }: {
  ledger: StoreLedger; state: BusinessState;
  execute?: ExecuteCommand; executeBatch?: ExecuteBatch; onVerify?: (skuId: SkuId) => void; limited?: boolean; canSeePurchase?: boolean;
  initialTab?: TaskTab; taskId?: string; orderId?: string; onCheckout?: (cartId: string) => void; onPurchase?: () => void;
  requestConfirmation?: RequestStoreConfirmation; showInternal?: boolean;
}) {
  const [tab, setTab] = useState<TaskTab>(initialTab ?? (limited ? 'purchase' : 'suggestions'));
  const { products, events, clock: { now } } = state;
  const { tasks, store } = ledger;
  const stageOf = (task: Task): keyof typeof taskStages => {
    if (isDone(task)) return 'done';
    if (task.type === 'trial' && task.status === 'waiting') {
      const line = ledger.orders.find(order => order.orderId === task.payload.orderId)?.lines.find(row => row.skuId === task.payload.skuId);
      return line && line.receivedUnits > 0 && remainingUnits(line) === 0 ? 'pending' : 'ongoing';
    }
    return task.status === 'pending' ? 'pending' : 'ongoing';
  };
  const orderStage = (order: Order) => isOpenOrder(order) ? 'ongoing' : 'done';
  const focusedTask = tasks.find(task => task.taskId === taskId);
  const focusedOrder = ledger.orders.find(order => order.orderId === orderId);
  const [stage, setStage] = useState<keyof typeof taskStages>(() => focusedTask ? stageOf(focusedTask) : focusedOrder ? orderStage(focusedOrder) :
    initialTab === 'purchase' ? 'ongoing' : initialTab === 'history' ? 'done' : 'pending');
  const inScope = (task: Task) => limited ? task.type === 'purchase' : canSeePurchase || !['purchase', 'trial'].includes(task.type);
  const subset = tasks.filter(task => inScope(task) &&
    (execute ? stageOf(task) === stage :
      tab === 'history' ? isDone(task) : tab === 'purchase' ? task.type === 'purchase' && !isDone(task) :
      tab === 'shop' ? task.type === 'shelf-transfer' && !isDone(task) : tab === 'verification' ? task.type === 'verification' && !isDone(task) :
        tab === 'activity' ? activityTasks.includes(task.type) && !isDone(task) :
          tab === 'followup' ? task.type === 'pause-review' && !isDone(task) : false));
  const suggestions = ledger.recommendations.filter(rec => rec.status === 'pending' && !rec.payload.planId && (canSeePurchase || !rec.purchase));
  const timeline = events.filter(event => 'storeId' in event && event.storeId === store.storeId && (limited || !canSeePurchase ?
    canSeePurchase && event.type === 'fulfillment-recorded' && ['start-delivery', 'record-receipt', 'schedule-redelivery', 'cancel-order-lines'].includes(event.payload.type) : true));
  const showSuggestions = !execute && tab === 'suggestions';
  const showPurchase = canSeePurchase && (execute || tab === 'purchase');
  const showHistory = execute ? stage === 'done' : tab === 'history';
  const orders = showPurchase ? ledger.orders.filter(order => !execute || stage === orderStage(order)) : [];
  const showCart = !execute && showPurchase;
  const reviewTasks = execute && canSeePurchase && stage === 'done' ?
    subset.filter(task => task.type === 'trial' && task.status === 'completed') : [];
  const promotionReviews = execute && stage === 'done' ?
    subset.filter(task => task.type === 'promotion' && task.status === 'completed') : [];
  const plans = execute ? platformStorePlans(state, ledger).filter(({ plan, response, open }) => {
    if (response.status === 'accepted') {
      const promotion = tasks.find(task => task.type === 'promotion' && task.payload.planId === plan.planId && task.payload.planRevision === plan.revision);
      if (promotion) return subset.includes(promotion);
    }
    if (!open || response.status === 'declined') return stage === 'done';
    return response.status === 'accepted' ? stage === 'ongoing' : stage === 'pending';
  }) : [];
  const restorable = execute && showHistory ? ledger.recommendations.filter(rec => canRestoreRecommendation(rec, now, ledger)) : [];
  return <section aria-label={execute ? '进度与订单' : '统一任务中心'}>
    {!execute && <div className="fact-overview"><h2>任务中心</h2></div>}
    {execute ? <>
      <div className="capsules task-stages" role="group" aria-label="任务状态">
        {(Object.entries(taskStages) as [keyof typeof taskStages, string][]).map(([key, label]) =>
          <button type="button" key={key} aria-pressed={stage === key} onClick={() => setStage(key)}>{label}</button>)}
      </div>
    </> : <div className="r2-tabs" aria-label="任务分类">
      {(Object.entries(tabs) as [keyof typeof tabs, string][]).filter(([key]) => (canSeePurchase || key !== 'purchase') && (!limited || key === 'purchase' || key === 'history'))
        .map(([key, label]) => <button type="button" className="button secondary small" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}
    </div>}
    {!execute && <h3 className="r4-section-title">{tabs[tab]}</h3>}
    {showSuggestions && <>
      <p className="fact-empty">还有 {suggestions.length} 条经营建议待处理。</p>
      {suggestions.map(rec => <p className="r4-simple" key={rec.recommendationId}>{rec.title}</p>)}
    </>}
    {[...orders].reverse().map(order => <OrderCard order={order} ledger={ledger} products={products} key={order.orderId} now={now} execute={execute}
      focused={order.orderId === orderId} showInternal={showInternal} />)}
    {showCart && <StoreDisclosure className="r4-panel" title="确认或查看进货清单"><CartPanel ledger={ledger} products={products} onCheckout={onCheckout}
      showInternal={showInternal} /></StoreDisclosure>}
    {execute && (stage === 'ongoing' || initialTab === 'shop' && stage === 'pending') && <SaleForm ledger={ledger} products={products} execute={execute} />}
    {!showSuggestions && !orders.length && !showCart && !subset.length && !plans.length && <p className="fact-empty">当前状态没有任务。</p>}
    {execute && onPurchase && requestConfirmation && <StoreCampaigns state={state} ledger={ledger} execute={execute}
      onPurchase={onPurchase} plans={plans} requestConfirmation={requestConfirmation} onStage={setStage} />}
    {reviewTasks.length > 0 && <TrialReviews state={state} ledger={ledger} execute={execute} executeBatch={executeBatch} tasks={reviewTasks} />}
    <PromotionReviews state={state} ledger={ledger} execute={execute} tasks={promotionReviews} />
    {subset.filter(task => !promotionReviews.includes(task)).map(task => <TaskCard key={task.taskId} task={task} ledger={ledger} products={products} now={now} execute={execute} onVerify={onVerify}
      focused={task.taskId === taskId} onStage={setStage} showInternal={showInternal} />)}
    {showHistory && <>
      {canSeePurchase && <StoreDisclosure className="r4-panel" title="收货记录">
        {!ledger.receipts.length && <p>暂无收货。</p>}
        {[...ledger.receipts].reverse().map(receipt => <div className="r4-simple" key={receipt.receiptId} data-receipt-id={receipt.receiptId} data-order-id={receipt.orderId}>
          <strong>{formatSimulationTime(receipt.receivedAt)}{showInternal && ` · ${receipt.receiptId}`}</strong>{showInternal && <small>订单 {receipt.orderId}</small>}
          {receipt.lines.map(line => <p key={line.skuId}>{products.find(row => row.skuId === line.skuId)?.name} · 实收 {line.units}</p>)}
        </div>)}
      </StoreDisclosure>}
      <StoreDisclosure className="r4-panel" title={showInternal ? '业务事件记录' : '经营记录'}>
        {timeline.length === 0 && <p>暂无业务事件。</p>}
        {execute && restorable.map(rec => <div className="r4-simple" key={rec.recommendationId} data-recommendation-id={rec.recommendationId}>
          <strong>{rec.title} · {rec.status === 'declined' ? '已拒绝' : '已暂缓'}</strong>
          <button type="button" className="button secondary small" onClick={() => execute({ type: 'restore-recommendation', storeId: store.storeId,
            recommendationId: rec.recommendationId, revision: rec.revision, commandId: nextId() })}>重新关注</button>
        </div>)}
        {[...timeline].reverse().map(event => <div className="r4-simple" key={event.eventId} data-event-id={event.eventId}>
          <strong>{formatSimulationTime(event.occurredAt)} · {eventName(event)}</strong>
          {showInternal && <small>{event.entityRefs.join(' · ')}</small>}
          {event.type === 'scheduled-event-skipped' && <p>{event.payload.reason}</p>}
        </div>)}
      </StoreDisclosure>
    </>}
  </section>;
}

function eventName(event: BusinessEvent) {
  if (event.type === 'decision-recorded' && event.payload.type === 'resume-purchase') return '提前恢复进货';
  if (event.type === 'decision-recorded' && event.payload.type === 'restore-recommendation') return '重新关注经营建议';
  if (event.type === 'learning-recorded' && event.payload.type === 'review-promotion') return '确认促销复盘';
  if (event.type === 'fulfillment-recorded') return {
    'start-delivery': '开始配送', 'record-receipt': '登记收货或缺货', 'schedule-redelivery': '安排补送', 'cancel-order-lines': '取消未收数量',
    'start-task': '开始任务', 'complete-task': '完成任务', 'record-task-feedback': '记录店主反馈', 'record-sale': '登记模拟销售',
  }[event.payload.type];
  if (event.type === 'scheduled-event-skipped') return '模拟事件条件未满足';
  if (event.type === 'simulation-scheduled') return '安排模拟履约';
  const labels = {
    'inventory-started': '开始盘点', 'inventory-draft-saved': '保存盘点草稿', 'inventory-confirmed': '确认盘点',
    'book-stock-synced': '同步账面库存', 'decision-recorded': '经营决策', 'clock-advanced': '推进模拟时间',
    'platform-recorded': '彩华计划', 'learning-recorded': '授权、复盘或记忆',
  };
  return labels[event.type];
}

function OrderCard({ order, ledger, products, now, execute, focused, showInternal }: {
  order: Order; ledger: StoreLedger; products: Product[]; now: number; execute?: ExecuteCommand; focused?: boolean; showInternal: boolean;
}) {
  const [quantities, setQuantities] = useState<Partial<Record<SkuId, string>>>({});
  const [shortage, setShortage] = useState('');
  const [redelivery, setRedelivery] = useState('1');
  const storeId = ledger.store.storeId;
  const orderId = order.orderId;
  const lines = order.lines.flatMap(line => {
    const units = Number(quantities[line.skuId]);
    return units > 0 ? [{ skuId: line.skuId, units }] : [];
  });
  const invalid = order.lines.some(line => {
    const units = Number(quantities[line.skuId] ?? '');
    return !Number.isSafeInteger(units) || units < 0 || units > remainingUnits(line);
  });
  const status = order.status === 'completed' && order.lines.some(line => line.cancelledUnits > 0) ? '收货已结清' : orderLabels[order.status];
  const title = <><span><strong>{order.channel === 'external' ? '其他渠道' : '悦合集'}订单</strong>
    <small>{isOpenOrder(order) ? `预计 ${formatSimulationTime(order.expectedAt)} 到货` : `下单于 ${formatSimulationTime(order.confirmedAt)}`}</small>
    <small>{order.lines.map(line => `${products.find(product => product.skuId === line.skuId)?.name} · 未收 ${remainingUnits(line)}`).join('、')}</small></span>
    <span className={`store-tag ${order.status === 'completed' ? 'success' : order.status === 'exception' || order.status === 'partial' ? 'warning' : ''}`}>{status}</span></>;
  return <StoreDisclosure className="r4-panel order-ticket" data-order-id={orderId} data-order-status={order.status} title={title} defaultOpen={focused}>
    {showInternal && <small>订单编号 {orderId}</small>}
    {order.shortageNote && <p className="r3-warning">缺货说明 {order.shortageNote}</p>}
    {order.lines.map(line => {
      const product = products.find(row => row.skuId === line.skuId)!;
      return <div className="r4-simple" key={line.skuId}>
        <strong>{product.name}</strong>
        {line.planId && <small data-plan-id={line.planId}>彩华商业推广{showInternal && ` · ${line.planId} · v${line.planRevision}`}</small>}
        <p>下单 {line.units} · 已收 {line.receivedUnits} · 已取消 {line.cancelledUnits} · 未收 {remainingUnits(line)} {product.retailUnit}</p>
        {execute && isOpenOrder(order) && remainingUnits(line) > 0 &&
          <label className="r2-field">{product.name}本次数量（{product.retailUnit}）<input type="number" min="0" max={remainingUnits(line)} step="1" placeholder="请输入实收数量"
            value={quantities[line.skuId] ?? ''} onChange={event => setQuantities({ ...quantities, [line.skuId]: event.target.value })} /></label>}
      </div>;
    })}
    {execute && isOpenOrder(order) && <>
      {invalid && <p role="alert" className="r3-warning">本次数量需为不超过未收数量的非负整数。</p>}
      {order.status === 'confirmed' ?
        <button className="button primary small" onClick={() => execute({ type: 'start-delivery', storeId, orderId, commandId: nextId() })}>开始配送</button> :
        <>
          <label className="r2-field">缺货说明（选填）<input value={shortage} maxLength={400} placeholder="例如：少到 1 箱" onChange={event => setShortage(event.target.value)} /></label>
          <button className="button primary small" disabled={invalid || (!lines.length && !shortage.trim())} onClick={() => {
            const id = nextId();
            if (execute({ type: 'record-receipt', storeId, orderId, receiptId: 'receipt-' + id, lines, shortageNote: shortage, commandId: id })) {
              setQuantities({}); setShortage('');
            }
          }}>确认本次收货或缺货</button>
        </>}
      <div className="r2-tabs">
        <button className="button subtle small" disabled={invalid || !lines.length} onClick={() => {
          if (execute({ type: 'cancel-order-lines', storeId, orderId, lines, commandId: nextId() })) setQuantities({});
        }}>取消未收数量</button>
      </div>
      {(order.status === 'partial' || order.status === 'exception') && <div className="r2-tabs">
        <label className="r2-field">补送等待天数（天）<input type="number" min="1" max="30" placeholder="例如 2" value={redelivery}
          onChange={event => setRedelivery(event.target.value)} /></label>
        <button className="button secondary small" disabled={!Number.isSafeInteger(Number(redelivery)) || Number(redelivery) < 1 ||
          Number(redelivery) > 30} onClick={() => execute({ type: 'schedule-redelivery', storeId, orderId, expectedAt: now + Number(redelivery) * dayMs,
          commandId: nextId() })}>安排补送</button>
      </div>}
    </>}
  </StoreDisclosure>;
}

function TaskCard({ task, ledger, products, now, execute, onVerify, focused, onStage, showInternal }: {
  task: Task; ledger: StoreLedger; products: Product[]; now: number; execute?: ExecuteCommand; onVerify?: (skuId: SkuId) => void; focused: boolean;
  onStage: (stage: keyof typeof taskStages) => void; showInternal: boolean;
}) {
  const [note, setNote] = useState('');
  const product = products.find(row => row.skuId === task.payload.skuId);
  const { taskId, storeId } = task;
  const trialLine = ledger.orders.find(order => order.orderId === task.payload.orderId)?.lines.find(line => line.skuId === product?.skuId);
  const canStartTrial = trialLine && trialLine.receivedUnits > 0 && remainingUnits(trialLine) === 0;
  const due = task.type === 'trial' || task.type === 'pause-review';
  const active = task.status === 'pending' || task.status === 'working';
  const action = (type: 'start-task' | 'complete-task') => execute?.({ type, storeId, taskId, commandId: nextId() });
  if (execute && task.type === 'promotion' && active) return <article className="r4-panel promotion-task"
    data-task-id={taskId} data-task-status={task.status} data-fulfillment-task-type={task.type}>
    <h3>{product?.name}促销 <span className="store-tag">{taskLabels[task.status]}</span></h3>
    {task.status === 'pending' ? <>
      <p>开始后记录现有库存与促销前销量，观察 7 天。</p>
      <button type="button" className="button primary small" onClick={() => { if (action('start-task')) onStage('ongoing'); }}>开始促销</button>
    </> : <>
      <p>观察至 {formatSimulationTime(task.dueAt)}。{now < task.dueAt && '提前结束将无法确认完整复盘。'}</p>
      {typeof task.payload.startingUnits === 'number' && typeof task.payload.promoPriceCents === 'number' &&
        <p>开始库存 {task.payload.startingUnits} {product?.retailUnit} · 模拟成交价 ¥{task.payload.promoPriceCents / 100}/{product?.retailUnit}</p>}
      <button type="button" className="button primary small" onClick={() => { if (action('complete-task')) onStage('done'); }}>完成促销</button>
    </>}
  </article>;
  return <StoreDisclosure className="r4-panel" data-task-id={taskId} data-task-status={task.status} data-fulfillment-task-type={task.type} defaultOpen={focused}
    title={<><strong>{product?.name} {taskNames[task.type] ?? '现场任务'}</strong><span className="store-tag">{taskLabels[task.status]}</span></>}>
    {showInternal && <small>任务编号 {taskId}</small>}
    <p>计划时间 {formatSimulationTime(task.dueAt)}</p>
    {task.type === 'shelf-transfer' && <p>从{ledger.locations.find(row => row.locationId === task.payload.fromLocationId)?.name}移至{ledger.locations.find(row => row.locationId === task.payload.toLocationId)?.name} · {task.status === 'completed' ? '原计划 ' : ''}{task.payload.units} {product?.retailUnit}</p>}
    {task.type === 'purchase' && <p>随关联订单更新状态。</p>}
    {task.type === 'pause-review' && product && execute && !isDone(task) &&
      <ResumePurchaseButton ledger={ledger} skuId={product.skuId} now={now} execute={execute} recommendationId={task.linkedRecommendationIds[0]} />}
    {task.type === 'verification' && product && onVerify && !isDone(task) && <button className="button primary small" onClick={() => onVerify(product.skuId)}>继续核验</button>}
    {execute && task.type === 'trial' && task.status === 'waiting' &&
      <button className="button primary small" disabled={!canStartTrial} onClick={() => action('start-task')}>开始试卖</button>}
    {execute && !['purchase', 'verification'].includes(task.type) && active && <div className="r2-tabs">
      {task.status === 'pending' && <button className="button secondary small" disabled={due && now < task.dueAt} onClick={() => action('start-task')}>开始执行</button>}
      <button className="button primary small" disabled={due && now < task.dueAt} onClick={() => {
        if (action('complete-task') && task.type === 'trial') onStage('done');
      }}>
        {task.type === 'shelf-transfer' ? '确认已补架' : '完成任务'}
      </button>
    </div>}
    {(task.feedback ?? []).map(entry => <p key={entry.eventId} className="r4-simple">{formatSimulationTime(entry.at)} · {entry.note}</p>)}
    {execute && task.status !== 'cancelled' && <div className="r4-feedback">
      <label className="r2-field">店主反馈<input maxLength={400} placeholder="例如：已把饮料补到货架" value={note} onChange={event => setNote(event.target.value)} /></label>
      <button className="button secondary small" disabled={!note.trim()} onClick={() => {
        if (execute({ type: 'record-task-feedback', storeId, taskId, note, commandId: nextId() })) setNote('');
      }}>保存反馈</button>
    </div>}
  </StoreDisclosure>;
}

function SaleForm({ ledger, products, execute }: { ledger: StoreLedger; products: Product[]; execute: ExecuteCommand }) {
  const [skuId, setSkuId] = useState<SkuId | ''>('');
  const [units, setUnits] = useState('');
  const available = products.filter(product => ledger.assortment.some(row => row.skuId === product.skuId &&
    (row.status === 'active' || row.status === 'trial' && ledger.tasks.some(task => task.type === 'trial' && task.status === 'working' && task.payload.skuId === row.skuId))));
  const retailUnit = available.find(product => product.skuId === skuId)?.retailUnit ?? '零售单位';
  return <StoreDisclosure className="r4-panel" title="模拟销售登记">
    <label className="r2-field">销售商品<select value={skuId} onChange={event => setSkuId(available.find(row => row.skuId === event.target.value)?.skuId ?? '')}>
      <option value="">选择在售商品</option>{available.map(product => <option key={product.skuId} value={product.skuId}>{product.name}</option>)}
    </select></label>
    <label className="r2-field">售出数量（{retailUnit}）<input type="number" min="1" step="1" placeholder="例如 10" value={units} onChange={event => setUnits(event.target.value)} /></label>
    <button className="button secondary small" disabled={!skuId || !Number.isSafeInteger(Number(units)) || Number(units) <= 0} onClick={() => {
      const id = nextId();
      if (skuId && execute({ type: 'record-sale', storeId: ledger.store.storeId, skuId, units: Number(units), saleId: 'sale-' + id, commandId: id })) setUnits('');
    }}>确认模拟销售</button>
  </StoreDisclosure>;
}
