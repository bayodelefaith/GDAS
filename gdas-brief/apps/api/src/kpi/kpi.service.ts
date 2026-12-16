import { Injectable, Logger } from '@nestjs/common';
import {
  bandScore,
  businessDate,
  colourFor,
  directionOf,
  ErrorCode,
  formatKpiMonth,
  inTrial,
  KPI_BY_KEY,
  KPI_DEFINITIONS,
  type KpiAppealDecisionInput,
  type KpiListQuery,
  type KpiPart,
  type KpiRateInput,
  type KpiResult,
  kpiMonthOf,
  kpiMonthRange,
  previousKpiMonth,
  quarterMonths,
  ratedScore,
  ratingFor,
  Role,
  scoreCard,
  supervisorPointsFor,
  trendScore,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import { type KpiScorecard, Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  type KpiEvidence,
  KpiMeasuresService,
  type KpiPerson,
  measureContext,
} from './kpi-measures.service';
import { assertKpiAdmin, type KpiRuleSet, KpiRulesService } from './kpi-rules.service';

/** One KPI on a stored scorecard. */
export interface StoredResult {
  key: string;
  part: KpiPart;
  value: number | null;
  display: string;
  plain?: string;
  note?: string;
  target?: string;
  previous?: number | null;
  score: number | null;
  weight: number;
  evidence: KpiEvidence[];
}

interface RatingRow {
  points: Prisma.JsonValue;
  quality: number | null;
}

/** Who is who, loaded once per request: enough to follow the reporting line without asking the database per card. */
interface Directory {
  users: { id: string; name: string; role: Role; storeIds: string[]; locationIds: string[] }[];
  farms: { id: string; unitId: string; locationId: string; managerUserId: string | null }[];
  storesByUnit: Map<string, string[]>;
}

type CardLike = Pick<KpiScorecard, 'kpiRole' | 'userId' | 'employeeId' | 'unitId' | 'locationIds'>;

const MANAGERS = new Set<Role>([Role.ADMIN, Role.OPS_MANAGER]);

/**
 * Staff KPI scorecards (D43, the KPI proposal): worked out each month from the records, rated by each person's
 * supervisor, appealed to the Admin. Scores feed reviews only; nothing here touches pay.
 */
@Injectable()
export class KpiService {
  private readonly logger = new Logger(KpiService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly rules: KpiRulesService,
    private readonly measures: KpiMeasuresService,
    private readonly notifications: NotificationsService,
  ) {}

  // ------------------------------------------------------------------------------------------------ people

  private async directory(): Promise<Directory> {
    const [users, links, locations, farms] = await Promise.all([
      this.prisma.user.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, name: true, role: true },
      }),
      this.prisma.userLocation.findMany({ select: { userId: true, locationId: true } }),
      this.prisma.location.findMany({ select: { id: true, type: true, unitId: true } }),
      this.prisma.farm.findMany({
        select: { id: true, unitId: true, locationId: true, managerUserId: true },
      }),
    ]);
    const type = new Map(locations.map((l) => [l.id, l.type]));
    const allStores = locations.filter((l) => l.type === 'STORE').map((l) => l.id);
    const storesByUnit = new Map<string, string[]>();
    for (const l of locations)
      if (l.type === 'STORE')
        storesByUnit.set(l.unitId, [...(storesByUnit.get(l.unitId) ?? []), l.id]);
    return {
      users: users.map((u) => {
        const locationIds = links.filter((x) => x.userId === u.id).map((x) => x.locationId);
        let storeIds = locationIds.filter((id) => type.get(id) === 'STORE');
        // D42: the Sales Manager looks after both stores; with none assigned, both.
        if (u.role === Role.SALES_MANAGER && !storeIds.length) storeIds = allStores;
        return { id: u.id, name: u.name, role: u.role as Role, storeIds, locationIds };
      }),
      farms,
      storesByUnit,
    };
  }

  /** Everyone scored for a month: active staff who use the app (not the Admin), and payroll staff who do not. */
  private async people(month: string, dir: Directory): Promise<KpiPerson[]> {
    const { from, to } = kpiMonthRange(month);
    const out: KpiPerson[] = [];
    const units = new Map(
      (await this.prisma.unit.findMany({ select: { id: true, type: true } })).map((u) => [
        u.id,
        u.type,
      ]),
    );
    const employeeUnit = new Map(
      (
        await this.prisma.employee.findMany({
          where: { userId: { not: null } },
          select: { userId: true, unitId: true },
        })
      ).map((e) => [e.userId!, e.unitId]),
    );
    for (const u of dir.users) {
      if (u.role === Role.ADMIN) continue; // the Admin is not scored
      const farmIds = dir.farms
        .filter((f) => f.managerUserId === u.id || u.locationIds.includes(f.locationId))
        .map((f) => f.id);
      const unitId = employeeUnit.get(u.id) ?? null;
      out.push({
        kpiRole: u.role,
        userId: u.id,
        name: u.name,
        unitId,
        unitType: unitId ? (units.get(unitId) ?? null) : null,
        locationIds:
          u.role === Role.FARM_MANAGER
            ? u.locationIds
            : u.storeIds.length
              ? u.storeIds
              : u.locationIds,
        storeIds: u.storeIds,
        farmIds: u.role === Role.FARM_MANAGER ? farmIds : [],
      });
    }
    const employees = await this.prisma.employee.findMany({
      where: {
        userId: null,
        status: { not: 'EXITED' },
        startDate: { lte: new Date(`${to}T00:00:00Z`) },
        OR: [{ endDate: null }, { endDate: { gte: new Date(`${from}T00:00:00Z`) } }],
      },
      select: {
        id: true,
        fullName: true,
        unitId: true,
        locationId: true,
        unit: { select: { type: true } },
      },
      orderBy: { fullName: 'asc' },
    });
    for (const e of employees) {
      const locs = e.locationId ? [e.locationId] : (dir.storesByUnit.get(e.unitId) ?? []);
      out.push({
        kpiRole: 'NO_APP',
        employeeId: e.id,
        name: e.fullName,
        unitId: e.unitId,
        unitType: e.unit.type,
        locationIds: locs,
        storeIds: [],
        farmIds: [],
      });
    }
    return out;
  }

  /**
   * Who rates a person: each manager rates the people directly below them (the proposal's reporting line). The Admin
   * rates the Operations Manager. A level with nobody on it passes to the next one up.
   */
  private raters(card: CardLike, dir: Directory): string[] {
    const byRole = (r: Role) => dir.users.filter((u) => u.role === r).map((u) => u.id);
    const firstOf = (...lists: string[][]) => lists.find((l) => l.length) ?? [];
    const ops = byRole(Role.OPS_MANAGER);
    const admins = byRole(Role.ADMIN);
    const salesManagers = (storeIds: string[]) =>
      dir.users
        .filter(
          (u) =>
            u.role === Role.SALES_MANAGER &&
            (!storeIds.length || u.storeIds.some((s) => storeIds.includes(s))),
        )
        .map((u) => u.id);
    switch (card.kpiRole) {
      case 'STORE_ATTENDANT':
        return firstOf(salesManagers(card.locationIds), ops, admins);
      case 'SALES_MANAGER':
      case 'FARM_MANAGER':
      case 'SUPPLY_OFFICER':
        return firstOf(ops, admins);
      case 'OPS_MANAGER':
        return admins;
      default: {
        // Staff who don't use the app are rated by the manager of the place they work.
        const farm = dir.farms.find((f) => f.unitId === card.unitId);
        if (farm) {
          const managers = dir.users
            .filter(
              (u) =>
                u.role === Role.FARM_MANAGER &&
                (farm.managerUserId === u.id || u.locationIds.includes(farm.locationId)),
            )
            .map((u) => u.id);
          return firstOf(managers, ops, admins);
        }
        const storeIds = card.unitId ? (dir.storesByUnit.get(card.unitId) ?? []) : [];
        if (storeIds.length) return firstOf(salesManagers(storeIds), ops, admins);
        // Supply staff go to the supply officer (see ratersFor); anyone else to the Operations Manager.
        return firstOf(ops, admins);
      }
    }
  }

  private async ratersFor(card: CardLike, dir: Directory): Promise<string[]> {
    if (card.kpiRole === 'NO_APP' && card.unitId) {
      const unit = await this.prisma.unit.findUnique({
        where: { id: card.unitId },
        select: { type: true },
      });
      if (unit?.type === 'SUPPLY') {
        const officers = dir.users.filter((u) => u.role === Role.SUPPLY_OFFICER).map((u) => u.id);
        if (officers.length) return officers;
      }
    }
    return this.raters(card, dir);
  }

  /** The Admin sees everyone, the Operations Manager everyone below the Admin, others themselves and the people they rate. */
  private async canView(viewer: AuthUser, card: CardLike, dir: Directory): Promise<boolean> {
    if (MANAGERS.has(viewer.role)) return true;
    if (card.userId === viewer.id) return true;
    return (await this.ratersFor(card, dir)).includes(viewer.id);
  }

  // ------------------------------------------------------------------------------------------------ working out

  private measureSkeleton(person: KpiPerson) {
    return KPI_DEFINITIONS.filter((d) => d.role === person.kpiRole);
  }

  private async measurePerson(person: KpiPerson, rules: KpiRuleSet, month: string, today: string) {
    const ctx = measureContext(month, today, {
      cashAllowed: rules.cashAllowedDifference,
      workingHours: rules.workingHours,
      targets: new Map(Object.entries(rules.targets)),
    });
    const results: StoredResult[] = [];
    for (const d of this.measureSkeleton(person)) {
      const rule = rules.rules[d.key]!;
      if (!rule.enabled) continue;
      if (d.measure === 'RATED' || d.measure === 'SCORE') {
        results.push({
          key: d.key,
          part: d.part,
          value: null,
          display: '—',
          score: null,
          weight: rule.weight,
          evidence: [],
        });
        continue;
      }
      const got = await this.measures.measure(d.key, person, ctx);
      let score: number | null = null;
      if (got.value !== null)
        score =
          d.measure === 'TREND_LOW'
            ? trendScore(got.value, got.previous ?? null)
            : bandScore(got.value, directionOf(d.measure), rule.bands);
      results.push({
        key: d.key,
        part: d.part,
        value: got.value,
        display: got.display,
        ...(got.plain ? { plain: got.plain } : {}),
        ...(got.note ? { note: got.note } : {}),
        ...(got.target ? { target: got.target } : {}),
        ...(got.previous !== undefined ? { previous: got.previous } : {}),
        score,
        weight: rule.weight,
        evidence: got.evidence,
      });
    }
    return results;
  }

  /** Scores the rated KPIs and works out the parts and total from the results and the supervisor's rating. */
  private totals(
    kpiRole: string,
    results: StoredResult[],
    rating: RatingRow | null,
    rules: KpiRuleSet,
  ) {
    const points = (rating?.points ?? {}) as Record<string, number | null>;
    const allowed = supervisorPointsFor(kpiRole === 'NO_APP' ? 'NO_APP' : (kpiRole as never));
    const supervisor = rating
      ? ratedScore(Object.fromEntries(allowed.map((p) => [p, points[p] ?? null])))
      : null;
    const scored = results.map((r) => {
      if (r.key === 'na.quality') {
        const q = rating?.quality ?? null;
        return {
          ...r,
          value: q,
          display: q === null ? '—' : `${q} out of 5`,
          score: q === null ? null : q * 20,
          ...(q === null ? { note: 'Waiting for the supervisor to rate.' } : {}),
        };
      }
      return r;
    });
    const list: KpiResult[] = [
      ...scored.map((r) => ({ key: r.key, part: r.part, score: r.score, weight: r.weight })),
      { key: 'supervisor', part: 'SUPERVISOR', score: supervisor, weight: 1 },
    ];
    const card = scoreCard(list, rules.partWeights);
    return {
      results: scored,
      parts: card.parts,
      total: card.total,
      complete: card.complete,
      rating: card.total === null ? null : ratingFor(card.total, rules.ratingBands),
      colour: card.total === null ? null : colourFor(card.total, rules.colours),
      supervisor,
    };
  }

  private snapshot(rules: KpiRuleSet, kpiRole: string) {
    const keys = KPI_DEFINITIONS.filter((d) => d.role === kpiRole).map((d) => d.key);
    return {
      ...rules,
      rules: Object.fromEntries(keys.map((k) => [k, rules.rules[k]])),
    } as unknown as Prisma.InputJsonValue;
  }

  /**
   * Works out every scorecard for a month from the records. Ratings and appeals already given are kept. After the month
   * has ended the scorecards are final, and the appeal window starts the first time that happens.
   */
  async calculate(month: string, actor: AuthUser | null) {
    if (actor) assertKpiAdmin(actor);
    const today = businessDate();
    if (month > kpiMonthOf(today))
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'That month has not started yet.');
    const rules = await this.rules.forMonth(month);
    const dir = await this.directory();
    const people = await this.people(month, dir);
    const final = today > kpiMonthRange(month).to;
    const now = new Date();
    const trial = inTrial(month, rules.trial);
    const newlyFinal: { id: string; userId: string | null; name: string }[] = [];

    // The Operations Manager's team results need the others first.
    const ordered = [...people].sort(
      (a, b) => Number(a.kpiRole === 'OPS_MANAGER') - Number(b.kpiRole === 'OPS_MANAGER'),
    );
    let count = 0;
    for (const person of ordered) {
      const measured = await this.measurePerson(person, rules, month, today);
      if (person.kpiRole === 'OPS_MANAGER') {
        const team = await this.prisma.kpiScorecard.findMany({
          where: {
            month,
            kpiRole: { in: ['SALES_MANAGER', 'FARM_MANAGER', 'SUPPLY_OFFICER'] },
            total: { not: null },
          },
          select: { name: true, total: true, adjustedTotal: true },
        });
        const idx = measured.findIndex((r) => r.key === 'ops.teamResults');
        if (idx >= 0) {
          const totals = team.map((t) => Number((t.adjustedTotal ?? t.total)!.toString()));
          const value = totals.length
            ? Math.round((totals.reduce((s, v) => s + v, 0) / totals.length) * 10) / 10
            : null;
          measured[idx] = {
            ...measured[idx]!,
            value,
            display: value === null ? '—' : `${value} on average, ${totals.length} people`,
            ...(value === null ? { note: 'No team scorecards yet this month.' } : {}),
            score:
              value === null
                ? null
                : bandScore(value, 'higher', rules.rules['ops.teamResults']!.bands),
            evidence: team.map((t) => ({
              label: t.name,
              detail: String(t.adjustedTotal ?? t.total),
            })),
          };
        }
      }
      const where = person.userId
        ? { month_userId: { month, userId: person.userId } }
        : { month_employeeId: { month, employeeId: person.employeeId! } };
      const existing = await this.prisma.kpiScorecard.findUnique({
        where,
        include: { supervisorRating: true },
      });
      const t = this.totals(person.kpiRole, measured, existing?.supervisorRating ?? null, rules);
      const data = {
        kpiRole: person.kpiRole,
        name: person.name,
        unitId: person.unitId ?? null,
        locationIds: person.locationIds,
        trial,
        results: t.results as unknown as Prisma.InputJsonValue,
        parts: t.parts as unknown as Prisma.InputJsonValue,
        total: t.total,
        rating: t.rating,
        colour: t.colour,
        complete: t.complete,
        rules: this.snapshot(rules, person.kpiRole),
        computedAt: now,
        status: final ? ('FINAL' as const) : ('OPEN' as const),
        finalisedAt: existing?.finalisedAt ?? (final ? now : null),
      };
      const row = await this.prisma.kpiScorecard.upsert({
        where,
        update: data,
        create: {
          month,
          userId: person.userId ?? null,
          employeeId: person.employeeId ?? null,
          ...data,
        },
      });
      if (final && !existing?.finalisedAt)
        newlyFinal.push({ id: row.id, userId: row.userId, name: row.name });
      count += 1;
    }
    await this.audit.record({
      action: 'KPI_SCORECARDS_CALCULATED',
      entityType: 'KpiScorecard',
      entityId: month,
      after: { month, count, final, trial, by: actor ? actor.name : 'Scheduled job' },
    });
    if (newlyFinal.length) await this.tellFinal(month, newlyFinal, dir);
    return { month, count, final, trial };
  }

  private async tellFinal(
    month: string,
    cards: { id: string; userId: string | null }[],
    dir: Directory,
  ) {
    const name = formatKpiMonth(month);
    for (const c of cards)
      if (c.userId)
        await this.notifications.notify(c.userId, 'kpi.scorecard', {
          title: `Your scorecard for ${name} is ready`,
          body: 'See how it was worked out, and appeal within the time allowed if something looks wrong.',
          link: `/scorecards/${c.id}`,
          entityType: 'KpiScorecard',
          entityId: c.id,
        });
    const rows = await this.prisma.kpiScorecard.findMany({
      where: { id: { in: cards.map((c) => c.id) } },
      select: { kpiRole: true, userId: true, employeeId: true, unitId: true, locationIds: true },
    });
    const raters = new Set<string>();
    for (const r of rows) for (const id of await this.ratersFor(r, dir)) raters.add(id);
    for (const id of raters)
      await this.notifications.notify(id, 'kpi.team', {
        title: `Rate your team for ${name}`,
        body: 'Each rating needs a written comment, which the person rated can read.',
        link: `/scorecards?month=${month}&view=team`,
      });
  }

  /** The daily job: the month so far, and last month made final if it is not yet. From the first scored month on. */
  async runScheduled() {
    const rules = await this.rules.forMonth(kpiMonthOf(businessDate()));
    const thisMonth = kpiMonthOf(businessDate());
    const last = previousKpiMonth(thisMonth);
    const done: unknown[] = [];
    if (last >= rules.firstMonth) {
      const open = await this.prisma.kpiScorecard.count({ where: { month: last, status: 'OPEN' } });
      const any = await this.prisma.kpiScorecard.count({ where: { month: last } });
      if (open > 0 || any === 0) done.push(await this.calculate(last, null));
    }
    if (thisMonth >= rules.firstMonth) done.push(await this.calculate(thisMonth, null));
    return { done };
  }

  // ------------------------------------------------------------------------------------------------ reading

  private shownTotal(c: Pick<KpiScorecard, 'total' | 'adjustedTotal'>): number | null {
    const v = c.adjustedTotal ?? c.total;
    return v === null ? null : Number(v.toString());
  }

  async list(q: KpiListQuery, viewer: AuthUser) {
    const dir = await this.directory();
    const cards = await this.prisma.kpiScorecard.findMany({
      where: { month: q.month, ...(q.role ? { kpiRole: q.role } : {}) },
      include: { supervisorRating: { select: { id: true } }, appeal: { select: { status: true } } },
      orderBy: [{ kpiRole: 'asc' }, { name: 'asc' }],
    });
    const visible: typeof cards = [];
    const ratedBy = new Map<string, boolean>();
    for (const c of cards) {
      const raters = await this.ratersFor(c, dir);
      ratedBy.set(c.id, raters.includes(viewer.id));
      if (MANAGERS.has(viewer.role) || c.userId === viewer.id || raters.includes(viewer.id))
        visible.push(c);
    }
    const quarter = quarterMonths(q.month);
    const others = await this.prisma.kpiScorecard.findMany({
      where: { month: { in: quarter } },
      select: { month: true, userId: true, employeeId: true, total: true, adjustedTotal: true },
    });
    await this.audit.record({
      action: 'KPI_SCORECARDS_VIEWED',
      entityType: 'KpiScorecard',
      entityId: q.month,
      after: { month: q.month, shown: visible.length },
    });
    const rules = await this.rules.forMonth(q.month);
    return {
      month: q.month,
      trial: inTrial(q.month, rules.trial),
      canCalculate: viewer.role === Role.ADMIN,
      items: visible.map((c) => {
        const mine = others.filter((o) =>
          c.userId ? o.userId === c.userId : o.employeeId === c.employeeId,
        );
        const totals = mine.map((o) => this.shownTotal(o)).filter((v): v is number => v !== null);
        return {
          id: c.id,
          name: c.name,
          kpiRole: c.kpiRole,
          own: c.userId === viewer.id,
          status: c.status,
          trial: c.trial,
          total: this.shownTotal(c),
          adjusted: c.adjustedTotal !== null,
          rating:
            c.adjustedTotal !== null ? ratingFor(this.shownTotal(c)!, rules.ratingBands) : c.rating,
          colour:
            c.adjustedTotal !== null ? colourFor(this.shownTotal(c)!, rules.colours) : c.colour,
          complete: c.complete,
          rated: Boolean(c.supervisorRating),
          canRate: ratedBy.get(c.id) ?? false,
          appeal: c.appeal?.status ?? null,
          quarter: {
            months: quarter,
            average: totals.length
              ? Math.round((totals.reduce((s, v) => s + v, 0) / totals.length) * 10) / 10
              : null,
            counted: totals.length,
          },
        };
      }),
    };
  }

  private canSeeMoney(viewer: AuthUser, money: 'SALES' | 'MARGIN' | undefined): boolean {
    if (!money) return true;
    if (money === 'MARGIN')
      return (
        viewer.role === Role.ADMIN ||
        viewer.role === Role.OPS_MANAGER ||
        viewer.role === Role.SALES_MANAGER
      );
    return viewer.role !== Role.FARM_MANAGER && viewer.role !== Role.SUPPLY_OFFICER;
  }

  async get(id: string, viewer: AuthUser) {
    const card = await this.prisma.kpiScorecard.findUnique({
      where: { id },
      include: { supervisorRating: true, appeal: true },
    });
    if (!card) throw new AppError(ErrorCode.NOT_FOUND, 'Scorecard not found.');
    const dir = await this.directory();
    if (!(await this.canView(viewer, card, dir)))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Scores are confidential: you can see your own and your team’s.',
      );
    const raters = await this.ratersFor(card, dir);
    await this.audit.record({
      action: 'KPI_SCORECARD_VIEWED',
      entityType: 'KpiScorecard',
      entityId: card.id,
      after: { month: card.month, of: card.name },
    });
    const rules = card.rules as unknown as KpiRuleSet;
    const names = new Map(dir.users.map((u) => [u.id, u.name]));
    const nameOf = async (uid: string | null | undefined) =>
      uid
        ? (names.get(uid) ??
          (await this.prisma.user.findUnique({ where: { id: uid }, select: { name: true } }))
            ?.name ??
          null)
        : null;
    const results = (card.results as unknown as StoredResult[]).map((r) => {
      const d = KPI_BY_KEY.get(r.key)!;
      const money = this.canSeeMoney(viewer, d.money);
      return {
        key: r.key,
        part: r.part,
        label: d.label,
        howMeasured: d.howMeasured,
        measure: d.measure,
        value: r.value,
        display: money ? r.display : (r.plain ?? (r.value === null ? '—' : 'Hidden')),
        note: r.note ?? null,
        target: money ? (r.target ?? null) : null,
        bands: rules.rules?.[r.key]?.bands ?? [],
        score: r.score,
        weight: r.weight,
        evidence: money || !d.money ? r.evidence : [],
      };
    });
    const total = this.shownTotal(card);
    const appealDays = rules.appealDays ?? 14;
    const appealUntil = card.finalisedAt
      ? new Date(card.finalisedAt.getTime() + appealDays * 86_400_000)
      : null;
    const own = card.userId !== null && card.userId === viewer.id;
    const canRate = raters.includes(viewer.id);
    return {
      id: card.id,
      month: card.month,
      name: card.name,
      kpiRole: card.kpiRole,
      own,
      status: card.status,
      trial: card.trial,
      computedAt: card.computedAt,
      finalisedAt: card.finalisedAt,
      total,
      workedOutTotal: card.total === null ? null : Number(card.total.toString()),
      adjusted: card.adjustedTotal !== null,
      rating: total === null ? null : ratingFor(total, rules.ratingBands),
      colour: total === null ? null : colourFor(total, rules.colours),
      complete: card.complete,
      parts: card.parts,
      partWeights: rules.partWeights,
      results,
      supervisorPoints: supervisorPointsFor(card.kpiRole as never),
      supervisorRating: card.supervisorRating
        ? {
            points: card.supervisorRating.points,
            quality: card.supervisorRating.quality,
            comment: card.supervisorRating.comment,
            rater: await nameOf(card.supervisorRating.raterId),
            at: card.supervisorRating.updatedAt,
          }
        : null,
      raters: (await Promise.all(raters.map((r) => nameOf(r)))).filter(Boolean),
      canRate,
      appeal: card.appeal
        ? {
            status: card.appeal.status,
            reason: card.appeal.reason,
            raisedAt: card.appeal.createdAt,
            supervisorComment: card.appeal.supervisorComment,
            supervisor: await nameOf(card.appeal.supervisorId),
            supervisorAt: card.appeal.supervisorAt,
            decisionReason: card.appeal.decisionReason,
            decidedBy: await nameOf(card.appeal.decidedById),
            decidedAt: card.appeal.decidedAt,
            totalBefore:
              card.appeal.totalBefore === null ? null : Number(card.appeal.totalBefore.toString()),
            totalAfter:
              card.appeal.totalAfter === null ? null : Number(card.appeal.totalAfter.toString()),
          }
        : null,
      appealUntil,
      canAppeal:
        own &&
        card.status === 'FINAL' &&
        !card.appeal &&
        appealUntil !== null &&
        new Date() <= appealUntil,
      canCommentAppeal: canRate && card.appeal?.status === 'OPEN',
      canDecideAppeal:
        viewer.role === Role.ADMIN &&
        (card.appeal?.status === 'OPEN' || card.appeal?.status === 'COMMENTED'),
      canCalculate: viewer.role === Role.ADMIN,
    };
  }

  // ------------------------------------------------------------------------------------------------ rating

  async rate(id: string, input: KpiRateInput, viewer: AuthUser) {
    const card = await this.prisma.kpiScorecard.findUnique({
      where: { id },
      include: { supervisorRating: true },
    });
    if (!card) throw new AppError(ErrorCode.NOT_FOUND, 'Scorecard not found.');
    const dir = await this.directory();
    if (!(await this.ratersFor(card, dir)).includes(viewer.id))
      throw new AppError(ErrorCode.FORBIDDEN, 'Only their supervisor rates this person.');
    const allowed = supervisorPointsFor(card.kpiRole as never);
    const points: Record<string, number | null> = {};
    for (const p of allowed)
      points[p] = (input.points as Record<string, number | null | undefined>)[p] ?? null;
    if (!Object.values(points).some((v) => typeof v === 'number'))
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Rate at least one point.');
    const quality = card.kpiRole === 'NO_APP' ? (input.quality ?? null) : null;
    const rules = card.rules as unknown as KpiRuleSet;
    const result = await this.prisma.$transaction(async (tx) => {
      const rating = await tx.kpiRating.upsert({
        where: { scorecardId: card.id },
        update: { raterId: viewer.id, points, quality, comment: input.comment },
        create: {
          scorecardId: card.id,
          raterId: viewer.id,
          points,
          quality,
          comment: input.comment,
        },
      });
      const t = this.totals(card.kpiRole, card.results as unknown as StoredResult[], rating, rules);
      await tx.kpiScorecard.update({
        where: { id: card.id },
        data: {
          results: t.results as unknown as Prisma.InputJsonValue,
          parts: t.parts as unknown as Prisma.InputJsonValue,
          total: t.total,
          rating: t.rating,
          colour: t.colour,
          complete: t.complete,
        },
      });
      await this.audit.record(
        {
          action: 'KPI_RATED',
          entityType: 'KpiScorecard',
          entityId: card.id,
          before: card.supervisorRating
            ? {
                points: card.supervisorRating.points,
                quality: card.supervisorRating.quality,
                comment: card.supervisorRating.comment,
              }
            : null,
          after: { points, quality, comment: input.comment, total: t.total },
        },
        tx,
      );
      return t;
    });
    if (card.userId)
      await this.notifications.notify(card.userId, 'kpi.scorecard', {
        title: `${viewer.name} rated your ${formatKpiMonth(card.month)} scorecard`,
        body: 'Read their comment on your scorecard.',
        link: `/scorecards/${card.id}`,
        entityType: 'KpiScorecard',
        entityId: card.id,
      });
    return { total: result.total, rating: result.rating, complete: result.complete };
  }

  // ------------------------------------------------------------------------------------------------ appeals

  async appeal(id: string, reason: string, viewer: AuthUser) {
    const card = await this.prisma.kpiScorecard.findUnique({
      where: { id },
      include: { appeal: true },
    });
    if (!card) throw new AppError(ErrorCode.NOT_FOUND, 'Scorecard not found.');
    if (card.userId !== viewer.id)
      throw new AppError(ErrorCode.FORBIDDEN, 'You can appeal only your own scorecard.');
    if (card.status !== 'FINAL' || !card.finalisedAt)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'You can appeal once the month has ended and the scorecard is final.',
      );
    if (card.appeal)
      throw new AppError(ErrorCode.INVALID_STATE, 'This scorecard has already been appealed.');
    const days = (card.rules as unknown as KpiRuleSet).appealDays ?? 14;
    if (Date.now() > card.finalisedAt.getTime() + days * 86_400_000)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        `Appeals are made within ${days} days of the scorecard.`,
      );
    const row = await this.prisma.$transaction(async (tx) => {
      const a = await tx.kpiAppeal.create({
        data: {
          scorecardId: card.id,
          raisedById: viewer.id,
          reason,
          totalBefore: card.adjustedTotal ?? card.total,
        },
      });
      await this.audit.record(
        {
          action: 'KPI_APPEALED',
          entityType: 'KpiScorecard',
          entityId: card.id,
          after: { reason },
          reason,
        },
        tx,
      );
      return a;
    });
    const dir = await this.directory();
    const tell = new Set([
      ...(await this.ratersFor(card, dir)),
      ...dir.users.filter((u) => u.role === Role.ADMIN).map((u) => u.id),
    ]);
    tell.delete(viewer.id);
    for (const uid of tell)
      await this.notifications.notify(uid, 'kpi.team', {
        title: `${card.name} appealed their ${formatKpiMonth(card.month)} scorecard`,
        body: reason,
        link: `/scorecards/${card.id}`,
        entityType: 'KpiScorecard',
        entityId: card.id,
      });
    return { status: row.status };
  }

  async commentAppeal(id: string, comment: string, viewer: AuthUser) {
    const card = await this.prisma.kpiScorecard.findUnique({
      where: { id },
      include: { appeal: true },
    });
    if (!card?.appeal) throw new AppError(ErrorCode.NOT_FOUND, 'Appeal not found.');
    const dir = await this.directory();
    if (!(await this.ratersFor(card, dir)).includes(viewer.id))
      throw new AppError(ErrorCode.FORBIDDEN, 'Only their supervisor comments on the appeal.');
    if (card.appeal.status !== 'OPEN')
      throw new AppError(ErrorCode.INVALID_STATE, 'This appeal is past that step.');
    await this.prisma.$transaction(async (tx) => {
      await tx.kpiAppeal.update({
        where: { id: card.appeal!.id },
        data: {
          status: 'COMMENTED',
          supervisorId: viewer.id,
          supervisorComment: comment,
          supervisorAt: new Date(),
        },
      });
      await this.audit.record(
        {
          action: 'KPI_APPEAL_COMMENTED',
          entityType: 'KpiScorecard',
          entityId: card.id,
          after: { comment },
        },
        tx,
      );
    });
    return { status: 'COMMENTED' };
  }

  async decideAppeal(id: string, input: KpiAppealDecisionInput, viewer: AuthUser) {
    if (viewer.role !== Role.ADMIN)
      throw new AppError(ErrorCode.FORBIDDEN, 'The Admin decides appeals.');
    const card = await this.prisma.kpiScorecard.findUnique({
      where: { id },
      include: { appeal: true },
    });
    if (!card?.appeal) throw new AppError(ErrorCode.NOT_FOUND, 'Appeal not found.');
    if (card.appeal.status !== 'OPEN' && card.appeal.status !== 'COMMENTED')
      throw new AppError(ErrorCode.INVALID_STATE, 'This appeal has already been decided.');
    const before = this.shownTotal(card);
    const after = input.decision === 'CHANGE' ? Math.round(input.total! * 10) / 10 : before;
    await this.prisma.$transaction(async (tx) => {
      await tx.kpiAppeal.update({
        where: { id: card.appeal!.id },
        data: {
          status: input.decision === 'CHANGE' ? 'CHANGED' : 'CONFIRMED',
          decidedById: viewer.id,
          decidedAt: new Date(),
          decisionReason: input.reason,
          totalAfter: after,
        },
      });
      if (input.decision === 'CHANGE')
        await tx.kpiScorecard.update({ where: { id: card.id }, data: { adjustedTotal: after } });
      await this.audit.record(
        {
          action: 'KPI_APPEAL_DECIDED',
          entityType: 'KpiScorecard',
          entityId: card.id,
          before: { total: before },
          after: { decision: input.decision, total: after },
          reason: input.reason,
        },
        tx,
      );
    });
    if (card.userId)
      await this.notifications.notify(card.userId, 'kpi.scorecard', {
        title:
          input.decision === 'CHANGE'
            ? `Your appeal was upheld: your ${formatKpiMonth(card.month)} score is now ${after}`
            : `Your ${formatKpiMonth(card.month)} score stays as it was`,
        body: input.reason,
        link: `/scorecards/${card.id}`,
        entityType: 'KpiScorecard',
        entityId: card.id,
      });
    return { status: input.decision === 'CHANGE' ? 'CHANGED' : 'CONFIRMED', total: after };
  }

  /** Appeals waiting: the Admin sees all, a supervisor the ones on their team. */
  async appeals(viewer: AuthUser) {
    const rows = await this.prisma.kpiAppeal.findMany({
      where: { status: { in: ['OPEN', 'COMMENTED'] } },
      include: { scorecard: true },
      orderBy: { createdAt: 'asc' },
    });
    const dir = await this.directory();
    const out = [];
    for (const r of rows) {
      const mine =
        viewer.role === Role.ADMIN || (await this.ratersFor(r.scorecard, dir)).includes(viewer.id);
      if (!mine) continue;
      out.push({
        scorecardId: r.scorecardId,
        name: r.scorecard.name,
        month: r.scorecard.month,
        status: r.status,
        reason: r.reason,
        raisedAt: r.createdAt,
      });
    }
    return { items: out };
  }
}
