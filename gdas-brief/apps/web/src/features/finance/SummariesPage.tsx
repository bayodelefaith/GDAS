import { useState } from 'react';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Table, Td, Th } from '@/components/ui/form';
import { date, dateTime } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { DocumentButton } from '../common/DocumentButton';
import { Panel } from '../farms/shared';
import { MonthField, currentMonth } from './shared';

interface WeeklyRun {
  id: string;
  from: string;
  to: string;
  dates: number;
  sentAt: string | null;
}
interface Pack {
  id: string;
  month: string;
  generatedAt: string;
  sentAt: string | null;
}

/**
 * The summaries the Admin gets by email: the Saturday weekly summary and the month-end pack. They go out on their own schedule;
 * this page shows what was sent and lets the Admin send one now.
 */
export function SummariesPage() {
  const weekly = useGet<WeeklyRun[]>('/summaries/weekly');
  const packs = useGet<Pack[]>('/summaries/month-end');
  const [month, setMonth] = useState(currentMonth());
  const sendNow = useAction<{ status: string; deferred?: string[] }>(
    () => ({ path: '/summaries/weekly/send-now' }),
    {
      invalidate: ['/summaries/weekly'],
    },
  );
  const makePack = useAction(() => ({ path: '/summaries/month-end', body: { month } }), {
    invalidate: ['/summaries/month-end'],
  });
  const said: Record<string, string> = {
    SENT: 'The summary was made and emailed to the Admin.',
    RESENT: 'Nothing new was ready, so the last summary was sent again.',
    NOTHING_NEW: 'Nothing is ready yet: every store till for the new dates is still open.',
  };
  return (
    <section>
      <PageHeader
        title="Summaries"
        description="Emailed to the Admin: the weekly summary on Saturday at 18:00, a store's day when it closes, and the month-end pack on the last day of the month."
      />
      <Panel
        title="Weekly summary"
        actions={
          <Button disabled={sendNow.isPending} onClick={() => sendNow.mutate()}>
            Send it now
          </Button>
        }
      >
        <ErrorNote error={sendNow.error} />
        {sendNow.data && (
          <p className="mb-3 text-sm">
            {said[sendNow.data.status] ?? sendNow.data.status}
            {sendNow.data.deferred && sendNow.data.deferred.length > 0
              ? ` Left for next time because a till is still open: ${sendNow.data.deferred.map(date).join(', ')}.`
              : ''}
          </p>
        )}
        {weekly.isPending && <Loading />}
        <ErrorNote error={weekly.error} />
        {weekly.data && weekly.data.length === 0 && (
          <Empty title="No weekly summary has been made yet" />
        )}
        {weekly.data && weekly.data.length > 0 && (
          <Table>
            <thead>
              <tr>
                <Th>Dates covered</Th>
                <Th>Sent</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {weekly.data.map((r) => (
                <tr key={r.id}>
                  <Td>
                    {date(r.from)} to {date(r.to)} ({r.dates} {r.dates === 1 ? 'day' : 'days'})
                  </Td>
                  <Td>{r.sentAt ? dateTime(r.sentAt) : <Badge tone="warn">Not sent</Badge>}</Td>
                  <Td className="text-right">
                    <DocumentButton kind="WEEKLY_SUMMARY" entityId={r.id}>
                      Open the PDF
                    </DocumentButton>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
      <Panel title="Month-end pack">
        <form
          className="mb-4 flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            makePack.mutate();
          }}
        >
          <MonthField value={month} onChange={setMonth} id="pack-month" />
          <Button type="submit" disabled={makePack.isPending}>
            Make and send the pack for {month}
          </Button>
        </form>
        <ErrorNote error={makePack.error} />
        {packs.isPending && <Loading />}
        <ErrorNote error={packs.error} />
        {packs.data && packs.data.length === 0 && (
          <Empty title="No month-end pack has been made yet" />
        )}
        {packs.data && packs.data.length > 0 && (
          <Table>
            <thead>
              <tr>
                <Th>Month</Th>
                <Th>Made</Th>
                <Th>Sent</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {packs.data.map((p) => (
                <tr key={p.id}>
                  <Td>{p.month}</Td>
                  <Td>{dateTime(p.generatedAt)}</Td>
                  <Td>{p.sentAt ? dateTime(p.sentAt) : <Badge tone="warn">Not sent</Badge>}</Td>
                  <Td className="space-x-2 text-right">
                    <DocumentButton kind="MONTH_END_PACK" entityId={p.id}>
                      Open the PDF
                    </DocumentButton>
                    <a
                      className="inline-flex h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-accent"
                      href={`/api/v1/summaries/month-end/${p.month}/workbook`}
                    >
                      Excel
                    </a>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </section>
  );
}
