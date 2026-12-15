import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  Role,
  type CreateUserInput,
  type UpdateUserInput,
  createDelegationSchema,
} from '@gdas/shared';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { SessionService } from '../auth/session.service';
import { AppError } from '../common/app-error';
import { Prisma, type User } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { dateToBd } from '../common/business-date';

/** Which location type each scoped role may be assigned to (docs/03 §1). */
const LOCATION_TYPES_FOR_ROLE: Partial<Record<Role, string[]>> = {
  STORE_ATTENDANT: ['STORE'],
  FARM_MANAGER: ['FARM'],
  SUPPLY_OFFICER: ['SUPPLY_HOLDING'],
  SALES_MANAGER: ['STORE'], // D42: Cathedral and Oda
};
const SCOPED_ROLES: Role[] = [
  Role.STORE_ATTENDANT,
  Role.FARM_MANAGER,
  Role.SUPPLY_OFFICER,
  Role.SALES_MANAGER,
];

export const userDto = (u: User & { locations?: { locationId: string }[] }) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  role: u.role,
  status: u.status,
  isAdvisor: u.isAdvisor,
  discountLimitPct: u.discountLimitPct,
  totpEnabled: u.totpEnabled,
  hasPin: Boolean(u.pinHash),
  mustChangePassword: u.mustChangePassword,
  lastLoginAt: u.lastLoginAt,
  lockedUntil: u.lockedUntil,
  locationIds: u.locations?.map((l) => l.locationId) ?? [],
  version: u.version,
  createdAt: u.createdAt,
});

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(q: { page: number; pageSize: number; q?: string; role?: Role; status?: string }) {
    const where: Prisma.UserWhereInput = {
      ...(q.role ? { role: q.role } : {}),
      ...(q.status ? { status: q.status as User['status'] } : {}),
      ...(q.q
        ? {
            OR: [
              { name: { contains: q.q, mode: 'insensitive' } },
              { email: { contains: q.q, mode: 'insensitive' } },
              { phone: { contains: q.q } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { locations: true },
      }),
    ]);
    return { items: rows.map(userDto), page: q.page, pageSize: q.pageSize, total };
  }

  async get(id: string) {
    const u = await this.prisma.user.findUnique({ where: { id }, include: { locations: true } });
    if (!u) throw new AppError(ErrorCode.NOT_FOUND, 'User not found.');
    return userDto(u);
  }

  private async validateLocations(
    role: Role,
    locationIds: string[],
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const allowed = LOCATION_TYPES_FOR_ROLE[role];
    if (!allowed) return; // ADMIN and OPS see everything; scope rows are ignored
    if (locationIds.length === 0)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Choose at least one location for this role.',
      );
    const found = await db.location.findMany({
      where: { id: { in: locationIds }, isActive: true },
    });
    if (found.length !== new Set(locationIds).size)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'One of the locations does not exist or is inactive.',
      );
    const bad = found.find((l) => !allowed.includes(l.type));
    if (bad)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `${bad.name} is not a valid location for this role.`,
      );
  }

  async create(input: CreateUserInput, actorId: string) {
    await this.validateLocations(input.role, input.locationIds);
    const user = await this.prisma
      .$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            name: input.name,
            email: input.email ?? null,
            phone: input.phone ?? null,
            role: input.role,
            status: 'INVITED',
            isAdvisor:
              input.isAdvisor ??
              (input.role !== Role.SUPPLY_OFFICER && input.role !== Role.FARM_MANAGER),
            discountLimitPct: input.discountLimitPct ?? null,
            createdById: actorId,
            locations: SCOPED_ROLES.includes(input.role)
              ? { create: input.locationIds.map((locationId) => ({ locationId })) }
              : undefined,
          },
          include: { locations: true },
        });
        await this.audit.record(
          {
            action: 'USER_CREATED',
            entityType: 'User',
            entityId: created.id,
            after: userDto(created),
          },
          tx,
        );
        return created;
      })
      .catch(this.mapUnique);
    const inviteLink = await this.sendInvite(user);
    return { ...userDto(user), inviteLink };
  }

  /** Issues a password-setup link. Returned to the Admin too, because staff without email get it in person. */
  async sendInvite(user: User): Promise<string> {
    const token = await this.auth.issueResetToken(user.id);
    const link = this.auth.resetLink(token);
    if (user.email) {
      await this.notifications.queueEmail({
        templateKey: 'auth.invite',
        to: user.email,
        toName: user.name,
        userId: user.id,
        vars: { name: user.name, link },
      });
    }
    return link;
  }

  async resendInvite(id: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id } }).catch(() => {
      throw new AppError(ErrorCode.NOT_FOUND, 'User not found.');
    });
    if (u.status !== 'INVITED')
      throw new AppError(ErrorCode.INVALID_STATE, 'This user has already set a password.');
    await this.audit.record({ action: 'USER_INVITE_RESENT', entityType: 'User', entityId: id });
    return { inviteLink: await this.sendInvite(u) };
  }

  private mapUnique = (e: unknown): never => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      throw new AppError(
        ErrorCode.DUPLICATE,
        'Another user already has that email or phone number.',
      );
    }
    throw e;
  };

  /** Locks the active-admin rows so two simultaneous demotions cannot both pass the last-admin check. */
  private async assertNotLastAdmin(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    const admins = await tx.$queryRaw<
      { id: string }[]
    >`SELECT "id" FROM "users" WHERE "role" = 'ADMIN' AND "status" = 'ACTIVE' FOR UPDATE`;
    if (admins.length <= 1 && admins.some((a) => a.id === userId)) {
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This is the last active Admin. Add another Admin first.',
      );
    }
  }

  async update(id: string, input: UpdateUserInput) {
    const { version, reason, ...patch } = input;
    return this.prisma
      .$transaction(async (tx) => {
        const before = await tx.user.findUnique({ where: { id }, include: { locations: true } });
        if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'User not found.');
        const nextRole = patch.role ?? (before.role as Role);

        if (patch.role && patch.role !== before.role) {
          if (before.role === 'ADMIN' && before.status === 'ACTIVE')
            await this.assertNotLastAdmin(tx, id);
          await this.validateLocations(
            nextRole,
            before.locations.map((l) => l.locationId),
            tx,
          );
        }

        const data: Prisma.UserUpdateManyMutationInput = {
          ...patch,
          version: { increment: 1 },
        };
        const res = await tx.user.updateMany({ where: { id, version }, data });
        if (res.count === 0)
          throw new AppError(
            ErrorCode.VERSION_CONFLICT,
            'Someone else changed this user. Reload and try again.',
          );

        const after = await tx.user.findUniqueOrThrow({
          where: { id },
          include: { locations: true },
        });
        const roleChanged = patch.role && patch.role !== before.role;
        if (roleChanged) await this.sessions.destroyAllForUser(id); // permissions changed: sign them in again
        await this.audit.record(
          {
            action: roleChanged ? 'USER_ROLE_CHANGED' : 'USER_UPDATED',
            entityType: 'User',
            entityId: id,
            before: userDto(before),
            after: userDto(after),
            reason,
          },
          tx,
        );
        return userDto(after);
      })
      .catch(this.mapUnique);
  }

  async setLocations(id: string, locationIds: string[]) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.user.findUnique({ where: { id }, include: { locations: true } });
      if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'User not found.');
      if (!SCOPED_ROLES.includes(before.role as Role)) {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Admins and Operations Managers see every location; there is nothing to assign.',
        );
      }
      await this.validateLocations(before.role as Role, locationIds, tx);
      await tx.userLocation.deleteMany({ where: { userId: id } });
      await tx.userLocation.createMany({
        data: [...new Set(locationIds)].map((locationId) => ({ userId: id, locationId })),
      });
      const after = await tx.user.update({
        where: { id },
        data: { version: { increment: 1 } },
        include: { locations: true },
      });
      await this.sessions.destroyAllForUser(id);
      await this.audit.record(
        {
          action: 'USER_LOCATIONS_CHANGED',
          entityType: 'User',
          entityId: id,
          before: { locationIds: before.locations.map((l) => l.locationId) },
          after: { locationIds },
        },
        tx,
      );
      return userDto(after);
    });
  }

  async deactivate(id: string, actorId: string, reason: string) {
    if (id === actorId)
      throw new AppError(ErrorCode.INVALID_STATE, 'You cannot deactivate your own account.');
    const out = await this.prisma.$transaction(async (tx) => {
      const before = await tx.user.findUnique({ where: { id } });
      if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'User not found.');
      if (before.status === 'DEACTIVATED')
        throw new AppError(ErrorCode.INVALID_STATE, 'This user is already deactivated.');
      if (before.role === 'ADMIN' && before.status === 'ACTIVE')
        await this.assertNotLastAdmin(tx, id);
      const after = await tx.user.update({
        where: { id },
        data: { status: 'DEACTIVATED', version: { increment: 1 } },
        include: { locations: true },
      });
      await tx.delegation.updateMany({
        where: { OR: [{ fromUserId: id }, { toUserId: id }], revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'USER_DEACTIVATED',
          entityType: 'User',
          entityId: id,
          before: { status: before.status },
          after: { status: 'DEACTIVATED' },
          reason,
        },
        tx,
      );
      return userDto(after);
    });
    await this.sessions.destroyAllForUser(id); // immediate (docs/03 §5)
    return out;
  }

  async reactivate(id: string, reason: string) {
    const before = await this.prisma.user.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'User not found.');
    if (before.status !== 'DEACTIVATED')
      throw new AppError(ErrorCode.INVALID_STATE, 'Only deactivated users can be reactivated.');
    const status = before.passwordHash ? 'ACTIVE' : 'INVITED';
    const after = await this.prisma.user.update({
      where: { id },
      data: { status, failedLoginCount: 0, lockedUntil: null, version: { increment: 1 } },
      include: { locations: true },
    });
    await this.audit.record({
      action: 'USER_REACTIVATED',
      entityType: 'User',
      entityId: id,
      before: { status: before.status },
      after: { status },
      reason,
    });
    return userDto(after);
  }

  async forcePasswordReset(id: string, reason: string) {
    const u = await this.prisma.user.findUnique({ where: { id } });
    if (!u) throw new AppError(ErrorCode.NOT_FOUND, 'User not found.');
    await this.prisma.user.update({ where: { id }, data: { mustChangePassword: true } });
    await this.sessions.destroyAllForUser(id);
    const token = await this.auth.issueResetToken(id);
    const link = this.auth.resetLink(token);
    if (u.email) {
      await this.notifications.queueEmail({
        templateKey: 'auth.password_reset',
        to: u.email,
        toName: u.name,
        userId: id,
        vars: { name: u.name, link, expiresInMinutes: 30 },
      });
    }
    await this.audit.record({
      action: 'USER_FORCE_PASSWORD_RESET',
      entityType: 'User',
      entityId: id,
      reason,
    });
    return { resetLink: link };
  }

  async resetTwoFactor(id: string, reason: string) {
    const u = await this.prisma.user.findUnique({ where: { id } });
    if (!u) throw new AppError(ErrorCode.NOT_FOUND, 'User not found.');
    await this.prisma.user.update({
      where: { id },
      data: { totpSecretEnc: null, totpEnabled: false, recoveryCodeHashes: [] },
    });
    await this.sessions.destroyAllForUser(id);
    await this.audit.record({
      action: 'TWO_FACTOR_RESET',
      entityType: 'User',
      entityId: id,
      reason,
    });
    return { ok: true };
  }

  // ------------------------------------------------------------------ delegations (docs/03 §3)

  async createDelegation(input: z.infer<typeof createDelegationSchema>, fromUserId: string) {
    if (input.toUserId === fromUserId)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'You cannot delegate to yourself.');
    const to = await this.prisma.user.findUnique({ where: { id: input.toUserId } });
    if (!to || to.status !== 'ACTIVE')
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose an active user to delegate to.');
    if (input.endsAt <= new Date())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'The delegation must end in the future.');
    const row = await this.prisma.delegation.create({
      data: {
        fromUserId,
        toUserId: input.toUserId,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        poLimit: input.poLimit ?? null,
        reason: input.reason,
      },
    });
    await this.audit.record({
      action: 'DELEGATION_CREATED',
      entityType: 'Delegation',
      entityId: row.id,
      after: row,
      reason: input.reason,
    });
    await this.notifications.inApp({
      userId: input.toUserId,
      type: 'delegation.received',
      title: 'Approvals delegated to you',
      body: `You can approve on behalf of an Admin until ${dateToBd(input.endsAt)}.`,
    });
    return row;
  }

  async listDelegations() {
    const rows = await this.prisma.delegation.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const now = new Date();
    return {
      items: rows.map((d) => ({
        ...d,
        active: !d.revokedAt && d.startsAt <= now && d.endsAt > now,
      })),
    };
  }

  async revokeDelegation(id: string) {
    const d = await this.prisma.delegation.findUnique({ where: { id } });
    if (!d) throw new AppError(ErrorCode.NOT_FOUND, 'Delegation not found.');
    if (d.revokedAt) throw new AppError(ErrorCode.INVALID_STATE, 'Already revoked.');
    const row = await this.prisma.delegation.update({
      where: { id },
      data: { revokedAt: new Date() },
    });
    await this.audit.record({
      action: 'DELEGATION_REVOKED',
      entityType: 'Delegation',
      entityId: id,
      before: d,
      after: row,
    });
    return row;
  }
}
