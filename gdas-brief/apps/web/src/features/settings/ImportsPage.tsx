import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Download } from 'lucide-react';
import { ConfirmDialog, Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { dateTime, label } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { apiFetch } from '@/lib/api-client';
import { uploadFile } from '@/lib/upload';

interface ImportType {
  key: string;
  label: string;
  columns: { name: string; required?: boolean; note: string }[];
}
interface Issue {
  row: number;
  column: string;
  message: string;
}
interface Job {
  id: string;
  type: string;
  status: string;
  summary: {
    totalRows?: number;
    create?: number;
    update?: number;
    skip?: number;
    errorCount?: number;
    warnings?: Issue[];
  };
  errors: Issue[];
  createdAt: string;
  committedAt: string | null;
}

const TONE: Record<string, 'good' | 'warn' | 'bad' | 'neutral' | 'info'> = {
  VALID: 'good',
  COMMITTED: 'good',
  INVALID: 'bad',
  FAILED: 'bad',
  VALIDATING: 'warn',
  COMMITTING: 'warn',
  UPLOADED: 'neutral',
};
const ORDER = [
  'categories',
  'products',
  'packs',
  'prices',
  'reorder',
  'opening-stock',
  'vendors',
  'vendor-products',
  'plots',
  'kb-crops',
  'kb-species',
  'kb-active-ingredients',
  'kb-product-ingredients',
  'kb-problems',
  'kb-symptoms',
  'kb-protocols',
  'kb-do-not-mix',
];

/** Upload, preview, then commit. Nothing is saved until the preview is clean and you confirm. */
/**
 * `scope` narrows the list to one family: the advisory knowledge base has its own Import tab, for the Operations Manager too,
 * who cannot open Settings.
 */
export function ImportsPage({ scope = 'all' }: { scope?: 'all' | 'knowledge-base' }) {
  const types = useGet<{ items: ImportType[] }>('/imports/types');
  const jobs = useGet<Page<Job>>('/imports', { pageSize: 10 });
  const [typeKey, setTypeKey] = useState(scope === 'knowledge-base' ? 'kb-crops' : 'products');
  const [file, setFile] = useState<File | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const sorted = [...(types.data?.items ?? [])]
    .filter((t) => scope === 'all' || t.key.startsWith('kb-'))
    .sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
  const type = sorted.find((t) => t.key === typeKey) ?? sorted[0];

  const commit = useAction<Job>(() => ({ path: `/imports/${job!.id}/commit` }), {
    invalidate: ['/'], // an import can change any list (products, vendors, plots, the whole knowledge base)
    onSuccess: (j) => {
      setJob(j);
      setConfirm(false);
      setFile(null);
    },
  });
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();

  const upload = async () => {
    if (!file || !type) return;
    setBusy(true);
    setUploadError(null);
    setJob(null);
    try {
      const mime =
        file.type ||
        (file.name.toLowerCase().endsWith('.csv')
          ? 'text/csv'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      const stored = await uploadFile(new File([file], file.name, { type: mime }), 'import-file');
      setJob(await createJob(type.key, stored.id));
      void qc.invalidateQueries({ queryKey: ['/imports'] });
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : 'The file could not be checked.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title="Imports"
        description="Load data from a spreadsheet. Download the template, fill it in, and upload it. You see a preview before anything is saved."
        {...(scope === 'all' ? { back: { to: '/settings/overview', label: 'Settings' } } : {})}
      />
      {types.isPending && <Loading />}
      <ErrorNote error={types.error} />
      {type && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="text-base">1. Choose what to import</CardTitle>
            <CardDescription>
              {scope === 'knowledge-base'
                ? 'Import in this order: crops, animals, ingredients, what is in each product, problems, symptoms, protocols, then the pairs never to mix. Every protocol needs its source and the date it was checked.'
                : 'Import in this order the first time: categories, products, packs, prices, reorder levels, then opening stock.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Import type" htmlFor="imp-type">
                <Select
                  id="imp-type"
                  value={type.key}
                  onChange={(e) => {
                    setTypeKey(e.target.value);
                    setJob(null);
                  }}
                >
                  {sorted.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="flex items-end">
                <Button asChild variant="outline">
                  <a href={`/api/v1/imports/templates/${type.key}.xlsx`}>
                    <Download aria-hidden /> Download the template
                  </a>
                </Button>
              </div>
            </div>
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">What the columns mean</summary>
              <ul className="mt-2 grid gap-1">
                {type.columns.map((c) => (
                  <li key={c.name}>
                    <span className="font-mono text-xs">{c.name}</span>
                    {c.required && ' (required)'}: {c.note}
                  </li>
                ))}
              </ul>
            </details>
            <Field
              label="2. Choose your file"
              htmlFor="imp-file"
              hint="An .xlsx workbook or a .csv file, up to 5,000 rows."
            >
              <Input
                id="imp-file"
                type="file"
                accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setJob(null);
                }}
              />
            </Field>
            {uploadError && (
              <p role="alert" className="text-sm text-destructive">
                {uploadError}
              </p>
            )}
            <div>
              <Button disabled={!file || busy} onClick={() => void upload()}>
                {busy ? 'Checking the file…' : 'Check the file'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {job && <Preview job={job} onCommit={() => setConfirm(true)} />}

      <h2 className="mb-3 mt-8 text-lg font-semibold">Recent imports</h2>
      {jobs.data && jobs.data.items.length === 0 && <Empty title="No imports yet" />}
      {jobs.data && jobs.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>When</Th>
              <Th>Type</Th>
              <Th>Result</Th>
            </tr>
          </thead>
          <tbody>
            {jobs.data.items.map((j) => (
              <tr key={j.id}>
                <Td className="whitespace-nowrap">{dateTime(j.createdAt)}</Td>
                <Td>{label(j.type)}</Td>
                <Td>
                  <Badge tone={TONE[j.status] ?? 'neutral'}>{label(j.status)}</Badge>
                  {j.summary.totalRows !== undefined && (
                    <span className="ml-2 text-xs text-muted-foreground">
                      {j.summary.totalRows} rows
                    </span>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <ConfirmDialog
        open={confirm}
        title="Save this import?"
        body={
          job
            ? `${job.summary.create ?? 0} to add, ${job.summary.update ?? 0} to update, ${job.summary.skip ?? 0} unchanged. It is saved all at once or not at all.`
            : ''
        }
        confirmLabel="Save import"
        busy={commit.isPending}
        onCancel={() => setConfirm(false)}
        onConfirm={() => commit.mutate()}
      >
        <ErrorNote error={commit.error} />
      </ConfirmDialog>
    </section>
  );
}

const createJob = (type: string, fileId: string) =>
  apiFetch<Job>('/imports', { method: 'POST', body: { type, fileId } });

function Preview({ job, onCommit }: { job: Job; onCommit: () => void }) {
  const { create = 0, update = 0, skip = 0, errorCount = 0, totalRows = 0 } = job.summary;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          3. Preview <Badge tone={TONE[job.status] ?? 'neutral'}>{label(job.status)}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {job.status === 'COMMITTED' && (
          <p role="status" className="rounded-md bg-primary/10 px-3 py-2 text-sm">
            Saved: {create} added, {update} updated, {skip} unchanged.
          </p>
        )}
        {(job.status === 'VALID' || job.status === 'INVALID') && (
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
            {[
              ['Rows read', totalRows],
              ['To add', create],
              ['To update', update],
              ['Unchanged', skip],
              ['Problems', errorCount],
            ].map(([k, v]) => (
              <div key={k as string} className="rounded-md border p-3">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="text-xl font-semibold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        )}
        {job.errors.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium">
              Fix these in your file, then upload it again:
            </p>
            <Table>
              <thead>
                <tr>
                  <Th>Row</Th>
                  <Th>Column</Th>
                  <Th>Problem</Th>
                </tr>
              </thead>
              <tbody>
                {job.errors.map((e, i) => (
                  <tr key={i}>
                    <Td>{e.row || '—'}</Td>
                    <Td className="font-mono text-xs">{e.column || '—'}</Td>
                    <Td>{e.message}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {errorCount > job.errors.length && (
              <p className="mt-2 text-xs text-muted-foreground">
                Showing the first {job.errors.length} of {errorCount} problems.
              </p>
            )}
          </div>
        )}
        {(job.summary.warnings?.length ?? 0) > 0 && (
          <p className="text-sm text-muted-foreground">
            {job.summary.warnings!.length} note(s): for example row {job.summary.warnings![0]!.row},{' '}
            {job.summary.warnings![0]!.column}: {job.summary.warnings![0]!.message}
          </p>
        )}
        {job.status === 'VALID' && (
          <div>
            <Button onClick={onCommit}>Save import</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
