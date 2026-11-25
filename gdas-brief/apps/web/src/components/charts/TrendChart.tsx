import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { Table, Td, Th } from '@/components/ui/form';
import { date, naira } from '@/lib/format';

export interface TrendSeries {
  key: string;
  name: string;
  /** Decimal strings from the API, one per day. Only drawn as a line here; the table shows them exactly. */
  values: string[];
}

// The first line is solid green, the second dashed black, any further ones dotted (MASTER.md: "solid green vs dashed black").
const LOOK = [
  { stroke: 'var(--nb-green)', dash: undefined },
  { stroke: 'var(--nb-ink)', dash: '10 6' },
  { stroke: 'var(--nb-warning)', dash: '2 6' },
  { stroke: 'var(--nb-danger)', dash: '14 4 2 4' },
] as const;

const compact = (n: number): string =>
  n >= 1_000_000
    ? `₦${(n / 1_000_000).toFixed(1)}m`
    : n >= 1_000
      ? `₦${Math.round(n / 1_000)}k`
      : `₦${n}`;

/**
 * Line chart of money by day (MASTER.md): 4px strokes, direct labels at the line ends, 15% gridlines, no animation, and a
 * "View as table" switch so the exact figures are always one press away. Values arrive as exact decimal strings; they are
 * only converted to numbers to place the lines.
 */
export function TrendChart({
  days,
  series,
  description,
}: {
  days: string[];
  series: TrendSeries[];
  /** One sentence for screen readers: what the lines show. */
  description: string;
}) {
  const [asTable, setAsTable] = useState(false);
  const data = days.map((d, i) => ({
    day: d,
    ...Object.fromEntries(series.map((s) => [s.key, Number(s.values[i] ?? 0)])),
  }));
  const last = days.length - 1;
  const lineEnd =
    (name: string, stroke: string) =>
    ({ x, y, index }: { x?: number | string; y?: number | string; index?: number }) =>
      index === last ? (
        <text x={Number(x) + 8} y={Number(y) + 4} fill={stroke} fontSize={13} fontWeight={800}>
          {name.replace(/\s+store$/i, '').toUpperCase()}
        </text>
      ) : (
        <g />
      );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex justify-end">
        <button
          type="button"
          aria-pressed={asTable}
          onClick={() => setAsTable((v) => !v)}
          className="min-h-11 px-1 text-sm font-bold text-primary underline underline-offset-4 hover:text-foreground"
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
        <div role="img" aria-label={description} className="min-h-[230px] w-full flex-1 font-body">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 8, right: 96, bottom: 4, left: 0 }}>
              <CartesianGrid
                vertical={false}
                stroke="var(--nb-ink)"
                strokeOpacity={0.15}
                strokeWidth={2}
              />
              <XAxis
                dataKey="day"
                tickLine={false}
                axisLine={{ stroke: 'var(--nb-ink)', strokeWidth: 3 }}
                interval={Math.max(0, Math.floor(days.length / 3))}
                tickFormatter={(d: string) => date(d).slice(0, 6)}
                tick={{ fontSize: 12, fontWeight: 700 }}
              />
              <YAxis
                width={56}
                tickLine={false}
                axisLine={false}
                tickFormatter={compact}
                tick={{ fontSize: 12, fontWeight: 700 }}
              />
              {series.map((s, i) => {
                const look = LOOK[i % LOOK.length]!;
                return (
                  <Line
                    key={s.key}
                    dataKey={s.key}
                    name={s.name}
                    type="monotone"
                    stroke={look.stroke}
                    strokeWidth={4}
                    strokeDasharray={look.dash}
                    dot={false}
                    isAnimationActive={false}
                    label={lineEnd(s.name, look.stroke)}
                  />
                );
              })}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
