import { useState } from 'react';
import { Table, Td, Th } from '@/components/ui/form';
import { date, naira } from '@/lib/format';

export interface TrendSeries {
  key: string;
  name: string;
  /** Decimal strings from the API, one per day. Only used to size the bars; the table shows them exactly. */
  values: string[];
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Short weekday of a business date (YYYY-MM-DD), read as a calendar date so the time zone cannot shift it. */
const weekday = (d: string) => WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()] ?? '';

const compact = (n: number): string =>
  n >= 1_000_000
    ? `₦${(n / 1_000_000).toFixed(1)}m`
    : n >= 1_000
      ? `₦${Math.round(n / 1_000)}k`
      : `₦${n}`;

/**
 * Money by day as bars (templates/dashboard.html "Sales this week"): one bar per day for all the series together, the
 * latest day highlighted, and a "View as table" switch so the exact figures per series are always one press away.
 */
export function TrendChart({
  days,
  series,
  description,
}: {
  days: string[];
  series: TrendSeries[];
  /** One sentence for screen readers: what the bars show. */
  description: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const last = days.length - 1;
  // Heights only: each day's total across the series, as a number to size the bar. The table shows the exact figures.
  const totals = days.map((_, i) => series.reduce((sum, s) => sum + Number(s.values[i] ?? 0), 0));
  const max = Math.max(...totals, 0);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex justify-end">
        <button
          type="button"
          aria-pressed={asTable}
          onClick={() => setAsTable((v) => !v)}
          className="min-h-10 px-1 text-[12.5px] font-medium text-brand-text underline-offset-4 hover:underline"
        >
          {asTable ? 'View as chart' : 'View as table'}
        </button>
      </div>
      {asTable ? (
        <Table>
          <thead>
            <tr>
              <Th>Day</Th>
              {series.map((s) => (
                <Th key={s.key} className="text-right">
                  {s.name}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((d, i) => (
              <tr key={d}>
                <Td>{date(d)}</Td>
                {series.map((s) => (
                  <Td key={s.key} className="text-right tabular-nums">
                    {naira(s.values[i])}
                  </Td>
                ))}
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <div role="img" aria-label={description} className="w-full">
          <div className="legend mb-3 justify-end">
            <span>
              <i className="sw" style={{ background: 'var(--brand-bright)' }} />
              Latest day
            </span>
            <span>
              <i className="sw" style={{ background: 'var(--brand-lime)' }} />
              Other days
            </span>
          </div>
          <div className="bars" aria-hidden="true">
            {totals.map((t, i) => (
              <div key={days[i]} className="bar-col">
                <div className="bar-track">
                  <div
                    className={i === last ? 'bar hi' : 'bar'}
                    style={{ height: `${max > 0 ? Math.max(2, (t / max) * 100) : 2}%` }}
                  >
                    {t > 0 && <span className="bar-tag">{compact(t)}</span>}
                  </div>
                </div>
                <span className="bar-label">{weekday(days[i]!)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
