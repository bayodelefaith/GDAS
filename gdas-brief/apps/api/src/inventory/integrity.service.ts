import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

export interface IntegrityIssue {
  check:
    | 'BALANCE_VS_LEDGER'
    | 'BATCH_VS_LEDGER'
    | 'BATCH_SUM_VS_BALANCE'
    | 'LAST_MOVEMENT_VS_BALANCE'
    | 'NEGATIVE_BALANCE';
  productId: string;
  locationId: string;
  batchId?: string;
  expected: string;
  actual: string;
  message: string;
}

export interface IntegrityReport {
  checkedAt: string;
  issues: IntegrityIssue[];
  checked: { balances: number; batchBalances: number };
}

/**
 * Nightly stock integrity check (docs/modules/inventory section 12): the cached balances must equal the sum of the
 * append-only ledger. A mismatch means a bug or a manual database edit, and an Admin is alerted at once.
 */
@Injectable()
export class IntegrityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
  ) {}

  async check(): Promise<IntegrityReport> {
    const issues: IntegrityIssue[] = [];

    // 1. Product balance = sum of movements (including combinations that have movements but no balance row, or the reverse).
    const balanceRows = await this.prisma.$queryRaw<
      { productId: string; locationId: string; cached: string; ledger: string }[]
    >`
      SELECT COALESCE(b."productId", m."productId") AS "productId", COALESCE(b."locationId", m."locationId") AS "locationId",
             COALESCE(b."qtyOnHand", 0)::text AS cached, COALESCE(m.total, 0)::text AS ledger
      FROM "stock_balances" b
      FULL JOIN (SELECT "productId", "locationId", SUM("qty") AS total FROM "stock_movements" GROUP BY 1, 2) m
        ON m."productId" = b."productId" AND m."locationId" = b."locationId"
      WHERE COALESCE(b."qtyOnHand", 0) <> COALESCE(m.total, 0)`;
    for (const r of balanceRows) {
      issues.push({
        check: 'BALANCE_VS_LEDGER',
        productId: r.productId,
        locationId: r.locationId,
        expected: r.ledger,
        actual: r.cached,
        message: `Stock balance ${r.cached} does not match the ledger total ${r.ledger}.`,
      });
    }

    // 2. Batch balance = sum of that batch's movements at the location.
    const batchRows = await this.prisma.$queryRaw<
      { productId: string; locationId: string; batchId: string; cached: string; ledger: string }[]
    >`
      SELECT COALESCE(bb."batchId", m."batchId") AS "batchId", COALESCE(bt."productId", mp."productId") AS "productId",
             COALESCE(bb."locationId", m."locationId") AS "locationId",
             COALESCE(bb."qty", 0)::text AS cached, COALESCE(m.total, 0)::text AS ledger
      FROM "batch_balances" bb
      FULL JOIN (SELECT "batchId", "locationId", SUM("qty") AS total FROM "stock_movements" WHERE "batchId" IS NOT NULL GROUP BY 1, 2) m
        ON m."batchId" = bb."batchId" AND m."locationId" = bb."locationId"
      LEFT JOIN "batches" bt ON bt."id" = bb."batchId"
      LEFT JOIN "batches" mp ON mp."id" = m."batchId"
      WHERE COALESCE(bb."qty", 0) <> COALESCE(m.total, 0)`;
    for (const r of batchRows) {
      issues.push({
        check: 'BATCH_VS_LEDGER',
        productId: r.productId,
        locationId: r.locationId,
        batchId: r.batchId,
        expected: r.ledger,
        actual: r.cached,
        message: `Batch balance ${r.cached} does not match the ledger total ${r.ledger}.`,
      });
    }

    // 3. For batch-tracked products the batches must add up to the product balance.
    const sumRows = await this.prisma.$queryRaw<
      { productId: string; locationId: string; cached: string; batches: string }[]
    >`
      SELECT b."productId", b."locationId", b."qtyOnHand"::text AS cached, COALESCE(s.total, 0)::text AS batches
      FROM "stock_balances" b
      JOIN "products" p ON p."id" = b."productId" AND p."tracksBatch" = true
      LEFT JOIN (SELECT bt."productId", bb."locationId", SUM(bb."qty") AS total FROM "batch_balances" bb JOIN "batches" bt ON bt."id" = bb."batchId" GROUP BY 1, 2) s
        ON s."productId" = b."productId" AND s."locationId" = b."locationId"
      WHERE b."qtyOnHand" <> COALESCE(s.total, 0)`;
    for (const r of sumRows) {
      issues.push({
        check: 'BATCH_SUM_VS_BALANCE',
        productId: r.productId,
        locationId: r.locationId,
        expected: r.cached,
        actual: r.batches,
        message: `Batches add up to ${r.batches} but the product balance is ${r.cached}.`,
      });
    }

    // 4. The last movement's running balance must equal the cached balance.
    const lastRows = await this.prisma.$queryRaw<
      { productId: string; locationId: string; cached: string; last: string }[]
    >`
      SELECT b."productId", b."locationId", b."qtyOnHand"::text AS cached, l."balanceAfter"::text AS last
      FROM "stock_balances" b
      JOIN LATERAL (SELECT "balanceAfter" FROM "stock_movements" m WHERE m."productId" = b."productId" AND m."locationId" = b."locationId"
                    ORDER BY m."at" DESC, m."id" DESC LIMIT 1) l ON true
      WHERE l."balanceAfter" <> b."qtyOnHand"`;
    for (const r of lastRows) {
      issues.push({
        check: 'LAST_MOVEMENT_VS_BALANCE',
        productId: r.productId,
        locationId: r.locationId,
        expected: r.last,
        actual: r.cached,
        message: `The last movement says ${r.last} but the balance is ${r.cached}.`,
      });
    }

    // 5. Negative stock is only legitimate when the setting allows it.
    if (!(await this.settings.getBoolean('inventory.allowNegativeStock'))) {
      const negatives = await this.prisma.stockBalance.findMany({
        where: { qtyOnHand: { lt: 0 } },
      });
      for (const n of negatives)
        issues.push({
          check: 'NEGATIVE_BALANCE',
          productId: n.productId,
          locationId: n.locationId,
          expected: '>= 0',
          actual: n.qtyOnHand.toString(),
          message: 'Stock is negative but negative stock is not allowed.',
        });
    }

    const [balances, batchBalances] = await Promise.all([
      this.prisma.stockBalance.count(),
      this.prisma.batchBalance.count(),
    ]);
    return { checkedAt: new Date().toISOString(), issues, checked: { balances, batchBalances } };
  }

  /** Runs the check, records the result, and alerts every Admin when something is wrong. */
  async runAndReport(trigger: 'SCHEDULE' | 'MANUAL', actorId?: string): Promise<IntegrityReport> {
    const report = await this.check();
    await this.audit.record({
      action: report.issues.length === 0 ? 'INTEGRITY_CHECK_OK' : 'INTEGRITY_CHECK_MISMATCH',
      entityType: 'Inventory',
      actorId: actorId ?? null,
      after: {
        trigger,
        checked: report.checked,
        issueCount: report.issues.length,
        issues: report.issues.slice(0, 50),
      },
    });
    if (report.issues.length > 0) {
      await this.notifications.inAppToAdmins({
        type: 'inventory.integrity_mismatch',
        title: 'Stock does not add up',
        body: `${report.issues.length} stock balance(s) do not match the movement ledger. Open the audit log for the details.`,
        severity: 'CRITICAL',
        link: '/audit-logs?action=INTEGRITY_CHECK_MISMATCH',
      });
    }
    return report;
  }

  /** The most recent run, for the Jobs screen. */
  async lastRun() {
    const row = await this.prisma.auditLog.findFirst({
      where: { action: { in: ['INTEGRITY_CHECK_OK', 'INTEGRITY_CHECK_MISMATCH'] } },
      orderBy: { at: 'desc' },
    });
    return row ? { at: row.at, ok: row.action === 'INTEGRITY_CHECK_OK', summary: row.after } : null;
  }
}
