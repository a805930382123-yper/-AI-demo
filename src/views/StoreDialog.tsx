import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export default function StoreDialog({ label, children, onClose, fullPage = false }: {
  label: string; children: ReactNode; onClose: () => void; fullPage?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-label={label} className={fullPage ? 'yue-dialog yue-dialog-page' : 'yue-dialog yue-dialog-drawer'}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget && !fullPage) onClose(); }}>
    <div className="yue-dialog-inner">
      {!fullPage && <header className="yue-drawer-heading"><h2>{label}</h2>
        <button type="button" className="icon-button" aria-label="关闭" onClick={onClose}><X size={20} /></button></header>}
      {children}
    </div>
  </dialog>;
}
