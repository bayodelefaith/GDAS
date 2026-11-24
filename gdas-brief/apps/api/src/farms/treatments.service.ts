import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type Moa,
  Role,
  type Warning,
  businessDate,
  buildWarnings,
  convertDose,
  dec,
  doNotMixConflicts,
  isCycleActive,
  needsAdminConfirmation,
  requiresAcknowledgement,
  rotationConflict,
  stockStatus,
  treatmentQtyBase,
  type CompleteTreatmentInput,
  type CreateTreatmentInput,
  type CropCycleStatusName,
} from '@gdas/shared';
import { ConsultationsService } from '../advisory/consultations.service';
import { PriorUseService } from '../advisory/prior-use.service';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { type $Enums, Prisma } from '../generated/prisma/client';
import { InventoryService } from '../inventory/inventory.service';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { SettingsService } from '../settings/settings.service';
import { assertFarmAccess, requireOverseer } from './farm-access';

type Db = Prisma.TransactionClient | PrismaService;
type StoredWarning = Warning & { acknowledgedById?: string; acknowledgedAt?: string };

const INCLUDE = {
  product: { select: { id: true, name: true, baseUom: true } },
  cropCycle: {
    select: {
      id: true,
      number: true,
      status: true,
      cropId: true,
      plotId: true,
      expectedHarvestDate: true,
      farmId: true,
      crop: { select: { name: true } },
      farm: { select: { id: true, name: true, locationId: true, managerUserId: true } },
    },
  },
} satisfies Prisma.TreatmentInclude;
type Full = Prisma.TreatmentGetPayload<{ include: typeof INCLUDE }>;

const KIND_LABEL: Record<string, string> = {
  FOLIAR: 'Foliar feed',
  FERTILIZER_PELLET: 'Fertilizer pellets',
  FUNGICIDE: 'Fungicide',
  INSECTICIDE: 'Insecticide',
  HERBICIDE: 'Herbicide',
  NEMATICIDE: 'Nematicide',
  GROWTH_BOOSTER: 'Growth booster',
  OTHER: 'Treatment',
};
const taskTypeOf = (kind: string): 'SPRAY' | 'FERTILIZE' | 'OTHER' =>
  kind === 'FERTILIZER_PELLET' || kind === 'GROWTH_BOOSTER'
    ? 'FERTILIZE'
    : kind === 'OTHER'
      ? 'OTHER'
      : 'SPRAY';

/** What the checks found for one treatment, before anything is saved. */
interface Prepared {
  cycle: Full['cropCycle'];
  product: { id: string; name: string; baseUom: string; isRestricted: boolean };
  plotIds: string[];
  qtyBase: string;
  warnings: Warning[];
  stock: { status: string; onHand: string };
}

/**
 * Sprays and fertilizer applications on a crop cycle (docs/modules/farms.md §2). A treatment is planned (no stock moves, a task
 * appears on the calendar) or done (the product leaves the farm's stock, `FARM_USE`, in the same transaction). The safety
 * checks are the Advisory rules: pre-harvest interval, maximum applications, rotation of mechanism of action, do-not-mix.
 * Quantities only: nothing here carries money.
 */
@Injectable()
export class TreatmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
    private readonly sequences: SequencesService,
    private readonly settings: SettingsService,
    private readonly priorUse: PriorUseService,
    private readonly consultations: ConsultationsService,
  ) {}

  // ------------------------------------------------------------------------------------------------ views

  private async plotCodes(ids: string[], db: Db = this.prisma): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await db.plot.findMany({
      where: { id: { in: unique } },
      select: { id: true, code: true },
    });
    return new Map(rows.map((p) => [p.id, p.code]));
  }

  private view(t: Full, codes: Map<string, string>) {
    const { product, cropCycle, appliedAt, plannedFor, ...rest } = t;
    return {
      ...rest,
      appliedDate: dateToBd(appliedAt),
      plannedFor: plannedFor ? dateToBd(plannedFor) : null,
      productName: product.name,
      baseUom: product.baseUom,
      cycleNumber: cropCycle.number,
      cropName: cropCycle.crop.name,
      farmId: cropCycle.farmId,
      farmName: cropCycle.farm.name,
      plotCodes: t.plotIds.map((id) => codes.get(id) ?? id),
    };
  }

  private async load(id: string, user: AuthUser, db: Db = this.prisma): Promise<Full> {
    const t = await db.treatment.findUnique({ where: { id }, include: INCLUDE });
    if (!t) throw new AppError(ErrorCode.NOT_FOUND, 'Treatment not found.');
    assertFarmAccess(user, t.cropCycle.farm);
    return t;
  }

  async list(
    q: {
      cropCycleId?: string | undefined;
      farmId?: string | undefined;
      status?: 'PLANNED' | 'DONE' | 'CANCELLED' | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const where: Prisma.TreatmentWhereInput = {
      cropCycle: {
        ...(scope ? { farm: { locationId: { in: scope } } } : {}),
        ...(q.farmId ? { farmId: q.farmId } : {}),
      },
      ...(q.cropCycleId ? { cropCycleId: q.cropCycleId } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.treatment.count({ where }),
      this.prisma.treatment.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ appliedAt: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    const codes = await this.plotCodes(rows.flatMap((r) => r.plotIds));
    return {
      items: rows.map((r) => this.view(r, codes)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async get(id: string, user: AuthUser) {
    const t = await this.load(id, user);
    return this.view(t, await this.plotCodes(t.plotIds));
  }

  // ------------------------------------------------------------------------------------------------ the safety checks

  private async prepare(
    cycleId: string,
    input: {
      plotIds?: string[] | undefined;
      productId: string;
      batchId?: string | undefined;
      dosePerKnapsack?: string | undefined;
      dosePerKnapsackUom?: string | undefined;
      knapsacks?: string | undefined;
      qtyUsedBase?: string | undefined;
    },
    on: string,
    user: AuthUser,
    exceptTreatmentId?: string,
  ): Promise<Prepared> {
    const cycle = await this.prisma.cropCycle.findUnique({
      where: { id: cycleId },
      select: INCLUDE.cropCycle.select,
    });
    if (!cycle) throw new AppError(ErrorCode.NOT_FOUND, 'Crop cycle not found.');
    assertFarmAccess(user, cycle.farm);
    if (!isCycleActive(cycle.status as CropCycleStatusName))
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This crop cycle is closed, so no more treatments can be recorded on it.',
      );
    const product = await this.prisma.product.findUnique({
      where: { id: input.productId },
      select: {
        id: true,
        name: true,
        baseUom: true,
        isRestricted: true,
        isActive: true,
        type: true,
      },
    });
    if (!product?.isActive || product.type !== 'INPUT')
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Only a farm input in use can be applied to a crop.',
      );

    const plotIds = [...new Set(input.plotIds?.length ? input.plotIds : [cycle.plotId])];
    const plots = await this.prisma.plot.count({
      where: { id: { in: plotIds }, farmId: cycle.farmId },
    });
    if (plots !== plotIds.length)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A plot named here is not on this farm.');

    if (input.batchId) {
      const batch = await this.prisma.batch.findUnique({
        where: { id: input.batchId },
        select: { productId: true },
      });
      if (batch?.productId !== product.id)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'That lot is not a lot of this product.');
    }

    // How much product: knapsacks times the dose in each, in the product's own unit; or what the person said was used.
    let qtyBase: string | null;
    if (input.knapsacks && input.dosePerKnapsack && input.dosePerKnapsackUom) {
      let toBase;
      try {
        toBase = convertDose(1, input.dosePerKnapsackUom, product.baseUom);
      } catch (e) {
        throw new AppError(ErrorCode.VALIDATION_FAILED, (e as Error).message);
      }
      qtyBase = treatmentQtyBase(input.knapsacks, input.dosePerKnapsack, toBase);
    } else {
      qtyBase = input.qtyUsedBase ?? null;
    }
    if (!qtyBase || dec(qtyBase).lte(0))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Say how much product is used: the knapsacks and the dose in each, or the quantity.',
      );

    const warnings = await this.warningsFor(cycle, product, qtyBase, on, exceptTreatmentId);
    const balance = await this.prisma.stockBalance.findUnique({
      where: { productId_locationId: { productId: product.id, locationId: cycle.farm.locationId } },
      select: { qtyOnHand: true },
    });
    const onHand = (balance?.qtyOnHand ?? dec(0)).toString();
    return {
      cycle,
      product,
      plotIds,
      qtyBase,
      warnings,
      stock: { status: stockStatus(onHand, qtyBase), onHand },
    };
  }

  private async warningsFor(
    cycle: Full['cropCycle'],
    product: { id: string; name: string; isRestricted: boolean },
    qtyBase: string,
    on: string,
    exceptTreatmentId: string | undefined,
  ): Promise<Warning[]> {
    const [protocols, ingredients, prior, rotationDays, sameDay, pairs, expiries, balance] =
      await Promise.all([
        this.prisma.protocol.findMany({
          where: {
            productId: product.id,
            isActive: true,
            subject: 'CROP',
            OR: [{ cropId: cycle.cropId }, { cropId: null }],
          },
          select: { phiDays: true, maxApplicationsPerSeason: true },
        }),
        this.prisma.productIngredient.findMany({
          where: { productId: product.id },
          include: { activeIngredient: true },
        }),
        this.priorUse.forCycle(cycle.id, exceptTreatmentId),
        this.settings.getNumber('advisory.rotationWindowDays'),
        this.prisma.treatment.findMany({
          where: {
            cropCycleId: cycle.id,
            appliedAt: bdToDate(on),
            status: { in: ['DONE', 'PLANNED'] },
            ...(exceptTreatmentId ? { id: { not: exceptTreatmentId } } : {}),
          },
          select: { id: true, productId: true, product: { select: { name: true } } },
        }),
        this.prisma.doNotMix.findMany(),
        this.prisma.batchBalance.findMany({
          where: {
            locationId: cycle.farm.locationId,
            qty: { gt: 0 },
            batch: { productId: product.id, isBlocked: false, expiryDate: { gte: bdToDate(on) } },
          },
          include: { batch: { select: { expiryDate: true } } },
        }),
        this.prisma.stockBalance.findUnique({
          where: {
            productId_locationId: { productId: product.id, locationId: cycle.farm.locationId },
          },
          select: { qtyOnHand: true },
        }),
      ]);

    // The most careful figure among the protocols that apply to this product on this crop.
    const phis = protocols.map((p) => p.phiDays).filter((n): n is number => n !== null);
    const maxes = protocols
      .map((p) => p.maxApplicationsPerSeason)
      .filter((n): n is number => n !== null);
    const mine: Moa[] = ingredients.map((i) => ({
      scheme: i.activeIngredient.moaScheme,
      group: i.activeIngredient.moaGroup,
    }));

    // Other products going on the same day, whose ingredients must not be mixed with these.
    const others = sameDay.filter((t) => t.productId !== product.id);
    const otherIngredients = others.length
      ? await this.prisma.productIngredient.findMany({
          where: { productId: { in: others.map((o) => o.productId) } },
        })
      : [];
    const conflicts = doNotMixConflicts(
      [
        { lineId: 'this', ingredientIds: ingredients.map((i) => i.activeIngredientId) },
        ...others.map((o) => ({
          lineId: o.id,
          ingredientIds: otherIngredients
            .filter((x) => x.productId === o.productId)
            .map((x) => x.activeIngredientId),
        })),
      ],
      pairs.map((p) => [p.ingredientAId, p.ingredientBId] as const),
    );
    const mixWith = [
      ...new Set(
        conflicts.flatMap((c) =>
          c.lineA === 'this' ? [c.lineB] : c.lineB === 'this' ? [c.lineA] : [],
        ),
      ),
    ].map((id) => others.find((o) => o.id === id)!.product.name);

    const expiry = expiries
      .map((b) => (b.batch.expiryDate ? dateToBd(b.batch.expiryDate) : null))
      .filter((d): d is string => d !== null)
      .sort()[0];

    return buildWarnings({
      today: on,
      stock: stockStatus((balance?.qtyOnHand ?? dec(0)).toString(), qtyBase),
      phiDays: phis.length ? Math.max(...phis) : null,
      plannedHarvestDate: cycle.expectedHarvestDate ? dateToBd(cycle.expectedHarvestDate) : null,
      applicationsSoFar: prior.applicationsByProduct.get(product.id) ?? 0,
      maxApplicationsPerSeason: maxes.length ? Math.min(...maxes) : null,
      rotationConflict: mine.some((m) => rotationConflict(m, prior.used, on, rotationDays)),
      doNotMixWith: mixWith,
      isRestricted: product.isRestricted,
      fefoExpiry: expiry ?? null,
    });
  }

  /** The warnings and the quantity for a treatment as described, without saving anything. */
  async check(cycleId: string, input: CreateTreatmentInput, user: AuthUser) {
    const on = input.appliedDate ?? input.plannedFor!;
    const p = await this.prepare(cycleId, input, on, user);
    return {
      qtyUsedBase: dec(p.qtyBase).toString(),
      baseUom: p.product.baseUom,
      stock: p.stock,
      requiresAdmin: p.warnings.some(needsAdminConfirmation),
      warnings: p.warnings.map((w) => ({ ...w, needsTick: requiresAcknowledgement(w) })),
    };
  }

  /** Each warning that needs a tick must be ticked; a restricted product is recorded as done by an Admin only. */
  private enforce(
    warnings: Warning[],
    acknowledgements: string[],
    user: AuthUser,
    recordingNow: boolean,
  ) {
    const missing = warnings
      .filter(requiresAcknowledgement)
      .filter((w) => !acknowledgements.includes(w.code))
      .map((w) => ({ code: w.code, message: w.message }));
    if (missing.length)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Tick each warning to say you have read it.',
        {
          missing,
        },
      );
    if (recordingNow && warnings.some(needsAdminConfirmation) && user.role !== Role.ADMIN)
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'This is a restricted product. An Admin has to confirm the treatment before it is recorded.',
      );
  }

  private stored(warnings: Warning[], acknowledgements: string[], user: AuthUser): StoredWarning[] {
    const now = new Date().toISOString();
    return warnings.map((w) =>
      requiresAcknowledgement(w) && acknowledgements.includes(w.code)
        ? { ...w, acknowledgedById: user.id, acknowledgedAt: now }
        : w,
    );
  }

  // ------------------------------------------------------------------------------------------------ record, plan, complete, cancel, void

  async create(cycleId: string, input: CreateTreatmentInput, user: AuthUser) {
    const today = businessDate();
    const planned = Boolean(input.plannedFor);
    const on = (planned ? input.plannedFor : input.appliedDate)!;
    if (planned && on < today)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A planned treatment cannot be in the past.');
    if (!planned && on > today)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'A treatment that was done cannot be dated in the future. Plan it instead.',
      );
    const p = await this.prepare(cycleId, input, on, user);
    this.enforce(p.warnings, input.acknowledgements, user, !planned);
    const warnings = this.stored(p.warnings, input.acknowledgements, user);
    const operatorName = input.operatorName ?? user.name;

    return this.prisma.$transaction(async (tx) => {
      const row = await tx.treatment.create({
        data: {
          number: await this.sequences.next(tx, 'treatment'),
          cropCycleId: p.cycle.id,
          plotIds: p.plotIds,
          appliedAt: bdToDate(on),
          kind: input.kind,
          productId: p.product.id,
          batchId: input.batchId ?? null,
          dosePerKnapsack: input.dosePerKnapsack ?? null,
          dosePerKnapsackUom: (input.dosePerKnapsackUom as $Enums.Uom | undefined) ?? null,
          knapsacks: input.knapsacks ?? null,
          qtyUsedBase: p.qtyBase,
          problemId: input.problemId ?? null,
          problemText: input.problemText ?? null,
          infestationSeverity: input.infestationSeverity ?? null,
          operatorId: user.id,
          operatorName,
          consultationId: input.consultationId ?? null,
          warnings: warnings as unknown as Prisma.InputJsonValue,
          notes: input.notes ?? null,
          isPlanned: planned,
          plannedFor: planned ? bdToDate(on) : null,
          status: planned ? 'PLANNED' : 'DONE',
          createdById: user.id,
        },
        include: INCLUDE,
      });
      if (planned) {
        await tx.farmTask.create({
          data: {
            farmId: p.cycle.farmId,
            plotId: p.plotIds[0] ?? null,
            cropCycleId: p.cycle.id,
            title: `${KIND_LABEL[input.kind] ?? 'Treatment'}: ${p.product.name}`,
            type: taskTypeOf(input.kind),
            dueDate: bdToDate(on),
            sourceType: 'Treatment',
            sourceId: row.id,
            createdById: user.id,
          },
        });
      } else {
        await this.postStock(tx, row, p, user);
      }
      const fresh = await tx.treatment.findUniqueOrThrow({
        where: { id: row.id },
        include: INCLUDE,
      });
      const view = this.view(fresh, await this.plotCodes(fresh.plotIds, tx));
      await this.audit.record(
        {
          action: planned ? 'TREATMENT_PLANNED' : 'TREATMENT_RECORDED',
          entityType: 'Treatment',
          entityId: row.id,
          after: view,
        },
        tx,
      );
      return view;
    });
  }

  /** The product leaves the farm's stock. A lot named is used; otherwise the one that expires first. */
  private async postStock(
    tx: Prisma.TransactionClient,
    t: { id: string; number: string; batchId: string | null },
    p: Prepared,
    user: AuthUser,
  ) {
    const moves = await this.inventory.issue(tx, {
      type: 'FARM_USE',
      productId: p.product.id,
      locationId: p.cycle.farm.locationId,
      batchId: t.batchId,
      qty: p.qtyBase,
      refType: 'Treatment',
      refId: t.id,
      reason: `Treatment ${t.number}, ${p.product.name}`,
      createdById: user.id,
    });
    await tx.treatment.update({
      where: { id: t.id },
      data: {
        stockMovementId: moves[0]?.id ?? null,
        batchId: moves.length === 1 ? moves[0]!.batchId : t.batchId,
      },
    });
  }

  async complete(id: string, body: CompleteTreatmentInput, user: AuthUser) {
    const t = await this.load(id, user);
    if (t.status !== 'PLANNED')
      throw new AppError(ErrorCode.INVALID_STATE, 'Only a planned treatment can be marked done.');
    if (body.appliedDate > businessDate())
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'A treatment that was done cannot be dated in the future.',
      );
    // What was actually used replaces the plan; anything left out stays as planned.
    const dosed = Boolean(body.knapsacks && body.dosePerKnapsack && body.dosePerKnapsackUom);
    const planDosed = Boolean(t.knapsacks && t.dosePerKnapsack && t.dosePerKnapsackUom);
    const batchId = body.batchId ?? t.batchId ?? undefined;
    let dose: {
      knapsacks?: string;
      dosePerKnapsack?: string;
      dosePerKnapsackUom?: string;
      qtyUsedBase?: string;
    };
    if (dosed)
      dose = {
        knapsacks: body.knapsacks!,
        dosePerKnapsack: body.dosePerKnapsack!,
        dosePerKnapsackUom: body.dosePerKnapsackUom!,
      };
    else if (body.qtyUsedBase) dose = { qtyUsedBase: body.qtyUsedBase };
    else if (planDosed)
      dose = {
        knapsacks: t.knapsacks!.toString(),
        dosePerKnapsack: t.dosePerKnapsack!.toString(),
        dosePerKnapsackUom: t.dosePerKnapsackUom!,
      };
    else dose = { qtyUsedBase: t.qtyUsedBase.toString() };
    const merged = { plotIds: t.plotIds, productId: t.productId, batchId, ...dose };
    const p = await this.prepare(t.cropCycleId, merged, body.appliedDate, user, t.id);
    this.enforce(p.warnings, body.acknowledgements, user, true);
    const warnings = this.stored(p.warnings, body.acknowledgements, user);

    return this.prisma.$transaction(async (tx) => {
      // Claim it, so two people pressing "done" cannot take the stock twice.
      const claimed = await tx.treatment.updateMany({
        where: { id, status: 'PLANNED' },
        data: {
          status: 'DONE',
          appliedAt: bdToDate(body.appliedDate),
          batchId: batchId ?? null,
          knapsacks: dose.knapsacks ?? null,
          dosePerKnapsack: dose.dosePerKnapsack ?? null,
          dosePerKnapsackUom: (dose.dosePerKnapsackUom as $Enums.Uom | undefined) ?? null,
          qtyUsedBase: p.qtyBase,
          operatorId: user.id,
          operatorName: body.operatorName ?? user.name,
          warnings: warnings as unknown as Prisma.InputJsonValue,
          ...(body.notes ? { notes: body.notes } : {}),
        },
      });
      if (claimed.count === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'This treatment was already dealt with.');
      await this.postStock(tx, { id, number: t.number, batchId: batchId ?? null }, p, user);
      await tx.farmTask.updateMany({
        where: { sourceType: 'Treatment', sourceId: id, status: 'OPEN' },
        data: { status: 'DONE', completedAt: new Date(), completedById: user.id },
      });
      const fresh = await tx.treatment.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      const view = this.view(fresh, await this.plotCodes(fresh.plotIds, tx));
      await this.audit.record(
        {
          action: 'TREATMENT_COMPLETED',
          entityType: 'Treatment',
          entityId: id,
          before: { status: 'PLANNED', qtyUsedBase: t.qtyUsedBase.toString() },
          after: view,
        },
        tx,
      );
      return view;
    });
  }

  /** A plan that will not happen. Nothing was taken from stock, so nothing is put back. */
  async cancel(id: string, reason: string, user: AuthUser) {
    const t = await this.load(id, user);
    if (t.status !== 'PLANNED')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Only a planned treatment can be cancelled. One already done is voided by an Admin or Operations Manager.',
      );
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.treatment.updateMany({
        where: { id, status: 'PLANNED' },
        data: {
          status: 'CANCELLED',
          notes: [t.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n'),
        },
      });
      if (claimed.count === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'This treatment was already dealt with.');
      await tx.farmTask.updateMany({
        where: { sourceType: 'Treatment', sourceId: id, status: 'OPEN' },
        data: { status: 'CANCELLED' },
      });
      const fresh = await tx.treatment.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      const view = this.view(fresh, await this.plotCodes(fresh.plotIds, tx));
      await this.audit.record(
        {
          action: 'TREATMENT_CANCELLED',
          entityType: 'Treatment',
          entityId: id,
          before: { status: 'PLANNED' },
          after: { status: 'CANCELLED' },
          reason,
        },
        tx,
      );
      return view;
    });
  }

  /**
   * A treatment recorded in error. The stock it used goes back by reversing movements (the ledger is never edited), and it no
   * longer counts toward the season's applications.
   */
  async voidTreatment(id: string, reason: string, user: AuthUser) {
    requireOverseer(user, 'void a treatment that was recorded as done');
    const t = await this.load(id, user);
    if (t.status !== 'DONE')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Only a treatment recorded as done can be voided.',
      );
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.treatment.updateMany({
        where: { id, status: 'DONE' },
        data: {
          status: 'CANCELLED',
          notes: [t.notes, `Voided: ${reason}`].filter(Boolean).join('\n'),
        },
      });
      if (claimed.count === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'This treatment was already voided.');
      const moves = await tx.stockMovement.findMany({
        where: { refType: 'Treatment', refId: id, type: 'FARM_USE' },
        select: { id: true },
      });
      const reversed = new Set(
        (
          await tx.stockMovement.findMany({
            where: { reversalOfId: { in: moves.map((m) => m.id) } },
            select: { reversalOfId: true },
          })
        ).map((r) => r.reversalOfId),
      );
      for (const m of moves.filter((x) => !reversed.has(x.id)))
        await this.inventory.reverse(tx, m.id, {
          reason: `Treatment ${t.number} voided: ${reason}`,
          createdById: user.id,
        });
      const fresh = await tx.treatment.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      const view = this.view(fresh, await this.plotCodes(fresh.plotIds, tx));
      await this.audit.record(
        {
          action: 'TREATMENT_VOIDED',
          entityType: 'Treatment',
          entityId: id,
          before: { status: 'DONE', qtyUsedBase: t.qtyUsedBase.toString() },
          after: { status: 'CANCELLED', stockReturned: moves.length },
          reason,
        },
        tx,
      );
      return view;
    });
  }

  // ------------------------------------------------------------------------------------------------ farm-mode advice

  /**
   * Starts an Advisory consultation for a crop cycle at its farm (docs/modules/farms.md §2, advisory.md "farm mode"). The crop,
   * the plot's area and the expected harvest come from the cycle; the advisor adds the symptoms and carries on in Advisory.
   * The treatments already done on the cycle feed its rotation and maximum-applications warnings.
   */
  async startAdvice(cycleId: string, user: AuthUser) {
    const cycle = await this.prisma.cropCycle.findUnique({
      where: { id: cycleId },
      include: { farm: true, plot: { select: { areaM2: true } } },
    });
    if (!cycle) throw new AppError(ErrorCode.NOT_FOUND, 'Crop cycle not found.');
    assertFarmAccess(user, cycle.farm);
    if (!isCycleActive(cycle.status as CropCycleStatusName))
      throw new AppError(ErrorCode.INVALID_STATE, 'This crop cycle is closed.');
    return this.consultations.create(
      {
        locationId: cycle.farm.locationId,
        subject: 'CROP',
        farmId: cycle.farmId,
        cropCycleId: cycle.id,
        cropId: cycle.cropId,
        ...(cycle.varietyText ? { varietyText: cycle.varietyText } : {}),
        farmSize: cycle.plot.areaM2.toString(),
        farmSizeUom: 'M2',
        ...(cycle.expectedHarvestDate
          ? { plannedHarvestDate: dateToBd(cycle.expectedHarvestDate) }
          : {}),
        symptomIds: [],
        photoFileIds: [],
      } as Parameters<ConsultationsService['create']>[0],
      user,
    );
  }
}
