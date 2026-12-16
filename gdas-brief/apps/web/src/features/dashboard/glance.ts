import { dec } from '@gdas/shared';
import { naira } from '@/lib/format';

/** One store's money in each day, oldest first (the dashboard's 14-day sales trend). */
export interface GlanceSeries {
  name: string;
  values: string[];
}

export interface GlanceInput {
  /** The 14-day sales trend by store. */
  series?: GlanceSeries[];
}

/** One sentence of the card: plain text, with the figures to be shown in bold. */
export type GlancePart = string | { strong: string };

/** Whole-number percentage change from `before` to `now`, or null when there is nothing to compare with. */
function pctChange(now: ReturnType<typeof dec>, before: ReturnType<typeof dec>): number | null {
  if (before.lte(0)) return null;
  return now.minus(before).div(before).times(100).toDecimalPlaces(0).toNumber();
}

const sum = (values: string[]) => values.reduce((t, v) => t.plus(v || '0'), dec(0));

function changeWords(pct: number): string {
  if (pct === 0) return 'the same as';
  return `${Math.abs(pct)}% ${pct > 0 ? 'more than' : 'less than'}`;
}

/**
 * "This week at a glance" (templates/dashboard.html): a few true sentences worked out from the
 * dashboard's sales trend and shown nowhere else on it: the last 7 days set against the 7 before, and the store that
 * grew most (or, if none grew, took the most money). Money is summed exactly. Returns no sentences when there is
 * nothing worth saying.
 */
export function glanceSentences(input: GlanceInput): GlancePart[][] {
  const out: GlancePart[][] = [];
  const series = (input.series ?? []).filter((s) => s.values.length >= 14);
  if (series.length > 0) {
    const stores = series.map((s) => {
      const recent = sum(s.values.slice(-7));
      const before = sum(s.values.slice(-14, -7));
      return { name: s.name, recent, before, pct: pctChange(recent, before) };
    });
    const recent = stores.reduce((t, s) => t.plus(s.recent), dec(0));
    const before = stores.reduce((t, s) => t.plus(s.before), dec(0));
    if (recent.gt(0) || before.gt(0)) {
      const pct = pctChange(recent, before);
      out.push(
        recent.isZero()
          ? [
              'Nothing was sold in the last 7 days, against ',
              { strong: naira(before.toFixed(2)) },
              ' in the 7 days before.',
            ]
          : pct === null
            ? ['Money in over the last 7 days: ', { strong: naira(recent.toFixed(2)) }, '.']
            : [
                'The stores took ',
                { strong: naira(recent.toFixed(2)) },
                ' in the last 7 days, ',
                { strong: changeWords(pct) },
                ' the 7 days before.',
              ],
      );
    }
    if (stores.length > 1 && recent.gt(0)) {
      const growers = stores.filter((s) => s.pct !== null && s.pct > 0);
      const best = growers.sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0))[0];
      if (best && best.pct !== null) {
        out.push([
          best.name,
          ' grew most: ',
          { strong: `${best.pct}% more` },
          ' than the week before.',
        ]);
      } else {
        const top = [...stores].sort((a, b) => b.recent.comparedTo(a.recent))[0];
        if (top && top.recent.gt(0)) {
          const share = top.recent.div(recent).times(100).toDecimalPlaces(0).toNumber();
          out.push([top.name, ' took the most: ', { strong: `${share}%` }, ' of the money in.']);
        }
      }
    }
  }
  return out;
}
