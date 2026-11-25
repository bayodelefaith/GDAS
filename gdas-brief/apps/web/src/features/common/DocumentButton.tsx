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
  pollMs = POLL_MS,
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
    | 'MONTH_END_PACK';
  entityId: string;
  from?: string;
  to?: string;
  children?: React.ReactNode;
  pollMs?: number;
}) {
  const [state, setState] = useState<'idle' | 'working' | 'failed'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  async function run() {
    setState('working');
    setMessage(null);
    try {
      let doc = await apiFetch<Doc>('/documents', {
        method: 'POST',
        body: { kind, entityId, ...(from ? { from } : {}), ...(to ? { to } : {}) },
      });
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
      <Button variant="outline" disabled={state === 'working'} onClick={() => void run()}>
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
