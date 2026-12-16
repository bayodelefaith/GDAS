import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  type Warning,
  ErrorCode,
  Role,
  businessDate,
  dec,
  doNotMixConflicts,
  requiresAcknowledgement,
  confirmsRestrictedThemselves,
  needsAdminConfirmation,
  suggestedFollowUp,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PdfService } from '../pdf/pdf.service';
import { PrismaService } from '../prisma/prisma.service';
import { SalesService } from '../sales/sales.service';
import { SequencesService } from '../settings/sequences.service';
import { SettingsService } from '../settings/settings.service';
import { ConsultationsService } from './consultations.service';
import { FollowUpsService } from './follow-ups.service';
import { buildOption } from './options';
import { type LineSnapshot, describeLine } from './prescription-text';

type Db = Prisma.TransactionClient | PrismaService;
type LineSpec = {
  protocolId: string;
  packId?: string | undefined;
  rounds?: number | undefined;
  packsToBuy?: number | undefined;
  instructions?: string | undefined;
};
type StoredWarning = Warning & { acknowledgedById?: string; acknowledgedAt?: string };

const INCLUDE = {
  lines: { orderBy: { sortOrder: 'asc' as const } },
  followUp: { select: { id: true, status: true, outcome: true, dueDate: true } },
  consultation: {
    include: {
      customer: { select: { id: true, name: true, phone: true, email: true } },
      location: { select: { id: true, name: true, type: true } },
      crop: { select: { name: true } },
      stage: { select: { name: true } },
      species: { select: { name: true } },
      animalClass: { select: { name: true } },
      confirmedProblem: { select: { name: true } },
    },
  },
} satisfies Prisma.PrescriptionInclude;
type Full = Prisma.PrescriptionGetPayload<{ include: typeof INCLUDE }>;

const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
const firstName = (n: string | null | undefined) => (n ?? '').trim().split(/\s+/)[0] || 'customer';

/**
 * Prescriptions (docs/modules/advisory.md §3 steps 6 to 8). The advisor chooses lines from the options; the server works
 * out every dose again (nothing the client sends about a dose is trusted), asks for a tick on each warning, holds anything
 * with a restricted product for an Admin, numbers it on issue, and keeps a snapshot of each protocol so the prescription
 * never changes afterwards.
 */
@Injectable()
export class PrescriptionsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly consultations: ConsultationsService,
    private readonly approvals: ApprovalsService,
    private readonly sequences: SequencesService,
    private readonly settings: SettingsService,
    private readonly sales: SalesService,
    private readonly pdf: PdfService,
    private readonly notifications: NotificationsService,
    private readonly followUps: FollowUpsService,
  ) {}

  onModuleInit(): void {
    // A restricted product on a *sale* is decided by the sale itself; this handler acts only on prescriptions.
    this.approvals.register('RESTRICTED_PRODUCT', {
      onApproved: async (tx, req, by) => {
        if (req.entityType !== 'Prescription') return;
        const before = await tx.prescription.findUnique({ where: { id: req.entityId } });
        if (!before || before.status !== 'AWAITING_CONFIRMATION') return;
        await tx.prescription.update({
          where: { id: before.id },
          data: {
            status: 'DRAFT',
            confirmedById: by,
            confirmedAt: new Date(),
            version: { increment: 1 },
          },
        });
        await this.audit.record(
          {
            action: 'PRESCRIPTION_RESTRICTED_CONFIRMED',
            entityType: 'Prescription',
            entityId: before.id,
            before: { status: before.status },
            after: { status: 'DRAFT', confirmedById: by },
            reason: req.decisionNote,
          },
          tx,
        );
      },
      onRejected: async (tx, req, by) => {
        if (req.entityType !== 'Prescription') return;
        const before = await tx.prescription.findUnique({ where: { id: req.entityId } });
        if (!before || before.status !== 'AWAITING_CONFIRMATION') return;
        await tx.prescription.update({
          where: { id: before.id },
          data: {
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancelledById: by,
            cancelReason: `The Admin did not confirm it: ${req.decisionNote ?? 'no reason given'}`,
            version: { increment: 1 },
          },
        });
        await this.audit.record(
          {
            action: 'PRESCRIPTION_RESTRICTED_REJECTED',
            entityType: 'Prescription',
            entityId: before.id,
            before: { status: before.status },
            after: { status: 'CANCELLED' },
            reason: req.decisionNote,
          },
          tx,
        );
      },
      onCancelled: async () => undefined,
    });
  }

  // ------------------------------------------------------------------------------------------------ access and views

  private async load(id: string, user: AuthUser, db: Db = this.prisma): Promise<Full> {
    const p = await db.prescription.findUnique({ where: { id }, include: INCLUDE });
    const scope = locationScope(user);
    if (!p || (scope && !scope.includes(p.consultation.locationId)))
      throw new AppError(ErrorCode.NOT_FOUND, 'Prescription not found.');
    return p;
  }

  /** What was bought so far, from the completed sales that point at each line (docs/modules/advisory.md §3 step 8). */
  private async purchased(lineIds: string[], db: Db = this.prisma) {
    const rows = lineIds.length
      ? await db.saleLine.findMany({
          where: { prescriptionLineId: { in: lineIds }, sale: { status: 'COMPLETED' } },
          select: { prescriptionLineId: true, qtyBase: true },
        })
      : [];
    const out = new Map<string, Prisma.Decimal>();
    for (const r of rows)
      out.set(
        r.prescriptionLineId!,
        (out.get(r.prescriptionLineId!) ?? new Prisma.Decimal(0)).plus(r.qtyBase),
      );
    return out;
  }

  private async view(p: Full) {
    const productIds = [...new Set(p.lines.map((l) => l.productId))];
    const [products, bought, sales, advisor] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, name: true, sku: true },
      }),
      this.purchased(p.lines.map((l) => l.id)),
      this.prisma.sale.findMany({
        where: { prescriptionId: p.id },
        select: { id: true, number: true, status: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.user.findUnique({ where: { id: p.createdById }, select: { name: true } }),
    ]);
    const c = p.consultation;
    const lines = p.lines.map((l) => {
      const snap = l.doseSnapshot as unknown as LineSnapshot & {
        pack: { unitsPerPack: string } | null;
      };
      const unitsPerPack = dec(snap.pack?.unitsPerPack ?? '1');
      const boughtBase = bought.get(l.id) ?? new Prisma.Decimal(0);
      const packsPurchased = boughtBase.div(unitsPerPack);
      const remaining = Prisma.Decimal.max(
        new Prisma.Decimal(l.packsToBuy).minus(packsPurchased).ceil(),
        0,
      );
      const product = products.find((x) => x.id === l.productId);
      return {
        id: l.id,
        protocolId: l.protocolId,
        productId: l.productId,
        productName: product?.name ?? snap.product.name,
        productSku: product?.sku ?? null,
        packId: l.packId,
        packName: snap.pack?.name ?? null,
        rounds: l.rounds,
        qtyPerApplicationBase: l.qtyPerApplicationBase.toString(),
        totalQtyBase: l.totalQtyBase.toString(),
        packsToBuy: l.packsToBuy,
        instructions: l.instructions,
        warnings: l.warnings as unknown as StoredWarning[],
        doseText: describeLine(snap, l.rounds, l.packsToBuy),
        isDemo: Boolean((snap as unknown as { protocol: { isDemo?: boolean } }).protocol.isDemo),
        packsPurchased: packsPurchased.toFixed(3),
        packsRemaining: remaining.toString(),
      };
    });
    const total = lines.reduce((s, l) => s + l.packsToBuy, 0);
    const done = lines.reduce((s, l) => s + Math.min(l.packsToBuy, Number(l.packsPurchased)), 0);
    return {
      id: p.id,
      number: p.number,
      status: p.status,
      consultationId: p.consultationId,
      consultationNumber: c.number,
      subject: c.subject,
      locationId: c.locationId,
      locationName: c.location.name,
      customerId: c.customerId,
      customerName: c.customer?.name ?? null,
      customerEmail: c.customer?.email ?? null,
      problemName: c.confirmedProblem?.name ?? null,
      hostName: c.crop?.name ?? c.species?.name ?? null,
      advisorName: advisor?.name ?? null,
      requiresAdminConfirmation: p.requiresAdminConfirmation,
      confirmedById: p.confirmedById,
      confirmedAt: p.confirmedAt,
      issuedAt: p.issuedAt,
      followUpDate: p.followUpDate ? dateToBd(p.followUpDate) : null,
      safetyStatement: p.safetyStatement,
      animalSafetyStatement: p.animalSafetyStatement,
      notes: p.notes,
      emailedAt: p.emailedAt,
      saleId: p.saleId,
      cancelledAt: p.cancelledAt,
      cancelReason: p.cancelReason,
      version: p.version,
      lines,
      sales,
      followUp: p.followUp
        ? {
            id: p.followUp.id,
            status: p.followUp.status,
            outcome: p.followUp.outcome,
            dueDate: dateToBd(p.followUp.dueDate),
          }
        : null,
      purchase: {
        status:
          done <= 0 ? ('NONE' as const) : done >= total ? ('ALL' as const) : ('PARTIAL' as const),
        packsPrescribed: total,
        packsPurchased: Math.min(total, Math.round(done * 1000) / 1000),
      },
      createdAt: p.createdAt,
    };
  }

  async get(id: string, user: AuthUser) {
    return this.view(await this.load(id, user));
  }

  async list(
    q: {
      status?: string | undefined;
      locationId?: string | undefined;
      customerId?: string | undefined;
      consultationId?: string | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const where: Prisma.PrescriptionWhereInput = {
      ...(q.status ? { status: q.status as Full['status'] } : {}),
      ...(q.consultationId ? { consultationId: q.consultationId } : {}),
      consultation: {
        ...(scope ? { locationId: { in: scope } } : {}),
        ...(q.locationId ? { locationId: q.locationId } : {}),
        ...(q.customerId ? { customerId: q.customerId } : {}),
      },
    };
    if (scope && q.locationId && !scope.includes(q.locationId))
      where.consultation = { locationId: { in: [] } };
    const [total, rows] = await Promise.all([
      this.prisma.prescription.count({ where }),
      this.prisma.prescription.findMany({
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

  // ------------------------------------------------------------------------------------------------ assembling lines

  /**
   * Works every chosen line out again from the knowledge base and the stock now, adds the do-not-mix warning across lines,
   * and returns what needs ticking. Nothing is saved here.
   */
  private async assemble(consultationId: string, specs: LineSpec[], user: AuthUser) {
    const g = await this.consultations.gatherFor(consultationId, user);
    const c = g.c;
    if (c.location.type === 'FARM' || !c.customerId)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'A prescription is for a customer at a store. A farm consultation is recorded as a treatment instead.',
      );
    const built = specs.map((spec, index) => {
      const input = g.inputs.find((i) => i.protocol.id === spec.protocolId);
      if (!input)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'One of the chosen products is not an option for this problem.',
        );
      let pack = input.pack;
      let packPrice = input.packPrice;
      if (spec.packId) {
        const k = g.packs.find((x) => x.id === spec.packId && x.productId === input.product.id);
        if (!k)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `That pack does not belong to ${input.product.name}.`,
          );
        pack = { id: k.id, name: k.name, unitsPerPack: k.unitsPerPack.toString() };
        const map = g.prices.get(input.product.id);
        const exact = map?.get(k.id)?.sellingPrice;
        const perUnit = map?.get(null)?.sellingPrice;
        packPrice = exact
          ? exact.toFixed(2)
          : perUnit
            ? perUnit.times(k.unitsPerPack).toFixed(2)
            : null;
      }
      if (spec.rounds !== undefined && c.subject === 'ANIMAL')
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Rounds apply to crop protocols; an animal course is set in days.',
        );
      const ctx =
        spec.rounds !== undefined && 'crop' in g.ctx.request
          ? { ...g.ctx, request: { crop: { ...g.ctx.request.crop, rounds: spec.rounds } } }
          : g.ctx;
      let option;
      try {
        option = buildOption({ ...input, pack, packPrice }, ctx);
      } catch (e) {
        if (e instanceof RangeError || e instanceof AppError)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${input.product.name}: ${(e as Error).message}`,
          );
        throw e;
      }
      const rounds =
        c.subject === 'CROP'
          ? (('crop' in ctx.request ? ctx.request.crop.rounds : undefined) ??
            input.protocol.roundsRecommended ??
            1)
          : 1;
      return { index, spec, input: { ...input, pack, packPrice }, option, rounds };
    });

    // Two lines on one prescription whose ingredients must not be mixed (docs/05 §11.5).
    const ingredientRows = await this.prisma.productIngredient.findMany({
      where: { productId: { in: built.map((b) => b.input.product.id) } },
    });
    const pairs = await this.prisma.doNotMix.findMany();
    const conflicts = doNotMixConflicts(
      built.map((b) => ({
        lineId: b.spec.protocolId,
        ingredientIds: ingredientRows
          .filter((r) => r.productId === b.input.product.id)
          .map((r) => r.activeIngredientId),
      })),
      pairs.map((p) => [p.ingredientAId, p.ingredientBId] as const),
    );
    const warningsOf = (protocolId: string): Warning[] => {
      const me = built.find((b) => b.spec.protocolId === protocolId)!;
      const others = [
        ...new Set(
          conflicts.flatMap((x) =>
            x.lineA === protocolId ? [x.lineB] : x.lineB === protocolId ? [x.lineA] : [],
          ),
        ),
      ].map((id) => built.find((b) => b.spec.protocolId === id)!.input.product.name);
      const list = [...me.option.warnings];
      if (others.length)
        list.splice(
          list.findIndex(
            (w) => w.code === 'WITHDRAWAL_PERIOD' || w.code === 'RESTRICTED_PRODUCT',
          ) >= 0
            ? list.findIndex(
                (w) => w.code === 'WITHDRAWAL_PERIOD' || w.code === 'RESTRICTED_PRODUCT',
              )
            : list.length,
          0,
          {
            code: 'DO_NOT_MIX',
            severity: 'WARNING',
            message: `Do not mix with ${others.join(', ')}.`,
          },
        );
      return list;
    };
    const lines = built.map((b) => ({ ...b, warnings: warningsOf(b.spec.protocolId) }));
    return {
      c,
      g,
      lines,
      requiresAdmin: lines.some((l) => l.warnings.some(needsAdminConfirmation)),
    };
  }

  /** The default follow-up day: the shortest interval among the lines, otherwise the default (`advisory.defaultFollowUpDays`). */
  private async followUp(
    lines: { input: { protocol: { intervalDays: number | null } } }[],
    chosen: string | undefined,
  ) {
    const today = businessDate();
    if (chosen) {
      if (chosen < today)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'The follow-up date cannot be in the past.',
        );
      return chosen;
    }
    const intervals = lines
      .map((l) => l.input.protocol.intervalDays)
      .filter((n): n is number => n !== null);
    return suggestedFollowUp(
      today,
      intervals.length ? Math.min(...intervals) : null,
      await this.settings.getNumber('advisory.defaultFollowUpDays'),
    );
  }
  private snapshotOf(l: Awaited<ReturnType<PrescriptionsService['assemble']>>['lines'][number]) {
    return {
      protocol: l.input.protocol,
      product: l.input.product,
      pack: l.input.pack,
      dose: l.option.dose,
      safety: l.option.safety,
      rounds: l.rounds,
    };
  }

  /** What the lines would be, with the warnings that need a tick, without saving anything. */
  async preview(
    consultationId: string,
    body: { lines: LineSpec[]; followUpDate?: string | undefined },
    user: AuthUser,
  ) {
    const a = await this.assemble(consultationId, body.lines, user);
    return {
      consultationId,
      followUpDate: await this.followUp(a.lines, body.followUpDate),
      requiresAdminConfirmation: a.requiresAdmin,
      lines: a.lines.map((l) => ({
        protocolId: l.spec.protocolId,
        productName: l.input.product.name,
        packName: l.input.pack?.name ?? null,
        rounds: l.rounds,
        packsToBuy: l.spec.packsToBuy ?? l.option.dose.packsToBuy,
        dose: l.option.dose,
        warnings: l.warnings.map((w) => ({ ...w, needsTick: requiresAcknowledgement(w) })),
        doseText: describeLine(
          this.snapshotOf(l) as unknown as LineSnapshot,
          l.rounds,
          l.spec.packsToBuy ?? l.option.dose.packsToBuy,
        ),
      })),
    };
  }

  // ------------------------------------------------------------------------------------------------ writing

  /**
   * Writes the prescription as a draft (replacing any earlier draft for this consultation). Every WARNING must be ticked.
   * A restricted product holds it for an Admin unless the writer confirms restricted products themselves (D44: the
   * Admin, Operations Manager, Sales Manager and store attendants); an Admin writing it confirms it in the same step.
   */
  async create(
    consultationId: string,
    body: {
      lines: LineSpec[];
      followUpDate?: string | undefined;
      notes?: string | undefined;
      acknowledgements: { protocolId: string; code: string }[];
    },
    user: AuthUser,
  ) {
    const a = await this.assemble(consultationId, body.lines, user);
    const missing = a.lines.flatMap((l) =>
      l.warnings
        .filter(requiresAcknowledgement)
        .filter(
          (w) =>
            !body.acknowledgements.some(
              (k) => k.protocolId === l.spec.protocolId && k.code === w.code,
            ),
        )
        .map((w) => ({
          protocolId: l.spec.protocolId,
          productName: l.input.product.name,
          code: w.code,
          message: w.message,
        })),
    );
    if (missing.length)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Tick each warning to say you have read it.',
        { missing },
      );
    const followUpDate = await this.followUp(a.lines, body.followUpDate);
    const [safety, animalSafety] = await Promise.all([
      this.settings.get<string>('advisory.safetyStatement'),
      this.settings.get<string>('advisory.animalSafetyStatement'),
    ]);
    const now = new Date().toISOString();
    const adminWrites = user.role === Role.ADMIN;
    // D44: attendants, the Sales Manager and the Operations Manager prescribe restricted products themselves.
    const holdForAdmin = a.requiresAdmin && !confirmsRestrictedThemselves(user.role);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.prescription.findUnique({ where: { consultationId } });
      if (existing && (existing.status === 'ISSUED' || existing.issuedAt))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'This consultation already has an issued prescription.',
        );
      if (existing) {
        await this.approvals.cancelForEntity(tx, 'Prescription', existing.id);
        await tx.prescriptionLine.deleteMany({ where: { prescriptionId: existing.id } });
      }
      const status = holdForAdmin ? 'AWAITING_CONFIRMATION' : 'DRAFT';
      const data = {
        createdById: user.id,
        status,
        requiresAdminConfirmation: holdForAdmin || (a.requiresAdmin && adminWrites),
        confirmedById: a.requiresAdmin && adminWrites ? user.id : null,
        confirmedAt: a.requiresAdmin && adminWrites ? new Date() : null,
        followUpDate: bdToDate(followUpDate),
        safetyStatement: safety,
        animalSafetyStatement: a.c.subject === 'ANIMAL' ? animalSafety : null,
        notes: body.notes ?? null,
        cancelledAt: null,
        cancelledById: null,
        cancelReason: null,
      } as const;
      const row = existing
        ? await tx.prescription.update({
            where: { id: existing.id },
            data: { ...data, version: { increment: 1 } },
          })
        : await tx.prescription.create({ data: { ...data, consultationId } });
      for (const [i, l] of a.lines.entries()) {
        await tx.prescriptionLine.create({
          data: {
            prescriptionId: row.id,
            protocolId: l.spec.protocolId,
            productId: l.input.product.id,
            packId: l.input.pack?.id ?? null,
            doseSnapshot: plain(this.snapshotOf(l)) as Prisma.InputJsonValue,
            qtyPerApplicationBase:
              l.option.dose.qtyPerApplicationBase ?? l.option.dose.perDayBase ?? '0.001',
            rounds: l.rounds,
            totalQtyBase: l.option.dose.totalQtyBase,
            packsToBuy: l.spec.packsToBuy ?? l.option.dose.packsToBuy,
            instructions: l.spec.instructions ?? '',
            warnings: l.warnings.map((w) => ({
              ...w,
              ...(requiresAcknowledgement(w)
                ? { acknowledgedById: user.id, acknowledgedAt: now }
                : {}),
            })) as unknown as Prisma.InputJsonValue,
            sortOrder: i,
          },
        });
      }
      if (status === 'AWAITING_CONFIRMATION') {
        await this.approvals.request(
          {
            type: 'RESTRICTED_PRODUCT',
            entityType: 'Prescription',
            entityId: row.id,
            summary: `Prescription for ${a.c.customer?.name ?? 'a customer'} with a restricted product (${a.lines
              .filter((l) => l.warnings.some(needsAdminConfirmation))
              .map((l) => l.input.product.name)
              .join(', ')})`,
          },
          user,
          tx,
        );
      }
      const full = await this.load(row.id, user, tx);
      const view = await this.view(full);
      await this.audit.record(
        {
          action: existing ? 'PRESCRIPTION_REDRAFTED' : 'PRESCRIPTION_DRAFTED',
          entityType: 'Prescription',
          entityId: row.id,
          after: { status, lines: this.summaryOfStored(view.lines) },
        },
        tx,
      );
      return view;
    });
  }
  private summaryOfStored(lines: { productName: string; packsToBuy: number; rounds: number }[]) {
    return lines.map((l) => ({
      product: l.productName,
      packsToBuy: l.packsToBuy,
      rounds: l.rounds,
    }));
  }

  /** The Admin's confirmation of a restricted product, from the prescription (the approvals inbox does the same). */
  async confirmRestricted(id: string, note: string | undefined, user: AuthUser) {
    const p = await this.load(id, user);
    if (p.status !== 'AWAITING_CONFIRMATION')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This prescription is not waiting for confirmation.',
      );
    const pending = await this.prisma.approvalRequest.findFirst({
      where: {
        type: 'RESTRICTED_PRODUCT',
        entityType: 'Prescription',
        entityId: id,
        status: 'PENDING',
      },
    });
    if (!pending)
      throw new AppError(ErrorCode.INVALID_STATE, 'There is no open request to confirm.');
    await this.approvals.decide(user, pending.id, 'APPROVED', { ...(note ? { note } : {}) });
    return this.get(id, user);
  }

  async issue(id: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const p = await this.load(id, user, tx);
      if (p.status === 'AWAITING_CONFIRMATION')
        throw new AppError(
          ErrorCode.APPROVAL_REQUIRED,
          'An Admin has to confirm the restricted product before this prescription can be issued.',
          { type: 'RESTRICTED_PRODUCT' },
        );
      if (p.status !== 'DRAFT')
        throw new AppError(ErrorCode.INVALID_STATE, 'Only a draft prescription can be issued.');
      if (p.requiresAdminConfirmation && !p.confirmedAt)
        throw new AppError(
          ErrorCode.APPROVAL_REQUIRED,
          'An Admin has to confirm the restricted product first.',
          {
            type: 'RESTRICTED_PRODUCT',
          },
        );
      if (p.consultation.status !== 'DRAFT')
        throw new AppError(ErrorCode.INVALID_STATE, 'The consultation is already closed.');
      const [safety, animalSafety] = await Promise.all([
        this.settings.get<string>('advisory.safetyStatement', undefined, tx),
        this.settings.get<string>('advisory.animalSafetyStatement', undefined, tx),
      ]);
      const number = await this.sequences.next(tx, 'prescription');
      const moved = await tx.prescription.updateMany({
        where: { id, status: 'DRAFT', version: p.version },
        data: {
          status: 'ISSUED',
          number,
          issuedAt: new Date(),
          issuedById: user.id,
          safetyStatement: safety,
          animalSafetyStatement: p.consultation.subject === 'ANIMAL' ? animalSafety : null,
          version: { increment: 1 },
        },
      });
      if (moved.count === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'Someone else just changed this prescription.');
      await tx.consultation.update({
        where: { id: p.consultationId },
        data: { status: 'PRESCRIBED', version: { increment: 1 } },
      });
      const followUpOn = p.followUpDate
        ? dateToBd(p.followUpDate)
        : suggestedFollowUp(
            businessDate(),
            null,
            await this.settings.getNumber('advisory.defaultFollowUpDays', undefined, tx),
          );
      await this.followUps.createFor(tx, id, followUpOn);
      const after = await this.view(await this.load(id, user, tx));
      await this.audit.record(
        {
          action: 'PRESCRIPTION_ISSUED',
          entityType: 'Prescription',
          entityId: id,
          before: { status: 'DRAFT' },
          after: { status: 'ISSUED', number, lines: this.summaryOfStored(after.lines) },
        },
        tx,
      );
      return after;
    });
  }

  async cancel(id: string, reason: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const p = await this.load(id, user, tx);
      if (p.status === 'CANCELLED')
        throw new AppError(ErrorCode.INVALID_STATE, 'It is already cancelled.');
      const completed = await tx.sale.count({ where: { prescriptionId: id, status: 'COMPLETED' } });
      if (completed > 0)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Something has already been sold against this prescription, so it cannot be cancelled.',
        );
      await this.approvals.cancelForEntity(tx, 'Prescription', id);
      await this.followUps.skipForCancelled(tx, id, user.id);
      await tx.prescription.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelledById: user.id,
          cancelReason: reason,
          version: { increment: 1 },
        },
      });
      const after = await this.view(await this.load(id, user, tx));
      await this.audit.record(
        {
          action: 'PRESCRIPTION_CANCELLED',
          entityType: 'Prescription',
          entityId: id,
          before: { status: p.status },
          after: { status: 'CANCELLED' },
          reason,
        },
        tx,
      );
      return after;
    });
  }

  // ------------------------------------------------------------------------------------------------ giving it out

  private async issued(id: string, user: AuthUser): Promise<Full> {
    const p = await this.load(id, user);
    if (p.status !== 'ISSUED')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Only an issued prescription can be printed, sent or sold.',
      );
    return p;
  }

  /** The prescription as a PDF: asks the worker to render it; the caller polls `/documents/:id` until it is ready. */
  async pdfFor(id: string, user: AuthUser) {
    const p = await this.issued(id, user);
    return this.pdf.request(user, { kind: 'PRESCRIPTION', entityId: p.id });
  }

  /** Sends the issued prescription to the customer, as a person's decision. Records when. */
  async email(id: string, input: { email?: string | undefined }, user: AuthUser) {
    const p = await this.issued(id, user);
    const to = input.email ?? p.consultation.customer?.email;
    if (!to)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Enter an email address to send this to.');
    const company = await this.settings.get<string>('company.legalName').catch(() => 'GDAS');
    const messageId = await this.notifications.sendEmail({
      templateKey: 'prescription.send',
      to,
      ...(p.consultation.customer
        ? { toName: p.consultation.customer.name, customerId: p.consultation.customer.id }
        : {}),
      entityType: 'Prescription',
      entityId: p.id,
      triggeredById: user.id,
      vars: {
        firstName: firstName(p.consultation.customer?.name),
        prescriptionNumber: p.number,
        problem: p.consultation.confirmedProblem?.name ?? '',
        companyName: company,
      },
      documents: [{ kind: 'PRESCRIPTION', entityId: p.id }],
    });
    if (messageId === null)
      throw new AppError(ErrorCode.INTERNAL, 'The email could not be prepared. Tell the Admin.');
    await this.prisma.$transaction(async (tx) => {
      await tx.prescription.update({ where: { id }, data: { emailedAt: new Date() } });
      await this.audit.record(
        {
          action: 'PRESCRIPTION_EMAIL_QUEUED',
          entityType: 'Prescription',
          entityId: id,
          after: { to, messageId },
        },
        tx,
      );
    });
    return { queued: true, messageId, to };
  }

  /**
   * Makes a held cart at this store with what is still to be bought, linked to the prescription. The attendant carries on in the
   * till. Calling it again returns the open cart; after a partial purchase it holds only what is left.
   */
  async toCart(id: string, user: AuthUser) {
    const p = await this.issued(id, user);
    if (p.consultation.location.type !== 'STORE')
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A prescription is sold at a store.');
    const open = await this.prisma.sale.findFirst({
      where: { prescriptionId: id, status: 'HELD' },
    });
    if (open) {
      if (open.cashierId !== user.id)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Another cart is already open for this prescription.',
        );
      return this.sales.get(user, open.id);
    }
    const view = await this.view(p);
    const todo = view.lines.filter((l) => Number(l.packsRemaining) > 0);
    if (todo.length === 0)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Everything on this prescription has already been bought.',
      );
    const created = await this.sales.create(user, {
      locationId: p.consultation.locationId,
      ...(p.consultation.customerId ? { customerId: p.consultation.customerId } : {}),
      prescriptionId: id,
    });
    const saleId = (created as { id: string }).id;
    const cart = await this.sales.setLines(user, saleId, {
      lines: todo.map((l) => ({
        productId: l.productId,
        ...(l.packId ? { packId: l.packId } : {}),
        qty: l.packsRemaining,
        prescriptionLineId: l.id,
      })),
    });
    await this.prisma.$transaction(async (tx) => {
      await tx.prescription.update({ where: { id }, data: { saleId } });
      await this.audit.record(
        {
          action: 'PRESCRIPTION_TO_CART',
          entityType: 'Prescription',
          entityId: id,
          after: { saleId, lines: todo.length },
        },
        tx,
      );
    });
    return cart;
  }
}
