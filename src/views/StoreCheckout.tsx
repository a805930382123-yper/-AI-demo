import { useState } from 'react';
import { ArrowLeft, BadgeCheck, MapPin, Package, Truck } from 'lucide-react';
import type { Product, StoreLedger } from '../domain/types';
import { CartPanel, cartNeedsAction } from './DecisionBoard';
import type { ExecuteCommand } from './InventoryWorkbench';
import { YueBrandMark } from './StoreDisclosure';
import StoreDialog from './StoreDialog';
import './store-checkout.css';

const money = (cents: number) => `¥${(cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;

export function StoreBag({ ledger, onOpen }: { ledger: StoreLedger; onOpen: () => void }) {
  const active = ledger.carts.filter(cartNeedsAction);
  if (!active.length) return null;
  const lines = active.flatMap(cart => cart.lines).filter(line => line.orderPacks > 0);
  return <aside className="yue-bag" aria-label="待下单的进货清单"><Package size={18} aria-hidden="true" />
    <div><strong>进货清单 · {new Set(lines.map(line => line.skuId)).size} 款 · {lines.reduce((total, line) => total + line.orderPacks, 0)} 箱</strong>
      <p>{money(active.reduce((total, cart) => total + cart.quotedPriceCents, 0))}</p></div>
    <button type="button" className="button primary small" onClick={onOpen}>去悦合集下单</button>
  </aside>;
}

export default function StoreCheckout({ ledger, products, execute, notice, cartId, onCheckout, onClose, onOrders }: {
  ledger: StoreLedger; products: Product[]; execute: ExecuteCommand; notice: string; cartId?: string;
  onCheckout: (cartId: string) => void; onClose: () => void; onOrders: (orderId?: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  const cart = cartId ? ledger.carts.find(row => row.cartId === cartId) : undefined;
  if (!cart) return <StoreDialog label="进货清单" onClose={onClose}>
    <div className="yue-drawer-body">
      <CartPanel ledger={ledger} products={products} execute={execute} onCheckout={onCheckout} activeOnly onFailure={() => setFailed(true)} />
      {failed && notice && <p role="alert" className="r3-warning">{notice}</p>}
    </div>
  </StoreDialog>;

  const submitted = cart.status === 'handed-off';
  const orders = ledger.orders.filter(order => order.cartId === cart.cartId);
  const lines = cart.lines.filter(line => line.orderPacks > 0);
  const goBack = () => { setFailed(false); onClose(); };
  return <StoreDialog label="悦合集 · 确认订单" onClose={goBack} fullPage>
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
          <button type="button" className="button primary" disabled={cart.status !== 'confirmed'} onClick={() => {
            setFailed(!execute({ type: 'confirm-demo-order', storeId: ledger.store.storeId, cartId: cart.cartId,
              version: cart.version, commandId: crypto.getRandomValues(new Uint32Array(4)).join('-') }));
          }}>提交悦合集订单（模拟）</button>
          <button type="button" className="button subtle" onClick={goBack}>暂不提交，返回 AI 助手</button>
        </footer>
      </>}
    </div>
  </StoreDialog>;
}
