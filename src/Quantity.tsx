import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { Item } from './data';

export function Quantity({ item, qty, minimum = 1, maximum = 999, label = item.name + '采购数量', update }: {
  item: Pick<Item, 'name' | 'unit'>; qty: number; minimum?: number; maximum?: number; label?: string; update: (qty: number) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  return <div className="quantity" aria-label={item.name + '数量'}>
    <button type="button" aria-label={item.name + '减一'} disabled={qty <= minimum} onClick={() => update(qty - 1)}><Minus size={15} /></button>
    <input aria-label={label} inputMode="numeric" value={editing ?? qty} onFocus={event => event.currentTarget.select()}
      onChange={event => { if (/^\d*$/.test(event.target.value) && event.target.value.length <= String(maximum).length) setEditing(event.target.value); }}
      onBlur={() => { if (editing && Number(editing) >= minimum && Number(editing) <= maximum) update(Number(editing)); setEditing(null); }}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
    <button type="button" aria-label={item.name + '加一'} disabled={qty >= maximum} onClick={() => update(qty + 1)}><Plus size={15} /></button>
    <span>{item.unit}</span>
  </div>;
}
