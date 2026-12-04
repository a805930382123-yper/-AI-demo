import type { PlatformResource, SkuId } from '../domain/types';

export function createResources(skuIds: SkuId[]): PlatformResource[] {
  return [
    {
      id: 'RES-001',
      name: '日常订货',
      type: 'regular',
      skuIds: [...skuIds],
      conditions: ['按商品箱规和报价选货', '核对配送时间', '须经店主确认'],
    },
    {
      id: 'RES-002',
      name: '水饮节日保供',
      type: 'seasonal',
      skuIds: ['SKU-001', 'SKU-002'],
      startsOn: '2026-09-28',
      endsOn: '2026-10-07',
      conditions: ['支持节前及时到货'],
    },
    {
      id: 'RES-003',
      name: '社区店无糖茶试卖',
      type: 'trial',
      skuIds: ['SKU-006'],
      costPerPackCents: 6000,
      trialDays: 7,
      firstTrialPacks: 1,
      salesTargetPercent: 70,
      conditions: ['核对在售状态、顾客需求、新品预算和货架空间'],
    },
    {
      id: 'RES-004',
      name: '饮料库存优化活动',
      type: 'promotion',
      skuIds: ['SKU-004'],
      p2: true,
      conditions: ['参考促销或陈列方案', '执行前核对实际库存和毛利'],
    },
    {
      id: 'RES-005',
      name: '无糖乌龙茶试卖',
      type: 'trial',
      skuIds: ['SKU-009'],
      costPerPackCents: 6000,
      firstTrialPacks: 2,
      conditions: ['核对在售状态、顾客需求、新品预算和货架空间'],
    },
  ];
}
