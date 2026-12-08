import type { BusinessState } from './businessState';
import type { DecisionCommand } from './events';
import { applyReceivedExternalStock, trialTasks } from './fulfillment.ts';
import { dayMs, simulationDay } from './dates.ts';
import { coordinatePurchase, remainingPurchaseBudget } from './purchasePlanning.ts';
import { refreshRecommendations } from './recommendations.ts';
import type { Order, PurchaseCart, Recommendation, SkuId, StoreLedger, Task } from './types';

type DecisionResult = { ledger: StoreLedger; newEntityIds: string[] } | { reason: string };

function quoteCart(cart: PurchaseCart, ledger: StoreLedger, state: BusinessState): PurchaseCart {
  const choices = cart.linkedRecommendationIds.flatMap(id => {
    const row = ledger.recommendations.find(rec => rec.recommendationId === id);
    if (!row) return [];
    const current = row.status === 'pending' ? row : [...ledger.recommendations].reverse().find(rec =>
      rec.subjectKey === row.subjectKey && rec.status === 'pending');
    return current ? [current] : [];
  });
  const lines = [...new Set(choices.map(row => row.skuId))].map(skuId => {
    const selected = choices.filter(row => row.skuId === skuId && row.purchase);
    const product = state.products.find(row => row.skuId === skuId)!;
    const trial = selected.find(row => row.type === 'trial');
    const quote = coordinatePurchase(ledger, product, selected.flatMap(row => row.purchase!.demand), state.clock.now, {
      packs: cart.overrides[skuId], allowPause: cart.pauseExceptions.includes(skuId),
      maxPacks: typeof trial?.payload.maxPacks === 'number' ? trial.payload.maxPacks : undefined,
      packCostCents: trial?.purchase?.packPriceCents, leadDays: trial ? 1 : undefined,
    });
    return typeof trial?.payload.planId === 'string' ? { ...quote, planId: trial.payload.planId,
      planRevision: Number(trial.payload.planRevision), trialDays: Number(trial.payload.trialDays) } : quote;
  });
  const blockers = [...new Set(lines.flatMap(row => row.blockers))];
  const budget = remainingPurchaseBudget(ledger, simulationDay(state.clock.now));
  const regularAmount = lines.filter(row => !row.trial).reduce((sum, line) => sum + line.amountCents, 0);
  const trialAmount = lines.filter(row => row.trial).reduce((sum, line) => sum + line.amountCents, 0);
  if (budget !== null && regularAmount > budget && !blockers.includes('超出可用预算')) blockers.push('超出可用预算');
  const trialBudget = ledger.store.constraints.trialBudgetCents;
  const sharedTrialAmount = lines.filter(row => row.trial && ledger.store.constraints.trialBudgetCentsBySku?.[row.skuId] === undefined)
    .reduce((sum, line) => sum + line.amountCents, 0);
  if (trialBudget !== null && sharedTrialAmount > trialBudget) blockers.push('超出新品试卖预算');
  if (choices.length !== cart.linkedRecommendationIds.length) blockers.push('部分建议已变化，请重新选择');
  return {
    ...cart, lines, blockers, linkedRecommendationIds: choices.map(row => row.recommendationId),
    demandWindows: lines.flatMap(line => line.demand.length ? [{ start: line.demand[0].date, end: line.demand.at(-1)!.date }] : []),
    quotedPriceCents: regularAmount + trialAmount,
  };
}

export function refreshDecisionState(ledger: StoreLedger, state: BusinessState): StoreLedger {
  const current = refreshRecommendations(ledger, state);
  return { ...current, carts: current.carts.map(cart => {
    if (cart.status !== 'editing' && cart.status !== 'review') return cart;
    const next = quoteCart(cart, current, state);
    const status = next.blockers.includes('部分建议已变化，请重新选择') ? 'review' : cart.status;
    return JSON.stringify(next) === JSON.stringify(cart) && cart.status === status ? cart : { ...next, status, version: cart.version + 1 };
  }) };
}

export function changeDecision(ledger: StoreLedger, state: BusinessState, command: DecisionCommand, eventId: string): DecisionResult {
  const now = state.clock.now;
  const storeId = ledger.store.storeId;
  const result = (next: StoreLedger, newEntityIds: string[] = []): DecisionResult => ({ ledger: next, newEntityIds });
  if (command.type === 'set-forecast-settings') {
    const { purchaseBudgetCents, coverageDays, trialBudgetCents } = command;
    if (purchaseBudgetCents !== null && (!Number.isSafeInteger(purchaseBudgetCents) || purchaseBudgetCents < 0)) return { reason: '采购预算需为非负金额。' };
    if (coverageDays !== undefined && (!Number.isSafeInteger(coverageDays) || coverageDays < 1 || coverageDays > 30)) return { reason: '备货天数需为 1 至 30 天的整数。' };
    if (trialBudgetCents != null && (!Number.isSafeInteger(trialBudgetCents) || trialBudgetCents < 0)) return { reason: '试卖预算需为非负金额。' };
    return result({ ...ledger, weather: command.weather,
      store: { ...ledger.store, constraints: { ...ledger.store.constraints, purchaseBudgetCents,
        ...(coverageDays === undefined ? {} : { coverageDays }), ...(trialBudgetCents === undefined ? {} : { trialBudgetCents }) } },
      ledgerVersion: ledger.ledgerVersion + 1 });
  }

  if (command.type === 'set-sales-estimate') {
    const hasActiveSku = ledger.assortment.some(row => row.skuId === command.skuId && row.status === 'active');
    if (!hasActiveSku || ledger.store.dataSources.includes('POS') || !Number.isSafeInteger(command.dailyUnits) || command.dailyUnits < 0) {
      return { reason: '请选择在售且缺少 POS 记录的商品，录入非负日销量估算。' };
    }
    return result({ ...ledger, ledgerVersion: ledger.ledgerVersion + 1,
      salesEstimates: [...ledger.salesEstimates.filter(row => row.skuId !== command.skuId), {
        skuId: command.skuId, dailyUnits: command.dailyUnits, noIncoming: command.noIncoming, eventId,
      }] });
  }

  if (command.type === 'report-external-purchase') {
    if (!state.products.some(row => row.skuId === command.skuId) ||
      !Number.isSafeInteger(command.packs) || command.packs < 1 || command.packs > 9999 ||
      !Number.isSafeInteger(command.expectedAt) || (!command.arrived && command.expectedAt < now)) {
      return { reason: '请填写商品、正整数箱数和有效的预计到货时间。' };
    }
    const reportId = 'report-' + eventId;
    return result({ ...ledger, externalPurchases: [...ledger.externalPurchases, {
      reportId, skuId: command.skuId, packs: command.packs, arrived: command.arrived,
      expectedAt: command.arrived ? now : command.expectedAt, status: 'pending',
    }] }, [reportId]);
  }

  if (command.type === 'confirm-external-purchase') {
    const report = ledger.externalPurchases.find(row => row.reportId === command.reportId && row.status === 'pending');
    if (!report) return { reason: '找不到待确认的外部采购报备。' };
    const { skuId, packSize, packCostCents } = state.products.find(row => row.skuId === report.skuId)!;
    const units = report.packs * packSize;
    const orderId = 'external-' + eventId;
    const order: Order = { orderId, storeId, expectedAt: report.expectedAt, confirmedAt: now, channel: 'external',
      status: report.arrived ? 'completed' : report.expectedAt < now ? 'exception' : 'shipping',
      lines: [{ skuId, units, packSize, packPriceCents: packCostCents, receivedUnits: report.arrived ? units : 0, cancelledUnits: 0 }],
    };
    const next: StoreLedger = { ...ledger, orders: [...ledger.orders, order], ledgerVersion: ledger.ledgerVersion + 1,
      externalPurchases: ledger.externalPurchases.map(row => row === report ? { ...row, status: 'confirmed' } : row) };
    if (report.arrived) {
      const receipt = { receiptId: 'receipt-' + eventId, orderId, storeId, lines: [{ skuId, units }], receivedAt: now };
      Object.assign(next, applyReceivedExternalStock(ledger, order, receipt, eventId));
      next.receipts = [...ledger.receipts, receipt];
    }
    return result(next, [orderId]);
  }

  if (command.type === 'decide-recommendation' || command.type === 'add-to-cart') {
    const rec = ledger.recommendations.find(row => row.recommendationId === command.recommendationId);
    if (!rec || rec.status !== 'pending' || rec.revision !== command.revision || rec.validUntil <= now) {
      return { reason: '建议已更新，请重新查看当前版本。' };
    }
    if (command.type === 'add-to-cart') {
      if (!rec.purchase || !rec.purchase.recommendedPacks || rec.type === 'estimate' || rec.confidence === 'pending') {
        return { reason: '此建议尚无可选的采购数量。' };
      }
      const current = ledger.carts.find(row => row.status === 'editing' || row.status === 'review');
      if (current?.linkedRecommendationIds.includes(rec.recommendationId)) return { reason: '该建议已在采购草稿中。' };
      const draft: PurchaseCart = current ? { ...current, status: 'editing', version: current.version + 1,
        linkedRecommendationIds: [...current.linkedRecommendationIds, rec.recommendationId] } : {
        cartId: 'cart-' + eventId, storeId, demandWindows: [], linkedRecommendationIds: [rec.recommendationId],
        lines: [], overrides: {}, pauseExceptions: [], blockers: [], status: 'editing', version: 1, quotedPriceCents: 0,
      };
      const cart = quoteCart(draft, ledger, state);
      return result({ ...ledger, carts: current ? ledger.carts.map(row => row === current ? cart : row) : [...ledger.carts, cart] }, [cart.cartId]);
    }

    if (command.choice !== 'accept') {
      const decision = { at: now, until: now + (command.choice === 'decline' ? 3 : 1) * dayMs, reason: command.reason?.trim() || undefined };
      const status = command.choice === 'decline' ? 'declined' : 'deferred';
      return result({ ...ledger, recommendations: ledger.recommendations.map(row => row === rec ? { ...row, status, decision } : row) });
    }

    if (rec.purchase || rec.type === 'verify') return { reason: '请从建议进入采购草稿或定向核验。' };
    const pause = rec.type === 'pause';
    const until = now + (pause ? Number(rec.payload.pauseDays) : 1) * dayMs;
    const task: Task = {
      taskId: 'task-' + eventId, storeId, type: pause ? 'pause-review' : rec.type === 'shelf' ? 'shelf-transfer' : rec.type,
      dueAt: until, ownerRole: 'owner', status: 'pending', linkedRecommendationIds: [rec.recommendationId], linkedIssueIds: rec.linkedIssueIds,
      evidenceRefs: rec.evidenceRefs, payload: { ...rec.payload, skuId: rec.skuId }, dependencies: [], createdAt: now, resultRefs: [],
    };
    return result({
      ...ledger, tasks: [...ledger.tasks, task],
      purchasePauses: pause ? [...ledger.purchasePauses, { skuId: rec.skuId, until, recommendationId: rec.recommendationId }] : ledger.purchasePauses,
      recommendations: ledger.recommendations.map(row => row === rec ? { ...row, status: 'task-created', decision: { at: now } } : row),
    }, [task.taskId]);
  }

  const cart = ledger.carts.find(row => row.cartId === command.cartId);
  if (!cart || cart.version !== command.version) return { reason: '草稿有新版本，请重新核对。' };
  const replace = (next: PurchaseCart) => ledger.carts.map(row => row === cart ? next : row);
  if (command.type === 'edit-cart') {
    if (cart.status !== 'editing' || !cart.lines.some(line => line.skuId === command.skuId) || !Number.isSafeInteger(command.packs) || command.packs < 0 || command.packs > 9999) {
      return { reason: '请选择可编辑的采购行并填写整数箱数。' };
    }
    const pauseExceptions = command.allowPause === undefined ? cart.pauseExceptions :
      [...cart.pauseExceptions.filter(id => id !== command.skuId), ...(command.allowPause ? [command.skuId] : [])];
    const draft = { ...cart, overrides: { ...cart.overrides, [command.skuId]: command.packs }, pauseExceptions, version: cart.version + 1 };
    return result({ ...ledger, carts: replace(quoteCart(draft, ledger, state)) }, [cart.cartId]);
  }

  const lines = cart.lines.filter(line => line.units > 0);
  if (command.type === 'cancel-cart') {
    if (!['editing', 'review', 'confirmed'].includes(cart.status)) return { reason: '当前订单已交接，请在履约流程处理。' };
    return result({ ...ledger, carts: replace({ ...cart, status: 'cancelled', version: cart.version + 1 }),
      tasks: ledger.tasks.map(task => task.payload.cartId === cart.cartId && task.status === 'pending' ? { ...task, status: 'cancelled' } : task),
    }, [cart.cartId]);
  }

  if (command.type === 'confirm-cart') {
    if (cart.status !== 'editing' || !lines.length || cart.blockers.length) return { reason: cart.blockers.join('；') || '请先选择采购数量。' };
    const ids = cart.linkedRecommendationIds.filter(id => ledger.recommendations.some(rec => rec.recommendationId === id && lines.some(line => line.skuId === rec.skuId)));
    const task: Task = {
      taskId: 'task-' + eventId, storeId, type: 'purchase', linkedRecommendationIds: ids, linkedIssueIds: [],
      payload: { cartId: cart.cartId, quotedPriceCents: cart.quotedPriceCents }, ownerRole: 'owner', status: 'pending',
      dueAt: now + dayMs, evidenceRefs: ids, dependencies: [], createdAt: now, resultRefs: [],
    };
    return result({ ...ledger, carts: replace({ ...cart, status: 'confirmed', version: cart.version + 1, lines, linkedRecommendationIds: ids,
      confirmedDataVersion: ledger.ledgerVersion }),
      tasks: [...ledger.tasks, task],
      recommendations: ledger.recommendations.map(rec => ids.includes(rec.recommendationId) ? {
        ...rec, status: 'task-created',
        decision: { at: now, originalPacks: rec.purchase?.recommendedPacks, selectedPacks: lines.find(line => line.skuId === rec.skuId)?.orderPacks },
      } : rec),
    }, [cart.cartId, task.taskId]);
  }

  if (cart.status !== 'confirmed') return { reason: '请先确认采购草稿。' };
  const dates = [...new Set(lines.map(line => line.deliveryDate))];
  const orders: Order[] = dates.map((date, index) => ({
    orderId: 'order-' + eventId + '-' + (index + 1), storeId, cartId: cart.cartId, status: 'confirmed', channel: 'platform',
    expectedAt: Math.max(now, Date.parse(date + 'T15:00:00+08:00')), confirmedAt: now,
    lines: lines.filter(line => line.deliveryDate === date).map(({ skuId, packSize, units, packPriceCents, trial, planId, planRevision, trialDays }) =>
      ({ skuId, packSize, units, packPriceCents, trial, ...(planId && { planId, planRevision, trialDays }), receivedUnits: 0, cancelledUnits: 0 })),
  }));
  return result({
    ...ledger, orders: [...ledger.orders, ...orders], carts: replace({ ...cart, status: 'handed-off', version: cart.version + 1 }),
    tasks: [...ledger.tasks.map(task => task.payload.cartId === cart.cartId && task.status === 'pending' ?
      { ...task, status: 'waiting' as const, resultRefs: orders.map(row => row.orderId) } : task), ...trialTasks(ledger, orders, now)],
    ledgerVersion: ledger.ledgerVersion + 1,
  }, orders.map(row => row.orderId));
}
