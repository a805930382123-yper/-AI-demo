import { selectDiagnosis } from './diagnosis.ts';
import type { DecisionCommand, FulfillmentCommand } from './events';
import type { LocationId, Product, Recommendation, SkuId, StoreLedger } from './types';

export const questionIntents = { replenishment: '查询补货', explanation: '解释建议', diagnosis: '区域诊断',
  external: '外部采购报备', shelf: '确认已补架' } as const;
export type QuestionIntent = keyof typeof questionIntents;

export function questionIntent(text: string): QuestionIntent | undefined {
  if (/外部采购|外采|报备/.test(text)) return 'external';
  if (/补架|上架/.test(text)) return 'shelf';
  if (/区域|诊断|货架问题/.test(text)) return 'diagnosis';
  if (/解释|为什么|依据/.test(text)) return 'explanation';
  if (/补货|进货|库存|采购建议/.test(text)) return 'replenishment';
}

type Answer = { summary: string; recommendation?: Recommendation; issues?: ReturnType<typeof selectDiagnosis>;
  command?: DecisionCommand | FulfillmentCommand; area?: LocationId | '' };

export function prepareAnswer(ledger: StoreLedger, catalog: Product[], now: number, input: {
  text: string; skuId: SkuId; locationId: LocationId | ''; packs: number; arrived: boolean; expectedAt: number;
}): Answer {
  const intent = questionIntent(input.text);
  const product = catalog.find(row => input.text.includes(row.skuId) || input.text.includes(row.name)) ?? catalog.find(row => row.skuId === input.skuId)!;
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
    return { summary: `拟保存 ${name} 外采草稿，${input.packs} 箱（${input.packs * product.packSize} ${product.retailUnit}），${input.arrived ? '已收货' : '预计到货'}。在采购页确认报备后更新库存。`,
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
    const pending = ledger.recommendations.filter(row => row.skuId === skuId && row.status === 'pending' && !row.payload.planId);
    const recommendation = pending.find(row => row.type === 'replenish' || row.type === 'estimate') ?? pending.find(row => row.type === 'verify') ?? pending[0];
    return { summary: recommendation ? recommendation.title : `${name}暂无待确认建议。`, recommendation };
  }
  return { summary: '可查询补货、解释建议、查看区域诊断、报备外部采购或确认已补架。' };
}
