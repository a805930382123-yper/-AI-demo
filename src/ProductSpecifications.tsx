import { money, type Item } from './data';

export function ProductSpecifications({ item }: { item: Pick<Item, 'spec' | 'unit' | 'price'> }) {
  const [single, pack] = item.spec.split(' × ');
  return <dl className="product-specifications" aria-label="商品规格与进价">
    <div><dt>单件规格</dt><dd>{single}</dd></div>
    <div><dt>箱规</dt><dd>{pack}/{item.unit}</dd></div>
    <div><dt>进价</dt><dd>{money(item.price)}/{item.unit}</dd></div>
  </dl>;
}
