import type { SalesRecord } from '../domain/types';
import { StoreDisclosure } from './StoreDisclosure';

export function HubEvidence({ refs, sales }: { refs: string[]; sales: Map<string, SalesRecord> }) {
  const unique = [...new Set(refs)];
  const pos = unique.flatMap(ref => {
    const sale = sales.get(ref);
    return sale?.source === 'POS' ? [sale] : [];
  });
  const remaining = unique.filter(ref => sales.get(ref)?.source !== 'POS');
  return <>
    {pos.length > 0 && <StoreDisclosure className="hub-evidence" title={<>
      <span>{pos.length === 28 ? '近 28 天 POS 记录' : 'POS 销售记录'}</span><small>（{pos.length} 条，展开查看）</small>
    </>}>
      <div className="hub-table-scroll"><table aria-label="POS 销售证据"><thead><tr><th>日期</th><th>销售量</th><th>证据编号</th></tr></thead>
        <tbody>{pos.map(sale => <tr key={sale.eventId}>
          <td>{sale.date}</td><td>{sale.units}</td><td><code>{sale.eventId}</code></td>
        </tr>)}</tbody></table></div>
    </StoreDisclosure>}
    {remaining.length > 0 && <StoreDisclosure className="hub-evidence" title={`证据 ${remaining.length} 条`}>
      <ul>{remaining.map(ref => <li key={ref}><code>{ref}</code></li>)}</ul>
    </StoreDisclosure>}
  </>;
}
