import { ReportPdfButton } from '@/features/common/DocumentButton';
import { useState } from 'react';
import { Download, FileBarChart, Mail } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { useFarms } from '@/features/farms/shared';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { LocationSelect } from '@/features/inventory/shared';
import { CustomerPicker } from '@/features/sales/CustomerPicker';
import { date, label, naira, qty } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';

interface Def {
  key: string;
  title: string;
  module: string;
  filters: string[];
  groups: string[] | null;
  defaultGroup: string | null;
}
interface Column {
  key: string;
  label: string;
  type: 'text' | 'money' | 'qty' | 'int' | 'date' | 'percent';
}
type Cell = string | number | null;
interface Result {
  title: string;
  from?: string;
  to?: string;
  columns: Column[];
  rows: Record<string, Cell>[];
  totals?: Record<string, Cell>;
  note?: string;
}

function cell(v: Cell | undefined, type: Column['type']): string {
  if (v === null || v === undefined || v === '') return '';
  const s = String(v);
  switch (type) {
    case 'money':
      return naira(s);
    case 'qty':
      return qty(s);
    case 'date':
      return date(s);
    case 'percent':
      return `${s}%`;
    default:
      return s;
  }
}
const numeric = (t: Column['type']) =>
  t === 'money' || t === 'qty' || t === 'int' || t === 'percent';

export function ReportsPage() {
  const { can } = useAuth();
  const defs = useGet<{ items: Def[] }>('/reports');
  // Other pages link straight to a report: /reports?key=farm.water.
  const [params] = useSearchParams();
  const [key, setKey] = useState(params.get('key') ?? '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [locationId, setLocationId] = useState('');
  const [groupBy, setGroupBy] = useState('');
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null);
  const [choosing, setChoosing] = useState(false);

  const items = defs.data?.items ?? [];
  const def = items.find((d) => d.key === key) ?? items[0];
  const has = (f: string) => def?.filters.includes(f) ?? false;
  const needsCustomer = def?.key === 'receivables.statement';
  const query = {
    from: has('period') ? from || undefined : undefined,
    to: has('period') ? to || undefined : undefined,
    locationId: has('store') ? locationId || undefined : undefined,
    groupBy: has('groupBy') ? groupBy || undefined : undefined,
    customerId: has('customer') ? customer?.id : undefined,
  };
  const run = useGet<Result>(`/reports/${def?.key ?? ''}`, query, {
    enabled: Boolean(def) && (!needsCustomer || Boolean(customer)),
  });
  const download = useAction<Blob, void>(
    () => ({ path: `/reports/${def?.key}/export.xlsx`, method: 'GET', query, parse: 'blob' }),
    {
      onSuccess: (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${def?.key ?? 'report'}.xlsx`;
        a.click();
        URL.revokeObjectURL(url);
      },
    },
  );

  if (defs.isLoading) return <Loading />;
  if (!def) return <Empty title="No reports are available to you" />;
  const r = run.data;
  return (
    <div className="grid gap-4">
      <PageHeader
        title="Reports"
        description="Every report shows only what your role may see. Downloads are recorded in the audit log."
        actions={
          <div className="flex flex-wrap items-start gap-2">
            <ReportPdfButton reportKey={def.key} query={query} disabled={!r} />
            <Button
              variant="outline"
              disabled={!r || download.isPending}
              onClick={() => download.mutate()}
            >
              <Download aria-hidden /> Download Excel
            </Button>
          </div>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-12">
        <nav aria-label="Report catalogue" className="grid gap-3 lg:col-span-4">
          {can('read', 'Finance') && (
            <section className="nb-card nb-card-hero p-[18px]">
              <h2 className="card-title flex items-center gap-2">
                <Mail className="size-4" aria-hidden /> Weekly summary
              </h2>
              <p className="card-sub text-white/80">
                Sales and inventory, emailed to the Admin every week
              </p>
              <Link
                to="/finance/summaries"
                className="mt-3 inline-flex min-h-10 items-center rounded-[9px] bg-white px-3 text-[12.5px] font-medium text-brand"
              >
                See the summaries
              </Link>
            </section>
          )}
          {[...new Set(items.map((d) => d.module))].map((m) => (
            <section key={m} className="nb-card p-[18px]">
              <h2 className="card-title mb-3 flex items-center gap-2.5">
                <span className="list-ico brand">
                  <FileBarChart className="size-4" aria-hidden />
                </span>
                {label(m)}
              </h2>
              <ul className="grid gap-1.5">
                {items
                  .filter((d) => d.module === m)
                  .map((d) => (
                    <li key={d.key}>
                      <button
                        type="button"
                        aria-pressed={d.key === def.key}
                        onClick={() => {
                          setKey(d.key);
                          setGroupBy('');
                        }}
                        className={cn(
                          'flex min-h-11 w-full items-center rounded-xl px-3 py-2 text-left text-[13px] transition-colors',
                          d.key === def.key
                            ? 'bg-brand-soft font-medium text-brand-text'
                            : 'bg-surface-2 hover:bg-surface-3',
                        )}
                      >
                        {d.title}
                      </button>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </nav>
        <div className="grid min-w-0 gap-4 lg:col-span-8">
          <div className="nb-card flex flex-wrap items-end gap-3 p-[18px]">
            <Field label="Report" htmlFor="rep-key">
              <Select
                id="rep-key"
                value={def.key}
                onChange={(e) => {
                  setKey(e.target.value);
                  setGroupBy('');
                }}
              >
                {items.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.title}
                  </option>
                ))}
              </Select>
            </Field>
            {has('period') && (
              <>
                <Field label="From" htmlFor="rep-from">
                  <Input
                    id="rep-from"
                    type="date"
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                  />
                </Field>
                <Field label="To" htmlFor="rep-to">
                  <Input
                    id="rep-to"
                    type="date"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </Field>
              </>
            )}
            {has('store') && def.module === 'Farms' && (
              <Field label="Farm" htmlFor="rep-store">
                <FarmLocationSelect value={locationId} onChange={setLocationId} />
              </Field>
            )}
            {has('store') && def.module !== 'Farms' && (
              <Field label="Store" htmlFor="rep-store">
                <LocationSelect
                  id="rep-store"
                  label="Store"
                  value={locationId}
                  onChange={setLocationId}
                  includeAll="All stores"
                />
              </Field>
            )}
            {has('groupBy') && def.groups && (
              <Field label="Group by" htmlFor="rep-group">
                <Select
                  id="rep-group"
                  value={groupBy || def.defaultGroup || ''}
                  onChange={(e) => setGroupBy(e.target.value)}
                >
                  {def.groups.map((g) => (
                    <option key={g} value={g}>
                      {label(g)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {has('customer') && (
              <Button variant="outline" onClick={() => setChoosing((v) => !v)}>
                {customer ? customer.name : 'Choose a customer'}
              </Button>
            )}
          </div>
          {choosing && (
            <div className="nb-card max-w-md p-[18px]">
              <CustomerPicker
                onPick={(c) => {
                  setCustomer({ id: c.id, name: c.name });
                  setChoosing(false);
                }}
                onCancel={() => setChoosing(false)}
              />
            </div>
          )}
          <ErrorNote error={run.error ?? download.error} />
          {needsCustomer && !customer ? (
            <Empty title="Choose a customer" hint="A statement is for one customer." />
          ) : run.isLoading ? (
            <Loading />
          ) : r ? (
            <section aria-label={r.title} className="grid gap-2">
              <p className="text-sm text-muted-foreground">
                {r.from && r.to ? `${date(r.from)} to ${date(r.to)}` : ''}
                {r.note ? ` ${r.note}` : ''}
              </p>
              {r.rows.length === 0 ? (
                <Empty title="Nothing to show" hint="Try a wider period or a different store." />
              ) : (
                <Table>
                  <thead>
                    <tr>
                      {r.columns.map((c) => (
                        <Th key={c.key} className={numeric(c.type) ? 'text-right' : undefined}>
                          {c.label}
                        </Th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {r.rows.map((row, i) => (
                      <tr key={i}>
                        {r.columns.map((c) => (
                          <Td key={c.key} className={numeric(c.type) ? 'text-right' : undefined}>
                            {cell(row[c.key], c.type)}
                          </Td>
                        ))}
                      </tr>
                    ))}
                    {r.totals && (
                      <tr className="font-semibold">
                        {r.columns.map((c, n) => (
                          <Td key={c.key} className={numeric(c.type) ? 'text-right' : undefined}>
                            {n === 0 && r.totals![c.key] === undefined
                              ? 'Total'
                              : cell(r.totals![c.key], c.type)}
                          </Td>
                        ))}
                      </tr>
                    )}
                  </tbody>
                </Table>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Farm reports filter by farm: the value is the farm's stock location, which is what the report scope uses. */
function FarmLocationSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { farms } = useFarms();
  return (
    <Select
      id="rep-store"
      aria-label="Farm"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{farms.length > 1 ? 'All farms' : 'My farm'}</option>
      {farms.map((f) => (
        <option key={f.id} value={f.locationId}>
          {f.name}
        </option>
      ))}
    </Select>
  );
}
