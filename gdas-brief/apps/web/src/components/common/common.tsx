import { type ReactNode, useEffect, useId, useRef } from 'react';
import { Link } from 'react-router';
import { ChevronLeft, ChevronRight, Inbox } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api-client';

export function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  back?: { to: string; label: string };
}) {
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
        <h1 className="page-title">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[13px] text-ink-3">{description}</p>}
      </div>
      {actions && (
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto [&>*]:flex-auto sm:[&>*]:flex-none">
          {actions}
        </div>
      )}
    </header>
  );
}

/** Server error with its field-level details, in plain words. */
export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  const message =
    error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
  const fields = error instanceof ApiError ? Object.entries(error.fieldErrors) : [];
  return (
    <div role="alert" className="rounded-xl bg-bad-bg px-3.5 py-3 text-[13px] text-bad-fg">
      <p className="font-medium">{message}</p>
      {fields.length > 0 && (
        <ul className="mt-1 list-disc pl-5">
          {fields.map(([k, v]) => (
            <li key={k}>
              {k ? `${k}: ` : ''}
              {v}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <p role="status" className="py-6 text-[13px] text-ink-3">
      {label}
    </p>
  );
}

/** An empty state says what to do next (docs/07 §1). */
export function Empty({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-ico" aria-hidden="true">
        <Inbox className="size-6" />
      </div>
      <p className="text-[17px] font-semibold">{title}</p>
      {hint && <p className="mx-auto mt-1.5 max-w-md text-[13px] text-ink-3">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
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

/** Renders children only when the role may see them. The API already omits the data; this keeps empty columns out of the UI. */
export function Show({ when, children }: { when: boolean; children: ReactNode }) {
  return when ? <>{children}</> : null;
}
