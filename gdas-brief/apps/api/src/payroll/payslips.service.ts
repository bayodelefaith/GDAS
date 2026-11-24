import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, formatBusinessDate } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { FILE_STORAGE, type FileStorage } from '../files/file-storage';
import { NotificationsService } from '../notifications/notifications.service';
import { PdfService } from '../pdf/pdf.service';
import { PrismaService } from '../prisma/prisma.service';

const SENDABLE_RUN = ['APPROVED', 'PARTIALLY_PAID', 'PAID', 'LOCKED'];
const DOWNLOAD_TTL_SECONDS = 300;

type EmailStatus = 'NOT_SENT' | 'QUEUED' | 'SENT' | 'FAILED' | 'NO_EMAIL';
const fromMessage = (s: string): EmailStatus =>
  s === 'SENT' || s === 'DELIVERED'
    ? 'SENT'
    : s === 'FAILED' || s === 'BOUNCED'
      ? 'FAILED'
      : 'QUEUED';

/**
 * Payslips (docs/modules/payroll.md §4, §8). The PDF is made by the worker and encrypted with the employee's payslip password.
 * **Nothing is emailed by itself**: a person presses Send after the run is approved (CLAUDE.md rule 6). The email says a payslip
 * is attached and never contains an amount or the password.
 */
@Injectable()
export class PayslipsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly pdf: PdfService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  private async approvedRun(runId: string) {
    const run = await this.prisma.payrollRun.findUnique({ where: { id: runId } });
    if (!run) throw new AppError(ErrorCode.NOT_FOUND, 'Payroll run not found.');
    if (!SENDABLE_RUN.includes(run.status))
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Payslips are available once the run is approved.',
      );
    return run;
  }

  /** One row per employee on the run: whether a payslip exists, and where its email has got to. */
  async list(runId: string) {
    const run = await this.approvedRun(runId);
    const lines = await this.prisma.payrollLine.findMany({
      where: { runId },
      include: {
        payslip: true,
        employee: { select: { fullName: true, staffCode: true, email: true } },
      },
      orderBy: { employee: { fullName: 'asc' } },
    });
    const messageIds = lines.flatMap((l) => (l.payslip?.messageId ? [l.payslip.messageId] : []));
    const messages = messageIds.length
      ? await this.prisma.outboundMessage.findMany({
          where: { id: { in: messageIds } },
          select: { id: true, status: true },
        })
      : [];
    const byId = new Map(messages.map((m) => [m.id, m.status]));
    const rows = [];
    for (const l of lines) {
      let status: EmailStatus | 'NO_PAYSLIP' = l.payslip
        ? (l.payslip.emailStatus as EmailStatus)
        : 'NO_PAYSLIP';
      const live = l.payslip?.messageId ? byId.get(l.payslip.messageId) : undefined;
      if (l.payslip && live && l.payslip.emailStatus !== 'NO_EMAIL') {
        const mapped = fromMessage(live);
        if (mapped !== l.payslip.emailStatus) {
          await this.prisma.payslip.update({
            where: { id: l.payslip.id },
            data: { emailStatus: mapped },
          });
          if (mapped === 'FAILED')
            await this.notifications.inAppToAdmins({
              type: 'payroll.payslip-failed',
              title: 'A payslip email failed',
              body: `${l.employee.fullName}'s payslip for ${run.number} could not be emailed.`,
              link: `/payroll/runs/${runId}`,
              entityType: 'PayrollLine',
              entityId: l.id,
              severity: 'WARNING',
            });
          status = mapped;
        }
      }
      rows.push({
        lineId: l.id,
        employeeId: l.employeeId,
        fullName: l.employee.fullName,
        staffCode: l.employee.staffCode,
        hasEmail: Boolean(l.employee.email),
        hasPayslip: Boolean(l.payslip),
        generatedAt: l.payslip?.generatedAt ?? null,
        emailStatus: status,
        sentAt: l.payslip?.sentAt ?? null,
      });
    }
    return { run: { id: run.id, number: run.number, status: run.status }, payslips: rows };
  }

  /** Asks the worker to make the PDFs. Lines that already have one are left alone unless `force` is set. */
  async generate(runId: string, force: boolean, user: AuthUser) {
    await this.approvedRun(runId);
    const lines = await this.prisma.payrollLine.findMany({
      where: { runId },
      include: { payslip: true },
    });
    let queued = 0;
    for (const l of lines) {
      if (l.payslip && !force) continue;
      await this.pdf.request(user, { kind: 'PAYSLIP', entityId: l.id });
      queued += 1;
    }
    await this.audit.record({
      action: 'PAYSLIPS_REQUESTED',
      entityType: 'PayrollRun',
      entityId: runId,
      actorId: user.id,
      before: null,
      after: { queued, skipped: lines.length - queued, force },
    });
    return { queued, skipped: lines.length - queued };
  }

  private async sendOne(
    line: {
      id: string;
      payslip: { id: string } | null;
      employee: { fullName: string; email: string | null };
      run: { number: string; periodStart: Date; periodEnd: Date };
    },
    user: AuthUser,
  ): Promise<'QUEUED' | 'NO_EMAIL' | 'NO_PAYSLIP'> {
    if (!line.payslip) return 'NO_PAYSLIP';
    if (!line.employee.email) {
      await this.prisma.payslip.update({
        where: { id: line.payslip.id },
        data: { emailStatus: 'NO_EMAIL' },
      });
      return 'NO_EMAIL';
    }
    const messageId = await this.notifications.queueEmail({
      templateKey: 'payroll.payslip',
      to: line.employee.email,
      toName: line.employee.fullName,
      vars: {
        name: line.employee.fullName,
        period: `${formatBusinessDate(dateToBd(line.run.periodStart))} to ${formatBusinessDate(dateToBd(line.run.periodEnd))}`,
      },
      entityType: 'PayrollLine',
      entityId: line.id,
      triggeredById: user.id,
      documents: [{ kind: 'PAYSLIP', entityId: line.id }],
    });
    await this.prisma.payslip.update({
      where: { id: line.payslip.id },
      data: {
        emailStatus: messageId ? 'QUEUED' : 'FAILED',
        sentAt: new Date(),
        sentById: user.id,
        messageId,
      },
    });
    return messageId ? 'QUEUED' : 'NO_PAYSLIP';
  }

  /**
   * The Send button for the whole run. Only payslips that exist and have not been sent are queued; employees without an email
   * are marked so the payslip can be printed instead.
   */
  async send(runId: string, user: AuthUser) {
    const run = await this.approvedRun(runId);
    const lines = await this.prisma.payrollLine.findMany({
      where: { runId },
      include: { payslip: true, employee: { select: { fullName: true, email: true } }, run: true },
    });
    const result = { queued: 0, noEmail: 0, noPayslip: 0, alreadySent: 0 };
    for (const l of lines) {
      if (l.payslip && ['QUEUED', 'SENT'].includes(l.payslip.emailStatus)) {
        result.alreadySent += 1;
        continue;
      }
      const r = await this.sendOne(l, user);
      if (r === 'QUEUED') result.queued += 1;
      else if (r === 'NO_EMAIL') result.noEmail += 1;
      else result.noPayslip += 1;
    }
    await this.audit.record({
      action: 'PAYSLIPS_SENT',
      entityType: 'PayrollRun',
      entityId: run.id,
      actorId: user.id,
      before: null,
      after: result,
    });
    return result;
  }

  /** One payslip again, for example after the employee's email address was corrected. */
  async resend(lineId: string, user: AuthUser) {
    const line = await this.prisma.payrollLine.findUnique({
      where: { id: lineId },
      include: { payslip: true, employee: { select: { fullName: true, email: true } }, run: true },
    });
    if (!line) throw new AppError(ErrorCode.NOT_FOUND, 'Payslip not found.');
    if (!SENDABLE_RUN.includes(line.run.status))
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Payslips are available once the run is approved.',
      );
    const r = await this.sendOne(line, user);
    if (r === 'NO_PAYSLIP') throw new AppError(ErrorCode.INVALID_STATE, 'Make the payslip first.');
    await this.audit.record({
      action: 'PAYSLIP_RESENT',
      entityType: 'PayrollLine',
      entityId: lineId,
      actorId: user.id,
      before: null,
      after: { result: r },
    });
    return { lineId, result: r };
  }

  /** A short-lived link to the (encrypted) PDF, for printing when there is no email. */
  async download(lineId: string, user: AuthUser) {
    const slip = await this.prisma.payslip.findUnique({ where: { payrollLineId: lineId } });
    if (!slip) throw new AppError(ErrorCode.NOT_FOUND, 'Make the payslip first.');
    const file = await this.prisma.fileObject.findUnique({ where: { id: slip.pdfFileId } });
    if (!file) throw new AppError(ErrorCode.NOT_FOUND, 'The payslip file is missing.');
    await this.audit.record({
      action: 'PAYSLIP_DOWNLOADED',
      entityType: 'PayrollLine',
      entityId: lineId,
      actorId: user.id,
      before: null,
      after: null,
    });
    return {
      url: await this.storage.presignGet(
        file.key,
        DOWNLOAD_TTL_SECONDS,
        file.originalName ?? undefined,
      ),
      expiresInSeconds: DOWNLOAD_TTL_SECONDS,
    };
  }
}
