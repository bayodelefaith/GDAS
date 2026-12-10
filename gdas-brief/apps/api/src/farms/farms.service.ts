import { Injectable } from '@nestjs/common';
import { ErrorCode, businessDate } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { InventoryService } from '../inventory/inventory.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertFarmAccess, requireOverseer } from './farm-access';

type Db = Prisma.TransactionClient | PrismaService;

const FARM_INCLUDE = {
  location: { select: { id: true, code: true, name: true } },
  _count: { select: { plots: true } },
} satisfies Prisma.FarmInclude;

/** Farms, their plots, soil records and the lots of seed on hand. Money is never part of any of it. */
@Injectable()
export class FarmsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
  ) {}

  // ------------------------------------------------------------------------------------------------ farms

  private async manager(id: string | null) {
    if (!id) return null;
    const u = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, name: true },
    });
    return u;
  }

  private async farmView(f: Prisma.FarmGetPayload<{ include: typeof FARM_INCLUDE }>) {
    const { _count, location, ...rest } = f;
    return {
      ...rest,
      locationCode: location.code,
      locationName: location.name,
      plotCount: _count.plots,
      managerName: (await this.manager(f.managerUserId))?.name ?? null,
    };
  }

  /** Active crops by name, for picking a crop on a cycle or nursery batch. */
  async crops() {
    const items = await this.prisma.crop.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
    return { items };
  }

  /**
   * Adds a crop by name (Admin or Operations Manager). It is the same crop record Advisory uses, so its stages and advice
   * can be filled in there later; a crop that was switched off comes back on instead of failing as a duplicate.
   */
  async addCrop(input: { name: string; botanicalName?: string | undefined }, user: AuthUser) {
    requireOverseer(user, 'add a crop');
    const name = input.name.trim();
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.crop.findFirst({
        where: { name: { equals: name, mode: 'insensitive' } },
      });
      if (existing?.isActive)
        throw new AppError(ErrorCode.DUPLICATE, `A crop called "${existing.name}" already exists.`);
      const row = existing
        ? await tx.crop.update({ where: { id: existing.id }, data: { isActive: true } })
        : await tx.crop.create({
            data: { name, botanicalName: input.botanicalName?.trim() || null },
          });
      await this.audit.record(
        {
          action: existing ? 'CROP_REACTIVATED' : 'CROP_CREATED',
          entityType: 'Crop',
          entityId: row.id,
          before: existing ?? null,
          after: row,
        },
        tx,
      );
      return { id: row.id, name: row.name };
    });
  }

  async list(user: AuthUser) {
    const scope = locationScope(user);
    const rows = await this.prisma.farm.findMany({
      where: scope ? { locationId: { in: scope } } : {},
      include: FARM_INCLUDE,
      orderBy: { name: 'asc' },
    });
    return { items: await Promise.all(rows.map((r) => this.farmView(r))) };
  }

  async load(id: string, user: AuthUser, db: Db = this.prisma) {
    const f = await db.farm.findUnique({ where: { id } });
    if (!f) throw new AppError(ErrorCode.NOT_FOUND, 'Farm not found.');
    assertFarmAccess(user, f);
    return f;
  }

  async get(id: string, user: AuthUser) {
    await this.load(id, user);
    return this.farmView(
      await this.prisma.farm.findUniqueOrThrow({ where: { id }, include: FARM_INCLUDE }),
    );
  }

  async update(
    id: string,
    input: {
      name?: string | undefined;
      address?: string | null | undefined;
      sizeHa?: string | null | undefined;
      waterSource?: string | null | undefined;
      managerUserId?: string | null | undefined;
      isActive?: boolean | undefined;
    },
    user: AuthUser,
  ) {
    requireOverseer(user, 'change a farm');
    const before = await this.load(id, user);
    if (input.managerUserId) {
      const m = await this.manager(input.managerUserId);
      if (!m) throw new AppError(ErrorCode.NOT_FOUND, 'That person was not found.');
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.farm.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.address !== undefined ? { address: input.address } : {}),
          ...(input.sizeHa !== undefined ? { sizeHa: input.sizeHa } : {}),
          ...(input.waterSource !== undefined ? { waterSource: input.waterSource } : {}),
          ...(input.managerUserId !== undefined ? { managerUserId: input.managerUserId } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
        include: FARM_INCLUDE,
      });
      await this.audit.record(
        { action: 'FARM_UPDATED', entityType: 'Farm', entityId: id, before, after: input },
        tx,
      );
      return this.farmView(row);
    });
  }

  // ------------------------------------------------------------------------------------------------ plots

  async plots(
    farmId: string,
    q: { status?: string | undefined; page: number; pageSize: number },
    user: AuthUser,
  ) {
    await this.load(farmId, user);
    const where: Prisma.PlotWhereInput = {
      farmId,
      ...(q.status ? { status: q.status as 'ACTIVE' } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.plot.count({ where }),
      this.prisma.plot.findMany({
        where,
        orderBy: { code: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          _count: { select: { cycles: { where: { status: { notIn: ['CLOSED', 'ABANDONED'] } } } } },
        },
      }),
    ]);
    return {
      items: rows.map(({ _count, ...p }) => ({ ...p, activeCycles: _count.cycles })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async getPlot(id: string, user: AuthUser) {
    const plot = await this.prisma.plot.findUnique({
      where: { id },
      include: {
        farm: { select: { id: true, name: true, locationId: true } },
        cycles: {
          orderBy: { startDate: 'desc' },
          take: 20,
          include: { crop: { select: { name: true } } },
        },
      },
    });
    if (!plot) throw new AppError(ErrorCode.NOT_FOUND, 'Plot not found.');
    assertFarmAccess(user, plot.farm);
    const { farm, cycles, ...rest } = plot;
    return {
      ...rest,
      farmName: farm.name,
      cycles: cycles.map((c) => ({
        id: c.id,
        number: c.number,
        cropName: c.crop.name,
        status: c.status,
        startDate: dateToBd(c.startDate),
      })),
    };
  }

  async createPlot(
    farmId: string,
    input: {
      code: string;
      name?: string | undefined;
      areaM2: string;
      type: Prisma.PlotCreateInput['type'];
      beds?: number | undefined;
      allowMultipleCycles: boolean;
      notes?: string | undefined;
    },
    user: AuthUser,
  ) {
    requireOverseer(user, 'add a plot');
    await this.load(farmId, user);
    const code = input.code.trim().toUpperCase();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = await tx.plot.create({
          data: {
            farmId,
            code,
            name: input.name ?? null,
            areaM2: input.areaM2,
            type: input.type,
            beds: input.beds ?? null,
            allowMultipleCycles: input.allowMultipleCycles,
            notes: input.notes ?? null,
          },
        });
        await this.audit.record(
          { action: 'PLOT_CREATED', entityType: 'Plot', entityId: row.id, after: row },
          tx,
        );
        return row;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new AppError(ErrorCode.DUPLICATE, `This farm already has a plot called ${code}.`);
      throw e;
    }
  }

  async updatePlot(
    id: string,
    input: {
      name?: string | null | undefined;
      areaM2?: string | undefined;
      type?: Prisma.PlotCreateInput['type'] | undefined;
      beds?: number | null | undefined;
      status?: Prisma.PlotCreateInput['status'] | undefined;
      allowMultipleCycles?: boolean | undefined;
      notes?: string | null | undefined;
    },
    user: AuthUser,
  ) {
    requireOverseer(user, 'change a plot');
    const before = await this.prisma.plot.findUnique({ where: { id }, include: { farm: true } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Plot not found.');
    assertFarmAccess(user, before.farm);
    if (input.status === 'RETIRED') {
      const open = await this.prisma.cropCycle.count({
        where: { plotId: id, status: { notIn: ['CLOSED', 'ABANDONED'] } },
      });
      if (open > 0)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'A plot with a crop growing on it cannot be retired. Close the cycle first.',
        );
    }
    return this.prisma.$transaction(async (tx) => {
      const { farm: _farm, ...beforeRow } = before;
      const row = await tx.plot.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.areaM2 !== undefined ? { areaM2: input.areaM2 } : {}),
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.beds !== undefined ? { beds: input.beds } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.allowMultipleCycles !== undefined
            ? { allowMultipleCycles: input.allowMultipleCycles }
            : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
      });
      await this.audit.record(
        { action: 'PLOT_UPDATED', entityType: 'Plot', entityId: id, before: beforeRow, after: row },
        tx,
      );
      return row;
    });
  }

  // ------------------------------------------------------------------------------------------------ soil

  async soilRecords(
    q: {
      farmId?: string | undefined;
      plotId?: string | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const where: Prisma.SoilRecordWhereInput = {
      ...(q.farmId ? { farmId: q.farmId } : {}),
      ...(q.plotId ? { plotId: q.plotId } : {}),
      ...(scope ? { farm: { locationId: { in: scope } } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.soilRecord.count({ where }),
      this.prisma.soilRecord.findMany({
        where,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          plot: { select: { code: true, name: true } },
          applications: { include: { product: { select: { name: true, baseUom: true } } } },
        },
      }),
    ]);
    return {
      items: rows.map((r) => ({
        ...r,
        date: dateToBd(r.date),
        plotCode: r.plot.code,
        applications: r.applications.map((a) => ({
          id: a.id,
          productId: a.productId,
          productName: a.product.name,
          baseUom: a.product.baseUom,
          qtyBase: a.qtyBase,
          method: a.method,
          equipment: a.equipment,
        })),
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  /**
   * A soil observation, with any fertilizer or amendment put on. Each application leaves the farm's stock (FARM_USE) in the same
   * transaction, so a record that says 50 kg went on can never exist without the stock having left.
   */
  async createSoilRecord(
    input: {
      plotId: string;
      date: string;
      observation: string;
      operatorName?: string | undefined;
      testResultFileIds: string[];
      notes?: string | undefined;
      applications: {
        productId: string;
        batchId?: string | undefined;
        qtyBase: string;
        method?: string | undefined;
        equipment?: string | undefined;
      }[];
    },
    user: AuthUser,
  ) {
    const plot = await this.prisma.plot.findUnique({
      where: { id: input.plotId },
      include: { farm: true },
    });
    if (!plot) throw new AppError(ErrorCode.NOT_FOUND, 'Plot not found.');
    assertFarmAccess(user, plot.farm);
    if (input.date > businessDate())
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'A soil record cannot be dated in the future.',
      );
    if (input.testResultFileIds.length) {
      const n = await this.prisma.fileObject.count({
        where: { id: { in: input.testResultFileIds } },
      });
      if (n !== new Set(input.testResultFileIds).size)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'One of the files was not found. Upload it first.',
        );
    }
    const products = input.applications.length
      ? await this.prisma.product.findMany({
          where: { id: { in: input.applications.map((a) => a.productId) } },
        })
      : [];
    for (const a of input.applications) {
      const p = products.find((x) => x.id === a.productId);
      if (!p?.isActive || p.type !== 'INPUT')
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Only a farm input in use can be put on the soil.',
        );
    }
    return this.prisma.$transaction(async (tx) => {
      const rec = await tx.soilRecord.create({
        data: {
          farmId: plot.farmId,
          plotId: plot.id,
          date: bdToDate(input.date),
          observation: input.observation,
          testResultFileIds: input.testResultFileIds,
          operatorId: user.id,
          operatorName: input.operatorName ?? user.name,
          notes: input.notes ?? null,
          createdById: user.id,
        },
      });
      for (const a of input.applications) {
        const moves = await this.inventory.issue(tx, {
          type: 'FARM_USE',
          productId: a.productId,
          locationId: plot.farm.locationId,
          batchId: a.batchId ?? null,
          qty: a.qtyBase,
          refType: 'SoilRecord',
          refId: rec.id,
          reason: `Soil application, plot ${plot.code}`,
          createdById: user.id,
        });
        await tx.soilApplication.create({
          data: {
            soilRecordId: rec.id,
            productId: a.productId,
            batchId: moves.length === 1 ? moves[0]!.batchId : (a.batchId ?? null),
            qtyBase: a.qtyBase,
            method: a.method ?? null,
            equipment: a.equipment ?? null,
            stockMovementId: moves[0]?.id ?? null,
          },
        });
      }
      await this.audit.record(
        {
          action: 'SOIL_RECORD_CREATED',
          entityType: 'SoilRecord',
          entityId: rec.id,
          after: { plot: plot.code, date: input.date, applications: input.applications.length },
        },
        tx,
      );
      return { ...rec, date: dateToBd(rec.date) };
    });
  }

  // ------------------------------------------------------------------------------------------------ seed lots

  /** Lots of seed on hand where the caller works, with what is known about each (purity, germination, test date ...). */
  async seedLots(user: AuthUser) {
    const scope = locationScope(user);
    const rows = await this.prisma.batchBalance.findMany({
      where: {
        qty: { gt: 0 },
        ...(scope ? { locationId: { in: scope } } : {}),
        batch: { product: { category: { kind: 'SEED' } } },
      },
      include: {
        batch: {
          include: { product: { select: { id: true, name: true, sku: true, baseUom: true } } },
        },
        location: { select: { name: true } },
      },
      orderBy: [{ batch: { expiryDate: 'asc' } }, { batchId: 'asc' }],
      take: 200,
    });
    return {
      items: rows.map((r) => ({
        batchId: r.batchId,
        batchNo: r.batch.batchNo,
        productId: r.batch.product.id,
        productName: r.batch.product.name,
        baseUom: r.batch.product.baseUom,
        locationId: r.locationId,
        locationName: r.location.name,
        qty: r.qty,
        expiryDate: r.batch.expiryDate ? dateToBd(r.batch.expiryDate) : null,
        isBlocked: r.batch.isBlocked,
        purityPct: r.batch.purityPct,
        germinationRatePct: r.batch.germinationRatePct,
        testDate: r.batch.testDate ? dateToBd(r.batch.testDate) : null,
        dateOpened: r.batch.dateOpened ? dateToBd(r.batch.dateOpened) : null,
        seedSource: r.batch.seedSource,
        supplierContact: r.batch.supplierContact,
        propagationMaterial: r.batch.propagationMaterial,
        botanicalName: r.batch.botanicalName,
      })),
    };
  }

  /** What is known about a lot of seed. Only a batch of a SEED product has these. */
  async setSeedAttributes(batchId: string, body: object, user: AuthUser) {
    const input = body as Record<string, string | null | undefined>;
    const batch = await this.prisma.batch.findUnique({
      where: { id: batchId },
      include: { product: { include: { category: true } } },
    });
    if (!batch) throw new AppError(ErrorCode.NOT_FOUND, 'Batch not found.');
    // A farm manager can describe only a lot that has been held at their own farm.
    const scope = locationScope(user);
    if (
      scope &&
      (await this.prisma.batchBalance.count({ where: { batchId, locationId: { in: scope } } })) ===
        0
    )
      throw new AppError(ErrorCode.NOT_FOUND, 'Batch not found.');
    if (batch.product.category.kind !== 'SEED')
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Only a lot of seed has seed details.');
    const asDate = (x: string | null | undefined) =>
      x === undefined ? undefined : x === null ? null : bdToDate(x);
    const data: Prisma.BatchUpdateInput = {
      ...(input.purityPct !== undefined ? { purityPct: input.purityPct } : {}),
      ...(input.germinationRatePct !== undefined
        ? { germinationRatePct: input.germinationRatePct }
        : {}),
      ...(input.testDate !== undefined ? { testDate: asDate(input.testDate) } : {}),
      ...(input.dateOpened !== undefined ? { dateOpened: asDate(input.dateOpened) } : {}),
      ...(input.seedSource !== undefined ? { seedSource: input.seedSource } : {}),
      ...(input.supplierContact !== undefined ? { supplierContact: input.supplierContact } : {}),
      ...(input.propagationMaterial !== undefined
        ? { propagationMaterial: input.propagationMaterial }
        : {}),
      ...(input.botanicalName !== undefined ? { botanicalName: input.botanicalName } : {}),
    };
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.batch.update({ where: { id: batchId }, data });
      await this.audit.record(
        {
          action: 'SEED_LOT_UPDATED',
          entityType: 'Batch',
          entityId: batchId,
          before: {
            purityPct: batch.purityPct,
            germinationRatePct: batch.germinationRatePct,
            testDate: batch.testDate,
          },
          after: input,
        },
        tx,
      );
      return {
        batchId: row.id,
        batchNo: row.batchNo,
        purityPct: row.purityPct,
        germinationRatePct: row.germinationRatePct,
        testDate: row.testDate ? dateToBd(row.testDate) : null,
        dateOpened: row.dateOpened ? dateToBd(row.dateOpened) : null,
        seedSource: row.seedSource,
        supplierContact: row.supplierContact,
        propagationMaterial: row.propagationMaterial,
        botanicalName: row.botanicalName,
      };
    });
  }
}
