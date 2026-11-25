import { Injectable } from '@nestjs/common';
import {
  type BusinessDate,
  addBusinessDays,
  businessDate,
  startOfBusinessDay,
  startOfBusinessWeek,
} from '@gdas/shared';
import { bdToDate } from '../common/business-date';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * The payroll reminders (docs/modules/payroll.md §7). Each runs on a schedule and can safely run twice: a reminder that was already
 * given for the same week or day is not given again.
 */
@Injectable()
export class PayrollJobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Thursday 12:00, ahead of a Friday weekly pay day: tells the Operations Manager (and the Admin) which weekly employees have
   * no confirmed attendance for this week. Once per person per week.
   */
  async attendanceReminder(today: BusinessDate = businessDate()) {
    const weekStart = startOfBusinessWeek(today);
    const weekEnd = addBusinessDays(weekStart, 6);
    const employees = await this.prisma.employee.findMany({
      where: {
        status: 'ACTIVE',
        payFrequency: 'WEEKLY',
        rateBasis: { in: ['DAILY', 'HOURLY'] },
        startDate: { lte: bdToDate(weekEnd) },
        OR: [{ endDate: null }, { endDate: { gte: bdToDate(weekStart) } }],
      },
      select: { id: true, fullName: true },
    });
    const confirmed = await this.prisma.attendanceEntry.findMany({
      where: {
        periodStart: bdToDate(weekStart),
        confirmedAt: { not: null },
        employeeId: { in: employees.map((e) => e.id) },
      },
      select: { employeeId: true },
    });
    const done = new Set(confirmed.map((c) => c.employeeId));
    const missing = employees.filter((e) => !done.has(e.id));
    if (missing.length === 0) return { missing: 0, notified: 0 };

    const people = await this.prisma.user.findMany({
      where: { role: { in: ['OPS_MANAGER', 'ADMIN'] }, status: 'ACTIVE' },
      select: { id: true },
    });
    let notified = 0;
    for (const p of people) {
      const already = await this.prisma.inAppNotification.count({
        where: { userId: p.id, type: 'payroll.attendance-missing', entityId: weekStart },
      });
      if (already > 0) continue;
      await this.notifications.inApp({
        userId: p.id,
        type: 'payroll.attendance-missing',
        title: 'Weekly attendance is missing',
        body: `${missing.length} weekly ${missing.length === 1 ? 'employee has' : 'employees have'} no confirmed attendance for the week starting ${weekStart}.`,
        link: `/payroll/attendance?periodStart=${weekStart}`,
        entityType: 'WeekStart',
        entityId: weekStart,
        severity: 'WARNING',
      });
      notified += 1;
    }
    return { missing: missing.length, notified };
  }

  /** Daily: tells the Admin about approved runs that nobody has started paying by their pay date. Once per run per day. */
  async unpaidApprovedScan(today: BusinessDate = businessDate()) {
    const runs = await this.prisma.payrollRun.findMany({
      where: { status: 'APPROVED', payDate: { lte: bdToDate(today) } },
      select: { id: true, number: true },
    });
    const admins = await this.prisma.user.findMany({
      where: { role: 'ADMIN', status: 'ACTIVE' },
      select: { id: true },
    });
    // Midnight in Lagos, not in UTC: between midnight and 1 am Lagos time the two are on different days.
    const startOfToday = startOfBusinessDay(today);
    let notified = 0;
    for (const run of runs) {
      for (const a of admins) {
        const already = await this.prisma.inAppNotification.count({
          where: {
            userId: a.id,
            type: 'payroll.unpaid',
            entityId: run.id,
            createdAt: { gte: startOfToday },
          },
        });
        if (already > 0) continue;
        await this.notifications.inApp({
          userId: a.id,
          type: 'payroll.unpaid',
          title: 'An approved payroll run has not been paid',
          body: `${run.number} was approved and its pay date has come. No payment has been recorded.`,
          link: `/payroll/runs/${run.id}`,
          entityType: 'PayrollRun',
          entityId: run.id,
          severity: 'WARNING',
        });
        notified += 1;
      }
    }
    return { runs: runs.length, notified };
  }
}
