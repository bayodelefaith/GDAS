import { useState } from 'react';
import { FileDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api-client';

interface Doc {
  id: string;
  status: 'QUEUED' | 'RENDERING' | 'READY' | 'FAILED';
  url: string | null;
  error: string | null;
}

const POLL_MS = 1500;
const MAX_POLLS = 40; // about a minute: Chromium in the worker can take a moment the first time
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Asks for a PDF with `start`, waits until the worker has made it, then opens it in a new tab. */
function PdfButton({
  start,
  children,
  pollMs = POLL_MS,
  disabled = false,
}: {
  start: () => Promise<Doc>;
  children?: React.ReactNode;
  pollMs?: number;
  disabled?: boolean;
}) {
  const [state, setState] = useState<'idle' | 'working' | 'failed'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  async function run() {
    setState('working');
    setMessage(null);
    try {
      let doc = await start();
      for (let i = 0; doc.status !== 'READY' && doc.status !== 'FAILED' && i < MAX_POLLS; i++) {
        await wait(pollMs);
        doc = await apiFetch<Doc>(`/documents/${doc.id}`);
      }
      if (doc.status === 'READY' && doc.url) {
        window.open(doc.url, '_blank', 'noopener');
        setState('idle');
        return;
      }
      setState('failed');
      setMessage(doc.error ?? 'The PDF is taking too long. Try again in a minute.');
    } catch (e) {
      setState('failed');
      setMessage(e instanceof Error ? e.message : 'The PDF could not be made.');
    }
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <Button
        variant="outline"
        disabled={disabled || state === 'working'}
        onClick={() => void run()}
      >
        <FileDown aria-hidden />
        {state === 'working' ? 'Preparing PDF…' : (children ?? 'Download PDF')}
      </Button>
      {message && (
        <span role="alert" className="text-sm text-destructive">
          {message}
        </span>
      )}
    </span>
  );
}

/**
 * Asks the worker for a PDF (invoice, statement, receipt…), waits until it is ready, then opens it in a new tab.
 * Asking twice for the same document returns the one already made, so pressing again is harmless.
 */
export function DocumentButton({
  kind,
  entityId,
  from,
  to,
  children,
  pollMs,
}: {
  kind:
    | 'RECEIPT'
    | 'PAYMENT_RECEIPT'
    | 'INVOICE'
    | 'STATEMENT'
    | 'PURCHASE_ORDER'
    | 'GOODS_RECEIVED'
    | 'PRESCRIPTION'
    | 'DELIVERY_NOTE'
    | 'PAYSLIP'
    | 'WEEKLY_SUMMARY'
    | 'MONTH_END_PACK'
    | 'SUPPLY_ORDER';
  entityId: string;
  from?: string;
  to?: string;
  children?: React.ReactNode;
  pollMs?: number;
}) {
  return (
    <PdfButton
      pollMs={pollMs}
      start={() =>
        apiFetch<Doc>('/documents', {
          method: 'POST',
          body: { kind, entityId, ...(from ? { from } : {}), ...(to ? { to } : {}) },
        })
      }
    >
      {children}
    </PdfButton>
  );
}

/**
 * A report as a PDF, with the filters on screen (period, store, grouping). The server runs the report for this person, so
 * the PDF holds exactly what the screen shows them.
 */
export function ReportPdfButton({
  reportKey,
  query,
  disabled,
  children,
  pollMs,
}: {
  reportKey: string;
  query: Record<string, string | number | undefined>;
  disabled?: boolean;
  children?: React.ReactNode;
  pollMs?: number;
}) {
  const body = Object.fromEntries(
    Object.entries(query).filter(([, v]) => v !== undefined && v !== ''),
  );
  return (
    <PdfButton
      pollMs={pollMs}
      disabled={disabled}
      start={() => apiFetch<Doc>(`/reports/${reportKey}/export.pdf`, { method: 'POST', body })}
    >
      {children}
    </PdfButton>
  );
}
