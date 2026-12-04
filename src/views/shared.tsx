import type { ReactNode } from 'react';
import { ChevronRight, CircleAlert } from 'lucide-react';

const shanghaiDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit',
});

export function formatDate(value: string | number | null | undefined): string {
  return value == null ? '—' : shanghaiDate.format(new Date(value));
}

export function formatQuantity(quantity: number | null | undefined, unit = ''): string {
  return quantity == null ? '未知' : `${quantity.toLocaleString('zh-CN')}${unit}`;
}

export function formatCents(cents: number): string {
  return new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 2 }).format(cents / 100);
}

export function Badge({ children, tone = '' }: { children: ReactNode; tone?: '' | 'neutral' | 'warning' }) {
  return <span className={`demo-badge-v2 ${tone}`}>{children}</span>;
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return <dl className="demo-stat">
    <dt>{label}</dt>
    <dd className={typeof value === 'string' && value.length > 8 ? 'text' : undefined}>{value}</dd>
  </dl>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="demo-empty">{children}</p>;
}

export function Alert({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <div className={`demo-alert${error ? ' error' : ''}`} role={error ? 'alert' : 'status'}>
    {error && <CircleAlert size={16} />}{children}
  </div>;
}

export function RowButton({ title, detail, right, onClick }: {
  title: ReactNode; detail?: ReactNode; right?: ReactNode; onClick: () => void;
}) {
  return <button type="button" className="demo-row-button" onClick={onClick}>
    <span><strong>{title}</strong>{detail && <small className="demo-muted">{detail}</small>}</span>
    {right}<ChevronRight size={15} aria-hidden="true" />
  </button>;
}

export function newCommandId(action: string): string {
  const id = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  return `${action}:${id}`;
}
