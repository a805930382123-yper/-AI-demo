import { useState } from 'react';
import { ChevronRight, ClipboardCheck, X } from 'lucide-react';
import { InventoryCountDetails, InventoryDecisionRecord } from './InventoryActions';
import { executionSourceLabel, inventoryScopeLabel } from './storeInventory';
import type { State } from './state';

const format = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function HomeHistory({ state, onClose }: { state: State; onClose: () => void }) {
  const [selected, setSelected] = useState<string>();
  const snapshot = state.inventoryHistory.find(record => record.id === selected);
  return <div className="mobile-answer-scrim" onClick={onClose}>
    <section className="mobile-answer home-history-panel" role="dialog" aria-modal="true" aria-label="历史记录"
      onClick={event => event.stopPropagation()} onKeyDown={event => {
        if (event.key === 'Escape') onClose();
        if (event.key === 'Tab') {
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button, summary'));
          const first = controls[0];
          const last = controls.at(-1);
          if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }
      }}>
      <header><h3><ClipboardCheck size={17} />历史记录</h3>
        <button key={snapshot?.id ?? 'list'} type="button" autoFocus className="icon-button" aria-label="关闭历史记录" onClick={onClose}><X size={18} /></button></header>
      {snapshot ? <>
        <button className="button secondary small inventory-history-back" onClick={() => setSelected(undefined)}>返回历史记录</button>
        {snapshot.savedAt !== undefined ? <InventoryDecisionRecord snapshot={snapshot} showStock /> :
          <section className="inventory-card" aria-label="盘点记录"><h3>盘点记录</h3>
            {snapshot.scope && <p>{inventoryScopeLabel(snapshot.scope)} · {format.format(snapshot.countedAt)}</p>}
            <InventoryCountDetails records={snapshot.records} /></section>}
      </> : state.inventoryHistory.length ? <ul className="home-history-list" aria-label="盘点与执行记录">{state.inventoryHistory.map(record => {
        const at = record.scope ? record.savedAt ?? record.countedAt : record.savedAt;
        return <li key={record.id}><button className="inventory-history-entry" onClick={() => setSelected(record.id)}>
          <strong>{record.scope ? inventoryScopeLabel(record.scope) : executionSourceLabel(record.decisions)}</strong><span>{record.savedAt ? '执行清单' : '仅盘点'}</span>
          <time dateTime={new Date(at).toISOString()}>{format.format(at)}</time><ChevronRight size={15} /></button></li>;
      })}</ul> : <p>暂无盘点与执行记录。</p>}
    </section>
  </div>;
}
