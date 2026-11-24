import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { onDuplicate } from './reference.service';

type Subject = 'CROP' | 'ANIMAL';
type Host = { cropId?: string | undefined; speciesId?: string | undefined };
type Db = Prisma.TransactionClient | PrismaService;

const FULL = {
  hosts: {
    include: {
      crop: { select: { id: true, name: true } },
      species: { select: { id: true, name: true } },
    },
  },
  symptoms: { include: { symptom: true }, orderBy: { weight: 'desc' as const } },
  _count: { select: { protocols: true } },
} satisfies Prisma.ProblemInclude;
type ProblemFull = Prisma.ProblemGetPayload<{ include: typeof FULL }>;

/** Pests, diseases, weeds and animal conditions, the crops or animals each affects, and the symptoms that point to it. */
@Injectable()
export class ProblemsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private view(p: ProblemFull) {
    const { _count, hosts, symptoms, ...rest } = p;
    return {
      ...rest,
      hosts: hosts.map((h) => ({
        id: h.id,
        cropId: h.cropId,
        speciesId: h.speciesId,
        name: h.crop?.name ?? h.species?.name ?? '',
      })),
      symptoms: symptoms.map((s) => ({
        symptomId: s.symptomId,
        description: s.symptom.description,
        weight: s.weight,
      })),
      protocolCount: _count.protocols,
    };
  }

  private async load(id: string, db: Db = this.prisma): Promise<ProblemFull> {
    const p = await db.problem.findUnique({ where: { id }, include: FULL });
    if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Problem not found.');
    return p;
  }

  async list(q: {
    q?: string | undefined;
    subject?: Subject | undefined;
    kind?: Prisma.ProblemWhereInput['kind'] | undefined;
    cropId?: string | undefined;
    speciesId?: string | undefined;
    active: string;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.ProblemWhereInput = {
      ...(q.active === 'all' ? {} : { isActive: q.active === 'true' }),
      ...(q.subject ? { subject: q.subject } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.cropId ? { hosts: { some: { cropId: q.cropId } } } : {}),
      ...(q.speciesId ? { hosts: { some: { speciesId: q.speciesId } } } : {}),
      ...(q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.problem.count({ where }),
      this.prisma.problem.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: FULL,
      }),
    ]);
    return { items: rows.map((r) => this.view(r)), page: q.page, pageSize: q.pageSize, total };
  }

  async get(id: string) {
    return this.view(await this.load(id));
  }

  /** Every host must exist, be active, and be the right kind for the problem (crops for a crop problem, species for an animal one). */
  private async checkHosts(subject: Subject, hosts: readonly Host[], db: Db) {
    const crops = hosts.flatMap((h) => (h.cropId ? [h.cropId] : []));
    const species = hosts.flatMap((h) => (h.speciesId ? [h.speciesId] : []));
    if (new Set(crops).size !== crops.length || new Set(species).size !== species.length)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A crop or animal is listed twice.');
    if (subject === 'CROP' && species.length > 0)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A crop problem can only affect crops.');
    if (subject === 'ANIMAL' && crops.length > 0)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'An animal problem can only affect animal species.',
      );
    const [c, s] = await Promise.all([
      crops.length ? db.crop.findMany({ where: { id: { in: crops }, isActive: true } }) : [],
      species.length
        ? db.animalSpecies.findMany({ where: { id: { in: species }, isActive: true } })
        : [],
    ]);
    if (c.length !== crops.length || s.length !== species.length)
      throw new AppError(
        ErrorCode.NOT_FOUND,
        'One of the crops or animals was not found, or is switched off.',
      );
  }

  private async checkPhotos(ids: readonly string[], db: Db) {
    if (ids.length === 0) return;
    const found = await db.fileObject.count({ where: { id: { in: [...ids] } } });
    if (found !== new Set(ids).size)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'One of the photos was not found. Upload it first.',
      );
  }

  async create(input: {
    name: string;
    kind: Prisma.ProblemCreateInput['kind'];
    subject: Subject;
    description?: string | undefined;
    photoFileIds: string[];
    hosts: Host[];
  }) {
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          await this.checkHosts(input.subject, input.hosts, tx);
          await this.checkPhotos(input.photoFileIds, tx);
          const row = await tx.problem.create({
            data: {
              name: input.name,
              kind: input.kind,
              subject: input.subject,
              description: input.description ?? null,
              photoFileIds: input.photoFileIds,
              hosts: {
                create: input.hosts.map((h) => ({
                  cropId: h.cropId ?? null,
                  speciesId: h.speciesId ?? null,
                })),
              },
            },
            include: FULL,
          });
          const view = this.view(row);
          await this.audit.record(
            { action: 'PROBLEM_CREATED', entityType: 'Problem', entityId: row.id, after: view },
            tx,
          );
          return view;
        }),
      `A ${input.subject === 'CROP' ? 'crop' : 'animal'} problem called "${input.name}" already exists.`,
    );
  }

  async update(
    id: string,
    input: {
      name?: string | undefined;
      kind?: Prisma.ProblemCreateInput['kind'] | undefined;
      description?: string | null | undefined;
      photoFileIds?: string[] | undefined;
      isActive?: boolean | undefined;
      hosts?: Host[] | undefined;
    },
  ) {
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const before = this.view(await this.load(id, tx));
          if (input.photoFileIds) await this.checkPhotos(input.photoFileIds, tx);
          if (input.hosts) {
            await this.checkHosts(before.subject, input.hosts, tx);
            // A host a protocol relies on cannot be dropped, or the protocol would describe something the problem no longer covers.
            const idOf = (h: { cropId?: string | null; speciesId?: string | null }) =>
              h.cropId ?? h.speciesId ?? '';
            const keep = new Set(input.hosts.map(idOf));
            const dropped = before.hosts.filter((h) => !keep.has(idOf(h)));
            for (const h of dropped) {
              const used = await tx.protocol.count({
                where: {
                  problemId: id,
                  ...(h.cropId ? { cropId: h.cropId } : { speciesId: h.speciesId }),
                },
              });
              if (used > 0)
                throw new AppError(
                  ErrorCode.INVALID_STATE,
                  `${h.name} cannot be removed: ${used} protocol${used === 1 ? '' : 's'} for this problem use it.`,
                );
            }
            await tx.problemHost.deleteMany({ where: { problemId: id } });
            await tx.problemHost.createMany({
              data: input.hosts.map((h) => ({
                problemId: id,
                cropId: h.cropId ?? null,
                speciesId: h.speciesId ?? null,
              })),
            });
          }
          await tx.problem.update({
            where: { id },
            data: {
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.kind !== undefined ? { kind: input.kind } : {}),
              ...(input.description !== undefined ? { description: input.description } : {}),
              ...(input.photoFileIds !== undefined ? { photoFileIds: input.photoFileIds } : {}),
              ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
            },
          });
          const after = this.view(await this.load(id, tx));
          await this.audit.record(
            { action: 'PROBLEM_UPDATED', entityType: 'Problem', entityId: id, before, after },
            tx,
          );
          return after;
        }),
      `A problem called "${input.name}" already exists.`,
    );
  }

  /** The symptoms of a problem and how strongly each points to it. Replaces the whole list. */
  async setSymptoms(id: string, symptoms: { symptomId: string; weight: number }[]) {
    return this.prisma.$transaction(async (tx) => {
      const before = this.view(await this.load(id, tx));
      const ids = symptoms.map((s) => s.symptomId);
      const found = ids.length
        ? await tx.symptom.findMany({ where: { id: { in: ids }, isActive: true } })
        : [];
      if (found.length !== ids.length)
        throw new AppError(
          ErrorCode.NOT_FOUND,
          'One of the symptoms was not found, or is switched off.',
        );
      if (found.some((s) => s.subject !== before.subject))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `A ${before.subject === 'CROP' ? 'crop' : 'animal'} problem can only use ${before.subject === 'CROP' ? 'crop' : 'animal'} symptoms.`,
        );
      await tx.problemSymptom.deleteMany({ where: { problemId: id } });
      if (symptoms.length)
        await tx.problemSymptom.createMany({
          data: symptoms.map((s) => ({ problemId: id, symptomId: s.symptomId, weight: s.weight })),
        });
      const after = this.view(await this.load(id, tx));
      await this.audit.record(
        {
          action: 'PROBLEM_SYMPTOMS_SET',
          entityType: 'Problem',
          entityId: id,
          before: before.symptoms,
          after: after.symptoms,
        },
        tx,
      );
      return after;
    });
  }
}
