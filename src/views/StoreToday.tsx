import { useState, type ReactNode } from 'react';
import { CalendarDays, ClipboardCheck, Package, ScanLine, Truck } from 'lucide-react';
import { dayMs, holidayStockLabel, simulationDay } from '../domain/dates';
import { isOpenOrder, remainingUnits } from '../domain/fulfillment';
import type { Product, Recommendation, SkuId, StoreLedger, Task } from '../domain/types';
import { platformStorePlans } from '../selectors/operations';
import type { BusinessState } from '../domain/businessState';
import type { DecisionSection } from './DecisionBoard';
import type { ExecuteCommand } from './InventoryWorkbench';

const urgencyLabels = ['紧急处理', '建议调整', '可关注'];
const taskTitles: Record<string, string> = { verification: '核对库存', 'shelf-transfer': '补货架', 'pause-review': '复核暂停进货',
  purchase: '跟进进货', trial: '跟进新品试卖', promotion: '跟进促销活动', expiry: '核对临期商品', quarantine: '隔离过期商品' };

export function storeRecommendationCopy(rec: Recommendation, product: Product) {
  const { purchase, payload } = rec;
  if (rec.type === 'replenish' && purchase) return `店里还有 ${purchase.saleableUnits} ${product.retailUnit}，每天约卖 ${payload.dailyUnits} ${product.retailUnit}，备 ${payload.coverageDays} 天还差 ${purchase.netUnits} ${product.retailUnit}。`;
  if (rec.type === 'expiry' || rec.type === 'quarantine') {
    const [, month, day] = String(payload.expiresAt).split('-');
    return `这批 ${payload.units} ${product.retailUnit}在 ${Number(month)} 月 ${Number(day)} 日到期。请先核对这批货。`;
  }
  return rec.rationale[0]?.replace('ERP 账面', '系统记录') ?? '';
}

export default function StoreToday({ ledger, products, now, state, execute, onItems, onVerify, onTasks, onStock, onCount }: {
  ledger: StoreLedger; products: Product[]; now: number; state: BusinessState; execute: ExecuteCommand;
  onItems: (section: DecisionSection) => void; onVerify: (sku: SkuId) => void;
  onTasks: (task?: Task, type?: 'purchase' | 'shop' | 'activity', orderId?: string) => void;
  onStock: () => void; onCount: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const { store } = ledger;
  const urgency = (rec: Recommendation) => ['verify', 'expiry', 'quarantine'].includes(rec.type) ||
    rec.type === 'replenish' && rec.priority === 'urgent' ? 0 : rec.type === 'trial' ? 2 : 1;
  const candidates = ledger.recommendations.filter(rec => rec.status === 'pending' && rec.validUntil > now && !rec.payload.planId &&
    rec.type !== 'holiday' && rec.type !== 'estimate' && (!rec.purchase || rec.confidence !== 'pending' && rec.purchase.recommendedPacks > 0))
    .sort((a, b) => urgency(a) - urgency(b));
  const activeCart = ledger.carts.find(row => row.status === 'editing' || row.status === 'review');
  const pendingTasks = ledger.tasks.filter(task => ['pending', 'working', 'waiting'].includes(task.status)).sort((a, b) => a.dueAt - b.dueAt);
  const today = simulationDay(now);
  const tomorrow = simulationDay(now + dayMs);
  const arriving = ledger.orders.filter(order => isOpenOrder(order) && [today, tomorrow].includes(simulationDay(order.expectedAt)));
  const actions = candidates.filter(rec => !pendingTasks.some(task => task.linkedRecommendationIds.includes(rec.recommendationId) ||
    rec.linkedIssueIds.some(id => task.linkedIssueIds.includes(id))));
  const seen = new Set<SkuId>();
  const items: { id: string; urgency: number; content: ReactNode; className?: string; data?: Record<string, string | undefined> }[] = [];
  for (const rec of actions) {
    if (seen.has(rec.skuId)) continue;
    seen.add(rec.skuId);
    const product = products.find(row => row.skuId === rec.skuId)!;
    const { purchase, payload } = rec;
    const linkedIssue = ledger.issues.find(issue => rec.linkedIssueIds.includes(issue.issueId));
    const book = ledger.inventory.find(row => row.skuId === rec.skuId)?.book.quantity;
    const added = activeCart?.linkedRecommendationIds.includes(rec.recommendationId);
    const copy = rec.type === 'verify' && linkedIssue?.type === 'stock-anomaly' && book != null ?
      `系统记录还有 ${book} ${product.retailUnit}。请核对货架和后仓。` : storeRecommendationCopy(rec, product);
    const accept = () => {
      if (rec.type === 'verify') return onVerify(rec.skuId);
      if (purchase) return onItems(added ? 'cart' : rec.type === 'trial' ? 'introduce' : 'replenish');
      if (rec.type === 'pause') return onItems('pause');
      const commandId = crypto.getRandomValues(new Uint32Array(4)).join('-');
      if (execute({ type: 'decide-recommendation', storeId: store.storeId, recommendationId: rec.recommendationId,
        revision: rec.revision, commandId, choice: 'accept' })) onTasks(undefined, rec.type === 'shelf' ? 'shop' : 'activity');
    };
    const label = purchase ? added ? '查看进货清单' : rec.type === 'trial' ? '核对试卖建议' : '核对日常进货' :
      rec.type === 'verify' ? '去核对库存' : rec.type === 'pause' ? '查看暂停建议' :
        rec.type === 'shelf' ? `去补货架 ${payload.units} ${product.retailUnit}` : '去核对这批货';
    items.push({ id: rec.recommendationId, urgency: urgency(rec), data: { 'data-sku': rec.skuId, 'data-type': rec.type,
      'data-recommendation-id': rec.recommendationId, 'data-issue-id': linkedIssue?.issueId }, content: <>
      <h3>{product.name}</h3>
      {purchase && <span className="store-tag">{product.packSize} {product.retailUnit}/箱</span>}
      <p>{copy}</p>
      <div className="today-action-foot">{purchase && <span>建议 {purchase.recommendedPacks} 箱 <strong>¥{(purchase.amountCents / 100).toLocaleString('zh-CN')}</strong></span>}
        <button className="button primary small" type="button" onClick={accept}>{label}</button></div>
    </> });
  }
  for (const order of arriving) {
    items.push({ id: order.orderId, urgency: 1, data: { 'data-order-id': order.orderId }, content: <>
      <h3><Truck size={16} aria-hidden="true" />{simulationDay(order.expectedAt) === today ? '今日到货' : '明日到货'}</h3>
      <p>{order.lines.filter(line => remainingUnits(line) > 0).map(line => {
        const product = products.find(row => row.skuId === line.skuId)!;
        const units = remainingUnits(line);
        return `${product.name} ${units % line.packSize === 0 ? `${units / line.packSize} 箱` : `${units} ${product.retailUnit}`}`;
      }).join('、')}</p>
      <button className="button secondary small" onClick={() => onTasks(undefined, 'purchase', order.orderId)}>查看到货订单</button>
    </> });
  }
  for (const task of pendingTasks) {
    if (task.type === 'purchase' && arriving.some(order => order.orderId === task.payload.orderId)) continue;
    const product = products.find(row => row.skuId === task.payload.skuId);
    const urgent = ['verification', 'expiry', 'quarantine'].includes(task.type) ||
      task.status !== 'waiting' && task.dueAt <= now + dayMs && !['purchase', 'shelf-transfer'].includes(task.type);
    items.push({ id: task.taskId, urgency: urgent ? 0 : 1, data: { 'data-task-id': task.taskId, 'data-sku': product?.skuId }, content: <>
      <h3>{product?.name ?? '门店'} · {taskTitles[task.type] ?? '店内待办'}</h3>
      <button className="button secondary small" onClick={() => onTasks(task)}>查看待办</button>
    </> });
  }
  for (const { plan, open, response } of platformStorePlans(state, ledger)) {
    if (!open || !['unseen', 'viewed'].includes(response.status)) continue;
    items.push({ id: plan.planId, urgency: 2, content: <>
      <h3>{state.resources.find(resource => resource.resourceId === plan.resourceId)?.name ?? '门店活动'}</h3>
      <button className="button secondary small" onClick={() => onTasks(undefined, 'activity')}>查看门店活动</button>
    </> });
  }
  items.sort((a, b) => a.urgency - b.urgency);
  const tools = [{ name: '日常进货', icon: Package, action: () => onItems('replenish') }, { name: '盘点查货', icon: ScanLine, action: onCount },
    { name: holidayStockLabel(now), icon: CalendarDays, action: () => onItems('holiday') }, { name: '检查货盘', icon: ClipboardCheck, action: onStock }];
  return <section className="store-today" aria-label="首页">
    <div className="today-brief"><h2>店主您好</h2><p>{items.length ? `今天有 ${items.length} 项店务需要留意。` : '今天暂时没有急事，门店经营正常。'}</p></div>
    <div className="today-tools" aria-label="快捷工具">{tools.map(({ name, icon: Icon, action }) => <button key={name} type="button" onClick={action}><Icon size={21} aria-hidden="true" /><span>{name}</span></button>)}</div>
    <h2 className="store-section-title">今天先做这些</h2>
    {!items.length && <p className="fact-empty">暂无可立即处理的事项。</p>}
    {(showAll ? items : items.slice(0, 5)).map(item => <article className="today-action" key={item.id} data-urgency={item.urgency} {...item.data}>
      <span className="today-urgency">{urgencyLabels[item.urgency]}</span>{item.content}
    </article>)}
    {items.length > 5 && <button type="button" className="button subtle small" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? '收起' : '查看全部'}</button>}
  </section>;
}
