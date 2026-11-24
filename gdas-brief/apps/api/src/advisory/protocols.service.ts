import { Injectable } from '@nestjs/common';
import {
  type ProtocolLike,
  ErrorCode,
  businessDate,
  nextReviewDue,
  protocolProblems,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { noOutcomes, outcomeStats } from './outcome-stats';
import { type DoseProtocol, type DoseRequest, assertUnitsFit, computeDose } from './dose';

type Db = Prisma.TransactionClient | PrismaService;
type Row = Prisma.ProtocolGetPayload<object>;

/** The fields a person edits. Everything else on a protocol (version, review dates, who created it) is set by the server. */
const EDITABLE = [
  'problemId',
  'cropId',
  'speciesId',
  'stageIds',
  'animalClassIds',
  'productId',
  'efficacyRating',
  'isFirstLine',
  'dosePerKnapsack',
  'dosePerKnapsackUom',
  'knapsackLitres',
  'sprayVolumeLitresPerHa',
  'dosePerHa',
  'dosePerHaUom',
  'dosePerKgBw',
  'dosePerKgBwUom',
  'dosePerHead',
  'dosePerHeadUom',
  'route',
  'durationDays',
  'intervalDays',
  'roundsRecommended',
  'maxApplicationsPerSeason',
  'phiDays',
  'reiHours',
  'withdrawalDaysMeat',
  'withdrawalDaysMilk',
  'withdrawalDaysEggs',
  'method',
  'ppe',
  'warnings',
  'notes',
  'sourceRef',
  'isActive',
] as const;
type Editable = Record<(typeof EDITABLE)[number], unknown>;

const INCLUDE = {
  problem: { select: { id: true, name: true, kind: true } },
  crop: { select: { id: true, name: true } },
  species: { select: { id: true, name: true } },
  product: { select: { id: true, name: true, sku: true, baseUom: true, isRestricted: true } },
} satisfies Prisma.ProtocolInclude;
type Full = Prisma.ProtocolGetPayload<{ include: typeof INCLUDE }>;

const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

@Injectable()
export class ProtocolsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  // ------------------------------------------------------------------------------------------------ views

  private view(p: Full, today = businessDate()) {
    const { problem, crop, species, product, reviewedAt, nextReviewDue: due, ...rest } = p;
    return {
      ...rest,
      reviewedAt: reviewedAt ? dateToBd(reviewedAt) : null,
      nextReviewDue: due ? dateToBd(due) : null,
      reviewOverdue: due ? dateToBd(due) < today : false,
      problemName: problem.name,
      problemKind: problem.kind,
      hostName: crop?.name ?? species?.name ?? '',
      productName: product.name,
      productSku: product.sku,
      productBaseUom: product.baseUom,
      productIsRestricted: product.isRestricted,
    };
  }

  private async load(id: string, db: Db = this.prisma): Promise<Full> {
    const p = await db.protocol.findUnique({ where: { id }, include: INCLUDE });
    if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Protocol not found.');
    return p;
  }

  /** A protocol as the plain editable fields, decimals as strings: the shape that merges with an edit and is validated. */
  private fieldsOf(row: Row): Editable {
    const out: Record<string, unknown> = {};
    for (const k of EDITABLE) {
      const v = (row as unknown as Record<string, unknown>)[k];
      out[k] = v instanceof Prisma.Decimal ? v.toString() : v === undefined ? null : v;
    }
    return out as Editable;
  }

  // ------------------------------------------------------------------------------------------------ rules

  /**
   * Everything that must be true of a protocol as it will be stored: the field rules shared with the request check, the
   * problem and host agreeing, stages and classes belonging to the host, the product being a real input, units that
   * convert, and no second protocol for the same problem, host, product and stages.
   */
  private async check(f: Editable, db: Db, selfId?: string): Promise<'CROP' | 'ANIMAL'> {
    const like = f as unknown as ProtocolLike;
    const issues = protocolProblems(like);
    if (issues.length)
      throw new AppError(ErrorCode.VALIDATION_FAILED, issues[0]!.message, { issues });
    const subject = f.cropId ? 'CROP' : 'ANIMAL';

    const problem = await db.problem.findUnique({
      where: { id: String(f.problemId) },
      include: { hosts: true },
    });
    if (!problem) throw new AppError(ErrorCode.NOT_FOUND, 'Problem not found.');
    if (!problem.isActive)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'That problem is switched off. Switch it on first.',
      );
    if (problem.subject !== subject)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `That is a ${problem.subject === 'CROP' ? 'crop' : 'animal'} problem, so the protocol must be for a ${problem.subject === 'CROP' ? 'crop' : 'animal species'}.`,
      );
    const hostId = String(f.cropId ?? f.speciesId);
    if (!problem.hosts.some((h) => (h.cropId ?? h.speciesId) === hostId))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'That problem is not listed as affecting this crop or animal. Add it to the problem first.',
      );

    const stageIds = (f.stageIds as string[]) ?? [];
    const classIds = (f.animalClassIds as string[]) ?? [];
    if (subject === 'CROP') {
      const host = await db.crop.findUnique({ where: { id: hostId } });
      if (!host?.isActive)
        throw new AppError(ErrorCode.NOT_FOUND, 'Crop not found, or switched off.');
      if (stageIds.length) {
        const n = await db.cropStage.count({ where: { id: { in: stageIds }, cropId: hostId } });
        if (n !== new Set(stageIds).size)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'One of the stages does not belong to this crop.',
          );
      }
    } else {
      const host = await db.animalSpecies.findUnique({ where: { id: hostId } });
      if (!host?.isActive)
        throw new AppError(ErrorCode.NOT_FOUND, 'Species not found, or switched off.');
      if (classIds.length) {
        const n = await db.animalClass.count({
          where: { id: { in: classIds }, speciesId: hostId },
        });
        if (n !== new Set(classIds).size)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'One of the classes does not belong to this species.',
          );
      }
    }

    const product = await db.product.findUnique({ where: { id: String(f.productId) } });
    if (!product) throw new AppError(ErrorCode.NOT_FOUND, 'Product not found.');
    if (!product.isActive)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'That product is switched off, so it cannot be recommended.',
      );
    if (product.type !== 'INPUT')
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Only a product that is a farm input can be recommended.',
      );
    assertUnitsFit(like as Partial<DoseProtocol>, product.baseUom);

    // The same recommendation twice would show an advisor the same option twice.
    const sameKey = [...stageIds].sort().join(',');
    const rivals = await db.protocol.findMany({
      where: {
        problemId: String(f.problemId),
        productId: String(f.productId),
        ...(subject === 'CROP' ? { cropId: hostId } : { speciesId: hostId }),
        ...(selfId ? { id: { not: selfId } } : {}),
      },
      select: { id: true, stageIds: true, animalClassIds: true },
    });
    const keyOf = (r: { stageIds: string[]; animalClassIds: string[] }) =>
      [...(subject === 'CROP' ? r.stageIds : r.animalClassIds)].sort().join(',');
    const mine = subject === 'CROP' ? sameKey : [...classIds].sort().join(',');
    const clash = rivals.find((r) => keyOf(r) === mine);
    if (clash)
      throw new AppError(
        ErrorCode.DUPLICATE,
        'There is already a protocol for this problem, crop or animal, product and stage. Edit that one instead.',
        { existingProtocolId: clash.id },
      );
    return subject;
  }

  private async reviewMonths(db: Db): Promise<number> {
    return this.settings.getNumber('advisory.protocolReviewMonths', undefined, db);
  }

  // ------------------------------------------------------------------------------------------------ reads

  async list(q: {
    q?: string | undefined;
    problemId?: string | undefined;
    productId?: string | undefined;
    cropId?: string | undefined;
    speciesId?: string | undefined;
    subject?: 'CROP' | 'ANIMAL' | undefined;
    active: string;
    reviewOverdue?: string | undefined;
    page: number;
    pageSize: number;
  }) {
    const today = businessDate();
    const where: Prisma.ProtocolWhereInput = {
      ...(q.active === 'all' ? {} : { isActive: q.active === 'true' }),
      ...(q.problemId ? { problemId: q.problemId } : {}),
      ...(q.productId ? { productId: q.productId } : {}),
      ...(q.cropId ? { cropId: q.cropId } : {}),
      ...(q.speciesId ? { speciesId: q.speciesId } : {}),
      ...(q.subject ? { subject: q.subject } : {}),
      ...(q.reviewOverdue === 'true'
        ? { nextReviewDue: { lt: bdToDate(today) } }
        : q.reviewOverdue === 'false'
          ? { OR: [{ nextReviewDue: null }, { nextReviewDue: { gte: bdToDate(today) } }] }
          : {}),
      ...(q.q
        ? {
            OR: [
              { problem: { name: { contains: q.q, mode: 'insensitive' } } },
              { product: { name: { contains: q.q, mode: 'insensitive' } } },
              { crop: { name: { contains: q.q, mode: 'insensitive' } } },
              { species: { name: { contains: q.q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.protocol.count({ where }),
      this.prisma.protocol.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ problem: { name: 'asc' } }, { efficacyRating: 'desc' }, { id: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => this.view(r, today)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async get(id: string) {
    const p = await this.load(id);
    const openFlags = await this.prisma.protocolFlag.count({
      where: { protocolId: id, status: 'OPEN' },
    });
    const outcomes = (await outcomeStats(this.prisma, [id])).get(id) ?? noOutcomes();
    return { ...this.view(p), openFlags, outcomes };
  }

  async revisions(id: string) {
    await this.load(id);
    const rows = await this.prisma.protocolRevision.findMany({
      where: { protocolId: id },
      orderBy: { version: 'desc' },
    });
    return { items: rows };
  }

  // ------------------------------------------------------------------------------------------------ writes

  async create(body: object, user: AuthUser) {
    const f = this.withDefaults(body as Record<string, unknown>);
    return this.prisma.$transaction(async (tx) => {
      const subject = await this.check(f, tx);
      const today = businessDate();
      const row = await tx.protocol.create({
        data: {
          ...(this.data(f) as Prisma.ProtocolUncheckedCreateInput),
          subject,
          version: 1,
          reviewedAt: bdToDate(today),
          reviewedById: user.id,
          nextReviewDue: bdToDate(nextReviewDue(today, await this.reviewMonths(tx))),
          createdById: user.id,
        },
        include: INCLUDE,
      });
      const view = this.view(row);
      await this.audit.record(
        { action: 'PROTOCOL_CREATED', entityType: 'Protocol', entityId: row.id, after: view },
        tx,
      );
      return view;
    });
  }

  /** Optional fields that were not sent are empty, not unknown. */
  private withDefaults(input: Record<string, unknown>): Editable {
    const out: Record<string, unknown> = {};
    for (const k of EDITABLE) out[k] = input[k] ?? (k === 'isActive' ? true : null);
    out.stageIds = input.stageIds ?? [];
    out.animalClassIds = input.animalClassIds ?? [];
    out.isFirstLine = input.isFirstLine ?? false;
    return out as Editable;
  }

  private data(f: Editable): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const k of EDITABLE) out[k] = f[k];
    return out;
  }

  /**
   * An edit starts from the version the editor saw. If someone else saved first the edit is refused (they would otherwise
   * overwrite a dose without knowing). What the protocol was is kept as a revision, so every dose a customer was ever given
   * can be traced to what the protocol said that day.
   */
  async update(id: string, body: { version: number }, user: AuthUser) {
    const input = body as Record<string, unknown> & { version: number };
    return this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, tx);
      if (current.version !== input.version)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this protocol. Reload it and try again.',
          { currentVersion: current.version },
        );
      const before = this.fieldsOf(current);
      const patch: Record<string, unknown> = {};
      for (const k of EDITABLE) if (input[k] !== undefined) patch[k] = input[k];
      const merged = { ...before, ...patch } as Editable;
      const changedKeys = EDITABLE.filter(
        (k) => JSON.stringify(merged[k]) !== JSON.stringify(before[k]),
      );
      if (changedKeys.length === 0)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Nothing was changed.');
      const onlyToggle = changedKeys.length === 1 && changedKeys[0] === 'isActive';
      // Switching a protocol off needs no re-check of its content (it may point at a product since retired);
      // switching one on, or any real edit, does.
      const subject =
        onlyToggle && !merged.isActive ? current.subject : await this.check(merged, tx, id);

      const moved = await tx.protocol.updateMany({
        where: { id, version: current.version },
        data: {
          ...(this.data(merged) as Prisma.ProtocolUncheckedUpdateManyInput),
          subject,
          version: { increment: 1 },
        },
      });
      if (moved.count === 0)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this protocol. Reload it and try again.',
        );
      await tx.protocolRevision.create({
        data: {
          protocolId: id,
          version: current.version,
          snapshot: plain(current) as Prisma.InputJsonValue,
          changedById: user.id,
          changeNote: str(input.changeNote),
        },
      });
      const after = await this.load(id, tx);
      const view = this.view(after);
      const action = onlyToggle
        ? merged.isActive
          ? 'PROTOCOL_REACTIVATED'
          : 'PROTOCOL_DEACTIVATED'
        : 'PROTOCOL_UPDATED';
      await this.audit.record(
        {
          action,
          entityType: 'Protocol',
          entityId: id,
          before: this.view(current),
          after: view,
          reason: str(input.changeNote),
        },
        tx,
      );
      return view;
    });
  }

  /** "Checked against its source again": moves the next review date and changes nothing else (so no new version). */
  async review(id: string, note: string | undefined, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.load(id, tx);
      const today = businessDate();
      await tx.protocol.update({
        where: { id },
        data: {
          reviewedAt: bdToDate(today),
          reviewedById: user.id,
          nextReviewDue: bdToDate(nextReviewDue(today, await this.reviewMonths(tx))),
        },
      });
      const after = this.view(await this.load(id, tx));
      await this.audit.record(
        {
          action: 'PROTOCOL_REVIEWED',
          entityType: 'Protocol',
          entityId: id,
          before: { reviewedAt: before.reviewedAt, nextReviewDue: before.nextReviewDue },
          after: { reviewedAt: after.reviewedAt, nextReviewDue: after.nextReviewDue },
          reason: note ?? null,
        },
        tx,
      );
      return after;
    });
  }

  // ------------------------------------------------------------------------------------------------ dose preview

  /**
   * What the protocol editor shows while typing and what the consultation uses: the quantities and packs for a farm or a
   * group of animals. Takes a saved protocol or the fields typed so far (not saved).
   */
  async dosePreview(input: {
    protocolId?: string | undefined;
    protocol?: object | undefined;
    packId?: string | undefined;
    crop?: Extract<DoseRequest, { crop: unknown }>['crop'] | undefined;
    animal?: Extract<DoseRequest, { animal: unknown }>['animal'] | undefined;
  }) {
    let dose: DoseProtocol;
    let productId: string;
    if (input.protocolId) {
      const p = await this.load(input.protocolId);
      dose = this.doseFields(this.fieldsOf(p));
      productId = p.productId;
    } else {
      const f = this.withDefaults(input.protocol as Record<string, unknown>);
      dose = this.doseFields(f);
      productId = String(f.productId);
    }
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { packs: { where: { isActive: true }, orderBy: { unitsPerPack: 'asc' } } },
    });
    if (!product) throw new AppError(ErrorCode.NOT_FOUND, 'Product not found.');
    if (input.packId && !product.packs.some((k) => k.id === input.packId))
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'That pack does not belong to this product.');
    const pack =
      product.packs.find((k) => k.id === input.packId) ??
      product.packs.find((k) => k.isDefaultSale) ??
      product.packs[0] ??
      null;
    const [knapsackLitres, sprayVolumeLPerHa] = await Promise.all([
      this.settings.getNumber('advisory.defaultKnapsackLitres'),
      this.settings.getNumber('advisory.defaultSprayVolumeLPerHa'),
    ]);
    const req: DoseRequest = input.crop ? { crop: input.crop } : { animal: input.animal! };
    const result = computeDose(
      dose,
      { baseUom: product.baseUom, unitsPerPack: pack ? pack.unitsPerPack.toString() : '1' },
      req,
      { knapsackLitres, sprayVolumeLPerHa },
      businessDate(),
    );
    return { ...result, packId: pack?.id ?? null, packName: pack?.name ?? null };
  }

  private doseFields(f: Editable): DoseProtocol {
    return {
      dosePerKnapsack: str(f.dosePerKnapsack),
      dosePerKnapsackUom: str(f.dosePerKnapsackUom),
      knapsackLitres: str(f.knapsackLitres),
      sprayVolumeLitresPerHa: str(f.sprayVolumeLitresPerHa),
      dosePerHa: str(f.dosePerHa),
      dosePerHaUom: str(f.dosePerHaUom),
      dosePerKgBw: str(f.dosePerKgBw),
      dosePerKgBwUom: str(f.dosePerKgBwUom),
      dosePerHead: str(f.dosePerHead),
      dosePerHeadUom: str(f.dosePerHeadUom),
      durationDays: f.durationDays === null ? null : Number(f.durationDays),
      roundsRecommended: f.roundsRecommended === null ? null : Number(f.roundsRecommended),
      withdrawalDaysMeat: f.withdrawalDaysMeat === null ? null : Number(f.withdrawalDaysMeat),
      withdrawalDaysMilk: f.withdrawalDaysMilk === null ? null : Number(f.withdrawalDaysMilk),
      withdrawalDaysEggs: f.withdrawalDaysEggs === null ? null : Number(f.withdrawalDaysEggs),
    };
  }

  // ------------------------------------------------------------------------------------------------ flags and the review queue

  /** Anyone who can read the knowledge base can say "this looks wrong"; editors decide what to do about it. */
  async raiseFlag(
    input: { protocolId?: string | undefined; problemId?: string | undefined; message: string },
    user: AuthUser,
  ) {
    let problemId = input.problemId ?? null;
    if (input.protocolId) {
      const p = await this.prisma.protocol.findUnique({ where: { id: input.protocolId } });
      if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Protocol not found.');
      problemId = problemId ?? p.problemId;
    } else if (problemId) {
      const p = await this.prisma.problem.findUnique({ where: { id: problemId } });
      if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Problem not found.');
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.protocolFlag.create({
        data: {
          protocolId: input.protocolId ?? null,
          problemId,
          raisedById: user.id,
          message: input.message,
        },
      });
      await this.audit.record(
        {
          action: 'PROTOCOL_FLAG_RAISED',
          entityType: 'ProtocolFlag',
          entityId: row.id,
          after: row,
        },
        tx,
      );
      return row;
    });
  }

  async listFlags(q: {
    status?: 'OPEN' | 'RESOLVED' | 'DISMISSED' | undefined;
    protocolId?: string | undefined;
    problemId?: string | undefined;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.ProtocolFlagWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.protocolId ? { protocolId: q.protocolId } : {}),
      ...(q.problemId ? { problemId: q.problemId } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.protocolFlag.count({ where }),
      this.prisma.protocolFlag.findMany({
        where,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          problem: { select: { name: true } },
          protocol: {
            select: { product: { select: { name: true } }, problem: { select: { name: true } } },
          },
        },
      }),
    ]);
    const names = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.raisedById))] } },
      select: { id: true, name: true },
    });
    return {
      items: rows.map(({ problem, protocol, ...f }) => ({
        ...f,
        problemName: problem?.name ?? protocol?.problem.name ?? null,
        productName: protocol?.product.name ?? null,
        raisedByName: names.find((n) => n.id === f.raisedById)?.name ?? null,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async resolveFlag(
    id: string,
    input: { status: 'RESOLVED' | 'DISMISSED'; note: string },
    user: AuthUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.protocolFlag.findUnique({ where: { id } });
      if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Flag not found.');
      if (before.status !== 'OPEN')
        throw new AppError(ErrorCode.INVALID_STATE, 'That flag has already been dealt with.');
      const row = await tx.protocolFlag.update({
        where: { id },
        data: {
          status: input.status,
          resolvedById: user.id,
          resolvedAt: new Date(),
          resolutionNote: input.note,
        },
      });
      await this.audit.record(
        {
          action:
            input.status === 'RESOLVED' ? 'PROTOCOL_FLAG_RESOLVED' : 'PROTOCOL_FLAG_DISMISSED',
          entityType: 'ProtocolFlag',
          entityId: id,
          before,
          after: row,
          reason: input.note,
        },
        tx,
      );
      return row;
    });
  }

  /** What an editor should look at: protocols past their review date, and flags nobody has answered. */
  async reviewQueue() {
    const today = businessDate();
    const [overdue, flags] = await Promise.all([
      this.prisma.protocol.findMany({
        where: { isActive: true, nextReviewDue: { lt: bdToDate(today) } },
        include: INCLUDE,
        orderBy: { nextReviewDue: 'asc' },
        take: 200,
      }),
      this.listFlags({ status: 'OPEN', page: 1, pageSize: 200 }),
    ]);
    return {
      overdueProtocols: overdue.map((p) => this.view(p, today)),
      openFlags: flags.items,
      counts: { overdueProtocols: overdue.length, openFlags: flags.total },
    };
  }
}
