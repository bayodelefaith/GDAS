import { formatKpiMonth } from '@gdas/shared';
import { Badge } from '@/components/ui/form';

export type Colour = 'GREEN' | 'YELLOW' | 'RED';

export const ROLE_WORDS: Record<string, string> = {
  STORE_ATTENDANT: 'Store attendant',
  SALES_MANAGER: 'Sales Manager',
  OPS_MANAGER: 'Operations Manager',
  FARM_MANAGER: 'Farm manager',
  SUPPLY_OFFICER: 'Supply officer',
  NO_APP: 'Staff without the app',
};

export const PART_WORDS: Record<string, string> = {
  COMPLIANCE: 'Compliance',
  PERFORMANCE: 'Performance',
  SUPERVISOR: 'Supervisor rating',
};

export const monthWords = (month: string) => formatKpiMonth(month);

/** The score with its rating: symbol, word and colour together, never colour alone. */
export function ScoreBadge({
  total,
  rating,
  colour,
}: {
  total: number | null;
  rating: string | null;
  colour: Colour | null;
}) {
  if (total === null) return <Badge tone="neutral">Not scored yet</Badge>;
  const tone = colour === 'GREEN' ? 'good' : colour === 'YELLOW' ? 'warn' : 'bad';
  return (
    <Badge tone={tone}>
      {total} · {rating}
    </Badge>
  );
}

export const APPEAL_WORDS: Record<string, string> = {
  OPEN: 'Appeal waiting for the supervisor',
  COMMENTED: 'Appeal waiting for the Admin',
  CONFIRMED: 'Appeal decided: score kept',
  CHANGED: 'Appeal decided: score changed',
};
