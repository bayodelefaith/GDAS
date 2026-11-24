import { Injectable, Logger } from '@nestjs/common';
import { ErrorCode, businessDate } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;

const INCLUDE = {
  prescription: {
    select: {
      id: true,
      number: true,
      issuedAt: true,
      lines: {
        select: { productId: true, doseSnapshot: true },
        orderBy: { sortOrder: 'asc' as const },
      },
      consultation: {
        select: {
          id: true,
          number: true,
          locationId: true,
          customer: { select: { id: true, name: true, phone: true } },
          location: { select: { name: true } },
          confirmedProblem: { select: { name: true } },
          crop: { select: { name: true } },
          species: { select: { name: true } },
        },
      },
    },
  },
} satisfies Prisma.FollowUpInclude;
type Full = Prisma.FollowUpGetPayload<{ include: typeof INCLUDE }>;

const daysBetween = (from: string, to: string): number =>
  Math.round((bdToDate(to).getTime() - bdToDate(from).getTime()) / 86_400_000);
const addDays = (bd: string, n: number): string => {
  const d = bdToDate(bd);
  d.setUTCDate(d.getUTCDate() + n);
  return dateToBd(d);
};

/**
 * Follow-ups (docs/modules/advisory.md §5). Issuing a prescription creates one, due on the date it asked for. On or after that
 * date an advisor asks the customer how it went and records the outcome (resolved, improved, no change, worse), or skips it
 * with a reason. The outcomes feed the figures shown beside each protocol and the advisory reports.
 */
@Injectable()
export class FollowUpsService {
  private readonly logger = new Logger(FollowUpsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ------------------------------------------------------------------------------------------------ views

  private async view(f: Full, today = businessDate()) {
    const rx = f.prescription;
    const c = rx.consultation;
    const due = dateToBd(f.dueDate);
    const open = f.status === 'DUE';
    const recorder = f.recordedById
      ? await this.prisma.user.findUnique({ where: { id: f.recordedById }, select: { name: true } })
      : null;
    const names = await this.prisma.product.findMany({
      where: { id: { in: rx.lines.map((l) => l.productId) } },
      select: { id: true, name: true },
    });
    return {
      id: f.id,
      status: f.status,
      outcome: f.outcome,
      dueDate: due,
      overdue: open && due < today,
      daysOverdue: open && due < today ? daysBetween(due, today) : 0,
      notes: f.notes,
      recordedById: f.recordedById,
      recordedByName: recorder?.name ?? null,
      recordedAt: f.recordedAt,
      prescriptionId: rx.id,
      prescriptionNumber: rx.number,
      issuedOn: rx.issuedAt ? dateToBd(rx.issuedAt) : null,
      consultationId: c.id,
      consultationNumber: c.number,
      locationId: c.locationId,
      locationName: c.location.name,
      customerId: c.customer?.id ?? null,
      customerName: c.customer?.name ?? null,
      customerPhone: c.customer?.phone ?? null,
      problemName: c.confirmedProblem?.name ?? null,
      hostName: c.crop?.name ?? c.species?.name ?? null,
      products: rx.lines.map((l) => names.find((n) => n.id === l.productId)?.name ?? ''),
      version: f.version,
    };
  }

  private async load(id: string, user: AuthUser, db: Db = this.prisma): Promise<Full> {
    const f = await db.followUp.findUnique({ where: { id }, include: INCLUDE });
    const scope = locationScope(user);
    if (!f || (scope && !scope.includes(f.prescription.consultation.locationId)))
      throw new AppError(ErrorCode.NOT_FOUND, 'Follow-up not found.');
    return f;
  }

  async get(id: string, user: AuthUser) {
    return this.view(await this.load(id, user));
  }

  /**
   * Follow-ups at the caller's places. With `due` it lists only those still due: `today` means due today or late, `week`
   * due in the next seven days or late, `overdue` late. A customer's open ones come first when they return (filter by customer).
   */
  async list(
    q: {
      due?: 'today' | 'week' | 'overdue' | undefined;
      status?: 'DUE' | 'DONE' | 'SKIPPED' | undefined;
      locationId?: string | undefined;
      customerId?: string | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const today = businessDate();
    const scope = locationScope(user);
    const dueWhere: Prisma.FollowUpWhereInput =
      q.due === 'overdue'
        ? { dueDate: { lt: bdToDate(today) } }
        : q.due === 'week'
          ? { dueDate: { lte: bdToDate(addDays(today, 6)) } }
          : q.due === 'today'
            ? { dueDate: { lte: bdToDate(today) } }
            : {};
    const where: Prisma.FollowUpWhereInput = {
      ...(q.due ? { status: 'DUE' } : q.status ? { status: q.status } : {}),
      ...dueWhere,
      prescription: {
        consultation: {
          ...(scope ? { locationId: { in: scope } } : {}),
          ...(q.locationId ? { locationId: q.locationId } : {}),
          ...(q.customerId ? { customerId: q.customerId } : {}),
        },
      },
    };
    if (scope && q.locationId && !scope.includes(q.locationId))
      where.prescription = { consultation: { locationId: { in: [] } } };
    const [total, rows] = await Promise.all([
      this.prisma.followUp.count({ where }),
      this.prisma.followUp.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ status: 'asc' }, { dueDate: 'asc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: await Promise.all(rows.map((r) => this.view(r, today))),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  // ------------------------------------------------------------------------------------------------ writing

  /** Made inside the transaction that issues the prescription. */
  async createFor(tx: Prisma.TransactionClient, prescriptionId: string, dueDate: string) {
    await tx.followUp.create({ data: { prescriptionId, dueDate: bdToDate(dueDate) } });
  }

  /** Records what the customer said. A follow-up is recorded once; it cannot be recorded before it is due. */
  async record(
    id: string,
    input: { outcome: 'RESOLVED' | 'IMPROVED' | 'NO_CHANGE' | 'WORSE'; notes?: string | undefined },
    user: AuthUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.load(id, user, tx);
      if (before.status !== 'DUE')
        throw new AppError(ErrorCode.INVALID_STATE, 'This follow-up has already been dealt with.');
      const moved = await tx.followUp.updateMany({
        where: { id, status: 'DUE', version: before.version },
        data: {
          status: 'DONE',
          outcome: input.outcome,
          notes: input.notes ?? null,
          recordedById: user.id,
          recordedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (moved.count === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'Someone else just recorded this follow-up.');
      const after = await this.view(await this.load(id, user, tx));
      await this.audit.record(
        {
          action: 'FOLLOW_UP_RECORDED',
          entityType: 'FollowUp',
          entityId: id,
          before: { status: 'DUE', outcome: 'NOT_RECORDED' },
          after: { status: 'DONE', outcome: input.outcome, prescription: after.prescriptionNumber },
          reason: input.notes ?? null,
        },
        tx,
      );
      return after;
    });
  }

  async skip(id: string, reason: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.load(id, user, tx);
      if (before.status !== 'DUE')
        throw new AppError(ErrorCode.INVALID_STATE, 'This follow-up has already been dealt with.');
      await this.close(tx, id, before.version, reason, user.id);
      const after = await this.view(await this.load(id, user, tx));
      await this.audit.record(
        {
          action: 'FOLLOW_UP_SKIPPED',
          entityType: 'FollowUp',
          entityId: id,
          before: { status: 'DUE' },
          after: { status: 'SKIPPED' },
          reason,
        },
        tx,
      );
      return after;
    });
  }

  private async close(
    tx: Prisma.TransactionClient,
    id: string,
    version: number,
    reason: string,
    by: string,
  ) {
    const moved = await tx.followUp.updateMany({
      where: { id, status: 'DUE', version },
      data: {
        status: 'SKIPPED',
        notes: reason,
        recordedById: by,
        recordedAt: new Date(),
        version: { increment: 1 },
      },
    });
    if (moved.count === 0)
      throw new AppError(ErrorCode.INVALID_STATE, 'Someone else just changed this follow-up.');
  }

  /** A cancelled prescription has nothing to follow up. Called inside the transaction that cancels it. */
  async skipForCancelled(tx: Prisma.TransactionClient, prescriptionId: string, by: string) {
    const f = await tx.followUp.findUnique({ where: { prescriptionId } });
    if (!f || f.status !== 'DUE') return;
    await this.close(tx, f.id, f.version, 'The prescription was cancelled.', by);
    await this.audit.record(
      {
        action: 'FOLLOW_UP_SKIPPED',
        entityType: 'FollowUp',
        entityId: f.id,
        before: { status: 'DUE' },
        after: { status: 'SKIPPED' },
        reason: 'The prescription was cancelled.',
      },
      tx,
    );
  }

  // ------------------------------------------------------------------------------------------------ the daily scan

  /**
   * Tells the advisors at each store how many follow-ups are due or late (docs/modules/notifications-jobs §3 and §4). One bell
   * message per person per store per day: a second run on the same day, or on two workers, tells nobody twice.
   */
  async dueScan(today: string = businessDate()) {
    const grouped = await this.prisma.$queryRaw<
      { locationId: string; name: string; due: bigint; late: bigint }[]
    >(Prisma.sql`
      SELECT c."locationId", l."name",
        COUNT(*) AS due,
        COUNT(*) FILTER (WHERE f."dueDate" < ${today}::date) AS late
      FROM "follow_ups" f
        JOIN "prescriptions" p ON p."id" = f."prescriptionId"
        JOIN "consultations" c ON c."id" = p."consultationId"
        JOIN "locations" l ON l."id" = c."locationId"
      WHERE f."status" = 'DUE' AND f."dueDate" <= ${today}::date
      GROUP BY c."locationId", l."name" ORDER BY l."name"`);
    let stores = 0;
    let told = 0;
    for (const g of grouped) {
      const key = `follow_ups_due:${g.locationId}:${today}`;
      const claimed = await this.prisma.alertDispatch.createMany({
        data: [{ key }],
        skipDuplicates: true,
      });
      if (claimed.count === 0) continue;
      const due = Number(g.due);
      const late = Number(g.late);
      try {
        const advisors = await this.prisma.user.findMany({
          where: {
            status: 'ACTIVE',
            isAdvisor: true,
            locations: { some: { locationId: g.locationId } },
          },
          select: { id: true },
        });
        for (const a of advisors) {
          await this.notifications.notify(a.id, 'advisory.follow_ups_due', {
            title: `${due} customer follow-up${due === 1 ? '' : 's'} to do`,
            body: `${g.name}: ${due} follow-up${due === 1 ? ' is' : 's are'} due${late > 0 ? `, ${late} already late` : ''}. Call the customer and record how it went.`,
            link: '/advisory/follow-ups',
            entityType: 'Location',
            entityId: g.locationId,
            severity: late > 0 ? 'WARNING' : 'INFO',
          });
          told++;
        }
        stores++;
      } catch (e) {
        await this.prisma.alertDispatch.deleteMany({ where: { key } });
        this.logger.error(`Could not announce follow-ups for ${g.name}: ${(e as Error).message}`);
      }
    }
    return { stores, told, due: grouped.reduce((n, g) => n + Number(g.due), 0) };
  }
}
