import { ArrowLeft, MapPin } from 'lucide-react';
import { useState } from 'react';
import type { LocationId, SkuId } from '../domain/types';
import type { StoreFacts } from './LedgerView';
import { Badge, Empty, RowButton, formatQuantity } from './shared';

export function SpacesView({ facts, onProduct, onCount }: {
  facts: StoreFacts; onProduct: (skuId: SkuId) => void; onCount?: (locationId: LocationId) => void;
}) {
  const [id, setId] = useState<LocationId>();
  const location = facts.data.locations.find(item => item.id === id);
  const list = location ? facts.rows.flatMap(row => {
    const position = row.positions.find(item => item.location.id === location.id && item.fact);
    return position ? [{ row, position }] : [];
  }) : [];
  return <section className="demo-card demo-stack">
    <div className="demo-heading"><h2><MapPin size={17} /> {location?.name ?? '空间档案'}</h2></div>
    {location ? <>
      <div className="demo-actions">
        <button type="button" className="demo-button plain compact" onClick={() => setId(undefined)}><ArrowLeft size={15} /> 返回空间列表</button>
        {onCount && <button type="button" className="demo-button compact" onClick={() => onCount(location.id)}>盘点此区域</button>}
      </div>
      {list.length === 0 ? <Empty>此区域暂无库存记录</Empty> : <ul className="demo-row-list">
        {list.map(({ row, position }) => <li key={row.product.id}>
          <RowButton title={row.product.name} detail={row.product.id} right={<Badge tone="neutral">{formatQuantity(position.fact?.quantity, row.product.retailUnit)}</Badge>}
            onClick={() => onProduct(row.product.id)} />
        </li>)}
      </ul>}
    </> : facts.data.locations.length === 0 ? <Empty>暂无已建档空间，可在智能盘点中记录商品位置。</Empty> : <ul className="demo-row-list">
      {facts.data.locations.map(item => <li key={item.id}><RowButton title={item.name} detail={item.type === 'display' ? '陈列区' : '仓储区'}
        onClick={() => setId(item.id)} /></li>)}
    </ul>}
  </section>;
}
