import type { QueryClient } from '@tanstack/react-query';
import { Role, businessDate, startOfBusinessWeek } from '@gdas/shared';
import { apiFetch } from '@/lib/api-client';
import type { Me } from '@/lib/auth';
import type { Query } from '@/lib/query';

type Fetch = [path: string, query?: Query];

/**
 * Downloads what the field pages show, with the same cache keys the pages use (`[path, query]`, see `useGet`), so they
 * open without signal. Lists first, then the detail of every active crop cycle or open supply order. Money never comes
 * down: the server leaves it out for these roles.
 */
export async function downloadForField(
  qc: QueryClient,
  me: Me,
  onProgress?: (done: number, total: number) => void,
): Promise<{ done: number; failed: number }> {
  let done = 0;
  let failed = 0;
  let total = 0;
  const fetchAll = async (list: Fetch[]) => {
    total += list.length;
    const results = await Promise.allSettled(
      list.map(async ([path, query]) => {
        const data = await apiFetch(path, query ? { query } : {});
        qc.setQueryData([path, query], data);
        done += 1;
        onProgress?.(done, total);
        return data;
      }),
    );
    failed += results.filter((r) => r.status === 'rejected').length;
    return results.map((r) => (r.status === 'fulfilled' ? r.value : null));
  };
  const items = <T>(v: unknown): T[] => ((v as { items?: T[] } | null)?.items ?? []) as T[];

  const shared: Fetch[] = [
    ['/dashboards/me', { period: 'today' }],
    ['/locations'],
    ['/expenses', { page: 1, pageSize: 25 }],
    ['/expenses/categories', { unitType: me.role === Role.FARM_MANAGER ? 'FARM' : 'SUPPLY' }],
  ];

  if (me.role === Role.FARM_MANAGER) {
    const [farms, cycles, equipment] = await fetchAll([
      ['/farms'],
      ['/crop-cycles', { active: 'true', page: 1, pageSize: 25 }],
      ['/equipment', { page: 1, pageSize: 25 }],
      ...shared,
      ['/farm-crops'],
      ['/farm-tasks', { status: 'OPEN', pageSize: 200 }],
      ['/farm-tasks', { status: 'DONE', pageSize: 20 }],
      ['/farm-tasks', { status: 'OPEN', page: 1, pageSize: 25 }],
      ['/farm-tasks', { status: 'OPEN', pageSize: 50 }],
      ['/crop-cycles', { active: 'true', pageSize: 8 }],
      ['/harvests', { page: 1, pageSize: 25 }],
      ['/farm-sales', { page: 1, pageSize: 25 }],
      ['/nursery-batches', { page: 1, pageSize: 25 }],
      ['/soil-records', { page: 1, pageSize: 25 }],
      ['/water-pumping', { page: 1, pageSize: 25 }],
      ['/water-pumping/summary'],
      ['/seed-lots'],
    ]);
    const monday = startOfBusinessWeek(businessDate());
    const farmIds = items<{ id: string }>(farms).map((f) => f.id);
    const cycleIds = items<{ id: string }>(cycles).map((c) => c.id);
    await fetchAll([
      ...farmIds.flatMap((id): Fetch[] => [
        [`/farms/${id}/plots`, { pageSize: 200 }],
        [`/farms/${id}/attendance`, { periodStart: monday }],
        ['/harvests', { farmId: id, pageSize: 50 }],
      ]),
      ...cycleIds.flatMap((id): Fetch[] => [
        [`/crop-cycles/${id}`],
        [`/crop-cycles/${id}/transplanting`],
        ['/harvests', { cropCycleId: id, pageSize: 50 }],
        ['/treatments', { cropCycleId: id, pageSize: 50 }],
      ]),
      ...items<{ id: string }>(equipment)
        .slice(0, 40)
        .map((e): Fetch => [`/equipment/${e.id}`]),
    ]);
  } else if (me.role === Role.SUPPLY_OFFICER) {
    const lists = await fetchAll([
      ['/supply-orders', { status: 'ORDERED', pageSize: 50 }],
      ['/supply-orders', { status: 'SOURCED', pageSize: 50 }],
      ['/supply-orders', { status: 'DISPATCHED', pageSize: 50 }],
      ['/supply-orders', { status: 'DELIVERED', pageSize: 50 }],
      ...shared,
      ['/supply-orders', { pageSize: 100 }],
      ['/supply-orders', { page: 1, pageSize: 25 }],
      ['/supply-sources', { pageSize: 200 }],
      ['/customers', { isSupplyBuyer: 'true', pageSize: 200 }],
      ['/delivery-trips', { page: 1, pageSize: 25 }],
    ]);
    const open = lists
      .slice(0, 3)
      .flatMap((l) => items<{ id: string }>(l))
      .map((o): Fetch => [`/supply-orders/${o.id}`]);
    await fetchAll(open.slice(0, 80));
  }
  return { done, failed };
}
