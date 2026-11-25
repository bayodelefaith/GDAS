import * as React from 'react';
import { cn } from '@/lib/utils';
import { Label } from '@/components/ui/label';
import { NbBadge } from '@/components/ui/nb';

const control =
  'flex w-full rounded-none border-[3px] border-ink bg-card px-3 py-2 text-base text-card-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:border-dashed disabled:bg-panel disabled:text-subtle md:text-sm';

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <select ref={ref} className={cn(control, 'h-12', className)} {...props} />
));
Select.displayName = 'Select';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(control, 'min-h-20', className)} {...props} />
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
    <div className={cn('grid gap-1.5', className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && (
        <p id={`${htmlFor}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** Status is always a symbol, a word and a colour, never colour alone (MASTER.md). */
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

export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    // `relative` so screen-reader-only text inside the cells is clipped by this box, not left to widen the page.
    <div className="relative overflow-x-auto border-[3px] border-ink bg-card text-card-foreground">
      <table
        className={cn(
          'w-full text-left text-sm [&_tbody_tr:last-child_td]:border-b-0 [&_tfoot_td]:border-b-0 [&_tfoot_td]:border-t-2',
          className,
        )}
      >
        {children}
      </table>
    </div>
  );
}
export const Th = ({ children, className }: { children?: React.ReactNode; className?: string }) => (
  <th
    scope="col"
    className={cn(
      'whitespace-nowrap border-b-[3px] border-ink bg-cta px-3 py-2.5 text-xs font-extrabold uppercase tracking-wide text-cta-foreground',
      className,
    )}
  >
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
  <td colSpan={colSpan} className={cn('border-b-2 border-ink px-3 py-2.5 align-top', className)}>
    {children}
  </td>
);
