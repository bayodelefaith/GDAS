import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, Role, businessDate } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import { decryptField, encryptField } from '../common/field-crypto';
import type { AuthUser } from '../common/request-context';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;
type VendorRow = Prisma.VendorGetPayload<object>;

export interface CurrentPrice {
  price: Prisma.Decimal;
  effectiveFrom: Date;
}

interface VendorInput {
  contactPerson?: string | null | undefined;
  phones?: string[] | undefined;
  emails?: string[] | undefined;
  address?: string | null | undefined;
  categoryKinds?: Prisma.VendorCreateInput['categoryKinds'] | undefined;
  paymentTermsDays?: number | undefined;
  paymentTermsText?: string | null | undefined;
  bankName?: string | null | undefined;
  bankAccountNo?: string | null | undefined;
  bankAccountName?: string | null | undefined;
  taxId?: string | null | undefined;
  notes?: string | null | undefined;
}

/** Vendors, what they sell and what they charge (docs/modules/purchasing §1). Admin and Operations Manager only. */
@Injectable()
export class VendorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  // ------------------------------------------------------------------------------------------------ views

  /** The account number is decrypted for the response; the stored form never leaves the server. */
  private view(v: VendorRow) {
    const { bankAccountNoEnc, ...rest } = v;
    return {
      ...rest,
      accountNumber: bankAccountNoEnc
        ? decryptField(bankAccountNoEnc, this.env.FIELD_ENCRYPTION_KEY)
        : null,
    };
  }

  private async duplicateName(name: string, exceptId?: string): Promise<void> {
    const same = await this.prisma.vendor.findFirst({
      where: {
        name: { equals: name.trim(), mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true, name: true },
    });
    if (same)
      throw new AppError(ErrorCode.DUPLICATE, `A vendor called "${same.name}" already exists.`, {
        existingVendorId: same.id,
      });
  }

  // ------------------------------------------------------------------------------------------------ vendors

  async list(q: { q?: string | undefined; active: string; page: number; pageSize: number }) {
    const where: Prisma.VendorWhereInput = {
      ...(q.active === 'all' ? {} : { isActive: q.active === 'true' }),
      ...(q.q
        ? {
            OR: [
              { name: { contains: q.q, mode: 'insensitive' } },
              { contactPerson: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.vendor.count({ where }),
      this.prisma.vendor.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { _count: { select: { products: { where: { isActive: true } } } } },
      }),
    ]);
    return {
      items: rows.map(({ _count, ...v }) => ({ ...this.view(v), productCount: _count.products })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async get(id: string) {
    const v = await this.prisma.vendor.findUnique({ where: { id } });
    if (!v) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');
    return this.view(v);
  }

  async create(input: VendorInput & { name: string }) {
    await this.duplicateName(input.name);
    const created = await this.prisma.$transaction(async (tx) => {
      const v = await tx.vendor.create({
        data: {
          name: input.name.trim(),
          contactPerson: input.contactPerson ?? null,
          phones: input.phones ?? [],
          emails: input.emails ?? [],
          address: input.address ?? null,
          categoryKinds: input.categoryKinds ?? [],
          paymentTermsDays: input.paymentTermsDays ?? 0,
          paymentTermsText: input.paymentTermsText ?? null,
          bankName: input.bankName ?? null,
          bankAccountNoEnc: input.bankAccountNo
            ? encryptField(input.bankAccountNo, this.env.FIELD_ENCRYPTION_KEY)
            : null,
          bankAccountName: input.bankAccountName ?? null,
          taxId: input.taxId ?? null,
          notes: input.notes ?? null,
        },
      });
      await this.audit.record(
        {
          action: 'VENDOR_CREATED',
          entityType: 'Vendor',
          entityId: v.id,
          after: this.auditShape(v),
        },
        tx,
      );
      return v;
    });
    return this.view(created);
  }

  async update(
    id: string,
    input: VendorInput & {
      version: number;
      name?: string | undefined;
      reason?: string | undefined;
    },
    user: AuthUser,
  ) {
    const before = await this.prisma.vendor.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');
    if (input.name !== undefined && input.name.trim().toLowerCase() !== before.name.toLowerCase())
      await this.duplicateName(input.name, id);

    const data: Prisma.VendorUpdateInput = {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.contactPerson !== undefined ? { contactPerson: input.contactPerson } : {}),
      ...(input.phones !== undefined ? { phones: input.phones } : {}),
      ...(input.emails !== undefined ? { emails: input.emails } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.categoryKinds !== undefined ? { categoryKinds: input.categoryKinds } : {}),
      ...(input.paymentTermsDays !== undefined ? { paymentTermsDays: input.paymentTermsDays } : {}),
      ...(input.paymentTermsText !== undefined ? { paymentTermsText: input.paymentTermsText } : {}),
      ...(input.bankName !== undefined ? { bankName: input.bankName } : {}),
      ...(input.bankAccountName !== undefined ? { bankAccountName: input.bankAccountName } : {}),
      ...(input.taxId !== undefined ? { taxId: input.taxId } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.bankAccountNo !== undefined
        ? {
            bankAccountNoEnc: input.bankAccountNo
              ? encryptField(input.bankAccountNo, this.env.FIELD_ENCRYPTION_KEY)
              : null,
          }
        : {}),
    };
    const bankChanged =
      (input.bankName !== undefined && input.bankName !== before.bankName) ||
      (input.bankAccountName !== undefined && input.bankAccountName !== before.bankAccountName) ||
      (input.bankAccountNo !== undefined &&
        (input.bankAccountNo ?? null) !==
          (before.bankAccountNoEnc
            ? decryptField(before.bankAccountNoEnc, this.env.FIELD_ENCRYPTION_KEY)
            : null));

    const after = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.vendor.updateMany({
        where: { id, version: input.version },
        data: { ...(data as Prisma.VendorUncheckedUpdateManyInput), version: { increment: 1 } },
      });
      if (claimed.count === 0)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this vendor while you were editing. Reload it and try again.',
        );
      const row = await tx.vendor.findUniqueOrThrow({ where: { id } });
      await this.audit.record(
        {
          action: bankChanged ? 'VENDOR_BANK_DETAILS_CHANGED' : 'VENDOR_UPDATED',
          entityType: 'Vendor',
          entityId: id,
          before: this.auditShape(before),
          after: this.auditShape(row),
          reason: input.reason ?? null,
        },
        tx,
      );
      // Paying the wrong account is the easiest fraud to commit, so an Admin hears about every change an Ops Manager makes.
      if (bankChanged && user.role !== Role.ADMIN)
        await this.notifications.inAppToAdmins(
          {
            type: 'alert.bank_detail_changed',
            title: 'A vendor’s bank details were changed',
            body: `${user.name} changed the bank details of ${row.name}.`,
            link: '/purchasing/vendors',
            entityType: 'Vendor',
            entityId: id,
            severity: 'WARNING',
          },
          tx,
        );
      return row;
    });
    return this.view(after);
  }

  /** Deactivating stops new orders. It also stops the vendor being anyone's preferred supplier, so no draft picks it. */
  async setActive(id: string, active: boolean, reason: string) {
    const v = await this.prisma.vendor.findUnique({ where: { id } });
    if (!v) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');
    if (v.isActive === active)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        active ? 'This vendor is already active.' : 'This vendor is already deactivated.',
      );
    const { row, lostPreferred } = await this.prisma.$transaction(async (tx) => {
      let lost = 0;
      if (!active) {
        lost = (
          await tx.vendorProduct.updateMany({
            where: { vendorId: id, isPreferred: true },
            data: { isPreferred: false },
          })
        ).count;
        await tx.product.updateMany({
          where: { preferredVendorId: id },
          data: { preferredVendorId: null },
        });
      }
      const row = await tx.vendor.update({
        where: { id },
        data: { isActive: active, version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: active ? 'VENDOR_REACTIVATED' : 'VENDOR_DEACTIVATED',
          entityType: 'Vendor',
          entityId: id,
          before: { isActive: v.isActive },
          after: { isActive: active, productsThatLostPreferredVendor: lost },
          reason,
        },
        tx,
      );
      return { row, lostPreferred: lost };
    });
    return { ...this.view(row), productsThatLostPreferredVendor: lostPreferred };
  }

  /** What goes in the audit log: never the account number, only whether there is one. */
  private auditShape(v: VendorRow) {
    const { bankAccountNoEnc, createdAt: _c, updatedAt: _u, ...rest } = v;
    return { ...rest, hasBankAccountNumber: Boolean(bankAccountNoEnc) };
  }

  // ------------------------------------------------------------------------------------------ vendor products

  /** The price in force on `at`: the newest one that has started. */
  async currentPrices(
    vendorProductIds: string[],
    at: string = businessDate(),
    db: Db = this.prisma,
  ): Promise<Map<string, CurrentPrice>> {
    if (vendorProductIds.length === 0) return new Map();
    const rows = await db.vendorProductPrice.findMany({
      where: { vendorProductId: { in: vendorProductIds }, effectiveFrom: { lte: bdToDate(at) } },
      orderBy: { effectiveFrom: 'desc' },
    });
    const out = new Map<string, CurrentPrice>();
    for (const r of rows)
      if (!out.has(r.vendorProductId))
        out.set(r.vendorProductId, { price: r.price, effectiveFrom: r.effectiveFrom });
    return out;
  }

  private listingInclude = {
    product: { select: { id: true, sku: true, name: true, baseUom: true } },
    pack: { select: { id: true, name: true, uom: true, unitsPerPack: true } },
    vendor: { select: { id: true, name: true, isActive: true } },
    prices: { orderBy: { effectiveFrom: 'desc' as const } },
  } satisfies Prisma.VendorProductInclude;

  private async listingView(
    rows: Prisma.VendorProductGetPayload<{ include: VendorsService['listingInclude'] }>[],
  ) {
    const today = businessDate();
    return rows.map((r) => {
      const started = r.prices.filter((p) => dateToBd(p.effectiveFrom) <= today);
      const current = started[0];
      const upcoming = r.prices.filter((p) => dateToBd(p.effectiveFrom) > today).at(-1);
      return {
        id: r.id,
        vendor: r.vendor,
        product: r.product,
        pack: r.pack,
        leadTimeDays: r.leadTimeDays,
        minOrderQty: r.minOrderQty,
        isPreferred: r.isPreferred,
        rank: r.rank,
        isActive: r.isActive,
        price: current?.price ?? null,
        priceEffectiveFrom: current ? dateToBd(current.effectiveFrom) : null,
        upcomingPrice: upcoming
          ? { price: upcoming.price, effectiveFrom: dateToBd(upcoming.effectiveFrom) }
          : null,
        history: r.prices.map((p) => ({
          price: p.price,
          effectiveFrom: dateToBd(p.effectiveFrom),
        })),
      };
    });
  }

  async listings(q: {
    productId?: string | undefined;
    vendorId?: string | undefined;
    active: string;
  }) {
    const rows = await this.prisma.vendorProduct.findMany({
      where: {
        ...(q.productId ? { productId: q.productId } : {}),
        ...(q.vendorId ? { vendorId: q.vendorId } : {}),
        ...(q.active === 'all' ? {} : { isActive: q.active === 'true' }),
      },
      orderBy: [{ product: { name: 'asc' } }, { rank: 'asc' }],
      include: this.listingInclude,
    });
    return { items: await this.listingView(rows) };
  }

  private async listing(db: Db, id: string, vendorId: string) {
    const row = await db.vendorProduct.findFirst({
      where: { id, vendorId },
      include: this.listingInclude,
    });
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, 'That product is not on this vendor’s list.');
    return row;
  }

  async addProduct(
    vendorId: string,
    input: {
      productId: string;
      packId: string;
      price: string;
      effectiveFrom?: string | undefined;
      leadTimeDays?: number | undefined;
      minOrderQty?: string | undefined;
      isPreferred: boolean;
      rank: number;
    },
    user: AuthUser,
  ) {
    const vendor = await this.prisma.vendor.findUnique({ where: { id: vendorId } });
    if (!vendor) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');
    if (!vendor.isActive)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This vendor is deactivated. Reactivate it first.',
      );
    const pack = await this.prisma.productPack.findUnique({
      where: { id: input.packId },
      include: { product: { select: { id: true, isActive: true, name: true } } },
    });
    if (!pack || pack.productId !== input.productId)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'That pack does not belong to that product.');
    if (!pack.product.isActive || !pack.isActive)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'That product or pack is switched off.');
    if (!pack.isPurchasable)
      throw new AppError(ErrorCode.VALIDATION_FAILED, `${pack.name} is not a pack you can buy.`);

    const id = await this.prisma.$transaction(async (tx) => {
      const exists = await tx.vendorProduct.findUnique({
        where: {
          vendorId_productId_packId: { vendorId, productId: input.productId, packId: input.packId },
        },
      });
      if (exists)
        throw new AppError(
          ErrorCode.DUPLICATE,
          `${pack.product.name} (${pack.name}) is already on this vendor’s list.`,
          {
            vendorProductId: exists.id,
          },
        );
      const vp = await tx.vendorProduct.create({
        data: {
          vendorId,
          productId: input.productId,
          packId: input.packId,
          leadTimeDays: input.leadTimeDays ?? null,
          minOrderQty: input.minOrderQty ?? null,
          rank: input.rank,
          prices: {
            create: {
              price: input.price,
              effectiveFrom: bdToDate(input.effectiveFrom ?? businessDate()),
              setById: user.id,
            },
          },
        },
      });
      if (input.isPreferred) await this.makePreferred(tx, vp.id, vendorId, input.productId);
      await this.audit.record(
        {
          action: 'VENDOR_PRODUCT_ADDED',
          entityType: 'VendorProduct',
          entityId: vp.id,
          after: {
            vendorId,
            productId: input.productId,
            packId: input.packId,
            price: input.price,
            isPreferred: input.isPreferred,
          },
        },
        tx,
      );
      return vp.id;
    });
    return (await this.listingView([await this.listing(this.prisma, id, vendorId)]))[0]!;
  }

  /** One preferred (vendor, pack) per product: setting it clears the flag on every other row, and the product mirrors it. */
  private async makePreferred(
    tx: Prisma.TransactionClient,
    id: string,
    vendorId: string,
    productId: string,
  ) {
    await tx.vendorProduct.updateMany({
      where: { productId, isPreferred: true, id: { not: id } },
      data: { isPreferred: false },
    });
    await tx.vendorProduct.update({ where: { id }, data: { isPreferred: true } });
    await tx.product.update({ where: { id: productId }, data: { preferredVendorId: vendorId } });
  }

  async updateProduct(
    vendorId: string,
    id: string,
    input: {
      leadTimeDays?: number | null | undefined;
      minOrderQty?: string | null | undefined;
      isPreferred?: boolean | undefined;
      rank?: number | undefined;
      isActive?: boolean | undefined;
    },
  ) {
    const before = await this.listing(this.prisma, id, vendorId);
    const nowActive = input.isActive ?? before.isActive;
    if (input.isPreferred === true && (!nowActive || !before.vendor.isActive))
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'A switched-off product or vendor cannot be the preferred one.',
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.vendorProduct.update({
        where: { id },
        data: {
          ...(input.leadTimeDays !== undefined ? { leadTimeDays: input.leadTimeDays } : {}),
          ...(input.minOrderQty !== undefined ? { minOrderQty: input.minOrderQty } : {}),
          ...(input.rank !== undefined ? { rank: input.rank } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      if (input.isPreferred === true) await this.makePreferred(tx, id, vendorId, before.product.id);
      const loseIt = input.isPreferred === false || input.isActive === false;
      if (loseIt && before.isPreferred) {
        await tx.vendorProduct.update({ where: { id }, data: { isPreferred: false } });
        await tx.product.updateMany({
          where: { id: before.product.id, preferredVendorId: vendorId },
          data: { preferredVendorId: null },
        });
      }
      await this.audit.record(
        {
          action: 'VENDOR_PRODUCT_UPDATED',
          entityType: 'VendorProduct',
          entityId: id,
          before: {
            leadTimeDays: before.leadTimeDays,
            minOrderQty: before.minOrderQty,
            isPreferred: before.isPreferred,
            rank: before.rank,
            isActive: before.isActive,
          },
          after: input,
        },
        tx,
      );
    });
    return (await this.listingView([await this.listing(this.prisma, id, vendorId)]))[0]!;
  }

  /** A new price from a date. The old one stays in the history, and both are audited. */
  async addPrice(
    vendorId: string,
    id: string,
    input: { price: string; effectiveFrom?: string | undefined; reason?: string | undefined },
    user: AuthUser,
  ) {
    const before = await this.listing(this.prisma, id, vendorId);
    const from = input.effectiveFrom ?? businessDate();
    if (from < businessDate())
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'A price cannot start in the past. Choose today or a later date.',
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.vendorProductPrice.upsert({
        where: {
          vendorProductId_effectiveFrom: { vendorProductId: id, effectiveFrom: bdToDate(from) },
        },
        create: {
          vendorProductId: id,
          price: input.price,
          effectiveFrom: bdToDate(from),
          setById: user.id,
        },
        update: { price: input.price, setById: user.id },
      });
      await this.audit.record(
        {
          action: 'VENDOR_PRICE_CHANGED',
          entityType: 'VendorProduct',
          entityId: id,
          before: { price: before.prices[0]?.price ?? null },
          after: { price: input.price, effectiveFrom: from },
          reason: input.reason ?? null,
        },
        tx,
      );
    });
    return (await this.listingView([await this.listing(this.prisma, id, vendorId)]))[0]!;
  }

  async productsOf(vendorId: string) {
    const v = await this.prisma.vendor.findUnique({
      where: { id: vendorId },
      select: { id: true },
    });
    if (!v) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');
    return this.listings({ vendorId, active: 'all' });
  }
}
