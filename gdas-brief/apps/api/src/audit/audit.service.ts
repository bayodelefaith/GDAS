import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { requestContext } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';

export type Db = PrismaService | Prisma.TransactionClient;

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  /** Overrides the request user, e.g. for failed logins where nobody is signed in. */
  actorId?: string | null;
}

/** Keys never written to the audit log, at any depth (docs/03 §6: no secrets in audit rows). */
const REDACT = /(hash|enc|secret|token|password)$|^pin$/i;

export function redact(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Prisma.Decimal) return value.toString();
  if (Array.isArray(value)) return value.map(redact);
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        REDACT.test(k) ? '[redacted]' : redact(v),
      ]),
    );
  }
  return value;
}

const toJson = (v: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull =>
  v === undefined || v === null ? Prisma.JsonNull : (redact(v) as Prisma.InputJsonValue);

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Writes one audit row. Pass the caller's transaction so the audit row commits or rolls back with the
   * change it describes (CLAUDE.md rule 4).
   */
  async record(entry: AuditEntry, db: Db = this.prisma): Promise<void> {
    const ctx = requestContext.get();
    const user = ctx?.user;
    await db.auditLog.create({
      data: {
        actorId: entry.actorId !== undefined ? entry.actorId : (user?.id ?? null),
        onBehalfOfId: user?.onBehalfOfId ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        before: toJson(entry.before),
        after: toJson(entry.after),
        reason: entry.reason ?? null,
        ip: ctx?.ip ?? null,
        userAgent: ctx?.userAgent ?? null,
        requestId: ctx?.requestId ?? null,
      },
    });
  }
}
