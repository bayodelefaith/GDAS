import { type RawRuleOf, createMongoAbility, type MongoAbility } from '@casl/ability';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, createContext, useCallback, useContext, useMemo } from 'react';
import type { Role } from '@gdas/shared';
import { ApiError, apiFetch } from '@/lib/api-client';

// Subjects are strings plus record instances; rules arrive from the server already built (docs/06 /auth/me).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WebAbility = MongoAbility<[string, any]>;

export interface Me {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: Role;
  isAdvisor: boolean;
  discountLimitPct: string | null;
  locationIds: string[];
  unitIds: string[];
  totpEnabled: boolean;
  hasPin: boolean;
  locked: boolean;
  pending: ('TWO_FACTOR_VERIFY' | 'TWO_FACTOR_ENROL' | 'PASSWORD_CHANGE')[];
  requiresTwoFactor: boolean;
  /** False while two-step verification is switched off for everyone (D38). */
  twoFactorOn?: boolean;
  abilityRules: RawRuleOf<WebAbility>[];
}

export const ME_KEY = ['me'] as const;

interface AuthState {
  me: Me | null;
  /** `true` until the first /auth/me answer arrives. */
  loading: boolean;
  /** The server could not be reached to ask who is signed in (no signal, or GDAS is down). */
  unreachable: boolean;
  ability: WebAbility;
  can: (action: string, subject: string) => boolean;
  refresh: () => Promise<void>;
  /** Clears cached data for the previous user. Call after sign-in, sign-out and PIN switches. */
  reset: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);
const EMPTY = createMongoAbility([]) as WebAbility;

/** The signed-in user, from the server. A 401 simply means "nobody is signed in". */
export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await apiFetch<Me>('/auth/me');
      } catch (e) {
        // TWO_FACTOR_REQUIRED is also a 401: the login page resumes that step itself.
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
    retry: false,
    // Ask even without signal, so "no signal" is known at once (field mode opens with a PIN then, D37) rather than
    // waiting forever; and do not re-ask the moment the signal returns, which would throw a field worker out mid-entry.
    networkMode: 'always',
    refetchOnReconnect: false,
  });
  const unreachable = query.error instanceof ApiError && query.error.isNetwork && !query.data;
  const me = query.data ?? null;
  const ability = useMemo(
    () => (me ? (createMongoAbility(me.abilityRules) as WebAbility) : EMPTY),
    [me],
  );
  const can = useCallback(
    (action: string, subject: string) => ability.can(action, subject),
    [ability],
  );
  const refresh = useCallback(
    async () => void (await qc.invalidateQueries({ queryKey: ME_KEY })),
    [qc],
  );
  const reset = useCallback(async () => {
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
    await qc.invalidateQueries({ queryKey: ME_KEY });
  }, [qc]);

  const value = useMemo<AuthState>(
    () => ({ me, loading: query.isPending, unreachable, ability, can, refresh, reset }),
    [me, query.isPending, unreachable, ability, can, refresh, reset],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
