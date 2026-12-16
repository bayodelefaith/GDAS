import { useState } from 'react';
import { Table, Td, Th } from '@/components/ui/form';
import { date, naira } from '@/lib/format';
import { unitColour, unitHue } from '@/lib/unit-colour';

export interface TrendSeries {
  key: string;
  name: string;
  /** The business unit (CATHEDRAL, ODA ...), which picks the series' colour. */
  unitCode?: string | null;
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
 * Money by day as bars (templates/dashboard.html "Sales this week"): one bar per day, stacked with one block per series in
 * that unit's colour (named in the legend), the latest day's label and total picked out, and a "View as table" switch so
 * the exact figures per series are always one press away.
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
  const colours = series.map((s) => unitColour(unitHue(s.unitCode)));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex justify-end">
        <button
          type="button"
          aria-pressed={asTable}
          onClick={() => setAsTable((v) => !v)}
          className="min-h-11 px-1 text-[12.5px] pointer-coarse:min-h-12 font-medium text-brand-text underline-offset-4 hover:underline"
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
        <div role="img" aria-label={description} className="flex w-full flex-1 flex-col">
          {series.length > 0 && (
            <div className="legend mb-3 justify-end">
              {series.map((s, k) => (
                <span key={s.key}>
                  <i className="sw" style={{ background: colours[k] }} />
                  {s.name}
                </span>
              ))}
            </div>
          )}
          <div className="bars t-bars-grow lg:h-auto lg:min-h-[234px] lg:flex-1" aria-hidden="true">
            {totals.map((t, i) => (
              <div key={days[i]} className="bar-col" style={{ '--i': i } as React.CSSProperties}>
                <div className="bar-track">
                  <div
                    className={i === last ? 'bar stack hi' : 'bar stack'}
                    style={{ height: `${max > 0 ? Math.max(2, (t / max) * 100) : 2}%` }}
                  >
                    {series.map((s, k) => {
                      const v = Number(s.values[i] ?? 0);
                      return v > 0 ? (
                        <i key={s.key} style={{ flex: `${v} 1 0px`, background: colours[k] }} />
                      ) : null;
                    })}
                    {t > 0 && <span className="bar-tag">{compact(t)}</span>}
                  </div>
                </div>
                <span className={i === last ? 'bar-label hi' : 'bar-label'}>
                  {weekday(days[i]!)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
