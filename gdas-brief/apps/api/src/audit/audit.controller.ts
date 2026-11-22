import { Controller, Get, Query, Res } from '@nestjs/common';
import { Action, Subject, auditQuerySchema } from '@gdas/shared';
import ExcelJS from 'exceljs';
import type { Response } from 'express';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit.service';

class AuditQueryDto extends createZodDto(auditQuerySchema) {}

const EXPORT_CAP = 50_000;

/** ADMIN only (docs/03 §2). Exporting the log is itself audited (docs/03 §6). */
@Controller('audit-logs')
export class AuditController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private where(q: AuditQueryDto): Prisma.AuditLogWhereInput {
    return {
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.entityId ? { entityId: q.entityId } : {}),
      ...(q.action ? { action: { contains: q.action, mode: 'insensitive' } } : {}),
      ...(q.from || q.to
        ? { at: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } }
        : {}),
      ...(q.q
        ? {
            OR: [
              { action: { contains: q.q, mode: 'insensitive' } },
              { entityType: { contains: q.q, mode: 'insensitive' } },
              { reason: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  private async actorNames(ids: (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((i): i is string => !!i))];
    const users = await this.prisma.user.findMany({
      where: { id: { in: wanted } },
      select: { id: true, name: true },
    });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  @Get()
  @CheckAbility(Action.Read, Subject.AuditLog)
  async list(@Query() q: AuditQueryDto) {
    const where = this.where(q);
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { at: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    const names = await this.actorNames(rows.flatMap((r) => [r.actorId, r.onBehalfOfId]));
    return {
      items: rows.map((r) => ({
        ...r,
        actorName: r.actorId ? (names.get(r.actorId) ?? null) : null,
        onBehalfOfName: r.onBehalfOfId ? (names.get(r.onBehalfOfId) ?? null) : null,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  @Get('export')
  @CheckAbility(Action.Export, Subject.AuditLog)
  async export(@Query() q: AuditQueryDto, @Res() res: Response): Promise<void> {
    const where = this.where(q);
    const rows = await this.prisma.auditLog.findMany({
      where,
      orderBy: { at: 'desc' },
      take: EXPORT_CAP,
    });
    const names = await this.actorNames(rows.flatMap((r) => [r.actorId, r.onBehalfOfId]));

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Audit log');
    ws.columns = [
      { header: 'When', key: 'at', width: 22 },
      { header: 'User', key: 'actor', width: 24 },
      { header: 'On behalf of', key: 'onBehalf', width: 24 },
      { header: 'Action', key: 'action', width: 28 },
      { header: 'Entity', key: 'entityType', width: 20 },
      { header: 'Entity ID', key: 'entityId', width: 28 },
      { header: 'Reason', key: 'reason', width: 36 },
      { header: 'Before', key: 'before', width: 50 },
      { header: 'After', key: 'after', width: 50 },
      { header: 'IP', key: 'ip', width: 16 },
      { header: 'Request ID', key: 'requestId', width: 38 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const r of rows) {
      ws.addRow({
        at: r.at,
        actor: r.actorId ? (names.get(r.actorId) ?? r.actorId) : '',
        onBehalf: r.onBehalfOfId ? (names.get(r.onBehalfOfId) ?? r.onBehalfOfId) : '',
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId ?? '',
        reason: r.reason ?? '',
        before: r.before ? JSON.stringify(r.before) : '',
        after: r.after ? JSON.stringify(r.after) : '',
        ip: r.ip ?? '',
        requestId: r.requestId ?? '',
      });
    }
    await this.audit.record({
      action: 'AUDIT_LOG_EXPORTED',
      entityType: 'AuditLog',
      after: { rows: rows.length, truncated: rows.length === EXPORT_CAP, filters: q },
    });

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="audit-log.xlsx"');
    await wb.xlsx.write(res);
    res.end();
  }
}
