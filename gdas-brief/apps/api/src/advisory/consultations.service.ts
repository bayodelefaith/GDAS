import { Inject, Injectable } from '@nestjs/common';
import {
  type ConsultationLike,
  type FarmSizeUom,
  ErrorCode,
  businessDate,
  consultationProblems,
  formatBusinessDate,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { CatalogueService } from '../catalogue/catalogue.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { SettingsService } from '../settings/settings.service';
import type { DoseRequest } from './dose';
import { type OptionContext, type OptionInput, buildOptions } from './options';
import { ProblemMatcher } from './problem-matcher';
import { PriorUseService } from './prior-use.service';

type Db = Prisma.TransactionClient | PrismaService;
type Row = Prisma.ConsultationGetPayload<object>;

const INCLUDE = {
  customer: { select: { id: true, name: true, phone: true } },
  location: { select: { id: true, name: true, type: true } },
  crop: { select: { id: true, name: true } },
  stage: { select: { id: true, name: true } },
  species: { select: { id: true, name: true } },
  animalClass: { select: { id: true, name: true } },
  confirmedProblem: { select: { id: true, name: true, kind: true } },
} satisfies Prisma.ConsultationInclude;
type Full = Prisma.ConsultationGetPayload<{ include: typeof INCLUDE }>;

/** The fields an advisor fills in. Subject, place and number are fixed when the consultation starts. */
const EDITABLE = [
  'customerId',
  'farmId',
  'cropCycleId',
  'cropId',
  'stageId',
  'varietyText',
  'farmSize',
  'farmSizeUom',
  'plotSizeM2',
  'speciesId',
  'animalClassId',
  'animalCount',
  'avgWeightKg',
  'ageText',
  'extraSymptomsText',
  'photoFileIds',
  'severity',
  'spreadPct',
  'previousTreatmentsText',
  'plannedHarvestDate',
  'notes',
] as const;
type Fields = Record<(typeof EDITABLE)[number], unknown>;

const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
const asStr = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

@Injectable()
export class ConsultationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: SequencesService,
    private readonly settings: SettingsService,
    private readonly catalogue: CatalogueService,
    private readonly matcher: ProblemMatcher,
    private readonly priorUse: PriorUseService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** Demonstration content never reaches a real consultation in production (docs/05 §11.1). */
  private get hideDemo(): Prisma.ProblemWhereInput {
    return this.env.NODE_ENV === 'production' ? { isDemo: false } : {};
  }

  // ------------------------------------------------------------------------------------------------ views and access

  private async view(c: Full) {
    const {
      customer,
      location,
      crop,
      stage,
      species,
      animalClass,
      confirmedProblem,
      plannedHarvestDate,
      ...rest
    } = c;
    const advisor = await this.prisma.user.findUnique({
      where: { id: c.advisorId },
      select: { name: true },
    });
    return {
      ...rest,
      plannedHarvestDate: plannedHarvestDate ? dateToBd(plannedHarvestDate) : null,
      /** A farm consultation is held at a farm: no customer, no prescription document, and stock is read at the farm. */
      mode: location.type === 'FARM' ? ('FARM' as const) : ('STORE' as const),
      customerName: customer?.name ?? null,
      customerPhone: customer?.phone ?? null,
      locationName: location.name,
      cropName: crop?.name ?? null,
      stageName: stage?.name ?? null,
      speciesName: species?.name ?? null,
      animalClassName: animalClass?.name ?? null,
      confirmedProblemName: confirmedProblem?.name ?? null,
      advisorName: advisor?.name ?? null,
    };
  }

  private async load(id: string, user: AuthUser, db: Db = this.prisma): Promise<Full> {
    const c = await db.consultation.findUnique({ where: { id }, include: INCLUDE });
    const scope = locationScope(user);
    // A consultation at a place outside the caller's own is reported as missing, not forbidden.
    if (!c || (scope && !scope.includes(c.locationId)))
      throw new AppError(ErrorCode.NOT_FOUND, 'Consultation not found.');
    return c;
  }

  private draftOnly(c: Row) {
    if (c.status !== 'DRAFT')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This consultation is no longer open for changes.',
      );
  }

  private fieldsOf(c: Row): Fields {
    const out: Record<string, unknown> = {};
    for (const k of EDITABLE) {
      const v = (c as unknown as Record<string, unknown>)[k];
      out[k] =
        v instanceof Prisma.Decimal
          ? v.toString()
          : v instanceof Date
            ? dateToBd(v)
            : v === undefined
              ? null
              : v;
    }
    return out as Fields;
  }

  /** What must be true of the details as they will be stored. Returns the place's type. */
  private async check(subject: 'CROP' | 'ANIMAL', f: Fields, locationId: string, db: Db) {
    const issues = consultationProblems({ subject, ...(f as ConsultationLike) });
    if (issues.length)
      throw new AppError(ErrorCode.VALIDATION_FAILED, issues[0]!.message, { issues });
    const location = await db.location.findUnique({ where: { id: locationId } });
    if (!location?.isActive) throw new AppError(ErrorCode.NOT_FOUND, 'Location not found.');
    if (location.type !== 'STORE' && location.type !== 'FARM')
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Advice is given at a store or a farm.');
    if (f.customerId) {
      if (location.type === 'FARM')
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'A consultation at a farm has no customer.',
        );
      const customer = await db.customer.findUnique({ where: { id: String(f.customerId) } });
      if (!customer?.isActive) throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
    }
    if (f.cropCycleId) {
      const cycle = await db.cropCycle.findUnique({
        where: { id: String(f.cropCycleId) },
        select: { cropId: true, farm: { select: { locationId: true } } },
      });
      if (!cycle || cycle.farm.locationId !== locationId)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'That crop cycle is not at this farm.');
      if (subject === 'CROP' && f.cropId && cycle.cropId !== f.cropId)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'That crop cycle is for a different crop.');
    }
    if (subject === 'CROP') {
      const crop = await db.crop.findUnique({ where: { id: String(f.cropId) } });
      if (!crop?.isActive)
        throw new AppError(ErrorCode.NOT_FOUND, 'Crop not found, or switched off.');
      if (f.stageId) {
        const n = await db.cropStage.count({ where: { id: String(f.stageId), cropId: crop.id } });
        if (n === 0)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'That stage does not belong to this crop.',
          );
      }
    } else {
      const sp = await db.animalSpecies.findUnique({ where: { id: String(f.speciesId) } });
      if (!sp?.isActive)
        throw new AppError(ErrorCode.NOT_FOUND, 'Species not found, or switched off.');
      if (f.animalClassId) {
        const n = await db.animalClass.count({
          where: { id: String(f.animalClassId), speciesId: sp.id },
        });
        if (n === 0)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'That class does not belong to this species.',
          );
      }
    }
    const photos = (f.photoFileIds as string[] | null) ?? [];
    if (
      photos.length &&
      (await db.fileObject.count({ where: { id: { in: photos } } })) !== new Set(photos).size
    )
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'One of the photos was not found. Upload it first.',
      );
  }

  private data(f: Fields): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const k of EDITABLE)
      out[k] = k === 'plannedHarvestDate' && f[k] ? bdToDate(f[k] as string) : f[k];
    return out;
  }

  // ------------------------------------------------------------------------------------------------ reads

  async list(
    q: {
      status?: string | undefined;
      locationId?: string | undefined;
      customerId?: string | undefined;
      subject?: 'CROP' | 'ANIMAL' | undefined;
      mine?: string | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const where: Prisma.ConsultationWhereInput = {
      ...(scope ? { locationId: { in: scope } } : {}),
      ...(q.locationId ? { locationId: q.locationId } : {}),
      ...(q.status ? { status: q.status as Row['status'] } : {}),
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.subject ? { subject: q.subject } : {}),
      ...(q.mine === 'true' ? { advisorId: user.id } : {}),
    };
    // A caller cannot widen their own scope by naming another place.
    if (scope && q.locationId && !scope.includes(q.locationId)) where.locationId = { in: [] };
    const [total, rows] = await Promise.all([
      this.prisma.consultation.count({ where }),
      this.prisma.consultation.findMany({
        where,
        include: INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: await Promise.all(rows.map((r) => this.view(r))),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async get(id: string, user: AuthUser) {
    const c = await this.load(id, user);
    return { ...(await this.view(c)), repeatProblem: await this.repeatProblem(c) };
  }

  /**
   * "Same problem treated on 12 Nov 2026 with Spray A": the same customer was prescribed something for the same problem
   * within `advisory.repeatProblemWindowDays`. A hint for the advisor (it may mean the first treatment did not work); never a block.
   */
  private async repeatProblem(c: Full) {
    if (!c.customerId || !c.confirmedProblemId) return null;
    const days = await this.settings.getNumber('advisory.repeatProblemWindowDays');
    const from = new Date(bdToDate(businessDate()).getTime() - days * 86_400_000);
    const earlier = await this.prisma.prescription.findFirst({
      where: {
        status: 'ISSUED',
        issuedAt: { gte: from },
        consultation: {
          id: { not: c.id },
          customerId: c.customerId,
          confirmedProblemId: c.confirmedProblemId,
        },
      },
      orderBy: { issuedAt: 'desc' },
      include: { lines: { select: { productId: true }, orderBy: { sortOrder: 'asc' } } },
    });
    if (!earlier) return null;
    const names = await this.prisma.product.findMany({
      where: { id: { in: earlier.lines.map((l) => l.productId) } },
      select: { id: true, name: true },
    });
    const products = earlier.lines.map((l) => names.find((n) => n.id === l.productId)?.name ?? '');
    const on = dateToBd(earlier.issuedAt!);
    return {
      prescriptionId: earlier.id,
      prescriptionNumber: earlier.number,
      treatedOn: on,
      products,
      message: `Same problem treated on ${formatBusinessDate(on)} with ${products.join(', ')}.`,
    };
  }

  // ------------------------------------------------------------------------------------------------ writes

  async create(body: { locationId: string; subject: 'CROP' | 'ANIMAL' }, user: AuthUser) {
    const input = body as Record<string, unknown> & {
      locationId: string;
      subject: 'CROP' | 'ANIMAL';
    };
    const scope = locationScope(user);
    if (scope && !scope.includes(input.locationId))
      throw new AppError(ErrorCode.FORBIDDEN, 'You cannot start a consultation at that location.');
    const f: Record<string, unknown> = {};
    for (const k of EDITABLE) f[k] = input[k] ?? null;
    f.photoFileIds = input.photoFileIds ?? [];
    return this.prisma.$transaction(async (tx) => {
      await this.check(input.subject, f as Fields, input.locationId, tx);
      const row = await tx.consultation.create({
        data: {
          ...(this.data(f as Fields) as Prisma.ConsultationUncheckedCreateInput),
          number: await this.sequences.next(tx, 'consultation'),
          locationId: input.locationId,
          subject: input.subject,
          advisorId: user.id,
          symptomIds: (input.symptomIds as string[] | undefined) ?? [],
        },
        include: INCLUDE,
      });
      const view = await this.view(row);
      await this.audit.record(
        {
          action: 'CONSULTATION_CREATED',
          entityType: 'Consultation',
          entityId: row.id,
          after: view,
        },
        tx,
      );
      return view;
    });
  }

  /** An edit starts from the version the advisor saw; a stale one is refused so two people cannot overwrite each other. */
  async update(id: string, body: { version: number }, user: AuthUser) {
    const input = body as Record<string, unknown> & { version: number };
    return this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, user, tx);
      this.draftOnly(current);
      if (current.version !== input.version)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this consultation. Reload it and try again.',
          {
            currentVersion: current.version,
          },
        );
      const before = this.fieldsOf(current);
      const patch: Record<string, unknown> = {};
      for (const k of EDITABLE) if (input[k] !== undefined) patch[k] = input[k];
      // A different crop or species starts the matching again, and the old stage or class no longer applies.
      const hostChanged =
        (patch.cropId !== undefined && patch.cropId !== before.cropId) ||
        (patch.speciesId !== undefined && patch.speciesId !== before.speciesId);
      if (hostChanged) {
        if (patch.stageId === undefined) patch.stageId = null;
        if (patch.animalClassId === undefined) patch.animalClassId = null;
      }
      const merged = { ...before, ...patch } as Fields;
      if (JSON.stringify(merged) === JSON.stringify(before))
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Nothing was changed.');
      await this.check(current.subject, merged, current.locationId, tx);
      const moved = await tx.consultation.updateMany({
        where: { id, version: current.version },
        data: {
          ...(this.data(merged) as Prisma.ConsultationUncheckedUpdateManyInput),
          ...(hostChanged
            ? { symptomIds: [], suggestedProblems: [], confirmedProblemId: null }
            : {}),
          version: { increment: 1 },
        },
      });
      if (moved.count === 0)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this consultation. Reload it and try again.',
        );
      const after = await this.view(await this.load(id, user, tx));
      await this.audit.record(
        {
          action: 'CONSULTATION_UPDATED',
          entityType: 'Consultation',
          entityId: id,
          before: await this.view(current),
          after,
        },
        tx,
      );
      return after;
    });
  }

  // ------------------------------------------------------------------------------------------------ problems

  private hostWhere(c: Row): Prisma.ProblemHostWhereInput {
    return c.subject === 'CROP' ? { cropId: c.cropId } : { speciesId: c.speciesId };
  }

  /**
   * Suggests problems for the ticked symptoms (docs/05 §11.1). Saves the selection and what was suggested, so the record shows
   * what the advisor saw. This only assists: the advisor confirms one, or picks any problem for the host by hand.
   */
  async matchProblems(id: string, symptomIds: string[] | undefined, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const c = await this.load(id, user, tx);
      this.draftOnly(c);
      const chosen = [...new Set(symptomIds ?? c.symptomIds)];
      if (chosen.length) {
        const found = await tx.symptom.findMany({ where: { id: { in: chosen }, isActive: true } });
        if (found.length !== chosen.length)
          throw new AppError(
            ErrorCode.NOT_FOUND,
            'One of the symptoms was not found, or is switched off.',
          );
        if (found.some((s) => s.subject !== c.subject))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'A symptom here is for the other kind of consultation.',
          );
      }
      const problems = chosen.length
        ? await tx.problem.findMany({
            where: {
              subject: c.subject,
              isActive: true,
              hosts: { some: this.hostWhere(c) },
              ...this.hideDemo,
            },
            include: { symptoms: { where: { symptom: { isActive: true } } } },
          })
        : [];
      const matches = await this.matcher.match(
        chosen,
        problems.map((p) => ({
          id: p.id,
          name: p.name,
          symptoms: p.symptoms.map((s) => ({ symptomId: s.symptomId, weight: s.weight })),
        })),
      );
      const suggested = matches.map((m) => {
        const p = problems.find((x) => x.id === m.problemId)!;
        return { ...m, kind: p.kind, description: p.description, isDemo: p.isDemo };
      });
      await tx.consultation.update({
        where: { id },
        data: {
          symptomIds: chosen,
          suggestedProblems: suggested as unknown as Prisma.InputJsonValue,
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'CONSULTATION_MATCHED',
          entityType: 'Consultation',
          entityId: id,
          before: { symptomIds: c.symptomIds },
          after: {
            symptomIds: chosen,
            suggested: suggested.map((s) => ({ problemId: s.problemId, percent: s.percent })),
          },
        },
        tx,
      );
      return { matches: suggested, symptomIds: chosen, version: c.version + 1 };
    });
  }

  /** The advisor's decision. Any active problem that lists this crop or species is allowed, suggested or not. */
  async confirmProblem(id: string, problemId: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const c = await this.load(id, user, tx);
      this.draftOnly(c);
      const problem = await tx.problem.findFirst({
        where: {
          id: problemId,
          isActive: true,
          subject: c.subject,
          hosts: { some: this.hostWhere(c) },
          ...this.hideDemo,
        },
      });
      if (!problem)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'That problem is not one this crop or animal can have, or it is switched off.',
        );
      await tx.consultation.update({
        where: { id },
        data: { confirmedProblemId: problemId, version: { increment: 1 } },
      });
      const after = await this.view(await this.load(id, user, tx));
      await this.audit.record(
        {
          action: 'CONSULTATION_PROBLEM_CONFIRMED',
          entityType: 'Consultation',
          entityId: id,
          before: { confirmedProblemId: c.confirmedProblemId },
          after: { confirmedProblemId: problemId },
        },
        tx,
      );
      return { ...after, repeatProblem: await this.repeatProblem(await this.load(id, user, tx)) };
    });
  }

  // ------------------------------------------------------------------------------------------------ options

  /**
   * The ranked ways to treat the confirmed problem (docs/05 §11.4): for each active protocol that fits the crop or animal (and
   * stage or class), the dose for this farm or group, the stock here and elsewhere, substitutes, the price of the treatment,
   * and the warnings. Nothing is saved: the advisor picks from this to write a prescription.
   */
  /**
   * Everything needed to build options for a consultation: the protocols that fit, with stock, prices, history and the dose
   * request. Shared by the options list and by writing a prescription, so both work from the same facts.
   */
  async gatherFor(id: string, user: AuthUser) {
    const c = await this.load(id, user);
    this.draftOnly(c);
    if (!c.confirmedProblemId)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Confirm which problem it is before looking at options.',
      );
    const today = businessDate();

    let request: DoseRequest;
    if (c.subject === 'CROP') {
      if (!c.farmSize || !c.farmSizeUom)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Enter the farm size first.');
      request = {
        crop: {
          size: c.farmSize.toString(),
          uom: c.farmSizeUom as FarmSizeUom,
          ...(c.plotSizeM2 ? { plotSizeM2: c.plotSizeM2.toString() } : {}),
        },
      };
    } else {
      if (!c.animalCount)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Enter how many animals.');
      request = {
        animal: {
          count: c.animalCount,
          ...(c.avgWeightKg ? { avgWeightKg: c.avgWeightKg.toString() } : {}),
        },
      };
    }

    const protocols = await this.prisma.protocol.findMany({
      where: {
        problemId: c.confirmedProblemId,
        isActive: true,
        ...(c.subject === 'CROP' ? { cropId: c.cropId } : { speciesId: c.speciesId }),
        product: { isActive: true, type: 'INPUT' },
        ...(this.env.NODE_ENV === 'production' ? { isDemo: false } : {}),
      },
      include: { product: true },
    });
    // A protocol for named stages (or classes) applies only to those; one with none applies to any.
    const here = c.subject === 'CROP' ? c.stageId : c.animalClassId;
    const fitting = protocols.filter((p) => {
      const named = c.subject === 'CROP' ? p.stageIds : p.animalClassIds;
      return named.length === 0 || here === null || named.includes(here);
    });
    const productIds = [...new Set(fitting.map((p) => p.productId))];

    const [
      packs,
      prices,
      here_,
      elsewhere,
      batches,
      ingredientRows,
      prior,
      rotationWindowDays,
      knapsackLitres,
      sprayVolumeLPerHa,
    ] = await Promise.all([
      this.prisma.productPack.findMany({
        where: { productId: { in: productIds }, isActive: true },
      }),
      this.catalogue.currentPrices(productIds),
      this.prisma.stockBalance.findMany({
        where: { productId: { in: productIds }, locationId: c.locationId },
      }),
      this.prisma.stockBalance.findMany({
        where: {
          productId: { in: productIds },
          locationId: { not: c.locationId },
          qtyOnHand: { gt: 0 },
          location: { isActive: true },
        },
        include: { location: { select: { name: true } } },
      }),
      this.prisma.batchBalance.findMany({
        where: {
          locationId: c.locationId,
          qty: { gt: 0 },
          batch: {
            productId: { in: productIds },
            isBlocked: false,
            expiryDate: { gte: bdToDate(today) },
          },
        },
        include: { batch: { select: { productId: true, expiryDate: true } } },
      }),
      this.prisma.productIngredient.findMany({
        where: { productId: { in: productIds } },
        include: { activeIngredient: true },
      }),
      this.priorUse.forConsultation(c),
      this.settings.getNumber('advisory.rotationWindowDays'),
      this.settings.getNumber('advisory.defaultKnapsackLitres'),
      this.settings.getNumber('advisory.defaultSprayVolumeLPerHa'),
    ]);

    const substitutesOf = await this.substitutes(productIds, ingredientRows, c.locationId);

    const pickPack = (productId: string) => {
      const mine = packs.filter((k) => k.productId === productId);
      return (
        mine.find((k) => k.isDefaultSale) ??
        [...mine].sort((a, b) => a.unitsPerPack.comparedTo(b.unitsPerPack))[0] ??
        null
      );
    };
    const inputs: OptionInput[] = fitting.map((p) => {
      const pack = pickPack(p.productId);
      const priceMap = prices.get(p.productId);
      let packPrice: string | null = null;
      if (pack) {
        const exact = priceMap?.get(pack.id)?.sellingPrice;
        const perUnit = priceMap?.get(null)?.sellingPrice;
        packPrice = exact
          ? exact.toFixed(2)
          : perUnit
            ? perUnit.times(pack.unitsPerPack).toFixed(2)
            : null;
      }
      const expiries = batches
        .filter((b) => b.batch.productId === p.productId && b.batch.expiryDate)
        .map((b) => dateToBd(b.batch.expiryDate!))
        .sort();
      const named = c.subject === 'CROP' ? p.stageIds : p.animalClassIds;
      return {
        protocol: {
          id: p.id,
          efficacyRating: p.efficacyRating,
          isFirstLine: p.isFirstLine,
          stageSpecific: here !== null && named.includes(here),
          dosePerKnapsack: asStr(p.dosePerKnapsack),
          dosePerKnapsackUom: p.dosePerKnapsackUom,
          knapsackLitres: asStr(p.knapsackLitres),
          sprayVolumeLitresPerHa: asStr(p.sprayVolumeLitresPerHa),
          dosePerHa: asStr(p.dosePerHa),
          dosePerHaUom: p.dosePerHaUom,
          dosePerKgBw: asStr(p.dosePerKgBw),
          dosePerKgBwUom: p.dosePerKgBwUom,
          dosePerHead: asStr(p.dosePerHead),
          dosePerHeadUom: p.dosePerHeadUom,
          durationDays: p.durationDays,
          roundsRecommended: p.roundsRecommended,
          withdrawalDaysMeat: p.withdrawalDaysMeat ?? p.product.withdrawalDaysMeat,
          withdrawalDaysMilk: p.withdrawalDaysMilk ?? p.product.withdrawalDaysMilk,
          withdrawalDaysEggs: p.withdrawalDaysEggs ?? p.product.withdrawalDaysEggs,
          phiDays: p.phiDays,
          reiHours: p.reiHours,
          intervalDays: p.intervalDays,
          maxApplicationsPerSeason: p.maxApplicationsPerSeason,
          route: p.route,
          method: p.method,
          ppe: p.ppe,
          warnings: p.warnings,
          notes: p.notes,
          sourceRef: p.sourceRef,
          nextReviewDue: p.nextReviewDue ? dateToBd(p.nextReviewDue) : null,
          version: p.version,
          isDemo: p.isDemo,
        },
        product: {
          id: p.product.id,
          name: p.product.name,
          sku: p.product.sku,
          baseUom: p.product.baseUom,
          isRestricted: p.product.isRestricted,
        },
        pack: pack
          ? { id: pack.id, name: pack.name, unitsPerPack: pack.unitsPerPack.toString() }
          : null,
        packPrice,
        onHand: (
          here_.find((b) => b.productId === p.productId)?.qtyOnHand ?? new Prisma.Decimal(0)
        ).toString(),
        otherLocations: elsewhere
          .filter((b) => b.productId === p.productId)
          .map((b) => ({
            locationId: b.locationId,
            name: b.location.name,
            qtyOnHand: b.qtyOnHand.toString(),
          })),
        fefoExpiry: expiries[0] ?? null,
        moa: ingredientRows
          .filter((r) => r.productId === p.productId)
          .map((r) => ({
            scheme: r.activeIngredient.moaScheme,
            group: r.activeIngredient.moaGroup,
          })),
        prior: {
          used: prior.used,
          applicationsSoFar: prior.applicationsByProduct.get(p.productId) ?? 0,
        },
        substitutes: substitutesOf.get(p.productId) ?? [],
      };
    });

    return {
      c,
      today,
      inputs,
      packs,
      prices,
      ctx: {
        today,
        request,
        defaults: { knapsackLitres, sprayVolumeLPerHa },
        rotationWindowDays,
        plannedHarvestDate: c.plannedHarvestDate ? dateToBd(c.plannedHarvestDate) : null,
      } satisfies OptionContext,
    };
  }

  /**
   * The ranked ways to treat the confirmed problem (docs/05 §11.4): for each active protocol that fits the crop or animal (and
   * stage or class), the dose for this farm or group, the stock here and elsewhere, substitutes, the price of the treatment,
   * and the warnings. Nothing is saved: the advisor picks from this to write a prescription.
   */
  async options(id: string, user: AuthUser) {
    const { c, today, inputs, ctx } = await this.gatherFor(id, user);
    const { options, skipped } = buildOptions(inputs, ctx, (_i, e) => {
      if (e instanceof AppError) return e.message;
      throw e;
    });
    return {
      consultationId: c.id,
      problemId: c.confirmedProblemId,
      mode: (await this.view(c)).mode,
      today,
      options,
      skipped,
    };
  }

  /** Other active farm inputs with exactly the same active ingredients that are in stock at this place. */
  private async substitutes(
    productIds: string[],
    mine: { productId: string; activeIngredientId: string }[],
    locationId: string,
  ) {
    const out = new Map<
      string,
      { productId: string; name: string; qtyOnHand: string; baseUom: string }[]
    >();
    const setOf = (rows: { productId: string; activeIngredientId: string }[], id: string) =>
      rows
        .filter((r) => r.productId === id)
        .map((r) => r.activeIngredientId)
        .sort()
        .join(',');
    const ingredientIds = [...new Set(mine.map((r) => r.activeIngredientId))];
    if (ingredientIds.length === 0) return out;
    const related = await this.prisma.productIngredient.findMany({
      where: {
        activeIngredientId: { in: ingredientIds },
        productId: { notIn: productIds },
        product: { isActive: true, type: 'INPUT' },
      },
      select: { productId: true },
    });
    const candidateIds = [...new Set(related.map((r) => r.productId))];
    if (candidateIds.length === 0) return out;
    const [candidateRows, stock, candidates] = await Promise.all([
      this.prisma.productIngredient.findMany({ where: { productId: { in: candidateIds } } }),
      this.prisma.stockBalance.findMany({
        where: { productId: { in: candidateIds }, locationId, qtyOnHand: { gt: 0 } },
      }),
      this.prisma.product.findMany({
        where: { id: { in: candidateIds } },
        select: { id: true, name: true, baseUom: true },
      }),
    ]);
    for (const id of productIds) {
      const key = setOf(mine, id);
      if (!key) continue;
      const list = candidates
        .filter((p) => setOf(candidateRows, p.id) === key)
        .flatMap((p) => {
          const s = stock.find((b) => b.productId === p.id);
          return s
            ? [
                {
                  productId: p.id,
                  name: p.name,
                  qtyOnHand: s.qtyOnHand.toString(),
                  baseUom: p.baseUom,
                },
              ]
            : [];
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'en'));
      out.set(id, list);
    }
    return out;
  }

  // ------------------------------------------------------------------------------------------------ closing

  private async finish(
    id: string,
    status: 'CLOSED_NO_PRESCRIPTION' | 'CANCELLED',
    reason: string,
    user: AuthUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const c = await this.load(id, user, tx);
      this.draftOnly(c);
      await tx.consultation.update({
        where: { id },
        data: { status, closeReason: reason, version: { increment: 1 } },
      });
      const after = await this.view(await this.load(id, user, tx));
      await this.audit.record(
        {
          action: status === 'CANCELLED' ? 'CONSULTATION_CANCELLED' : 'CONSULTATION_CLOSED',
          entityType: 'Consultation',
          entityId: id,
          before: plain({ status: c.status }),
          after: { status },
          reason,
        },
        tx,
      );
      return after;
    });
  }

  /** The advisor gives no prescription (referred to a vet, product unavailable ...) and says why. */
  close(id: string, reason: string, user: AuthUser) {
    return this.finish(id, 'CLOSED_NO_PRESCRIPTION', reason, user);
  }
  cancel(id: string, reason: string, user: AuthUser) {
    return this.finish(id, 'CANCELLED', reason, user);
  }
}
