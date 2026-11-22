import type { Role } from '@gdas/shared';
import type { AuthUser } from '../common/request-context';
import type { PrismaService } from '../prisma/prisma.service';

/** Loads an ACTIVE user with scope. Returns null for unknown, invited, locked or deactivated users. */
export async function loadAuthUser(
  prisma: PrismaService,
  userId: string,
  sessionId: string,
): Promise<AuthUser | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      locations: { include: { location: { select: { id: true, unitId: true, isActive: true } } } },
      units: { select: { unitId: true } },
    },
  });
  if (!u || u.status !== 'ACTIVE') return null;
  const active = u.locations.filter((l) => l.location.isActive);
  return {
    id: u.id,
    name: u.name,
    role: u.role as Role,
    isAdvisor: u.isAdvisor,
    discountLimitPct: u.discountLimitPct ? u.discountLimitPct.toString() : null,
    locationIds: active.map((l) => l.locationId),
    unitIds: [
      ...new Set([...active.map((l) => l.location.unitId), ...u.units.map((x) => x.unitId)]),
    ],
    sessionId,
  };
}
