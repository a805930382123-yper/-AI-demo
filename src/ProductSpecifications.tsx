export function ProductSpecifications({ item }: { item: { spec: string; unit: string; price: number } }) {
  const [single, pack] = item.spec.split(' × ');
  return <dl className="product-specifications" aria-label="商品规格与进价">
    <div><dt>单件规格</dt><dd>{single}</dd></div>
    <div><dt>箱规</dt><dd>{pack}/{item.unit}</dd></div>
    <div><dt>进价</dt><dd>¥{item.price.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}/{item.unit}</dd></div>
  </dl>;
}
