import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export type StoreConfirmation = { title: string; detail: string; confirmLabel: string; cancelLabel?: string; onConfirm: () => boolean | void };
export type RequestStoreConfirmation = (confirmation: StoreConfirmation) => void;

export default function StoreDialog({ label, children, onClose, fullPage = false, open = true, inert = false, returnFocus }: {
  label: string; children: ReactNode; onClose: () => void; fullPage?: boolean; open?: boolean; inert?: boolean; returnFocus?: Element | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = returnFocus ?? document.activeElement;
    return () => { if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true }); };
  }, [open, returnFocus]);
  useLayoutEffect(() => {
    if (open) (ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? ref.current)?.focus({ preventScroll: true });
  }, [open, fullPage]);
  return <div ref={ref} role="dialog" aria-modal={inert ? undefined : true} aria-label={label} tabIndex={-1} hidden={!open} inert={inert}
    className={fullPage ? 'yue-dialog yue-dialog-page' : 'yue-dialog yue-dialog-drawer'}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
      if (event.key === 'Tab') {
        const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex]'))
          .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && element.getClientRects().length > 0);
        const next = event.shiftKey ? stops.at(-1) : stops[0];
        const last = event.shiftKey ? stops[0] : stops.at(-1);
        if (!stops.some(element => element === document.activeElement) || document.activeElement === last) {
          event.preventDefault();
          (next ?? event.currentTarget).focus();
        }
      }
    }}
    onClick={event => { if (event.target === event.currentTarget && !fullPage) onClose(); }}>
    <div className="yue-dialog-inner">
      {!fullPage && <header className="yue-drawer-heading"><h2>{label}</h2>
        <button type="button" className="icon-button" aria-label="关闭" onClick={onClose}><X size={20} /></button></header>}
      {children}
    </div>
  </div>;
}
