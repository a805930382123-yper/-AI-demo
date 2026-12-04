import { useState } from 'react';
import { parseInventoryReport } from './inventoryReport';
import { retailUnit, type InventoryEntry } from './storeInventory';
import type { Item } from './data';

export function InventoryBatch({ products, confirm }: { products: Item[]; confirm: (entries: Record<string, InventoryEntry>) => void }) {
  const [report, setReport] = useState('');
  const [preview, setPreview] = useState<ReturnType<typeof parseInventoryReport>>();
  const [done, setDone] = useState(0);
  const [sample, setSample] = useState(false);
  const example = products.some(item => item.id === 'daily5')
    ? '冰红茶货架 4 瓶，后仓还没看'
    : `${products[0].name}货架 4 ${retailUnit(products[0])}，后仓还没看`;
  return <details className="inventory-card inventory-batch">
    <summary>批量报数</summary>
    <p>每行或每个分号写一款，按瓶、袋等最小单位报数。</p>
    <label><span>现场报数</span><textarea aria-label="现场报数" placeholder={example} value={report} onChange={event => {
      setReport(event.currentTarget.value); setPreview(undefined); setDone(0); setSample(false);
    }} /></label>
    <div className="inventory-suggestion-buttons">
      <button className="button secondary small" onClick={() => {
        setReport(products.slice(0, 2).map(item => `${item.name}货架 4 ${retailUnit(item)}，后仓${item.id === 'daily5' ? '未知' : '0'}`).join('\n'));
        setPreview(undefined); setDone(0); setSample(true);
      }}>填入演示样例</button>
      <button className="button primary small" disabled={!report.trim()} onClick={() => {
        setPreview(parseInventoryReport(report, products.map(item => ({ id: item.id, name: item.name, unit: retailUnit(item) })))); setDone(0);
      }}>提取观察</button>
    </div>
    {preview && <div className="inventory-batch-preview" aria-label="观察待确认">
      <strong>{sample ? '演示样例 · 观察待确认' : '观察待确认'}</strong>
      {preview.rows.map(({ item, entry }) => <p key={item.id}>{item.name}
        {entry.shelf !== undefined && ` · 货架 ${entry.shelf}${item.unit}`}
        {entry.backroom !== undefined && ` · 后仓 ${entry.backroom}${item.unit}`}
        {entry.expiresOn && ` · 到期日 ${entry.expiresOn}`}</p>)}
      {preview.unverified.map(({ item, field, reason }, index) => <p key={index}>{item} · {field}未核实 · {reason}</p>)}
      {preview.unresolved.length > 0 && <p>请补商品名称或位置：{preview.unresolved.join('；')}</p>}
      {(preview.unverified.length > 0 || preview.unresolved.length > 0) && <p>已有实盘数保留原值。</p>}
      {preview.rows.length > 0 && <button className="button primary small" onClick={() => {
        confirm(Object.fromEntries(preview.rows.map(({ item, entry }) => [item.id, entry])));
        setDone(preview.rows.length);
        setPreview(undefined);
        setReport([...new Set([...preview.unresolved, ...preview.unverified.map(row => row.line)])].join('\n'));
      }}>确认这些报数</button>}
    </div>}
    {done > 0 && <p role="status">已录入 {done} 款的确认值。</p>}
  </details>;
}
