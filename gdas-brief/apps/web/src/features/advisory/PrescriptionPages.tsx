import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { DocumentButton } from '@/features/common/DocumentButton';
import { useAuth } from '@/lib/auth';
import { date, dateTime, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { WarningList } from './PrescribeSteps';
import { DemoBadge, linkClass, Status, type Warning } from './shared';
import { useUrlState } from '@/lib/url-state';

interface RxLine {
  id: string;
  productName: string;
  packName: string | null;
  rounds: number;
  packsToBuy: number;
  instructions: string;
  warnings: (Warning & { acknowledgedById?: string })[];
  doseText: string[];
  isDemo: boolean;
  packsPurchased: string;
  packsRemaining: string;
}
export interface Rx {
  id: string;
  number: string | null;
  status: 'DRAFT' | 'AWAITING_CONFIRMATION' | 'ISSUED' | 'CANCELLED';
  consultationId: string;
  consultationNumber: string;
  locationName: string;
  customerName: string | null;
  customerEmail: string | null;
  problemName: string | null;
  hostName: string | null;
  advisorName: string | null;
  requiresAdminConfirmation: boolean;
  confirmedAt: string | null;
  issuedAt: string | null;
  followUpDate: string | null;
  followUp: { id: string; status: string; outcome: string; dueDate: string } | null;
  safetyStatement: string;
  animalSafetyStatement: string | null;
  notes: string | null;
  emailedAt: string | null;
  cancelReason: string | null;
  lines: RxLine[];
  sales: { id: string; number: string | null; status: string }[];
  purchase: { status: 'NONE' | 'PARTIAL' | 'ALL'; packsPrescribed: number; packsPurchased: number };
  createdAt: string;
}

const PURCHASE_WORDS = {
  NONE: 'Nothing bought yet',
  PARTIAL: 'Part bought',
  ALL: 'All bought',
} as const;

// ------------------------------------------------------------------------------------------------ list

export function PrescriptionsPage() {
  const [status, setStatus] = useUrlState('status', '');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<Rx>>('/advisory/prescriptions', { status, page, pageSize: 25 });
  return (
    <section>
      <PageHeader
        title="Prescriptions"
        description="What advisors have recommended, and how much of it was bought."
      />
      <Select
        aria-label="Status"
        className="mb-4 max-w-xs"
        value={status}
        onChange={(e) => {
          setPage(1);
          setStatus(e.target.value);
        }}
      >
        <option value="">Every status</option>
        <option value="DRAFT">Drafts</option>
        <option value="AWAITING_CONFIRMATION">Waiting for the Admin</option>
        <option value="ISSUED">Issued</option>
        <option value="CANCELLED">Cancelled</option>
      </Select>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && (
        <Empty title="No prescriptions yet" hint="They are made at the end of a consultation." />
      )}
      {list.data && list.data.items.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Number</Th>
                <Th>Customer</Th>
                <Th>Problem</Th>
                <Th>Status</Th>
                <Th>Bought</Th>
                <Th>Issued</Th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((r) => (
                <tr key={r.id}>
                  <Td>
                    <Link to={`/advisory/prescriptions/${r.id}`} className={linkClass}>
                      {r.number ?? 'Draft'}
                    </Link>
                  </Td>
                  <Td>{r.customerName ?? '—'}</Td>
                  <Td>{r.problemName ?? '—'}</Td>
                  <Td>
                    <Status value={r.status} />
                  </Td>
                  <Td>{r.status === 'ISSUED' ? PURCHASE_WORDS[r.purchase.status] : '—'}</Td>
                  <Td>{r.issuedAt ? date(r.issuedAt) : '—'}</Td>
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
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ one prescription

type Dialog = null | 'confirm' | 'email' | 'cancel';

export function PrescriptionPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const q = useGet<Rx>(`/advisory/prescriptions/${id}`);
  const rx = q.data;
  const [dialog, setDialog] = useState<Dialog>(null);
  const [text, setText] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  // Opened with ?print=1 ("Issue and print" on the consultation): start the PDF once the issued prescription is on screen.
  const [params, setParams] = useSearchParams();
  const printBox = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (params.get('print') === '1' && rx?.status === 'ISSUED') {
      setParams({}, { replace: true });
      printBox.current?.querySelector<HTMLButtonElement>('button')?.click();
    }
  }, [params, rx?.status, setParams]);
  const refresh = ['/advisory'];
  const close = () => {
    setDialog(null);
    setText('');
  };
  const issue = useAction<unknown, void>(() => ({ path: `/advisory/prescriptions/${id}/issue` }), {
    invalidate: refresh,
  });
  const confirm = useAction<unknown, void>(
    () => ({
      path: `/advisory/prescriptions/${id}/confirm-restricted`,
      body: text.trim() ? { note: text.trim() } : {},
    }),
    { invalidate: refresh, onSuccess: close },
  );
  const cancel = useAction<unknown, void>(
    () => ({ path: `/advisory/prescriptions/${id}/cancel`, body: { reason: text.trim() } }),
    { invalidate: refresh, onSuccess: close },
  );
  const email = useAction<{ to: string }, void>(
    () => ({
      path: `/advisory/prescriptions/${id}/email`,
      body: text.trim() ? { email: text.trim() } : {},
    }),
    {
      invalidate: refresh,
      onSuccess: (r) => {
        setSent(r.to);
        close();
      },
    },
  );
  const toCart = useAction<unknown, void>(
    () => ({ path: `/advisory/prescriptions/${id}/to-cart` }),
    {
      invalidate: ['/sales', ...refresh],
      onSuccess: () => nav('/sales'),
    },
  );

  if (q.isPending) return <Loading />;
  if (q.error || !rx) return <ErrorNote error={q.error} />;
  const isAdmin = can('approve', 'Approval');
  const anyDemo = rx.lines.some((l) => l.isDemo);

  return (
    <section className="max-w-4xl">
      <PageHeader
        title={rx.number ? `Prescription ${rx.number}` : 'Prescription (draft)'}
        back={{ to: '/advisory/prescriptions', label: 'Prescriptions' }}
        description={`${rx.customerName ?? 'No customer'} · ${rx.problemName ?? ''} · ${rx.hostName ?? ''} · ${rx.locationName}`}
        actions={
          <>
            {rx.status === 'DRAFT' && (
              <Button onClick={() => issue.mutate()} disabled={issue.isPending}>
                {issue.isPending ? 'Issuing…' : 'Issue the prescription'}
              </Button>
            )}
            {rx.status === 'AWAITING_CONFIRMATION' && isAdmin && (
              <Button onClick={() => setDialog('confirm')}>Confirm the restricted product</Button>
            )}
            {rx.status === 'ISSUED' && (
              <>
                <span ref={printBox} className="contents">
                  <DocumentButton kind="PRESCRIPTION" entityId={rx.id}>
                    Print or download
                  </DocumentButton>
                </span>
                <Button variant="outline" onClick={() => setDialog('email')}>
                  Email it
                </Button>
                {rx.purchase.status !== 'ALL' && (
                  <Button onClick={() => toCart.mutate()} disabled={toCart.isPending}>
                    {toCart.isPending ? 'Making the cart…' : 'Send to the till'}
                  </Button>
                )}
              </>
            )}
            {rx.status !== 'CANCELLED' && (
              <Button variant="ghost" onClick={() => setDialog('cancel')}>
                Cancel
              </Button>
            )}
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <Status value={rx.status} />
        <DemoBadge show={anyDemo} />
        {rx.status === 'AWAITING_CONFIRMATION' && !isAdmin && (
          <span className="text-muted-foreground">
            A restricted product needs the Admin&apos;s confirmation before this can be issued or
            sold.
          </span>
        )}
        {rx.status === 'ISSUED' && (
          <Badge
            tone={
              rx.purchase.status === 'ALL'
                ? 'good'
                : rx.purchase.status === 'PARTIAL'
                  ? 'warn'
                  : 'neutral'
            }
          >
            {PURCHASE_WORDS[rx.purchase.status]}
          </Badge>
        )}
        {rx.status === 'CANCELLED' && (
          <span className="text-muted-foreground">Cancelled: {rx.cancelReason}</span>
        )}
        <Link to={`/advisory/consultations/${rx.consultationId}`} className={linkClass}>
          Consultation {rx.consultationNumber}
        </Link>
      </div>
      <ErrorNote
        error={issue.error ?? confirm.error ?? cancel.error ?? email.error ?? toCart.error}
      />
      {sent && (
        <p role="status" className="mb-3 text-sm text-primary">
          Sent to {sent}.
        </p>
      )}

      <ol className="grid gap-3" aria-label="Products">
        {rx.lines.map((l) => (
          <li key={l.id}>
            <Card>
              <CardContent className="grid gap-2 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-semibold">{l.productName}</h2>
                  {rx.status === 'ISSUED' && (
                    <span className="text-sm text-muted-foreground" data-testid={`bought-${l.id}`}>
                      Bought {qty(l.packsPurchased)} of {l.packsToBuy}
                      {Number(l.packsRemaining) > 0
                        ? ` · ${l.packsRemaining} still to buy`
                        : ' · all bought'}
                    </span>
                  )}
                </div>
                <ul className="list-disc pl-5 text-sm">
                  {l.doseText.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
                {l.instructions && <p className="text-sm">Instructions: {l.instructions}</p>}
                <WarningList warnings={l.warnings} />
              </CardContent>
            </Card>
          </li>
        ))}
      </ol>

      <div className="mt-5 grid gap-1 text-sm">
        {rx.followUp && (
          <p>
            Follow-up{' '}
            {rx.followUp.status === 'DUE'
              ? 'due'
              : rx.followUp.status === 'DONE'
                ? 'done'
                : 'skipped'}{' '}
            {date(rx.followUp.dueDate)}.{' '}
            <Link to="/advisory/follow-ups" className={linkClass}>
              All follow-ups
            </Link>
          </p>
        )}
        {rx.issuedAt && (
          <p className="text-muted-foreground">
            Issued {dateTime(rx.issuedAt)} by {rx.advisorName}.
            {rx.emailedAt ? ` Emailed ${dateTime(rx.emailedAt)}.` : ''}
          </p>
        )}
        {rx.sales.length > 0 && (
          <p>
            Sales:{' '}
            {rx.sales.map((s, i) => (
              <span key={s.id}>
                {i > 0 && ', '}
                <Link to={`/sales/${s.id}`} className={linkClass}>
                  {s.number ?? 'held cart'}
                </Link>{' '}
                ({s.status.toLowerCase()})
              </span>
            ))}
          </p>
        )}
        {rx.notes && <p>Notes: {rx.notes}</p>}
        <p className="mt-2 font-medium">{rx.safetyStatement}</p>
        {rx.animalSafetyStatement && <p className="font-medium">{rx.animalSafetyStatement}</p>}
      </div>

      <ConfirmDialog
        open={dialog === 'confirm'}
        title="Confirm the restricted product"
        body="You are saying this prescription may go ahead. It can then be issued and sold."
        confirmLabel="Confirm"
        busy={confirm.isPending}
        onConfirm={() => confirm.mutate()}
        onCancel={close}
      >
        <Field label="Note (optional)" htmlFor="confirm-note">
          <Input id="confirm-note" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'email'}
        title="Email the prescription"
        body="The PDF is attached. Leave the address blank to use the one on the customer's record."
        confirmLabel="Send"
        busy={email.isPending}
        onConfirm={() => email.mutate()}
        onCancel={close}
      >
        <Field
          label="Email address"
          htmlFor="email-to"
          hint={rx.customerEmail ? `On record: ${rx.customerEmail}` : 'There is none on record.'}
        >
          <Input
            id="email-to"
            type="email"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'cancel'}
        title="Cancel this prescription"
        body="It will no longer be printed, sent or sold against. Something already sold cannot be cancelled."
        confirmLabel="Cancel prescription"
        destructive
        busy={cancel.isPending}
        onConfirm={() => text.trim() && cancel.mutate()}
        onCancel={close}
      >
        <Field label="Reason" htmlFor="cancel-reason">
          <Input id="cancel-reason" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      </ConfirmDialog>
    </section>
  );
}
