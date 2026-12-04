import { coordinatePurchase, dailyWindow, seasonalWindows } from './decisionEngine';
import { recommendationWindows } from './recommendations';
import { addReceivedStock, usableFact } from './storeLedger';
import { createRecommendationTask, reconcileCartTasks } from './tasks';
import { addDays, parseTime } from './time';
import type { BusinessState, DemandWindow, InventoryFact, Order, PurchaseCart, Recommendation, SkuId, StoreData, StoreId, Task } from './types';

type StoreCommand = { id: string; storeId: StoreId };
type RecommendationCommand = StoreCommand & { recommendationId: string; revision: number };
type CartCommand = StoreCommand & { cartId: string; version: number };
export type DecisionCommand =
  | (RecommendationCommand & { type: 'accept_recommendation'; packs?: number; allowPauseException?: boolean })
  | (RecommendationCommand & { type: 'decline_recommendation'; reason?: string; deferDays?: number })
  | (CartCommand & { type: 'set_cart_quantity'; skuId: SkuId; packs: number; allowPauseException?: boolean })
  | (CartCommand & { type: 'confirm_cart' })
  | (CartCommand & { type: 'cancel_cart' })
  | (StoreCommand & { type: 'set_purchase_budget'; budgetCents: number | null })
  | (StoreCommand & { type: 'set_sales_estimate'; skuId: SkuId; dailyUnits: number; noInTransit: boolean })
  | (StoreCommand & { type: 'report_external_purchase'; skuId: SkuId; units: number; arrived: boolean; expectedAt?: string })
  | (StoreCommand & { type: 'confirm_external_purchase'; reportId: string });

type Result = { data: StoreData; eventType: string; payload: Record<string, unknown>; refs: string[] } | { error: string };
const purchaseTypes = new Set<Recommendation['type']>(['trial', 'replenish', 'seasonal']);
const validQuantity = (quantity: number) => Number.isSafeInteger(quantity) && quantity > 0;

function updateRecommendation(data: StoreData, replacement: Recommendation): StoreData {
  return { ...data, recommendations: data.recommendations.map(rec => rec.id === replacement.id ? replacement : rec) };
}

function updateCart(data: StoreData, replacement: PurchaseCart): StoreData {
  const carts = data.carts.some(cart => cart.id === replacement.id)
    ? data.carts.map(cart => cart.id === replacement.id ? replacement : cart) : [...data.carts, replacement];
  return { ...data, carts };
}

function buildCart(state: BusinessState, data: StoreData, cart: PurchaseCart): PurchaseCart | { error: string } {
  const groups = new Map<SkuId, Recommendation[]>();
  for (const rec of data.recommendations) {
    if (!cart.recommendationIds.includes(rec.id)) continue;
    const group = groups.get(rec.skuId) ?? [];
    group.push(rec);
    groups.set(rec.skuId, group);
  }
  const lines: PurchaseCart['lines'] = [];
  const lineWindows: Partial<Record<SkuId, DemandWindow[]>> = {};
  const remainingBudget = data.store.constraints.purchaseBudgetCents;
  let total = 0;
  let reserved = 0;
  const alerts: string[] = [];
  for (const [skuId, recommendations] of groups) {
    const product = state.products[skuId];
    const trial = recommendations.find(rec => rec.type === 'trial');
    const requestedPacks = cart.overrides?.[skuId];
    const windows = recommendations.flatMap(rec => {
      if (rec.type === 'seasonal') return seasonalWindows(state, data.store.id, skuId);
      if (rec.type === 'replenish') {
        const window = dailyWindow(state, data.store.id, skuId);
        return window ? [window] : [];
      }
      return recommendationWindows(rec);
    });
    let packs: number;
    let costPerPackCents = product.costPerPackCents;
    if (trial) {
      if (recommendations.some(rec => rec.type !== 'trial')) return { error: '新品试卖和常规采购冲突，请分开核对。' };
      const current = data.recommendations.filter(rec => rec.skuId === skuId && rec.type === 'trial' && rec.status !== 'superseded').at(-1);
      const resource = state.resources.find(item => item.id === trial.payload.resourceId);
      const maxPacks = current?.payload.packs ?? trial.payload.packs ?? 0;
      packs = requestedPacks ?? trial.decision?.packs ?? maxPacks;
      costPerPackCents = trial.payload.pricePerPackCents ?? resource?.costPerPackCents ?? costPerPackCents;
      if (packs > maxPacks) return { error: '试卖箱数超过当前预算、空间或首次试卖约束。' };
      if (data.carts.some(entry => entry.id !== cart.id && entry.status === 'confirmed' && entry.lines.some(line => line.skuId === skuId)) ||
        data.orders.some(order => order.status !== 'cancelled' && order.lines.some(line => line.skuId === skuId))) {
        return { error: '已有该新品的有效采购承诺，请先核对现有计划。' };
      }
    } else {
      const exception = cart.pauseExceptions?.includes(skuId);
      const plan = coordinatePurchase(state, data.store.id, skuId, windows, { excludeCartId: cart.id, allowPausedDaily: exception,
        ...(requestedPacks !== undefined && { requestedPacks }) });
      if (plan.blocked) return { error: plan.alerts.join(' ') || '当前库存、预算或容量条件需要复核。' };
      alerts.push(...plan.alerts);
      if (exception) alerts.push(`${product.name}使用本次采购例外，原暂停约束保留。`);
      packs = plan.packs;
      reserved = Math.max(reserved, plan.reservedBudgetCents);
    }
    if (packs === 0) continue;
    if (!validQuantity(packs) || !Number.isSafeInteger(packs * product.packSize) || !Number.isSafeInteger(packs * costPerPackCents)) {
      return { error: '请填写安全范围内的正整数箱数。' };
    }
    lines.push({ skuId, packSize: product.packSize, units: packs * product.packSize, costPerPackCents });
    lineWindows[skuId] = windows;
    total += packs * costPerPackCents;
  }
  if (remainingBudget !== null && total + reserved > remainingBudget) return { error: '确认的采购承诺与当前草稿金额超过本周期预算。' };
  if (!lines.length) return { error: '当前草稿没有需要确认的采购量。' };
  return { ...cart, lines, lineWindows, demandWindows: Object.values(lineWindows).flatMap(windows => windows ?? []), quoteCents: total, alerts: [...new Set(alerts)] };
}

function enrollTrial(data: StoreData, skuId: SkuId, at: string, eventId: string): StoreData | { error: string } {
  const inStore = data.assortment.find(row => row.skuId === skuId);
  if (inStore?.status === 'trial') return data;
  const stock = data.ledger[skuId];
  if (!data.store.assortmentComplete || inStore?.status === 'active' || stock && (!usableFact(stock.total) || stock.total.quantity !== 0)) {
    return { error: '请先确认该商品尚未在售且没有现货，再建立首次试卖库存。' };
  }
  const version = data.ledgerVersion + 1;
  const total: InventoryFact = { quantity: 0, quality: 'verified', source: 'owner', observedAt: at, updatedAt: at, eventId, version };
  return {
    ...data, assortment: [...data.assortment.filter(row => row.skuId !== skuId), { skuId, status: 'trial', source: 'owner', updatedAt: at }],
    ledger: { ...data.ledger, [skuId]: {
      skuId, total, erp: stock?.erp ?? { ...total, quantity: null, quality: 'unknown' }, positions: {}, positionsComplete: false, batches: [],
    } }, ledgerVersion: version,
  };
}

function acceptRecommendation(
  state: BusinessState, data: StoreData, rec: Recommendation, command: Extract<DecisionCommand, { type: 'accept_recommendation' }>,
): Result {
  if (rec.payload.pauseExceptionRequired && !command.allowPauseException) {
    return { error: '本商品仍在暂停期。请明确确认本次采购例外，原暂停及复核继续保留。' };
  }
  if (rec.payload.estimateOnly) return { error: '该建议仅为估计参考，请补齐预算、容量和经营数据后再采购。' };
  const isPurchase = purchaseTypes.has(rec.type);
  const packs = isPurchase ? command.packs ?? rec.payload.packs : undefined;
  if (isPurchase && (packs === undefined || !validQuantity(packs))) return { error: '采购箱数必须是正整数。' };
  const at = state.clock.now;
  const accepted = { ...rec, status: 'accepted' as const, decision: { at, packs } };
  const next = updateRecommendation(data, accepted);
  const payload = { recommendationId: rec.id, revision: rec.revision, offeredPacks: rec.payload.packs, packs, pauseException: rec.payload.pauseExceptionRequired && command.allowPauseException };
  if (rec.type === 'pause') {
    const days = rec.payload.days ?? 14;
    const dueAt = addDays(at, days);
    const task: Task = {
      id: `TASK-${rec.id}-REVIEW`, storeId: data.store.id, type: 'follow_up', skuId: rec.skuId,
      recommendationIds: [rec.id], issueIds: rec.issueIds, status: 'pending', owner: 'owner',
      createdAt: at, dueAt, dependencies: [], resultRefs: [],
    };
    return { data: { ...updateRecommendation(next, { ...accepted, status: 'task' }),
      pauses: [...(data.pauses ?? []), { id: `PAUSE-${rec.id}`, skuId: rec.skuId, recommendationId: rec.id, from: at, until: dueAt }],
      tasks: [...data.tasks, task] }, eventType: 'purchase_paused', payload: { ...payload, dueAt }, refs: [rec.id, task.id] };
  }
  if (!isPurchase) {
    const task = createRecommendationTask(accepted, at);
    return { data: { ...updateRecommendation(next, { ...accepted, status: 'task' }), tasks: [...data.tasks, task] },
      eventType: 'recommendation_accepted', payload: { ...payload, taskId: task.id }, refs: [rec.id, task.id] };
  }
  const current = data.carts.find(cart => cart.status === 'editing');
  const cart: PurchaseCart = current ? { ...current, version: current.version + 1 } : {
    id: `CART-${command.id}`, storeId: data.store.id, status: 'editing', version: 1,
    recommendationIds: [], demandWindows: [], lines: [], quoteCents: 0,
  };
  const priorVersions = new Set(data.recommendations.filter(row => row.skuId === rec.skuId && row.type === rec.type).map(row => row.id));
  const cartDraft = buildCart(state, next, {
    ...cart, recommendationIds: [...cart.recommendationIds.filter(id => !priorVersions.has(id)), rec.id],
    ...(rec.payload.pauseExceptionRequired && command.allowPauseException && { pauseExceptions: [...new Set([...(cart.pauseExceptions ?? []), rec.skuId])] }),
    ...(command.packs !== undefined && command.packs !== rec.payload.packs && { overrides: { ...cart.overrides, [rec.skuId]: command.packs } }),
  });
  if ('error' in cartDraft) return cartDraft;
  const enrolled = rec.type === 'trial' ? enrollTrial(next, rec.skuId, at, `event:${command.id}`) : next;
  if ('error' in enrolled) return enrolled;
  const withCart = updateCart(enrolled, cartDraft);
  const tasks = reconcileCartTasks(withCart, cartDraft, at);
  const taskId = `TASK-${cartDraft.id}-${rec.skuId}`;
  return { data: { ...withCart, tasks }, eventType: 'recommendation_accepted',
    payload: { ...payload, cartId: cartDraft.id, cartVersion: cartDraft.version, taskId }, refs: [rec.id, cartDraft.id, taskId] };
}

function changeCart(
  state: BusinessState, data: StoreData, cart: PurchaseCart,
  command: Extract<DecisionCommand, { type: 'set_cart_quantity' | 'confirm_cart' }>,
): Result {
  const commandSetsQuantity = command.type === 'set_cart_quantity';
  if (commandSetsQuantity && (!cart.lines.some(line => line.skuId === command.skuId) || !validQuantity(command.packs))) {
    return { error: '请为清单里的商品设置正整数箱数。' };
  }
  const draft = buildCart(state, data, {
    ...cart, version: cart.version + 1,
    ...(commandSetsQuantity && { overrides: { ...cart.overrides, [command.skuId]: command.packs } }),
    ...(commandSetsQuantity && command.allowPauseException && { pauseExceptions: [...new Set([...(cart.pauseExceptions ?? []), command.skuId])] }),
  });
  if ('error' in draft) return commandSetsQuantity ? draft : { error: `请重新核对采购草稿。${draft.error}` };
  if (!commandSetsQuantity && (JSON.stringify(draft.lines) !== JSON.stringify(cart.lines) ||
    JSON.stringify(draft.demandWindows) !== JSON.stringify(cart.demandWindows) || JSON.stringify(draft.alerts) !== JSON.stringify(cart.alerts ?? []))) {
    return { error: '事实、需求或约束已变化。请编辑箱数，或重新核对并明确保留原量。' };
  }
  const next: PurchaseCart = commandSetsQuantity ? draft : { ...draft, status: 'confirmed', confirmedAt: state.clock.now };
  const changed = updateCart(data, next);
  const tasks = reconcileCartTasks(changed, next, state.clock.now);
  return { data: { ...changed, tasks }, eventType: commandSetsQuantity ? 'cart_quantity_set' : 'cart_confirmed', refs: [cart.id],
    payload: { cartId: cart.id, version: next.version, quoteCents: next.quoteCents,
      ...(commandSetsQuantity && { skuId: command.skuId, packs: command.packs, pauseException: command.allowPauseException }) } };
}

export function applyDecisionCommand(state: BusinessState, command: DecisionCommand): Result {
  const data = state.stores[command.storeId];
  if (!data) return { error: '该样板门店不存在。' };
  switch (command.type) {
    case 'accept_recommendation':
    case 'decline_recommendation': {
      const rec = data.recommendations.find(item => item.id === command.recommendationId);
      if (!rec || rec.revision !== command.revision || rec.status !== 'pending' || Date.parse(rec.validUntil) <= Date.parse(state.clock.now)) {
        return { error: '这条建议已有更新或店主已处理，请打开当前版本。' };
      }
      if (command.type === 'accept_recommendation') return acceptRecommendation(state, data, rec, command);
      const reason = command.reason?.trim();
      if (command.deferDays !== undefined && (!validQuantity(command.deferDays) || command.deferDays > 365)) return { error: '暂缓天数须为 1 到 365 的整数。' };
      const deferUntil = addDays(state.clock.now, command.deferDays ?? 2);
      const status = command.deferDays === undefined ? 'declined' : 'deferred';
      return { data: updateRecommendation(data, { ...rec, status, decision: { at: state.clock.now, reason, deferUntil } }),
        eventType: `recommendation_${status}`, refs: [rec.id], payload: { revision: rec.revision, reason, deferUntil } };
    }
    case 'set_cart_quantity':
    case 'confirm_cart':
    case 'cancel_cart': {
      const cart = data.carts.find(item => item.id === command.cartId);
      if (!cart || cart.version !== command.version) return { error: '草稿已更新，请重新打开当前版本。' };
      if (command.type === 'cancel_cart') {
        if (cart.status !== 'editing' && cart.status !== 'confirmed' && cart.status !== 'review' || data.orders.some(order => order.cartId === cart.id)) {
          return { error: '已交接的采购请从订单履约处理。' };
        }
        const next = updateCart(data, { ...cart, status: 'cancelled', version: cart.version + 1 });
        return { data: { ...next, tasks: next.tasks.map(task => task.cartId === cart.id && ['pending', 'active', 'waiting'].includes(task.status)
          ? { ...task, status: 'cancelled' } : task), recommendations: next.recommendations.map(rec => cart.recommendationIds.includes(rec.id) && rec.status === 'accepted' ?
          { ...rec, status: 'superseded' } : rec) }, eventType: 'cart_cancelled', payload: { cartId: cart.id }, refs: [cart.id] };
      }
      if (cart.status !== 'editing') return { error: '草稿已确认，请重新打开当前版本。' };
      return changeCart(state, data, cart, command);
    }
    case 'set_purchase_budget': {
      const { budgetCents } = command;
      if (budgetCents !== null && (!Number.isSafeInteger(budgetCents) || budgetCents < 0)) return { error: '预算以非负整数分记录。' };
      return { data: { ...data, store: { ...data.store, constraints: { ...data.store.constraints, purchaseBudgetCents: budgetCents } } },
        eventType: 'purchase_budget_set', refs: [command.storeId], payload: { budgetCents } };
    }
    case 'set_sales_estimate': {
      const { skuId, dailyUnits, noInTransit } = command;
      if (!data.assortment.some(row => row.skuId === skuId && row.status === 'active') || !validQuantity(dailyUnits)) {
        return { error: '请先确认本店商品在售，并填写正整数日销量估计。' };
      }
      return { data: { ...data, salesEstimates: { ...data.salesEstimates, [skuId]: { dailyUnits, noInTransit, statedAt: state.clock.now } } },
        eventType: 'sales_estimate_set', refs: [skuId], payload: { skuId, dailyUnits, noInTransit } };
    }
    case 'report_external_purchase': {
      const { skuId, units, arrived, id } = command;
      if (!state.products[skuId] || !data.assortment.some(row => row.skuId === skuId) || !validQuantity(units)) {
        return { error: '请选择本店商品，填入正整数的采购数量。' };
      }
      const expectedAt = arrived ? state.clock.now : command.expectedAt ? parseTime(command.expectedAt) : null;
      if (!expectedAt || Date.parse(expectedAt) < Date.parse(state.clock.now)) return { error: '尚未到货时请选择未来的预计到货时间。' };
      return { data: { ...data, externalPurchases: [...(data.externalPurchases ?? []), {
        id, skuId, units, arrived, expectedAt, status: 'pending', recordedAt: state.clock.now,
      }] }, eventType: 'external_purchase_reported', refs: [id, skuId], payload: { skuId, units, arrived, expectedAt } };
    }
    case 'confirm_external_purchase': {
      const report = data.externalPurchases?.find(item => item.id === command.reportId);
      if (!report || report.status !== 'pending') return { error: '该外采报备不存在或已确认。' };
      const { skuId, units, arrived, expectedAt } = report;
      const product = state.products[skuId];
      const at = state.clock.now;
      const ledger = data.ledger[skuId];
      let next = data;
      if (arrived && ledger && usableFact(ledger.total)) {
        if (!Number.isSafeInteger(ledger.total.quantity + units)) return { error: '数量超出可记录范围。' };
        const version = data.ledgerVersion + 1;
        next = { ...data, ledgerVersion: version, ledger: { ...data.ledger, [skuId]: addReceivedStock(ledger, units, {
          eventId: `event:${command.id}`, observedAt: at, updatedAt: at, version,
        }) } };
      }
      const order: Order = {
        id: `EXTERNAL-${report.id}`, storeId: command.storeId, channel: 'external', status: arrived ? 'complete' : 'confirmed',
        confirmedAt: at, expectedAt, lines: [{ skuId, units, receivedUnits: arrived ? units : 0, cancelledUnits: 0,
          packSize: product.packSize, costPerPackCents: product.costPerPackCents }],
      };
      return { data: { ...next, orders: [...data.orders, order], externalPurchases: (data.externalPurchases ?? []).map(item => item.id === report.id ?
        { ...item, status: 'confirmed', orderId: order.id } : item) },
      eventType: 'external_purchase_confirmed', refs: [report.id, order.id, skuId], payload: { reportId: report.id, skuId, units, arrived, expectedAt } };
    }
  }
}
