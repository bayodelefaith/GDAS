import { useState } from 'react';
import { Role } from '@gdas/shared';
import { ConfirmDialog, Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';

interface Refused {
  id: string;
  userName: string;
  label: string | null;
  path: string;
  recordedAt: string;
  receivedAt: string;
  attempts: number;
  errorMessage: string;
}

/**
 * Entries recorded without signal that GDAS refused when they arrived (D37). The Admin and Operations Manager see
 * everyone's, so they can follow up with the person; anyone else sees their own. "Dealt with" removes it from the list.
 */
export function FieldEntriesPage() {
  const { me } = useAuth();
  const approver = me?.role === Role.ADMIN || me?.role === Role.OPS_MANAGER;
  const q = useGet<{ items: Refused[] }>('/offline-entries/refused');
  const [closing, setClosing] = useState<Refused | null>(null);
  const done = useAction<unknown, string>((id) => ({ path: `/offline-entries/${id}/discard` }), {
    invalidate: ['/offline-entries'],
    onSuccess: () => setClosing(null),
  });
  const items = q.data?.items ?? [];
  return (
    <section className="max-w-3xl">
      <PageHeader
        title="Field entries not saved"
        description={
          approver
            ? 'Things recorded on a phone without signal that GDAS refused when they were sent. Talk to the person, put it right, then mark it as dealt with.'
            : 'Things you recorded without signal that GDAS refused. Put it right with signal, then mark it as dealt with.'
        }
      />
      {q.isPending && <Loading />}
      <ErrorNote error={q.error ?? done.error} />
      {q.data && items.length === 0 && (
        <Empty title="Nothing to follow up" hint="Every entry from the field was saved." />
      )}
      {items.length > 0 && (
        <ul className="grid gap-2.5">
          {items.map((e) => (
            <li key={e.id} className="leaf-card grid gap-2 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[14px] font-medium">{e.label ?? e.path}</p>
                <p className="text-[12px] text-ink-3">{e.userName}</p>
              </div>
              <p className="text-[12.5px] text-ink-3">
                Recorded {dateTime(e.recordedAt)} · sent {dateTime(e.receivedAt)}
                {e.attempts > 1 ? ` · tried ${e.attempts} times` : ''}
              </p>
              <p role="note" className="banner warn text-[13px]">
                {e.errorMessage}
              </p>
              <div>
                <Button variant="outline" size="sm" onClick={() => setClosing(e)}>
                  Mark as dealt with
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={closing !== null}
        title="Mark this as dealt with?"
        body={
          closing && (
            <p>
              <strong>{closing.label ?? 'This entry'}</strong> leaves this list and will not be
              saved. If it should still be in GDAS, record it again first.
            </p>
          )
        }
        confirmLabel="Mark as dealt with"
        busy={done.isPending}
        onConfirm={() => closing && done.mutate(closing.id)}
        onCancel={() => setClosing(null)}
      />
    </section>
  );
}
