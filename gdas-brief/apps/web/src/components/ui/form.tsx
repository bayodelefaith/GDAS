import * as React from 'react';
import { cn } from '@/lib/utils';
import { Label } from '@/components/ui/label';
import { fieldClass } from '@/components/ui/input';
import { NbBadge } from '@/components/ui/nb';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <select ref={ref} className={cn(fieldClass, 'h-11 pr-8', className)} {...props} />
));
Select.displayName = 'Select';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(fieldClass, 'min-h-[92px] py-2.5', className)} {...props} />
));
Textarea.displayName = 'Textarea';

/** A labelled control with an inline error. The label is always visible: no placeholder-only inputs (docs/07 §1). */
export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && !error && <p className="text-[11.5px] text-ink-3">{hint}</p>}
      {error && (
        <p id={`${htmlFor}-error`} role="alert" className="text-[12.5px] text-bad-fg">
          {error}
        </p>
      )}
    </div>
  );
}

/** Status is always a symbol, a word and a colour, never colour alone. */
export function Badge({
  children,
  tone = 'neutral',
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'info';
}) {
  const map = { neutral: 'neutral', good: 'ok', warn: 'low', bad: 'out', info: 'info' } as const;
  return <NbBadge tone={map[tone]}>{children}</NbBadge>;
}

/**
 * On phones the table turns into labelled cards (templates: "Tables turn into labelled cards on phones; empty fields are left
 * out"). Each cell gets its column's heading as `data-label`; the CSS in gdas-leaf.css shows it in front of the value.
 */
function useCardLabels(ref: React.RefObject<HTMLTableElement | null>, enabled: boolean) {
  React.useLayoutEffect(() => {
    const table = ref.current;
    if (!table || !enabled) return;
    const label = () => {
      const heads = [...table.querySelectorAll(':scope > thead th')].map(
        (th) => th.textContent?.trim() ?? '',
      );
      if (!heads.length) return;
      table.classList.add('cards');
      table.querySelectorAll(':scope > tbody > tr').forEach((tr) => {
        [...tr.children].forEach((td, i) => {
          if (td.getAttribute('colspan')) {
            td.setAttribute('data-label', '');
            return;
          }
          if (td.getAttribute('data-label') !== (heads[i] ?? ''))
            td.setAttribute('data-label', heads[i] ?? '');
          const blank =
            i > 0 &&
            /^[—–-]?$/.test(td.textContent?.trim() ?? '') &&
            !td.querySelector('input,select,button,a,svg');
          if (blank) td.setAttribute('data-empty', '');
          else td.removeAttribute('data-empty');
        });
      });
    };
    label();
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(label);
    mo.observe(table, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, [ref, enabled]);
}

export function Table({
  children,
  className,
  noCards,
}: {
  children: React.ReactNode;
  className?: string;
  /** Keep the grid on phones (wide editable tables). */
  noCards?: boolean;
}) {
  const ref = React.useRef<HTMLTableElement>(null);
  useCardLabels(ref, !noCards);
  return (
    // `relative` so screen-reader-only text inside the cells is clipped by this box, not left to widen the page.
    <div className="table-box">
      <table ref={ref} className={cn('data-table', className)}>
        {children}
      </table>
    </div>
  );
}
export const Th = ({ children, className }: { children?: React.ReactNode; className?: string }) => (
  <th scope="col" className={cn(className)}>
    {children}
  </th>
);
export const Td = ({
  children,
  className,
  colSpan,
}: {
  children?: React.ReactNode;
  className?: string;
  colSpan?: number;
}) => (
  <td colSpan={colSpan} className={cn(className)}>
    {children}
  </td>
);
