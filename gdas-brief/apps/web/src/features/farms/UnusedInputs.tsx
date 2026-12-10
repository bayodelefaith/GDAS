import { Link } from 'react-router';
import { useQueries } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { date, qty } from '@/lib/format';
import { useFarms } from './shared';

interface UnusedInput {
  productId: string;
  productName: string;
  baseUom: string;
  qtyOnHand: string;
  reasons: ('NOT_USED' | 'EXPIRING')[];
  lastUsedOn: string | null;
  nearestExpiry: string | null;
  requisition: { id: string; number: string; lineId: string; returnable: string } | null;
}
interface UnusedResult {
  farmId: string;
  unusedDays: number;
  expiryDays: number;
  items: UnusedInput[];
}

/**
 * Inputs to use or send back (docs/13 C5, docs/14 D14): at each farm the person can see, what came on a requisition and
 * has not been used lately, and what is close to expiry, each with "Return to store" when it can go back. Quantities only.
 * `compact` is the one-line version for the dashboard.
 */
export function UnusedInputsCard({ compact = false }: { compact?: boolean }) {
  const { farms } = useFarms();
  const results = useQueries({
    queries: farms.map((f) => ({
      queryKey: [`/farms/${f.id}/unused-inputs`],
      queryFn: () => apiFetch<UnusedResult>(`/farms/${f.id}/unused-inputs`),
    })),
  });
  const rows = results.flatMap((r, i) =>
    (r.data?.items ?? []).map((item) => ({ item, farm: farms[i]!, days: r.data!.unusedDays })),
  );
  if (rows.length === 0) return null;
  if (compact)
    return (
      <p className="text-sm">
        <span aria-hidden="true">▲ </span>
        <Link className="font-medium underline underline-offset-4" to="/farms">
          {rows.length} {rows.length === 1 ? 'input' : 'inputs'} to use or send back
        </Link>
      </p>
    );
  return (
    <section aria-label="Inputs to use or send back" className="leaf-card mt-4 p-[18px]">
      <div className="card-head">
        <div>
          <h2 className="card-title">Inputs to use or send back</h2>
          <p className="card-sub">
            Not used for {rows[0]!.days} days, or close to expiry. Send back what the farm will not
            use.
          </p>
        </div>
      </div>
      <ul className="grid gap-2">
        {rows.map(({ item, farm }) => (
          <li
            key={`${farm.id}-${item.productId}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] bg-surface-2 px-3 py-2"
          >
            <div>
              <p className="text-sm font-medium">
                {item.productName}
                {farms.length > 1 && <span className="text-ink-3"> · {farm.name}</span>}
              </p>
              <p className="text-[12.5px] text-ink-3">
                {qty(item.qtyOnHand)} {item.baseUom.toLowerCase()} at the farm
                {item.reasons.includes('EXPIRING') && item.nearestExpiry
                  ? ` · expires ${date(item.nearestExpiry)}`
                  : ''}
                {item.reasons.includes('NOT_USED')
                  ? item.lastUsedOn
                    ? ` · last used ${date(item.lastUsedOn)}`
                    : ' · not used since it arrived'
                  : ''}
              </p>
            </div>
            {item.requisition && (
              <Link
                className="inline-flex min-h-11 items-center rounded-[10px] border border-line-2 bg-surface px-3 text-[13px] font-medium"
                to={`/inventory/requisitions/${item.requisition.id}?return=${item.requisition.lineId}`}
              >
                Return to store
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
