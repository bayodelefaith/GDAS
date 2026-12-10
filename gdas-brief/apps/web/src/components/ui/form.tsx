import * as React from 'react';
import { cn } from '@/lib/utils';
import { Label } from '@/components/ui/label';
import { fieldClass } from '@/components/ui/input';
import { LeafBadge } from '@/components/ui/leaf';
import { AlertCircle } from 'lucide-react';
import { useServerFieldError } from '@/lib/form-errors';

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

/**
 * A labelled control with its problem shown right under it. The label is always visible: no placeholder-only inputs
 * (docs/07 §1). A problem is flagged where it happens:
 * - `required` and `check` run when the person leaves the field, and clear as soon as it is put right;
 * - `name` picks up what the server said about that field when the form is wrapped in <FormErrors>;
 * - `error` is any message the form works out itself.
 * The control gets aria-invalid and is linked to the message, so screen readers say it too.
 */
export function Field({
  label,
  htmlFor,
  error,
  hint,
  children,
  className,
  name,
  required,
  check,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
  name?: string;
  required?: boolean;
  check?: (value: string) => string | undefined;
}) {
  const server = useServerFieldError(name, htmlFor);
  const [local, setLocal] = React.useState<string | undefined>();
  const [serverSeen, setServerSeen] = React.useState(server);
  const [edited, setEdited] = React.useState(false);
  if (server !== serverSeen) {
    setServerSeen(server);
    setEdited(false);
  }
  // A server message stays until the person changes the field; then the field's own checks take over.
  const shown = error ?? (server && !edited ? server : undefined) ?? local;

  const checkRef = React.useRef({ required, check, label });
  React.useEffect(() => {
    checkRef.current = { required, check, label };
  });
  React.useEffect(() => {
    const el = document.getElementById(htmlFor) as HTMLInputElement | null;
    if (!el) return;
    const judge = () => {
      const { required: req, check: fn, label: l } = checkRef.current;
      const v = el.type === 'checkbox' ? (el.checked ? 'on' : '') : el.value.trim();
      if (req && v === '') return `Enter ${l.charAt(0).toLowerCase()}${l.slice(1)}.`;
      return v === '' ? undefined : fn?.(v);
    };
    let left = false;
    const onBlur = () => {
      left = true;
      setLocal(judge());
    };
    const onInput = () => {
      setEdited(true);
      if (left) setLocal(judge());
    };
    el.addEventListener('blur', onBlur);
    el.addEventListener('input', onInput);
    el.addEventListener('change', onInput);
    return () => {
      el.removeEventListener('blur', onBlur);
      el.removeEventListener('input', onInput);
      el.removeEventListener('change', onInput);
    };
  }, [htmlFor]);
  React.useEffect(() => {
    const el = document.getElementById(htmlFor);
    if (!el) return;
    if (required) el.setAttribute('aria-required', 'true');
    if (shown) {
      el.setAttribute('aria-invalid', 'true');
      el.setAttribute('aria-describedby', `${htmlFor}-error`);
    } else {
      el.removeAttribute('aria-invalid');
      if (el.getAttribute('aria-describedby') === `${htmlFor}-error`)
        el.removeAttribute('aria-describedby');
    }
  }, [htmlFor, shown, required]);

  return (
    <div
      className={cn('flex min-w-0 flex-col gap-1.5', className)}
      data-invalid={shown ? '' : undefined}
    >
      <Label htmlFor={htmlFor} data-required={required ? '' : undefined}>
        {label}
      </Label>
      {children}
      {hint && !shown && <p className="text-[11.5px] text-ink-3">{hint}</p>}
      {shown && (
        <p
          id={`${htmlFor}-error`}
          role="alert"
          className="flex items-start gap-1 text-[12.5px] text-bad-fg"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {shown}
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
  return <LeafBadge tone={map[tone]}>{children}</LeafBadge>;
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
