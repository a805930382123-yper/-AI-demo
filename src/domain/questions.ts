import { selectDiagnosis } from './diagnosis';
import { readCount } from './quantity';
import { addDays, businessDate } from './time';
import type { BusinessState, LocationId, SkuId, StoreId } from './types';

type Preview =
  | { type: 'external_purchase'; skuId: SkuId; units: number; arrived: boolean; expectedAt?: string }
  | { type: 'shelf_transfer'; taskId: string; units?: number };

export interface QuestionAnswer {
  message: string;
  action?: 'daily' | 'diagnosis' | 'ledger' | 'tasks';
  locationId?: LocationId;
  preview?: Preview;
}

export function answerQuestion(state: BusinessState, storeId: StoreId, text: string): QuestionAnswer {
  const query = text.trim();
  const data = state.stores[storeId];
  if (!data || !query) return { message: '请选择门店并输入经营问题。' };
  const products = Object.values(state.products).filter(product => [product.name, product.id, ...product.aliases ?? []]
    .some(name => query.includes(name)));
  const product = products.length === 1 ? products[0] : undefined;
  if (/(外采|外部采购|外面.{0,4}(进|买)|店外采购|外面订)/u.test(query)) {
    if (!product) return { message: '请告诉我一款明确的本店商品名和数量，例如“从外面进了两箱冰红茶，已到货”。' };
    if (!data.assortment.some(item => item.skuId === product.id)) return { message: '先在货盘确认这款商品。本次未生成报备。', action: 'ledger' };
    const amount = /([0-9]+|[零一二两三四五六七八九十]+)\s*(箱|瓶|包|杯|桶|盒)/u.exec(query);
    const unit = amount?.[2];
    const entered = amount && unit && (unit === '箱' || unit === product.retailUnit) ? readCount(amount[1], unit) : null;
    const units = entered && entered * (unit === '箱' ? product.packSize : 1);
    if (!units || !Number.isSafeInteger(units)) return { message: `请补充有效数量，使用“箱”或“${product.retailUnit}”。` };
    const arrived = !/(未到|没到|还没|未收|明天到|后天到|在途)/u.test(query) && /(已到|到了|到店|已收|已入库)/u.test(query);
    const days = /后天/u.test(query) ? 2 : 1;
    const expectedAt = arrived ? undefined : addDays(state.clock.now, days);
    return { message: `${product.name} ${units} ${product.retailUnit}，${arrived ? '已到货' : `预计 ${businessDate(expectedAt!)} 到货`}。请核对后提交外采报备。`,
      preview: { type: 'external_purchase', skuId: product.id, units, arrived, expectedAt } };
  }
  if (/(补架|补货到货架|从后仓摆)/u.test(query)) {
    const tasks = data.tasks.filter(task => task.type === 'shelf_transfer' && (task.status === 'pending' || task.status === 'active') &&
      (!product || task.skuId === product.id));
    if (tasks.length !== 1) return { message: tasks.length ? '有多项待补架，请进入任务并选择具体商品。' : '没有对应的待补架任务。请先在货盘核对位置。', action: 'tasks' };
    const task = tasks[0];
    const item = state.products[task.skuId!];
    const entered = /([0-9]+|[零一二两三四五六七八九十]+)\s*(瓶|包|杯|桶|盒)/u.exec(query);
    const units = entered ? readCount(`${entered[1]}${entered[2]}`, item.retailUnit) : task.units;
    if (!units) return { message: '请填入可核对的零售数量，或从任务点选执行。', action: 'tasks' };
    if (!/(已补|补好|完成|确认|补了|确认补架)/u.test(query)) return {
      message: `待补架 ${item.name} ${units} ${item.retailUnit}。请在任务里核对来源和目标位置。`, action: 'tasks',
    };
    return { message: `拟确认 ${item.name} 已从后仓转到货架 ${units} ${item.retailUnit}。`, preview: { type: 'shelf_transfer', taskId: task.id, units } };
  }
  if (/(诊断|区域|货架.{0,3}(情况|问题))/u.test(query)) {
    const location = data.locations.find(item => query.includes(item.name));
    const issues = selectDiagnosis(state, storeId, location ? 'area' : 'full', location?.id);
    return { message: issues.length ? `${location?.name ?? '本店'}有 ${issues.length} 项经营问题可查，详情包含来源和核验状态。` :
      `${location?.name ?? '本店'}当前没有可确认的问题，可检查货盘覆盖及待补数据。`, action: 'diagnosis', locationId: location?.id };
  }
  if (/(临期|过期|卖不动|慢销|积压)/u.test(query)) {
    const kind = /临期|过期/u.test(query) ? 'expiry' : 'pause';
    const matches = data.recommendations.filter(item => item.status === 'pending' && item.type === kind && (!product || item.skuId === product.id));
    return { message: matches.length ? matches.slice(0, 3).map(item => `${state.products[item.skuId].name}：${item.rationale[0]}`).join(' ') :
      '当前没有符合条件的待确认事项，可到货盘核对库存和批次效期。', action: matches.length ? 'tasks' : 'ledger' };
  }
  if (/(进货|补货|补什么|补哪些|该补|为什么|建议|买多少|订多少)/u.test(query)) {
    const allowed = data.recommendations.filter(item => item.status === 'pending' && item.source !== 'platform' &&
      (!product || item.skuId === product.id));
    const rec = allowed.find(item => item.type === 'replenish') ?? allowed.find(item => item.type === 'verify');
    if (!rec) return { message: '当前没有可确认的日常补货建议，先看经营问题和数据质量。', action: 'diagnosis' };
    return { message: `${state.products[rec.skuId].name}。${rec.rationale.join('')}`, action: rec.type === 'verify' ? 'diagnosis' : 'daily' };
  }
  return { message: '可以查询日常补货、建议依据或区域诊断，也可以先预览外采报备和已执行补架。' };
}
