import { Inject, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  type BusinessDate,
  ErrorCode,
  addBusinessDays,
  businessDate,
  isLastDayOfMonth,
  monthOf,
  summaryWindow,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { FILE_STORAGE, type FileStorage } from '../files/file-storage';
import { Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { SummaryBuilderService, type SummaryContent } from './summary-builder.service';

const FORMAT: Record<string, string> = {
  money: '#,##0.00',
  qty: '#,##0.000',
  int: '#,##0',
  percent: '0.0',
};

/**
 * Sends the three scheduled summaries to the Admin (docs/modules/notifications-jobs.md §5): the Saturday weekly summary, the
 * end-of-day summary for each store when its day is closed, and the month-end pack. They go to the Admin only. Each is safe to
 * run twice: a date that an earlier weekly summary covered is never covered again, a closed store day is announced once, and a
 * month-end pack is sent once for its month.
 */
@Injectable()
export class SummaryDeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly builder: SummaryBuilderService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** Who gets the summaries: every active Admin, or the people named in the setting. */
  private async recipients(
    key: string,
  ): Promise<{ id: string | null; name: string; email: string }[]> {
    let setting: unknown = 'ALL_ADMINS';
    try {
      setting = await this.settings.get(key);
    } catch {
      /* not seeded: the default is every Admin */
    }
    const where: Prisma.UserWhereInput =
      Array.isArray(setting) && setting.length
        ? { email: { in: setting.map(String) }, status: 'ACTIVE' }
        : { role: 'ADMIN', status: 'ACTIVE' };
    const users = await this.prisma.user.findMany({
      where,
      select: { id: true, name: true, email: true },
    });
    return users.filter((u) => u.email).map((u) => ({ id: u.id, name: u.name, email: u.email! }));
  }

  private bodyLines(c: SummaryContent): string {
    return c.highlights
      .map(
        (h) =>
          `${h.label}: ${/^-?\d/.test(h.value) ? `₦${Number(h.value).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : h.value}`,
      )
      .join('\n');
  }

  // ------------------------------------------------------------------------------------------------ weekly

  /**
   * Builds and emails the weekly summary for the dates that are ready (docs/05 §15). With nothing new to cover it does nothing and
   * says so, unless `resend` is set, which sends the last summary again.
   */
  async runWeekly(opts: { today?: BusinessDate; user?: AuthUser | null; resend?: boolean } = {}) {
    const today = opts.today ?? businessDate();
    const prior = await this.prisma.weeklySummaryRun.findMany({
      select: { windowStart: true, includedBusinessDates: true },
    });
    const covered = prior.flatMap((r) => r.includedBusinessDates.map(dateToBd)).sort();
    // Start from the first date ever summarised: any date an earlier summary left out (a till was open) is still uncovered, so it
    // comes back as soon as its tills are closed, and nothing already covered is repeated.
    const earliest = prior.length ? prior.map((r) => dateToBd(r.windowStart)).sort()[0]! : null;
    const first = earliest ?? addBusinessDays(today, -6);
    const open = await this.prisma.shift.findMany({
      where: {
        status: { in: ['OPEN', 'PENDING_VARIANCE'] },
        businessDate: { gte: bdToDate(first), lte: bdToDate(today) },
      },
      select: { businessDate: true },
      distinct: ['businessDate'],
    });
    const w = summaryWindow({
      firstDate: first,
      today,
      previouslyIncluded: covered,
      openDates: open.map((s) => dateToBd(s.businessDate)),
    });

    if (w.included.length === 0) {
      if (!opts.resend) return { status: 'NOTHING_NEW' as const, deferred: w.deferred };
      const last = await this.prisma.weeklySummaryRun.findFirst({ orderBy: { createdAt: 'desc' } });
      if (!last?.content) return { status: 'NOTHING_NEW' as const, deferred: w.deferred };
      const sent = await this.emailWeekly(
        last.id,
        last.content as unknown as SummaryContent,
        opts.user ?? null,
      );
      return { status: 'RESENT' as const, runId: last.id, sent };
    }

    const content = await this.builder.weekly(w.from!, w.to!, w.included);
    const run = await this.prisma.weeklySummaryRun.create({
      data: {
        // The anchor for the next summary: the first date this system has ever considered, so a date left out now is found later.
        windowStart: bdToDate(first),
        windowEnd: bdToDate(w.to!),
        includedBusinessDates: w.included.map(bdToDate),
        content: content as unknown as Prisma.InputJsonValue,
      },
    });
    const sent = await this.emailWeekly(run.id, content, opts.user ?? null);
    await this.audit.record({
      action: 'WEEKLY_SUMMARY_SENT',
      entityType: 'WeeklySummaryRun',
      entityId: run.id,
      actorId: opts.user?.id ?? null,
      before: null,
      after: {
        from: w.from,
        to: w.to,
        dates: w.included.length,
        deferred: w.deferred,
        recipients: sent,
      },
    });
    return { status: 'SENT' as const, runId: run.id, sent, deferred: w.deferred };
  }

  private async emailWeekly(
    runId: string,
    content: SummaryContent,
    user: AuthUser | null,
  ): Promise<number> {
    const people = await this.recipients('reports.weeklySummaryRecipients');
    let sent = 0;
    for (const p of people) {
      const id = await this.notifications.queueEmail({
        templateKey: 'report.weekly_summary',
        to: p.email,
        toName: p.name,
        ...(p.id ? { userId: p.id } : {}),
        vars: { name: p.name, subtitle: content.subtitle, summary: this.bodyLines(content) },
        entityType: 'WeeklySummaryRun',
        entityId: runId,
        ...(user ? { triggeredById: user.id } : {}),
        documents: [{ kind: 'WEEKLY_SUMMARY', entityId: runId }],
      });
      if (id) sent += 1;
    }
    await this.prisma.weeklySummaryRun.update({
      where: { id: runId },
      data: { sentAt: new Date() },
    });
    return sent;
  }

  async listWeekly() {
    const rows = await this.prisma.weeklySummaryRun.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return rows.map((r) => ({
      id: r.id,
      from: r.includedBusinessDates.map(dateToBd).sort()[0] ?? dateToBd(r.windowStart),
      to: dateToBd(r.windowEnd),
      dates: r.includedBusinessDates.length,
      sentAt: r.sentAt,
      createdAt: r.createdAt,
    }));
  }

  // ------------------------------------------------------------------------------------------------ month-end pack

  /** An Excel workbook with one sheet for each section of the pack. */
  private async workbook(content: SummaryContent): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const names = new Set<string>();
    for (const s of content.sections) {
      let name = s.title.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31);
      for (let n = 2; names.has(name); n += 1) name = `${name.slice(0, 28)} ${n}`;
      names.add(name);
      const ws = wb.addWorksheet(name);
      ws.columns = s.columns.map((c) => ({
        header: c.label,
        key: c.key,
        width: Math.max(14, c.label.length + 4),
        style: { numFmt: FORMAT[c.type] ?? '@' },
      }));
      ws.getRow(1).font = { bold: true };
      const asCell = (v: unknown, type: string) =>
        v === null || v === undefined || v === ''
          ? null
          : ['money', 'qty', 'percent', 'int'].includes(type) && !Number.isNaN(Number(v))
            ? Number(v)
            : v;
      for (const r of s.rows)
        ws.addRow(Object.fromEntries(s.columns.map((c) => [c.key, asCell(r[c.key], c.type)])));
      if (s.totals)
        ws.addRow(
          Object.fromEntries(s.columns.map((c) => [c.key, asCell(s.totals![c.key], c.type)])),
        ).font = { bold: true };
      if (s.note) ws.addRow([s.note]);
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /** Builds the pack for a month (again, if it exists), keeps its Excel file, and emails the Admin when `send` is set. */
  async generatePack(month: string, opts: { user?: AuthUser | null; send?: boolean } = {}) {
    const content = await this.builder.monthEnd(month);
    const monthDate = bdToDate(`${month}-01`);
    const xlsx = await this.workbook(content);
    const key = `month-end-packs/${month}-${Date.now()}.xlsx`;
    await this.storage.put(
      key,
      xlsx,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const file = await this.prisma.fileObject.create({
      data: {
        key,
        bucket: this.env.S3_BUCKET,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        sizeBytes: xlsx.length,
        originalName: `GDAS month-end pack ${month}.xlsx`,
        uploadedById: opts.user?.id ?? null,
        entityType: 'MonthEndPack',
        purpose: 'month-end-pack',
      },
    });
    const pack = await this.prisma.monthEndPack.upsert({
      where: { month: monthDate },
      create: {
        month: monthDate,
        content: content as unknown as Prisma.InputJsonValue,
        xlsxFileId: file.id,
        generatedById: opts.user?.id ?? null,
      },
      update: {
        content: content as unknown as Prisma.InputJsonValue,
        xlsxFileId: file.id,
        generatedAt: new Date(),
        generatedById: opts.user?.id ?? null,
      },
    });
    let sent = 0;
    if (opts.send) {
      for (const p of await this.recipients('reports.weeklySummaryRecipients')) {
        const id = await this.notifications.queueEmail({
          templateKey: 'report.month_end_pack',
          to: p.email,
          toName: p.name,
          ...(p.id ? { userId: p.id } : {}),
          vars: { name: p.name, subtitle: content.subtitle, summary: this.bodyLines(content) },
          entityType: 'MonthEndPack',
          entityId: pack.id,
          ...(opts.user ? { triggeredById: opts.user.id } : {}),
          documents: [{ kind: 'MONTH_END_PACK', entityId: pack.id }],
          fileIds: [file.id],
        });
        if (id) sent += 1;
      }
      await this.prisma.monthEndPack.update({
        where: { id: pack.id },
        data: { sentAt: new Date() },
      });
    }
    await this.audit.record({
      action: 'MONTH_END_PACK_GENERATED',
      entityType: 'MonthEndPack',
      entityId: pack.id,
      actorId: opts.user?.id ?? null,
      before: null,
      after: { month, emailed: sent },
    });
    return { id: pack.id, month, emailed: sent };
  }

  /** The daily 20:00 check: on the last day of a month, makes and sends that month's pack once. */
  async runMonthEnd(today: BusinessDate = businessDate()) {
    if (!isLastDayOfMonth(today)) return { due: false as const };
    const month = monthOf(today);
    const existing = await this.prisma.monthEndPack.findUnique({
      where: { month: bdToDate(`${month}-01`) },
    });
    if (existing?.sentAt) return { due: true as const, month, alreadySent: true as const };
    return { due: true as const, ...(await this.generatePack(month, { send: true })) };
  }

  async getPack(month: string) {
    const pack = await this.prisma.monthEndPack.findUnique({
      where: { month: bdToDate(`${month}-01`) },
    });
    if (!pack) throw new AppError(ErrorCode.NOT_FOUND, 'There is no pack for that month yet.');
    return {
      id: pack.id,
      month,
      generatedAt: pack.generatedAt,
      sentAt: pack.sentAt,
      content: pack.content,
    };
  }

  async packList() {
    const rows = await this.prisma.monthEndPack.findMany({ orderBy: { month: 'desc' }, take: 24 });
    return rows.map((p) => ({
      id: p.id,
      month: dateToBd(p.month).slice(0, 7),
      generatedAt: p.generatedAt,
      sentAt: p.sentAt,
    }));
  }

  /** The Excel file, for download. Writes the audit row, because it holds finance and payroll data. */
  async packWorkbook(month: string, user: AuthUser) {
    const pack = await this.prisma.monthEndPack.findUnique({
      where: { month: bdToDate(`${month}-01`) },
    });
    if (!pack?.xlsxFileId)
      throw new AppError(ErrorCode.NOT_FOUND, 'There is no pack for that month yet.');
    const file = await this.prisma.fileObject.findUnique({ where: { id: pack.xlsxFileId } });
    if (!file) throw new AppError(ErrorCode.NOT_FOUND, 'The workbook is missing.');
    await this.audit.record({
      action: 'REPORT_EXPORTED',
      entityType: 'MonthEndPack',
      entityId: pack.id,
      actorId: user.id,
      before: null,
      after: { month },
    });
    return {
      buffer: await this.storage.get(file.key),
      filename: file.originalName ?? `month-end-pack-${month}.xlsx`,
    };
  }

  // ------------------------------------------------------------------------------------------------ end of day

  /**
   * Each store's day, announced to the Admin once it has been closed: sales, how they were paid, the cash count and anything
   * unusual. Runs often; a store day that already has its email is skipped.
   */
  async endOfDay() {
    const since = new Date(Date.now() - 2 * 86_400_000);
    const days = await this.prisma.storeDay.findMany({
      where: { closedAt: { gte: since } },
      include: { location: { select: { name: true } } },
    });
    if (days.length === 0) return { announced: 0 };
    const done = new Set(
      (
        await this.prisma.outboundMessage.findMany({
          where: {
            templateKey: 'report.end_of_day',
            entityType: 'StoreDay',
            entityId: { in: days.map((d) => d.id) },
          },
          select: { entityId: true },
        })
      ).map((m) => m.entityId),
    );
    const people = await this.recipients('reports.endOfDayRecipients');
    if (people.length === 0) return { announced: 0 };
    let announced = 0;
    for (const d of days) {
      if (done.has(d.id)) continue;
      const date = dateToBd(d.businessDate);
      const s = (d.summary ?? {}) as Record<string, unknown>;
      const lines = Object.entries(s)
        .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
        .map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').toLowerCase()}: ${v}`)
        .join('\n');
      for (const p of people) {
        await this.notifications.queueEmail({
          templateKey: 'report.end_of_day',
          to: p.email,
          toName: p.name,
          ...(p.id ? { userId: p.id } : {}),
          vars: {
            name: p.name,
            store: d.location.name,
            date,
            summary: lines || 'No figures were recorded.',
          },
          entityType: 'StoreDay',
          entityId: d.id,
        });
      }
      announced += 1;
    }
    return { announced };
  }
}
