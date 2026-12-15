import { Inject, Injectable } from '@nestjs/common';
import {
  type CreateSupplySourceInput,
  ErrorCode,
  Role,
  type UpdateSupplySourceInput,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decryptField, encryptField } from '../common/field-crypto';
import type { AuthUser } from '../common/request-context';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { dateToBd } from '../common/business-date';

type Row = Prisma.SupplySourceGetPayload<object>;

const isOverseer = (u: Pick<AuthUser, 'role'>) =>
  u.role === Role.ADMIN || u.role === Role.OPS_MANAGER;

/**
 * Where produce is collected from (docs/modules/supply.md §1). The farms are sources already (made by the seed); the supply
 * officer adds and edits the external ones, and the Admin and Operations Manager add the bank account to pay them to.
 */
@Injectable()
export class SupplySourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** The account number is decrypted for the response (and removed for anyone who may not see bank details). */
  private view(s: Row) {
    const { bankAccountNoEnc, ...rest } = s;
    return {
      ...rest,
      accountNumber: bankAccountNoEnc
        ? decryptField(bankAccountNoEnc, this.env.FIELD_ENCRYPTION_KEY)
        : null,
    };
  }

  async list(q: {
    type?: 'OWN_FARM' | 'EXTERNAL' | undefined;
    all?: 'true' | 'false' | undefined;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.SupplySourceWhereInput = {
      ...(q.type ? { type: q.type } : {}),
      ...(q.all === 'true' ? {} : { isActive: true }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.supplySource.count({ where }),
      this.prisma.supplySource.findMany({
        where,
        orderBy: [{ type: 'asc' }, { name: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items: rows.map((r) => this.view(r)), page: q.page, pageSize: q.pageSize, total };
  }

  async get(id: string) {
    const s = await this.prisma.supplySource.findUnique({ where: { id } });
    if (!s) throw new AppError(ErrorCode.NOT_FOUND, 'Source not found.');
    return this.view(s);
  }

  private async assertUniqueName(name: string, exceptId?: string) {
    const dup = await this.prisma.supplySource.findUnique({ where: { name } });
    if (dup && dup.id !== exceptId)
      throw new AppError(ErrorCode.DUPLICATE, 'There is already a source with that name.');
  }

  async create(input: CreateSupplySourceInput, user: AuthUser) {
    const hasBank = input.bankName || input.bankAccountNo || input.bankAccountName;
    if (hasBank && !isOverseer(user))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only the Admin or Operations Manager can enter bank details.',
      );
    await this.assertUniqueName(input.name);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.supplySource.create({
        data: {
          name: input.name,
          type: 'EXTERNAL',
          contactPerson: input.contactPerson ?? null,
          phone: input.phone ?? null,
          location: input.location ?? null,
          produceSupplied: input.produceSupplied ?? null,
          notes: input.notes ?? null,
          bankName: input.bankName ?? null,
          bankAccountNoEnc: input.bankAccountNo
            ? encryptField(input.bankAccountNo, this.env.FIELD_ENCRYPTION_KEY)
            : null,
          bankAccountName: input.bankAccountName ?? null,
        },
      });
      const view = this.view(row);
      await this.audit.record(
        {
          action: 'SUPPLY_SOURCE_CREATED',
          entityType: 'SupplySource',
          entityId: row.id,
          after: { ...view, accountNumber: view.accountNumber ? '(set)' : null },
        },
        tx,
      );
      return view;
    });
  }

  async update(id: string, input: UpdateSupplySourceInput, user: AuthUser) {
    const before = await this.prisma.supplySource.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Source not found.');
    const touchesBank =
      input.bankName !== undefined ||
      input.bankAccountNo !== undefined ||
      input.bankAccountName !== undefined;
    if (touchesBank && !isOverseer(user))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only the Admin or Operations Manager can change bank details.',
      );
    if (before.type === 'OWN_FARM' && (input.name !== undefined || input.isActive === false))
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'A farm is a source because it is a farm. It cannot be renamed or switched off here.',
      );
    if (input.name) await this.assertUniqueName(input.name, id);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.supplySource.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.contactPerson !== undefined ? { contactPerson: input.contactPerson } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.location !== undefined ? { location: input.location } : {}),
          ...(input.produceSupplied !== undefined
            ? { produceSupplied: input.produceSupplied }
            : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.bankName !== undefined ? { bankName: input.bankName } : {}),
          ...(input.bankAccountName !== undefined
            ? { bankAccountName: input.bankAccountName }
            : {}),
          ...(input.bankAccountNo !== undefined
            ? {
                bankAccountNoEnc: input.bankAccountNo
                  ? encryptField(input.bankAccountNo, this.env.FIELD_ENCRYPTION_KEY)
                  : null,
              }
            : {}),
        },
      });
      const mask = (s: Row) => ({ ...s, bankAccountNoEnc: s.bankAccountNoEnc ? '(set)' : null });
      await this.audit.record(
        {
          action: 'SUPPLY_SOURCE_UPDATED',
          entityType: 'SupplySource',
          entityId: id,
          before: mask(before),
          after: mask(row),
        },
        tx,
      );
      return this.view(row);
    });
  }

  /** The Admin or Operations Manager's pre-fill: what was last paid to this source for this produce. */
  async lastPrice(sourceId: string, productId: string, user: AuthUser) {
    if (!isOverseer(user))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only the Admin or Operations Manager can see prices.',
      );
    const last = await this.prisma.supplySourcing.findFirst({
      where: {
        sourceId,
        purchasePricePerKg: { not: null },
        line: { productId },
      },
      orderBy: { collectedAt: 'desc' },
      select: { purchasePricePerKg: true, collectedAt: true },
    });
    return {
      purchasePricePerKg: last?.purchasePricePerKg?.toString() ?? null,
      collectedAt: last ? dateToBd(last.collectedAt) : null,
    };
  }
}
