import type { LocationId, Product, SkuId } from '../domain/types';

type ProductRow = [
  id: SkuId,
  name: string,
  categoryId: string,
  retailUnit: string,
  packSize: number,
  costPerPackCents: number,
  retailPriceCents: number,
  aliases: string[],
];

const productRows: ProductRow[] = [
  ['SKU-001', '农夫山泉饮用水', '包装水', '瓶', 24, 3600, 250, ['农夫山泉', '饮用水', '矿泉水']],
  ['SKU-002', '统一冰红茶', '茶饮料', '瓶', 15, 4500, 500, ['冰红茶']],
  ['SKU-003', '乐事薯片', '膨化食品', '包', 12, 4800, 600, ['乐事', '薯片']],
  ['SKU-004', '冰糖雪梨饮料', '果汁饮料', '瓶', 15, 4500, 500, ['冰糖雪梨']],
  ['SKU-005', '芒果布丁', '冷藏甜品', '杯', 12, 3000, 400, ['布丁']],
  ['SKU-006', '茉莉花无糖茶', '无糖茶', '瓶', 15, 6000, 600, ['茉莉花茶']],
  ['SKU-007', '红烧牛肉方便面', '方便食品', '桶', 12, 3600, 500, ['红烧牛肉面', '方便面', '泡面']],
  ['SKU-008', '纯牛奶', '乳制品', '盒', 12, 4800, 600, ['牛奶']],
  ['SKU-009', '无糖乌龙茶', '无糖茶', '瓶', 15, 6000, 600, ['乌龙茶']],
];

export function createProducts(): Record<SkuId, Product> {
  return Object.fromEntries(productRows.map(([id, name, categoryId, retailUnit, packSize, costPerPackCents, retailPriceCents, aliases]) => [
    id, {
      id,
      barcode: `SIM-${id}`,
      name,
      categoryId,
      retailUnit,
      packSize,
      purchaseUnit: '箱' as const,
      costPerPackCents,
      retailPriceCents,
      aliases: [...aliases],
    },
  ]));
}

export const primaryLocationBySku: Readonly<Record<SkuId, LocationId>> = {
  'SKU-001': 'LOC-001',
  'SKU-002': 'LOC-001',
  'SKU-003': 'LOC-002',
  'SKU-004': 'LOC-001',
  'SKU-005': 'LOC-003',
  'SKU-006': 'LOC-001',
  'SKU-007': 'LOC-004',
  'SKU-008': 'LOC-003',
  'SKU-009': 'LOC-001',
};
