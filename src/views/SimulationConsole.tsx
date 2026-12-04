import { useState } from 'react';
import { Download, Settings2 } from 'lucide-react';
import { outstandingUnits } from '../domain/storeLedger';
import type { BusinessState, SkuId, StoreId } from '../domain/types';
import { demoCheckpoints, type CheckpointId } from '../services/checkpoints';
import type { Run } from './InventoryView';
import { Alert, formatDate, formatQuantity, newCommandId } from './shared';

type Notice = { text: string; error?: boolean };

export function SimulationConsole({ state, run, storeId, allowSnapshots, onExport, onImport, onCheckpoint }: {
  state: BusinessState; run: Run; storeId?: StoreId; allowSnapshots: boolean;
  onExport: () => void; onImport: (file: File) => void; onCheckpoint: (id: CheckpointId) => void;
}) {
  const [checkpointId, setCheckpointId] = useState<CheckpointId>('baseline');
  const currentCheckpoint = demoCheckpoints.find(item => item.id === checkpointId);
  return <details className="demo-console">
    <summary><Settings2 size={15} /> 模拟控制台</summary>
    <div className="demo-console-body demo-stack">
      <section className="demo-card demo-stack">
        <h2>故事线与快照</h2>
        <div className="demo-inline-form">
          <label className="demo-field">故事线检查点
            <select className="demo-select" value={checkpointId} onChange={event => setCheckpointId(event.currentTarget.value as CheckpointId)}>
              {demoCheckpoints.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <button type="button" className="demo-button compact" onClick={() => onCheckpoint(checkpointId)}>预览加载检查点</button>
        </div>
        {currentCheckpoint && <p>{currentCheckpoint.description}</p>}
        {allowSnapshots && <div className="demo-actions">
          <button type="button" className="demo-button compact" onClick={onExport}><Download size={15} /> 导出当前快照</button>
          <label className="demo-field">导入快照
            <input type="file" className="demo-input" accept=".json,application/json" onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) onImport(file);
            }} />
          </label>
        </div>}
      </section>
      {allowSnapshots && storeId && <SimulationTransactions key={storeId} state={state} run={run} storeId={storeId} />}
    </div>
  </details>;
}

function SimulationTransactions({ state, run, storeId }: { state: BusinessState; run: Run; storeId: StoreId }) {
  const data = state.stores[storeId];
  const available = data.assortment.filter(item => item.status === 'active' || item.status === 'trial');
  const [skuId, setSkuId] = useState<SkuId | undefined>(available[0]?.skuId);
  const [units, setUnits] = useState('');
  const [preview, setPreview] = useState<'sale' | 'receipt'>();
  const [previewRevision, setPreviewRevision] = useState<number>();
  const [notice, setNotice] = useState<Notice>();
  const saleSku = available.find(item => item.skuId === skuId)?.skuId ?? available[0]?.skuId;
  const product = saleSku ? state.products[saleSku] : undefined;
  const upcoming = data.orders.filter(order => order.lines.some(line => outstandingUnits(order, line.skuId) > 0)).map(order => {
    const assigned = state.clock.pendingEvents.filter(event => event.storeId === storeId && event.type === 'receipt' && event.condition?.orderId === order.id)
      .sort((left, right) => Date.parse(left.dueAt) - Date.parse(right.dueAt))[0];
    return { order, assigned, dueAt: assigned?.dueAt ?? order.expectedAt };
  }).sort((left, right) => Date.parse(left.dueAt) - Date.parse(right.dueAt))[0];
  const next = upcoming?.order;
  const scheduled = upcoming?.assigned;
  const lines = next?.lines.map(line => ({ skuId: line.skuId, units: outstandingUnits(next, line.skuId) })).filter(line => line.units > 0) ?? [];

  const confirm = () => {
    if (previewRevision !== state.revision) {
      setPreview(undefined);
      setNotice({ text: '模拟状态已更新。请重新预览本次操作。', error: true });
      return;
    }
    if (preview === 'sale' && saleSku) {
      const result = run({ type: 'record_sale', id: newCommandId('demo-sale'), saleId: newCommandId('demo-sale-number'), storeId, skuId: saleSku,
        units: Number(units), occurredAt: state.clock.now });
      setNotice(result.ok ? { text: '模拟销量已登记。' } : { text: result.error, error: true });
      if (result.ok) { setUnits(''); setPreview(undefined); }
      return;
    }
    if (preview === 'receipt' && next && upcoming) {
      let receiptLines = lines;
      const dueAt = upcoming.dueAt;
      const nowMs = Date.parse(state.clock.now);
      if (scheduled || Date.parse(dueAt) > nowMs) {
        const targetTime = Date.parse(dueAt) > nowMs ? dueAt : new Date(nowMs + 1000).toISOString();
        const advance = run({ type: 'advance_clock', id: newCommandId('demo-clock'), targetTime });
        if (!advance.ok || scheduled) {
          setNotice(advance.ok ? { text: '已推进到计划到货时间，请查看履约记录。' } : { text: advance.error, error: true });
          if (advance.ok) setPreview(undefined);
          return;
        }
        const current = advance.state.stores[storeId].orders.find(order => order.id === next.id);
        if (!current || current.lines.every(line => outstandingUnits(current, line.skuId) <= 0)) {
          setNotice({ text: '推进时间后，该订单已完成履约。' });
          setPreview(undefined);
          return;
        }
        receiptLines = current.lines.map(line => ({ skuId: line.skuId, units: outstandingUnits(current, line.skuId) })).filter(line => line.units > 0);
      }
      const result = run({ type: 'record_receipt', id: newCommandId('demo-receipt'), receiptId: newCommandId('demo-receipt-number'), storeId,
        orderId: next.id, receivedLines: receiptLines });
      setNotice(result.ok ? { text: '已登记本次模拟到货。' } : { text: result.error, error: true });
      if (result.ok) setPreview(undefined);
    }
  };
  return <section className="demo-card demo-stack">
    <h2>手动模拟经营数据</h2>
    <div className="demo-form-grid">
      <label className="demo-field">模拟销售商品
        <select className="demo-select" disabled={!available.length} value={saleSku ?? ''} onChange={event => { setSkuId(event.currentTarget.value as SkuId); setPreview(undefined); }}>
          {available.length === 0 && <option value="">暂无在售商品</option>}
          {available.map(item => <option key={item.skuId} value={item.skuId}>{state.products[item.skuId].name}</option>)}
        </select>
      </label>
      <label className="demo-field">模拟销售数量（{product?.retailUnit ?? '件'}）
        <input className="demo-input" inputMode="numeric" value={units} onChange={event => { setUnits(event.currentTarget.value); setPreview(undefined); }} />
      </label>
    </div>
    <div className="demo-actions">
      <button type="button" className="demo-button compact" disabled={!saleSku || !/^\d+$/u.test(units) || Number(units) < 1 || !Number.isSafeInteger(Number(units))}
        onClick={() => { setPreview('sale'); setPreviewRevision(state.revision); setNotice(undefined); }}>预览模拟销售</button>
      <button type="button" className="demo-button compact" disabled={!next} onClick={() => { setPreview('receipt'); setPreviewRevision(state.revision); setNotice(undefined); }}>预览下一笔到货</button>
    </div>
    {preview && <section aria-label="模拟操作预览" className="demo-stack demo-disclosure">
      {preview === 'sale' ? <p>{product?.name} · 销售 {formatQuantity(Number(units), product?.retailUnit)} · {formatDate(state.clock.now)}</p>
        : next && <><p>预计到货 {formatDate(scheduled?.dueAt ?? next.expectedAt)} · {next.id}</p>
          <p>{scheduled ? '将推进模拟时钟并执行已有的到货安排。' : lines.map(line => `${state.products[line.skuId].name} ${formatQuantity(line.units, state.products[line.skuId].retailUnit)}`).join('、')}</p></>}
      <div className="demo-actions">
        <button type="button" className="demo-button primary" onClick={confirm}>{preview === 'sale' ? '确认模拟销售' : '确认模拟到货'}</button>
        <button type="button" className="demo-button compact" onClick={() => setPreview(undefined)}>取消模拟操作</button>
      </div>
    </section>}
    {notice && <Alert error={notice.error}>{notice.text}</Alert>}
  </section>;
}
