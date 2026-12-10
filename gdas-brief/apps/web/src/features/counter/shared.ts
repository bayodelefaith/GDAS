import { useSearchParams } from 'react-router';
import { useAuth } from '@/lib/auth';
import { useLocations } from '../inventory/shared';

export interface CounterData {
  today: string;
  location: { id: string; name: string };
  shift: {
    id: string;
    status: string;
    openedAt: string;
    openedOn: string;
    expectedCashNow: string;
    /** The cash the till started with (templates/store-home.html "float"). */
    openingFloat?: string;
    /** A till left open from an earlier business day: the "Close the day" tile turns red. */
    fromEarlierDay: boolean;
  } | null;
  mySales: { sales: number; takings: string };
}

/**
 * Which store the counter is for. A cashier has one and never chooses; a manager or someone with several stores picks one, and
 * the choice lives in the address (`?store=`) so the header and the page agree.
 */
export function useCounterStore() {
  const { me } = useAuth();
  const { locations } = useLocations();
  const [params, setParams] = useSearchParams();
  const mine = (
    me?.locationIds?.length ? locations.filter((l) => me.locationIds.includes(l.id)) : locations
  ).filter((l) => l.type === 'STORE');
  const chosen = params.get('store') ?? '';
  const locationId = mine.some((l) => l.id === chosen) ? chosen : (mine[0]?.id ?? '');
  return {
    locationId,
    stores: mine,
    allLocations: locations,
    choose: (id: string) => setParams(id ? { store: id } : {}, { replace: true }),
  };
}
