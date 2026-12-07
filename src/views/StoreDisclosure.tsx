import { useId, useState, type HTMLAttributes, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function StoreDisclosure({ title, children, defaultOpen = false, ...props }: Omit<HTMLAttributes<HTMLElement>, 'title'> & {
  title: ReactNode; children: ReactNode; defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return <article {...props}>
    <button type="button" className="store-disclosure" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      {title}<ChevronDown size={16} aria-hidden="true" />
    </button>
    <div id={id} hidden={!open}>{children}</div>
  </article>;
}

export function YueBrandMark() {
  return <span className="yue-mark" aria-hidden="true"><i /><i /></span>;
}
