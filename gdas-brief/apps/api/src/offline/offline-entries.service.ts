import { Injectable } from '@nestjs/common';
import { ErrorCode, Role } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

const APPROVERS: readonly Role[] = [Role.ADMIN, Role.OPS_MANAGER];

/** Entries sent from phones that the server refused (D37): who sent what, why it was refused, and what became of it. */
@Injectable()
export class OfflineEntriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  /** The Admin and Operations Manager see everyone's; anyone else sees their own. */
  async listRefused(user: AuthUser) {
    const all = APPROVERS.includes(user.role);
    const items = await this.prisma.offlineEntry.findMany({
      where: {
        status: 'FAILED',
        errorMessage: { not: null },
        ...(all ? {} : { userId: user.id }),
      },
      orderBy: { receivedAt: 'desc' },
      take: 200,
      select: {
        id: true,
        userId: true,
        userName: true,
        method: true,
        path: true,
        label: true,
        recordedAt: true,
        receivedAt: true,
        attempts: true,
        errorMessage: true,
      },
    });
    return { items };
  }

  /** Put aside for good: by the person who recorded it, or by the Admin or Operations Manager once it is dealt with. */
  async discard(id: string, user: AuthUser) {
    const e = await this.prisma.offlineEntry.findUnique({ where: { id } });
    // An entry the server never received (refused before it was stored) has nothing to discard here.
    if (!e) return { ok: true };
    if (e.userId !== user.id && !APPROVERS.includes(user.role))
      throw new AppError(ErrorCode.FORBIDDEN, 'Only the person who recorded this can discard it.');
    if (e.status === 'DONE')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This entry was saved, so it cannot be discarded.',
      );
    if (e.status === 'DISCARDED') return { ok: true };
    await this.prisma.offlineEntry.update({
      where: { id },
      data: { status: 'DISCARDED', discardedAt: new Date() },
    });
    await this.audit.record({
      action: 'offline_entry.discard',
      entityType: 'OfflineEntry',
      entityId: id,
      before: { status: e.status, label: e.label, path: e.path, error: e.errorMessage },
      after: { status: 'DISCARDED' },
    });
    return { ok: true };
  }

  async tellApprovers(userName: string, label: string | null, reason: string): Promise<void> {
    const people = await this.prisma.user.findMany({
      where: { role: { in: [...APPROVERS] }, status: 'ACTIVE' },
      select: { id: true },
    });
    for (const p of people)
      await this.notifications.notify(p.id, 'alert.field_entry_failed', {
        title: `${userName}'s entry from the field was not saved`,
        body: `${label ?? 'An entry recorded without signal'}: ${reason}`,
        link: '/field-entries',
        entityType: 'OfflineEntry',
        severity: 'WARNING',
      });
  }
}
