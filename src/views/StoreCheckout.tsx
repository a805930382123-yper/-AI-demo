import { useState } from 'react';
import { ArrowLeft, BadgeCheck, ClipboardList, MapPin, Package, Truck } from 'lucide-react';
import { resolveUpcomingHoliday, simulationDay } from '../domain/dates';
import { roundPurchaseBudget } from '../domain/purchasePlanning';
import type { Product, StoreLedger } from '../domain/types';
import { CartPanel, cartNeedsAction } from './DecisionBoard';
import type { ExecuteCommand } from './InventoryWorkbench';
import { YueBrandMark } from './StoreDisclosure';
import StoreDialog, { type RequestStoreConfirmation } from './StoreDialog';
import './store-checkout.css';

const money = (cents: number) => `¥${(cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;

export function StoreBag({ ledger, onOpen }: { ledger: StoreLedger; onOpen: () => void }) {
  const active = ledger.carts.filter(cartNeedsAction);
  const arrangements = ledger.arrangements?.length ?? 0;
  if (!active.length && !arrangements) return null;
  const lines = active.flatMap(cart => cart.lines).filter(line => line.orderPacks > 0);
  return <aside className="yue-bag" aria-label="待确认的经营清单"><Package size={18} aria-hidden="true" />
    <div><strong>经营清单{active.length > 0 && ` · ${new Set(lines.map(line => line.skuId)).size} 款 · ${lines.reduce((total, line) => total + line.orderPacks, 0)} 箱`}</strong>
      {active.length > 0 && <p>{money(active.reduce((total, cart) => total + cart.quotedPriceCents, 0))}</p>}
      {arrangements > 0 && <small>{arrangements} 项店内安排</small>}</div>
    <button type="button" className="button primary small" onClick={onOpen}>查看经营清单</button>
  </aside>;
}

export default function StoreCheckout({ ledger, products, now, execute, notice, cartId, onCheckout, onClose, onOrders, requestConfirmation, inert }: {
  ledger: StoreLedger; products: Product[]; now: number; execute: ExecuteCommand; notice: string; cartId?: string;
  onCheckout: (cartId: string) => void; onClose: () => void; onOrders: (orderId?: string) => void;
  requestConfirmation: RequestStoreConfirmation; inert?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const cart = cartId ? ledger.carts.find(row => row.cartId === cartId) : undefined;
  const budget = roundPurchaseBudget(ledger, simulationDay(now));
  if (!cart) {
    const arrangements = (ledger.arrangements ?? []).flatMap(row => {
      const rec = ledger.recommendations.find(rec => rec.recommendationId === row.recommendationId && rec.revision === row.revision && rec.status === 'pending');
      return rec ? [rec] : [];
    });
    const shopping = ledger.carts.filter(row => row.status === 'editing' || row.status === 'review');
    const regularAmount = shopping.flatMap(row => row.lines).filter(line => !line.trial).reduce((sum, line) => sum + line.amountCents, 0);
    const total = budget.spentCents + budget.reservedCents + regularAmount;
    const overBudget = budget.budgetCents !== null && total > budget.budgetCents;
    const pauses = arrangements.filter(rec => rec.type === 'pause');
    const confirmArrangements = () => {
      const applied = execute({ type: 'confirm-arrangements', storeId: ledger.store.storeId, commandId: crypto.getRandomValues(new Uint32Array(4)).join('-') });
      setFailed(!applied);
      return applied;
    };
    return <StoreDialog label="最终经营清单" onClose={onClose} inert={inert}>
    <div className="yue-drawer-body">
      <h3 className="final-list-title"><Package size={17} aria-hidden="true" />采购清单</h3>
      {budget.budgetCents !== null && <div className="holiday-card holiday-budget" data-over-budget={overBudget}>
        <p>本轮预算 {money(budget.budgetCents)} · 已下单及预留 {money(budget.spentCents + budget.reservedCents)}</p>
        <p>待确认 {money(regularAmount)} · {overBudget ? `超出预算 ${money(total - budget.budgetCents)}` : `剩余 ${money(budget.budgetCents - total)}`}</p>
      </div>}
      <CartPanel ledger={ledger} products={products} execute={execute} onCheckout={onCheckout} activeOnly onFailure={() => setFailed(true)}
        overBudget={overBudget} holidayName={resolveUpcomingHoliday(now)?.name} requestConfirmation={requestConfirmation} />
      <section className="final-arrangements" aria-label="店内安排">
        <h3 className="final-list-title"><ClipboardList size={17} aria-hidden="true" />店内安排</h3>
        {!arrangements.length && <p className="fact-empty">暂无待确认的店内安排。</p>}
        {arrangements.map(rec => <article key={rec.recommendationId} data-recommendation-id={rec.recommendationId} data-sku={rec.skuId} data-type={rec.type}>
          <strong>{rec.title}</strong><small>{products.find(product => product.skuId === rec.skuId)?.name}</small>
        </article>)}
        {arrangements.length > 0 && <button type="button" className="button primary" onClick={() => {
          if (pauses.length) requestConfirmation({ title: '确认店内安排', confirmLabel: '确认执行', onConfirm: confirmArrangements,
            detail: `${pauses.map(rec => `「${products.find(product => product.skuId === rec.skuId)?.name}」暂停进货 ${rec.payload.pauseDays} 天`).join('、')}。确定执行这些店内安排吗？` });
          else confirmArrangements();
        }}>确认待执行事项</button>}
      </section>
      {failed && notice && <p role="alert" className="r3-warning">{notice}</p>}
    </div>
  </StoreDialog>;
  }

  const submitted = cart.status === 'handed-off';
  const orders = ledger.orders.filter(order => order.cartId === cart.cartId);
  const lines = cart.lines.filter(line => line.orderPacks > 0);
  const goBack = () => { setFailed(false); onClose(); };
  const overBudget = lines.some(line => !line.trial) && budget.budgetCents !== null && budget.spentCents + budget.reservedCents > budget.budgetCents;
  return <StoreDialog label="悦合集 · 确认订单（模拟页）" onClose={goBack} fullPage inert={inert}>
    <div className="yue-checkout" data-cart-id={cart.cartId} data-cart-status={cart.status}>
      <header className="yue-checkout-header">
        <button type="button" className="icon-button" onClick={goBack} aria-label="返回 AI 助手"><ArrowLeft size={19} /></button>
        <YueBrandMark /><h2>悦合集 · 确认订单</h2>
        <p>正在悦合集平台确认订单（模拟）</p>
      </header>
      {submitted ? <div className="yue-checkout-success" role="status">
        <BadgeCheck size={44} aria-hidden="true" /><h3>悦合集订单已提交</h3>
        <p>{orders.length} 笔模拟订单已计入在途，可以在 AI 助手中跟踪配送和收货。</p>
        <button type="button" className="button primary" autoFocus onClick={() => onOrders(orders[0]?.orderId)}>返回 AI 助手查看订单</button>
      </div> : <>
        <div className="yue-checkout-scroll">
          <section className="yue-checkout-card" aria-label="收货门店">
            <h3><MapPin size={18} /> 收货门店</h3><p>{ledger.store.name}</p>
            <small><Truck size={15} /> 中心仓模拟配送，预计到货以清单为准</small>
          </section>
          <section className="yue-checkout-card" aria-label="订单商品">
            <h3>订单商品</h3>
            {lines.map(line => {
              const product = products.find(row => row.skuId === line.skuId)!;
              return <article key={line.skuId} data-sku={line.skuId}>
                <div><strong>{product.name}</strong><p>{line.packSize} {product.retailUnit}/箱 · {money(line.packPriceCents)}/箱</p>
                  {line.planId && <span className="store-tag" data-plan-id={line.planId}>彩华商业推广</span>}
                  <p>计划 {line.deliveryDate} 到货</p></div>
                <span><small>{line.orderPacks} 箱</small><strong>{money(line.amountCents)}</strong></span>
              </article>;
            })}
          </section>
        </div>
        <footer className="yue-checkout-footer">
          {failed && notice && <p role="alert" className="r3-warning">{notice}</p>}
          <div className="yue-checkout-total"><span>应付总额</span><strong>{money(cart.quotedPriceCents)}</strong></div>
          {overBudget && <p className="r3-warning" role="alert">采购金额超出本轮预算，请先调整采购清单。</p>}
          <button type="button" className="button primary" disabled={cart.status !== 'confirmed' || overBudget} onClick={() => {
            setFailed(!execute({ type: 'confirm-demo-order', storeId: ledger.store.storeId, cartId: cart.cartId,
              version: cart.version, commandId: crypto.getRandomValues(new Uint32Array(4)).join('-') }));
          }}>提交悦合集订单（模拟）</button>
          <button type="button" className="button subtle" onClick={goBack}>暂不提交，返回 AI 助手</button>
        </footer>
      </>}
    </div>
  </StoreDialog>;
}
