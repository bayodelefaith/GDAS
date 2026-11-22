import { Injectable } from '@nestjs/common';
import { Role } from '@gdas/shared';
import type { AuthUser } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';
import { type AppAbility, buildAbility } from './abilities';

@Injectable()
export class AbilityService {
  constructor(private readonly prisma: PrismaService) {}

  /** Active delegations lent to this user by an ADMIN (docs/03 §3). */
  async activeDelegations(userId: string, at: Date = new Date()) {
    const rows = await this.prisma.delegation.findMany({
      where: { toUserId: userId, revokedAt: null, startsAt: { lte: at }, endsAt: { gt: at } },
    });
    if (rows.length === 0) return [];
    const froms = await this.prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.fromUserId) }, status: 'ACTIVE' },
      select: { id: true, role: true },
    });
    const roleOf = new Map(froms.map((f) => [f.id, f.role as Role]));
    return rows
      .filter((r) => roleOf.has(r.fromUserId))
      .map((r) => ({
        fromUserId: r.fromUserId,
        fromRole: roleOf.get(r.fromUserId)!,
        poLimit: r.poLimit ? r.poLimit.toString() : null,
      }));
  }

  async forUser(user: AuthUser): Promise<AppAbility> {
    return buildAbility(user, await this.activeDelegations(user.id));
  }
}
