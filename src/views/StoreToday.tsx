import { CalendarDays, ChevronRight, ClipboardCheck, Package, ScanLine, Truck } from 'lucide-react';
import { dayMs, simulationDay } from '../domain/dates';
import { isOpenOrder, remainingUnits } from '../domain/fulfillment';
import { selectDiagnosis } from '../domain/diagnosis';
import type { Product, Recommendation, RecommendationKind, SkuId, StoreLedger, Task } from '../domain/types';
import type { DecisionSection } from './DecisionBoard';
import type { ExecuteCommand } from './InventoryWorkbench';

const actionPriority: Partial<Record<RecommendationKind, number>> = { verify: 0, shelf: 1, replenish: 2, pause: 3, expiry: 4, quarantine: 0 };

export function storeRecommendationCopy(rec: Recommendation, product: Product) {
  const { purchase, payload } = rec;
  if (rec.type === 'replenish' && purchase) return `店里还有 ${purchase.saleableUnits} ${product.retailUnit}，每天约卖 ${payload.dailyUnits} ${product.retailUnit}，备 ${payload.coverageDays} 天还差 ${purchase.netUnits} ${product.retailUnit}。`;
  if (rec.type === 'expiry' || rec.type === 'quarantine') {
    const [, month, day] = String(payload.expiresAt).split('-');
    return `这批 ${payload.units} ${product.retailUnit}在 ${Number(month)} 月 ${Number(day)} 日到期。请先核对这批货。`;
  }
  return rec.rationale[0]?.replace('ERP 账面', '系统记录') ?? '';
}

export default function StoreToday({ ledger, products, now, execute, onItems, onVerify, onTasks, onStock, onCount, onCampaigns }: {
  ledger: StoreLedger; products: Product[]; now: number; execute: ExecuteCommand;
  onItems: (section: DecisionSection) => void; onVerify: (sku: SkuId) => void;
  onTasks: (task?: Task, type?: 'purchase' | 'shop' | 'activity', orderId?: string) => void;
  onStock: () => void; onCount: () => void; onCampaigns: () => void;
}) {
  const { store } = ledger;
  const candidates = ledger.recommendations.filter(rec => rec.status === 'pending' && rec.validUntil > now && !rec.payload.planId &&
    actionPriority[rec.type] !== undefined && (!rec.purchase || (rec.confidence !== 'pending' && rec.purchase.recommendedPacks > 0)))
    .sort((a, b) => actionPriority[a.type]! - actionPriority[b.type]!);
  const activeCart = ledger.carts.find(row => row.status === 'editing' || row.status === 'review');
  const pendingTasks = ledger.tasks.filter(task => ['pending', 'working', 'waiting'].includes(task.status)).sort((a, b) => a.dueAt - b.dueAt);
  const actions = [...new Map([...candidates].reverse().map(row => [row.skuId, row])).values()].sort((a, b) => actionPriority[a.type]! - actionPriority[b.type]!);
  const tasks = pendingTasks.filter(task => !actions.some(rec => rec.skuId === task.payload.skuId));
  const tomorrow = simulationDay(now + dayMs);
  const arriving = ledger.orders.filter(order => isOpenOrder(order) && simulationDay(order.expectedAt) === tomorrow);
  const dueCount = new Set([...actions.map(rec => rec.skuId), ...pendingTasks.map(task => task.payload.skuId ?? task.taskId),
    ...selectDiagnosis(ledger, 'full').map(issue => issue.skuId ?? issue.issueId), ...arriving.map(order => order.orderId)]).size;
  const opportunity = ledger.recommendations.find(rec => rec.type === 'trial' && rec.status === 'pending' && rec.confidence === 'verified' && !rec.payload.planId &&
    rec.validUntil > now && (rec.purchase?.recommendedPacks ?? 0) > 0);
  const tools = [{ name: '日常进货', icon: Package, action: () => onItems('replenish') }, { name: '盘点查货', icon: ScanLine, action: onCount },
    { name: '国庆备货', icon: CalendarDays, action: () => onItems('holiday') }, { name: '检查货盘', icon: ClipboardCheck, action: onStock }];
  return <section className="store-today" aria-label="今日经营简报">
    <div className="today-brief"><h2>店主您好</h2><p>{dueCount ? `今天有 ${dueCount} 项店务需要留意，下面是可以直接处理的事项。` : '今天暂时没有急事，门店经营正常。'}</p></div>
    <div className="today-tools" aria-label="快捷工具">{tools.map(({ name, icon: Icon, action }) => <button key={name} type="button" onClick={action}><Icon size={21} aria-hidden="true" /><span>{name}</span></button>)}</div>
    <h2 className="store-section-title">今天先做这些</h2>
    {!actions.length && !tasks.length && !arriving.length && <p className="fact-empty">暂无可立即处理的事项。</p>}
    {actions.slice(0, 5).map(rec => {
      const product = products.find(row => row.skuId === rec.skuId)!;
      const { purchase, payload } = rec;
      const linkedIssue = ledger.issues.find(issue => rec.linkedIssueIds.includes(issue.issueId));
      const book = ledger.inventory.find(row => row.skuId === rec.skuId)?.book.quantity;
      const added = activeCart?.linkedRecommendationIds.includes(rec.recommendationId);
      const text = rec.type === 'verify' && linkedIssue?.type === 'stock-anomaly' && book !== null && book !== undefined ?
        `4 天没卖出，系统记录还有 ${book} ${product.retailUnit}。请核对货架和后仓。` : storeRecommendationCopy(rec, product);
      const accept = () => {
        if (rec.type === 'verify') return onVerify(rec.skuId);
        if (added) return onItems('cart');
        const commandId = crypto.getRandomValues(new Uint32Array(4)).join('-');
        const target = { storeId: store.storeId, recommendationId: rec.recommendationId, revision: rec.revision, commandId };
        if (purchase) {
          if (execute({ ...target, type: 'add-to-cart' })) onItems('cart');
        } else if (execute({ ...target, type: 'decide-recommendation', choice: 'accept' })) {
          if (rec.type === 'shelf') onTasks(undefined, 'shop');
          if (rec.type === 'expiry' || rec.type === 'quarantine') onTasks(undefined, 'activity');
        }
      };
      const label = purchase ? added ? '查看进货清单' : '加入进货清单' : rec.type === 'verify' ? '去核对库存' : rec.type === 'pause' ?
        `暂停进货 ${payload.pauseDays} 天` : rec.type === 'shelf' ? `去补货架 ${payload.units} ${product.retailUnit}` : '去核对这批货';
      return <article className="today-action" key={rec.recommendationId} data-sku={rec.skuId} data-type={rec.type} data-recommendation-id={rec.recommendationId} data-issue-id={linkedIssue?.issueId}>
        <h3>{product.name}</h3>
        {purchase && <span className="store-tag">{product.packSize} {product.retailUnit}/箱</span>}
        {payload.expansion === 'P2' && <span className="store-tag warning">清货参考</span>}
        <p>{text}</p>
        <div className="today-action-foot">{purchase && <span>建议 {purchase.recommendedPacks} 箱 <strong>¥{(purchase.amountCents / 100).toLocaleString('zh-CN')}</strong></span>}
          <button className="button primary small" type="button" onClick={accept}>{label}</button></div>
      </article>;
    })}
    {arriving.slice(0, 2).map(order => <article className="today-action" key={order.orderId} data-order-id={order.orderId}>
      <h3><Truck size={16} aria-hidden="true" /> 明日到货</h3>
      <p>{order.lines.filter(line => remainingUnits(line) > 0).map(line => {
        const product = products.find(row => row.skuId === line.skuId)!;
        const units = remainingUnits(line);
        return `${product.name} ${units % line.packSize === 0 ? `${units / line.packSize} 箱` : `${units} ${product.retailUnit}`}`;
      }).join('、')}</p><button className="button secondary small" onClick={() => onTasks(undefined, 'purchase', order.orderId)}>查看到货订单</button>
    </article>)}
    {tasks.slice(0, 2).map(task => <button key={task.taskId} className="button secondary small" onClick={() => onTasks(task)}>
      {products.find(product => product.skuId === task.payload.skuId)?.name ?? '门店'}{task.type === 'pause-review' ? ' · 查看暂停复核' : task.type === 'purchase' ? ' · 查看进货进度' : ' · 查看待办'}</button>)}
    {opportunity && <button className="today-opportunity" type="button" onClick={() => onItems('introduce')}><span><strong>试卖机会</strong><small>{products.find(product => product.skuId === opportunity.skuId)?.name}有顾客需求</small></span><ChevronRight size={18} /></button>}
    <button className="button subtle small" onClick={onCampaigns}>查看门店活动</button>
  </section>;
}
