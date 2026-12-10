import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { RECORDED_OUTCOMES } from '@gdas/shared';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { date } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { linkClass, OUTCOME_WORDS, Status } from './shared';
import { useUrlState } from '@/lib/url-state';

interface FollowUp {
  id: string;
  status: 'DUE' | 'DONE' | 'SKIPPED';
  outcome: string;
  dueDate: string;
  overdue: boolean;
  daysOverdue: number;
  notes: string | null;
  prescriptionId: string;
  prescriptionNumber: string | null;
  customerName: string | null;
  customerPhone: string | null;
  problemName: string | null;
  hostName: string | null;
  products: string[];
}

const VIEWS: Record<string, { label: string; query: Record<string, string> }> = {
  overdue: { label: 'Late', query: { due: 'overdue' } },
  today: { label: 'Due today, or late', query: { due: 'today' } },
  week: { label: 'Due this week, or late', query: { due: 'week' } },
  DONE: { label: 'Done', query: { status: 'DONE' } },
  SKIPPED: { label: 'Skipped', query: { status: 'SKIPPED' } },
  all: { label: 'All', query: {} },
};

/** The call-backs a prescription asks for: ring the customer, ask how it went, record the outcome. */
export function FollowUpsPage() {
  const [params, setParams] = useSearchParams();
  const view = VIEWS[params.get('due') ?? ''] ? (params.get('due') as string) : 'week';
  const [page, setPage] = useUrlState('page', 1);
  const { can } = useAuth();
  const canAct = can('update', 'Consultation');
  const list = useGet<Page<FollowUp>>('/advisory/follow-ups', {
    ...VIEWS[view]!.query,
    page,
    pageSize: 25,
  });

  const [acting, setActing] = useState<{ item: FollowUp; kind: 'record' | 'skip' } | null>(null);
  const [outcome, setOutcome] = useState('IMPROVED');
  const [text, setText] = useState('');
  const done = () => {
    setActing(null);
    setText('');
    setOutcome('IMPROVED');
  };
  const record = useAction<unknown, void>(
    () => ({
      path: `/advisory/follow-ups/${acting?.item.id}/record`,
      body: { outcome, ...(text.trim() ? { notes: text.trim() } : {}) },
    }),
    {
      invalidate: ['/advisory'],
      onSuccess: done,
    },
  );
  const skip = useAction<unknown, void>(
    () => ({ path: `/advisory/follow-ups/${acting?.item.id}/skip`, body: { reason: text.trim() } }),
    {
      invalidate: ['/advisory'],
      onSuccess: done,
    },
  );

  return (
    <section>
      <PageHeader
        title="Follow-ups"
        description="Ring the customer on the day, ask how it went, and write down the answer. It tells us which protocols work."
      />
      <Select
        aria-label="Show"
        className="mb-4 max-w-xs"
        value={view}
        onChange={(e) => {
          setPage(1);
          setParams({ due: e.target.value });
        }}
      >
        {Object.entries(VIEWS).map(([k, v]) => (
          <option key={k} value={k}>
            {v.label}
          </option>
        ))}
      </Select>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && (
        <Empty
          title="Nothing here"
          hint={
            view === 'week' || view === 'overdue' || view === 'today'
              ? 'No follow-ups are waiting.'
              : 'No follow-ups match.'
          }
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Due</Th>
                <Th>Customer</Th>
                <Th>Problem</Th>
                <Th>Prescribed</Th>
                <Th>Status</Th>
                {canAct && <Th />}
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((f) => (
                <tr key={f.id}>
                  <Td>
                    {date(f.dueDate)}{' '}
                    {f.overdue && (
                      <Badge tone="bad">
                        {f.daysOverdue} day{f.daysOverdue === 1 ? '' : 's'} late
                      </Badge>
                    )}
                  </Td>
                  <Td>
                    {f.customerName ?? '—'}
                    {f.customerPhone && (
                      <div className="text-xs text-muted-foreground">{f.customerPhone}</div>
                    )}
                  </Td>
                  <Td>
                    {f.problemName}
                    <div className="text-xs text-muted-foreground">{f.hostName}</div>
                  </Td>
                  <Td>
                    <Link to={`/advisory/prescriptions/${f.prescriptionId}`} className={linkClass}>
                      {f.prescriptionNumber}
                    </Link>
                    <div className="text-xs text-muted-foreground">{f.products.join(', ')}</div>
                  </Td>
                  <Td>
                    {f.status === 'DONE' ? (
                      <span>{OUTCOME_WORDS[f.outcome]}</span>
                    ) : (
                      <Status value={f.status} />
                    )}
                    {f.notes && <div className="text-xs text-muted-foreground">{f.notes}</div>}
                  </Td>
                  {canAct && (
                    <Td className="text-right">
                      {f.status === 'DUE' && (
                        <span className="flex justify-end gap-1">
                          <Button size="sm" onClick={() => setActing({ item: f, kind: 'record' })}>
                            Record outcome
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setActing({ item: f, kind: 'skip' })}
                          >
                            Skip
                          </Button>
                        </span>
                      )}
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination
            page={list.data.page}
            pageSize={list.data.pageSize}
            total={list.data.total}
            onPage={setPage}
          />
        </>
      )}

      <ConfirmDialog
        open={acting?.kind === 'record'}
        title={`How did it go for ${acting?.item.customerName ?? 'the customer'}?`}
        body={`${acting?.item.problemName ?? ''}: ${acting?.item.products.join(', ') ?? ''}`}
        confirmLabel="Save outcome"
        busy={record.isPending}
        onConfirm={() => record.mutate()}
        onCancel={done}
      >
        <Field label="Outcome" htmlFor="fu-outcome">
          <Select id="fu-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            {RECORDED_OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {OUTCOME_WORDS[o]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="What they said (optional)" htmlFor="fu-notes">
          <Input id="fu-notes" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <ErrorNote error={record.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={acting?.kind === 'skip'}
        title="Skip this follow-up"
        body="For example the customer could not be reached. It is kept on record as skipped."
        confirmLabel="Skip it"
        busy={skip.isPending}
        onConfirm={() => text.trim() && skip.mutate()}
        onCancel={done}
      >
        <Field label="Reason" htmlFor="fu-reason">
          <Input id="fu-reason" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <ErrorNote error={skip.error} />
      </ConfirmDialog>
    </section>
  );
}
