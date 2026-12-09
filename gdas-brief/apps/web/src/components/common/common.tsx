import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Loader2,
  Lock,
  type LucideIcon,
  RotateCw,
  SearchX,
} from 'lucide-react';
import { ErrorCode } from '@gdas/shared';
import { Button, type ButtonProps } from '@/components/ui/button';
import { ApiError, apiFetch, isRefusal, refusalReason } from '@/lib/api-client';
import { useInlineFields } from '@/lib/form-errors';
import { setPageTitle } from '@/lib/utils';

export function PageHeader({
  title,
  description,
  actions,
  back,
  badge,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { to: string; label: string };
  /** A status chip beside the title (templates: "Shift open since 08:02", "In progress"). */
  badge?: ReactNode;
}) {
  // Name the browser tab after the page. Runs after the shell has set the section's name, so the page's own name wins.
  useEffect(() => {
    setPageTitle(title);
  });
  return (
    <header className="mb-[18px] flex flex-wrap items-end justify-between gap-4">
      <div>
        {back && (
          <Link
            to={back.to}
            className="mb-1 inline-flex min-h-10 items-center gap-1 text-[13px] font-medium text-brand-text underline-offset-4 hover:underline"
          >
            <ChevronLeft className="size-4" aria-hidden />
            {back.label}
          </Link>
        )}
        {badge ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="page-title">{title}</h1>
            {badge}
          </div>
        ) : (
          <h1 className="page-title">{title}</h1>
        )}
        {description && <p className="mt-1 max-w-3xl text-[13px] text-ink-3">{description}</p>}
      </div>
      {actions && (
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto [&>*]:flex-auto sm:[&>*]:flex-none">
          {actions}
        </div>
      )}
    </header>
  );
}

/** Field paths from the API in words: `lines.0.qtyChange` → "Line 1, qty change". */
export function fieldLabel(path: string): string {
  const parts = path.split('.');
  const out: string[] = [];
  parts.forEach((p, i) => {
    if (/^\d+$/.test(p)) return;
    let w = p
      .replace(/Id$/, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase();
    const next = parts[i + 1];
    if (next && /^\d+$/.test(next)) w = `${w.replace(/s$/, '')} ${Number(next) + 1}`;
    out.push(w);
  });
  const s = out.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** What went wrong and what the person can do about it, for each kind of error the API sends (docs/06 §1). */
function explain(error: unknown): {
  what: string;
  fix?: string;
  retry?: boolean;
  reload?: boolean;
} {
  if (!(error instanceof ApiError))
    return {
      what: 'Something went wrong on this page.',
      fix: 'Try again. If it keeps happening, refresh the page.',
      retry: true,
    };
  if (error.isNetwork)
    return {
      what: 'GDAS could not be reached.',
      fix: 'Check your internet connection, then try again. Nothing was saved.',
      retry: true,
    };
  switch (error.code) {
    case ErrorCode.VALIDATION_FAILED:
      return {
        what: error.message,
        fix: Object.keys(error.fieldErrors).length
          ? 'Fix the marked fields, then try again.'
          : 'Check what you entered, then try again.',
      };
    case ErrorCode.VERSION_CONFLICT:
      return {
        what: error.message || 'Someone else changed this while you were working on it.',
        fix: 'Reload to see their changes, then make yours again.',
        reload: true,
      };
    case ErrorCode.NOT_FOUND:
      return {
        what: error.message,
        fix: 'It may have been removed or moved. Go back and look for it again.',
      };
    case ErrorCode.RATE_LIMITED:
      return { what: 'Too many tries in a short time.', fix: 'Wait a minute, then try again.' };
    case ErrorCode.INSUFFICIENT_STOCK:
      return {
        what: error.message,
        fix: 'Lower the quantity, or receive or transfer stock in first.',
      };
    case ErrorCode.INTERNAL:
      return {
        what: 'Something went wrong on our side.',
        fix: `Try again in a moment. If it keeps happening, tell your administrator${error.requestId ? ` and quote reference ${error.requestId}` : ''}.`,
        retry: true,
      };
    default:
      return { what: error.message };
  }
}

/** A refusal: what this is, why they cannot, and a way back. Used for pages and for actions the server refused. */
export function PermissionDenied({
  what = 'this page',
  compact,
  reason,
}: {
  what?: string;
  compact?: boolean;
  /** The server's own reason, when it gave one (for example "This sale belongs to another cashier."). */
  reason?: string;
}) {
  const navigate = useNavigate();
  const back = (
    <div className="flex flex-wrap justify-center gap-2">
      <Button variant="outline" onClick={() => navigate(-1)}>
        Go back
      </Button>
      <Button asChild>
        <Link to="/">Go to my dashboard</Link>
      </Button>
    </div>
  );
  if (compact)
    return (
      <div role="alert" className="rounded-xl bg-warn-bg px-3.5 py-3 text-[13px] text-warn-fg">
        <p className="flex items-center gap-2 font-medium">
          <Lock className="size-4 shrink-0" aria-hidden />
          {reason ?? 'Your role cannot do this.'}
        </p>
        <p className="mt-1">
          {reason
            ? 'If you think this is wrong, ask an Admin.'
            : 'If your work needs it, ask an Admin to change your role or to do it for you.'}
        </p>
      </div>
    );
  return (
    <section className="mx-auto max-w-md py-16 text-center" aria-labelledby="denied-title">
      <div className="empty-ico mx-auto" aria-hidden="true">
        <Lock className="size-6" />
      </div>
      <h1 id="denied-title" className="mb-2 mt-3 text-2xl font-semibold tracking-tight">
        You cannot open {what}
      </h1>
      <p className="mb-6 text-[13px] text-ink-3">
        Your role does not include it, so GDAS keeps it hidden. If your work needs it, ask an Admin
        to change your role or your places.
      </p>
      {back}
    </section>
  );
}

/**
 * Server error in plain words: what went wrong and how to put it right, with Try again or Reload where they help.
 * Field problems are shown beside their fields when the form is wrapped in <FormErrors>; any left over are listed here.
 */
export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const shownInline = useInlineFields();
  const qc = useQueryClient();
  if (!error) return null;
  // Without a retry of its own, a connection problem can still be checked: reload this page's data (what was typed
  // stays on the page, so a failed save can simply be pressed again).
  const again =
    onRetry ??
    (error instanceof ApiError && (error.isNetwork || error.status >= 500)
      ? () => void qc.refetchQueries({ type: 'active' })
      : undefined);
  if (isRefusal(error)) return <PermissionDenied compact reason={refusalReason(error)} />;
  const { what, fix, retry, reload } = explain(error);
  const fields =
    error instanceof ApiError
      ? Object.entries(error.fieldErrors).filter(([k]) => !shownInline.has(k))
      : [];
  return (
    <div role="alert" className="rounded-xl bg-bad-bg px-3.5 py-3 text-[13px] text-bad-fg">
      <p className="flex items-start gap-2 font-medium">
        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
        {what}
      </p>
      {fields.length > 0 && (
        <ul className="mt-1 list-disc pl-11">
          {fields.map(([k, v]) => (
            <li key={k}>
              {k ? `${fieldLabel(k)}: ` : ''}
              {v}
            </li>
          ))}
        </ul>
      )}
      {fix && <p className="mt-1 pl-6">{fix}</p>}
      {((retry && again) || reload) && (
        <div className="mt-2 pl-6">
          {retry && again && (
            <Button variant="outline" size="sm" onClick={again}>
              <RotateCw className="size-3.5" aria-hidden /> Try again
            </Button>
          )}
          {reload && (
            <Button variant="outline" size="sm" onClick={() => window.location.reload()}>
              <RotateCw className="size-3.5" aria-hidden /> Reload
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Something is on its way. A skeleton straight away, then, if it is slow, words saying so, so the screen never looks
 * frozen: after 6 seconds "still working", after 20 seconds a note about the connection and Try again when given.
 */
export function Loading({
  label = 'Loading…',
  onRetry,
  rows = 3,
}: {
  label?: string;
  onRetry?: () => void;
  rows?: number;
}) {
  const [slow, setSlow] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    const a = setTimeout(() => setSlow(1), 6000);
    const b = setTimeout(() => setSlow(2), 20000);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, []);
  return (
    <div role="status" aria-live="polite" className="py-4">
      <div className="grid gap-2" aria-hidden="true">
        {Array.from({ length: rows }, (_, i) => (
          <div
            key={i}
            className="h-3.5 animate-pulse rounded-full bg-surface-2 motion-reduce:animate-none"
            style={{ width: `${92 - i * 17}%` }}
          />
        ))}
      </div>
      <p className="mt-3 flex items-center gap-2 text-[13px] text-ink-3">
        <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        {slow === 0 ? label : slow === 1 ? 'Still working…' : 'This is taking longer than usual.'}
      </p>
      {slow === 2 && (
        <p className="mt-1 text-[12.5px] text-ink-3">
          The connection may be slow. You can keep waiting
          {onRetry ? ', or try again.' : '; nothing you entered is lost.'}{' '}
          {onRetry && (
            <Button variant="outline" size="sm" className="ml-1" onClick={onRetry}>
              Try again
            </Button>
          )}
        </p>
      )}
    </div>
  );
}

/**
 * An empty state says what the screen is for and what to do first (docs/07 §1). `filtered` is for a list that has data
 * but none matching the filters: it says so and offers to clear them, so nobody thinks their data is gone.
 */
export function Empty({
  title,
  hint,
  action,
  icon: Icon = Inbox,
  filtered,
  onClear,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  icon?: LucideIcon;
  filtered?: boolean;
  onClear?: () => void;
}) {
  return (
    <div className="empty-state">
      <div className="empty-ico" aria-hidden="true">
        {filtered ? <SearchX className="size-6" /> : <Icon className="size-6" />}
      </div>
      <p className="text-[17px] font-semibold">{title}</p>
      {hint && <p className="mx-auto mt-1.5 max-w-md text-[13px] text-ink-3">{hint}</p>}
      {(action || (filtered && onClear)) && (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {filtered && onClear && (
            <Button variant="outline" onClick={onClear}>
              Clear the filters
            </Button>
          )}
          {action}
        </div>
      )}
    </div>
  );
}

/**
 * A search that found nothing: the spelling the server thinks was meant ("Did you mean Maize seed?"), and other things
 * to try. `suggestFrom` is "products" or "customers"; the suggestion only ever names something the person could find.
 */
export function NoResults({
  term,
  what = 'results',
  suggestFrom,
  onSuggest,
  onClear,
  compact,
}: {
  term: string;
  what?: string;
  suggestFrom?: 'products' | 'customers';
  onSuggest?: (s: string) => void;
  onClear?: () => void;
  compact?: boolean;
}) {
  const q = useQuery({
    queryKey: [`/search/suggest/${suggestFrom}`, term],
    queryFn: () =>
      apiFetch<{ suggestion: string | null }>(`/search/suggest/${suggestFrom}`, {
        query: { q: term },
      }),
    enabled: !!suggestFrom && term.trim().length >= 2,
    staleTime: 60_000,
    retry: false,
  });
  const suggestion = q.data?.suggestion ?? null;
  const tips = 'Check the spelling, use fewer words, or search by code or phone number.';
  if (compact)
    return (
      <div className="px-3 py-2 text-sm" role="status">
        <p className="text-ink-2">
          No {what} match “{term}”.
        </p>
        {suggestion && onSuggest ? (
          <button
            type="button"
            className="mt-1 min-h-10 text-left font-medium text-brand-text underline underline-offset-4"
            onClick={() => onSuggest(suggestion)}
          >
            Did you mean {suggestion}?
          </button>
        ) : (
          <p className="text-[12px] text-ink-3">{tips}</p>
        )}
      </div>
    );
  return (
    <div className="empty-state" role="status">
      <div className="empty-ico" aria-hidden="true">
        <SearchX className="size-6" />
      </div>
      <p className="text-[17px] font-semibold">
        No {what} match “{term}”
      </p>
      {suggestion && onSuggest && (
        <p className="mt-2 text-[14px]">
          Did you mean{' '}
          <button
            type="button"
            className="min-h-10 font-semibold text-brand-text underline underline-offset-4"
            onClick={() => onSuggest(suggestion)}
          >
            {suggestion}
          </button>
          ?
        </p>
      )}
      <p className="mx-auto mt-1.5 max-w-md text-[13px] text-ink-3">{tips}</p>
      {onClear && (
        <div className="mt-4">
          <Button variant="outline" onClick={onClear}>
            Clear the search
          </Button>
        </div>
      )}
    </div>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize)
    return (
      <p className="mt-3 text-xs text-ink-3">
        {total} {total === 1 ? 'result' : 'results'}
      </p>
    );
  return (
    <nav className="mt-3 flex items-center justify-between gap-2" aria-label="Pagination">
      <p className="text-xs text-ink-3">
        Page {page} of {pages} · {total} results
      </p>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft aria-hidden /> Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          Next <ChevronRight aria-hidden />
        </Button>
      </div>
    </nav>
  );
}

/**
 * Confirmation before anything destructive or financial (docs/07 §1): say what will happen, then confirm.
 * Uses the native dialog element, which brings focus trapping and Escape handling for free.
 */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  destructive,
  busy,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
    if (!open && d.open) {
      if (typeof d.close === 'function') d.close();
      else d.removeAttribute('open');
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={onCancel}
      className="m-auto mb-0 w-full max-w-none rounded-t-[22px] border-0 bg-surface p-0 text-ink shadow-[var(--shadow-lg)] backdrop:bg-[rgba(13,16,12,.38)] backdrop:backdrop-blur-[2px] sm:mb-auto sm:w-[min(32rem,calc(100vw-2rem))] sm:rounded-[20px]"
    >
      {open && (
        <div className="grid gap-4 p-[22px] pb-[calc(22px+env(safe-area-inset-bottom))]">
          <h2 id={titleId} className="text-lg font-semibold tracking-[-0.01em]">
            {title}
          </h2>
          <div className="text-[13px] text-ink-2">{body}</div>
          {children}
          <div className="flex flex-wrap justify-end gap-2 [&>*]:flex-auto sm:[&>*]:flex-none">
            <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
            <Button
              type="button"
              variant={destructive ? 'destructive' : 'default'}
              onClick={onConfirm}
              disabled={busy}
            >
              {busy ? 'Working…' : confirmLabel}
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}

/**
 * A button that asks first, then does the action and shows "Working…" until it is done, so it cannot be pressed twice.
 * For actions that are hard to undo or move money (mark someone as left, retire equipment, approve an advance).
 * `onConfirm` returns the save's promise (a mutation's `mutateAsync`); the question closes when it succeeds and shows
 * the reason in place when it is refused.
 */
export function ConfirmButton({
  children,
  title,
  body,
  confirmLabel,
  destructive,
  onConfirm,
  variant = 'outline',
  size,
  disabled,
  className,
}: {
  children: ReactNode;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<unknown>;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const close = () => {
    if (busy) return;
    setOpen(false);
    setError(null);
  };
  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        className={className}
        disabled={disabled || busy}
        onClick={() => setOpen(true)}
      >
        {children}
      </Button>
      <ConfirmDialog
        open={open}
        title={title}
        body={body}
        confirmLabel={confirmLabel}
        destructive={destructive}
        busy={busy}
        onCancel={close}
        onConfirm={() => {
          setBusy(true);
          setError(null);
          onConfirm()
            .then(() => setOpen(false))
            .catch((e: unknown) => setError(e))
            .finally(() => setBusy(false));
        }}
      >
        {error ? <ErrorNote error={error} /> : null}
      </ConfirmDialog>
    </>
  );
}

/** Renders children only when the role may see them. The API already omits the data; this keeps empty columns out of the UI. */
export function Show({ when, children }: { when: boolean; children: ReactNode }) {
  return when ? <>{children}</> : null;
}
