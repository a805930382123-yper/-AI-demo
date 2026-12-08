import { selectDiagnosis } from './diagnosis.ts';
import { dayMs, resolveUpcomingHoliday, simulationDay } from './dates.ts';
import { isOpenOrder } from './fulfillment.ts';
import type { DecisionCommand, FulfillmentCommand } from './events';
import type { LocationId, Order, Product, Recommendation, SeasonalForecast, SkuId, StoreLedger, Task } from './types';

export const questionIntents = { replenishment: '查询补货', explanation: '解释建议', diagnosis: '区域诊断',
  external: '外部采购报备', shelf: '确认已补架' } as const;
export type QuestionIntent = keyof typeof questionIntents;

export function questionIntent(text: string): QuestionIntent | undefined {
  if (/外部采购|外采|报备|其他渠道/.test(text)) return 'external';
  if (/补架|上架/.test(text)) return 'shelf';
  if (/区域|诊断|货架问题/.test(text)) return 'diagnosis';
  if (/解释|为什么|依据/.test(text)) return 'explanation';
  if (/补货|进货|库存|采购建议|补.*箱|还(有|剩)/.test(text)) return 'replenishment';
}

export function questionProducts(text: string, catalog: Product[]) {
  const exact = catalog.filter(product => text.includes(product.name) || text.includes(product.skuId));
  if (exact.length) return exact;
  const matches = catalog.map(product => {
    for (let length = product.name.length - 1; length >= 2; length--) {
      for (let start = 0; start <= product.name.length - length; start++) {
        if (text.includes(product.name.slice(start, start + length))) return { product, length };
      }
    }
    return { product, length: 0 };
  });
  const longest = Math.max(2, ...matches.map(match => match.length));
  return matches.filter(match => match.length === longest).map(match => match.product);
}

export const storeQuestionLabels = { today: '今天该做什么？', replenishment: '今天补什么货？', slow: '哪些货卖不动？',
  expiry: '哪些货快过期？', holiday: '节日备什么货？', trial: '有哪些新品值得试试？', shelf: '我已补好货架' } as const;
export type StoreQuestion = keyof typeof storeQuestionLabels;

type StoreAnswerItem = { kind: 'recommendation'; value: Recommendation } | { kind: 'task'; value: Task } | { kind: 'order'; value: Order };
type StoreAnswer = { summary: string; items: StoreAnswerItem[]; needsStock?: boolean };

export function prepareStoreAnswer(ledger: StoreLedger, now: number, question: StoreQuestion, forecasts: SeasonalForecast[]): StoreAnswer {
  const pending = ledger.recommendations.filter(rec => rec.status === 'pending' && rec.validUntil > now);
  const openTasks = ledger.tasks.filter(task => ['pending', 'working', 'waiting'].includes(task.status));
  const someStockKnown = ledger.inventory.some(item => item.total.quantity !== null && ['effective', 'estimated'].includes(item.total.quality));
  const historyCount = new Set(ledger.historicalPurchases.map(row => row.skuId)).size;
  const missing = !someStockKnown ? `${historyCount ? `已有 ${historyCount} 款商品的历史采购记录。` : ''}请先盘点实际库存，再补充日销量和在途信息。` :
    !ledger.sales.length ? '已记录部分库存，还需补充这些商品的日销量和在途信息。' : undefined;
  const recommendations = (rows: Recommendation[], summary: string, empty: string): StoreAnswer => ({
    summary: rows.length ? summary : empty,
    items: rows.map(value => ({ kind: 'recommendation', value })),
  });
  switch (question) {
    case 'today': {
      const today = simulationDay(now);
      const tomorrow = simulationDay(now + dayMs);
      const orders = ledger.orders.filter(order => isOpenOrder(order) && [today, tomorrow].includes(simulationDay(order.expectedAt)));
      const candidates = pending.filter(rec => !['estimate', 'holiday'].includes(rec.type) &&
        (!rec.purchase || rec.confidence !== 'pending' && rec.purchase.recommendedPacks > 0) &&
        !openTasks.some(task => task.linkedRecommendationIds.includes(rec.recommendationId) || rec.linkedIssueIds.some(id => task.linkedIssueIds.includes(id))));
      const urgency = { urgent: 0, today: 1, plan: 1, opportunity: 2 };
      const rows = [
        ...candidates.map(value => ({ item: { kind: 'recommendation', value } as const,
          rank: ['verify', 'expiry', 'quarantine'].includes(value.type) ? 0 : urgency[value.priority] })),
        ...orders.map(value => ({ item: { kind: 'order', value } as const, rank: 1 })),
        ...openTasks.filter(task => !orders.some(order => order.orderId === task.payload.orderId)).sort((a, b) => a.dueAt - b.dueAt)
          .map(value => ({ item: { kind: 'task', value } as const, rank: value.dueAt <= now + dayMs ? 0 : 1 })),
      ];
      return { summary: rows.length ? `今天有 ${rows.length} 项店务值得留意。` : missing ?? '今天暂无待处理事项。',
        items: rows.sort((a, b) => a.rank - b.rank).map(row => row.item), needsStock: !rows.length && !someStockKnown };
    }
    case 'replenishment': {
      const rows = pending.filter(rec => !rec.payload.planId && (rec.type === 'verify' ||
        ['replenish', 'estimate'].includes(rec.type) && (rec.purchase?.netUnits ?? 0) > 0));
      return { ...recommendations(rows, missing ?? '这些商品有进货缺口或需要先核对库存。', missing ?? '按已记录的库存、销量和在途，今天暂无补货缺口。'),
        needsStock: !someStockKnown };
    }
    case 'slow':
      return recommendations(pending.filter(rec => rec.type === 'pause'), '这些商品卖得慢，可以先暂停进货。', missing ?? '暂无需要暂停进货的商品。');
    case 'expiry':
      return recommendations(ledger.recommendations.filter(rec => (rec.type === 'expiry' || rec.type === 'quarantine') &&
        (pending.includes(rec) || rec.status === 'task-created' && openTasks.some(task => task.linkedRecommendationIds.includes(rec.recommendationId))))
        .sort((a, b) => String(a.payload.expiresAt).localeCompare(String(b.payload.expiresAt))),
      '这些批次需要核对到期情况。', '已核实的批次中，暂无临期或过期记录。');
    case 'holiday': {
      const holiday = resolveUpcomingHoliday(now);
      if (!holiday) return { summary: '本店暂缺节日预测数据。', items: [] };
      const forecastIds = new Set(forecasts.filter(forecast => forecast.storeId === ledger.store.storeId &&
        forecast.days.some(day => day.date === holiday.start) && forecast.days.at(-1)?.date === holiday.end).map(forecast => forecast.forecastId));
      if (!forecastIds.size) return { summary: `本店暂缺${holiday.name}预测数据。`, items: [] };
      return recommendations(pending.filter(rec => rec.type === 'holiday' && forecastIds.has(String(rec.payload.forecastId)) && (rec.purchase?.netUnits ?? 0) > 0),
        `${holiday.name}期间，这些商品预计有备货缺口。`, missing ?? `${holiday.name}期间，暂无预计备货缺口。`);
    }
    case 'trial':
      return recommendations(pending.filter(rec => rec.type === 'trial' && rec.confidence === 'verified' && (rec.purchase?.recommendedPacks ?? 0) > 0),
        '这些新品符合本店现有试卖条件。', '按已记录的顾客需求、预算和货架空间，暂无可直接试卖的新品。');
    case 'shelf': {
      const rows = openTasks.filter(task => task.type === 'shelf-transfer' && (task.status === 'pending' || task.status === 'working'));
      return { summary: rows.length ? `有 ${rows.length} 项补架任务待确认。` : '目前没有等待确认的补架任务。',
        items: rows.map(value => ({ kind: 'task', value })) };
    }
  }
}

type Answer = { summary: string; recommendation?: Recommendation; issues?: ReturnType<typeof selectDiagnosis>;
  command?: DecisionCommand | FulfillmentCommand; area?: LocationId | '' };

export function prepareAnswer(ledger: StoreLedger, catalog: Product[], now: number, input: {
  text: string; skuId: SkuId; locationId: LocationId | ''; packs: number; arrived: boolean; expectedAt: number;
}): Answer {
  const intent = questionIntent(input.text);
  const matches = questionProducts(input.text, catalog);
  const product = matches.length === 1 ? matches[0] : catalog.find(row => row.skuId === input.skuId)!;
  const { skuId, name } = product;
  const { storeId } = ledger.store;
  if (intent === 'diagnosis') {
    const area = ledger.locations.find(row => input.text.includes(row.name))?.locationId ?? input.locationId;
    const issues = selectDiagnosis(ledger, 'area', area || undefined);
    return { summary: issues.length ? `当前区域有 ${issues.length} 项待处理问题。` : '所选区域暂无已识别的待处理问题。', issues, area };
  }
  if (intent === 'external') {
    if (!Number.isSafeInteger(input.packs) || input.packs < 1 || input.packs > 9999 || !Number.isSafeInteger(input.expectedAt) ||
      (!input.arrived && input.expectedAt < now)) return { summary: '填写正整数箱数，并核对到货时间。' };
    return { summary: `拟保存 ${name} 外采草稿，${input.packs} 箱（${input.packs * product.packSize} ${product.retailUnit}），${input.arrived ? '已收货' : '预计到货'}。确认报备后更新${input.arrived ? '库存' : '在途'}。`,
      command: { type: 'report-external-purchase', storeId, skuId, packs: input.packs, arrived: input.arrived, expectedAt: input.expectedAt } };
  }
  if (intent === 'shelf') {
    const task = ledger.tasks.find(row => row.type === 'shelf-transfer' && row.payload.skuId === skuId && (row.status === 'pending' || row.status === 'working'));
    if (!task) return { summary: `${name}暂无待执行的补架任务，可先查看经营动作。` };
    const from = ledger.locations.find(row => row.locationId === task.payload.fromLocationId);
    const to = ledger.locations.find(row => row.locationId === task.payload.toLocationId);
    return { summary: `拟确认将 ${task.payload.units} ${product.retailUnit}${name}从${from?.name ?? '原位置'}移到${to?.name ?? '补架位置'}，门店总量保持不变。`,
      command: { type: 'complete-task', storeId, taskId: task.taskId } };
  }
  if (intent === 'replenishment' || intent === 'explanation') {
    const pending = ledger.recommendations.filter(row => row.skuId === skuId && row.status === 'pending' && row.validUntil > now && !row.payload.planId);
    const recommendation = pending.find(row => row.type === 'replenish' || row.type === 'estimate') ?? pending.find(row => row.type === 'verify') ?? pending[0];
    const total = ledger.inventory.find(row => row.skuId === skuId)?.total;
    const stock = total?.quantity != null && ['effective', 'estimated'].includes(total.quality) ?
      `${name}${total.quality === 'estimated' ? '估计约有' : '店里还有'} ${total.quantity} ${product.retailUnit}。` : `${name}的实际库存待核对。`;
    return { summary: /库存|还有|还剩/.test(input.text) ? stock : recommendation?.title ?? stock, recommendation };
  }
  return { summary: '可查询补货、解释建议、查看区域诊断、报备外部采购或确认已补架。' };
}
