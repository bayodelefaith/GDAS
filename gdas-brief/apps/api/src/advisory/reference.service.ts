import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;
type Paged = { q?: string | undefined; page: number; pageSize: number };

/** Runs a write and turns a unique-key clash into the standard duplicate error. */
export async function onDuplicate<T>(work: () => Promise<T>, message: string): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
      throw new AppError(ErrorCode.DUPLICATE, message);
    throw e;
  }
}

const activeWhere = (active: string) => (active === 'all' ? {} : { isActive: active === 'true' });

/**
 * The lists the knowledge base is built from: crops and stages, animal species and classes, symptoms, active ingredients
 * and the pairs that must not be mixed (docs/modules/advisory.md §2). Admin and Operations Manager edit; advisors read.
 * GDAS enters all of it: nothing is seeded in production (CLAUDE.md rule 8).
 */
@Injectable()
export class ReferenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async log(
    action: string,
    entityType: string,
    entityId: string,
    before: unknown,
    after: unknown,
    db: Db = this.prisma,
  ) {
    await this.audit.record({ action, entityType, entityId, before, after }, db);
  }

  // ------------------------------------------------------------------------------------------------ crops

  async listCrops(q: Paged & { active: string }) {
    const where: Prisma.CropWhereInput = {
      ...activeWhere(q.active),
      ...(q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [total, items] = await Promise.all([
      this.prisma.crop.count({ where }),
      this.prisma.crop.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { stages: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
      }),
    ]);
    return { items, page: q.page, pageSize: q.pageSize, total };
  }

  async createCrop(input: { name: string; botanicalName?: string | undefined }) {
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.crop.create({
            data: { name: input.name, botanicalName: input.botanicalName ?? null },
            include: { stages: true },
          });
          await this.log('CROP_CREATED', 'Crop', row.id, null, row, tx);
          return row;
        }),
      `A crop called "${input.name}" already exists.`,
    );
  }

  async updateCrop(
    id: string,
    input: {
      name?: string | undefined;
      botanicalName?: string | null | undefined;
      isActive?: boolean | undefined;
    },
  ) {
    const before = await this.prisma.crop.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Crop not found.');
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.crop.update({
            where: { id },
            data: {
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.botanicalName !== undefined ? { botanicalName: input.botanicalName } : {}),
              ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
            },
            include: { stages: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
          });
          await this.log('CROP_UPDATED', 'Crop', id, before, row, tx);
          return row;
        }),
      `A crop called "${input.name}" already exists.`,
    );
  }

  async addStage(cropId: string, input: { name: string; sortOrder?: number | undefined }) {
    const crop = await this.prisma.crop.findUnique({
      where: { id: cropId },
      include: { stages: true },
    });
    if (!crop) throw new AppError(ErrorCode.NOT_FOUND, 'Crop not found.');
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.cropStage.create({
            data: {
              cropId,
              name: input.name,
              sortOrder:
                input.sortOrder ?? Math.max(-1, ...crop.stages.map((s) => s.sortOrder)) + 1,
            },
          });
          await this.log('CROP_STAGE_CREATED', 'CropStage', row.id, null, row, tx);
          return row;
        }),
      `"${crop.name}" already has a stage called "${input.name}".`,
    );
  }

  async updateStage(
    id: string,
    input: { name?: string | undefined; sortOrder?: number | undefined },
  ) {
    const before = await this.prisma.cropStage.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Stage not found.');
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.cropStage.update({
            where: { id },
            data: {
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
            },
          });
          await this.log('CROP_STAGE_UPDATED', 'CropStage', id, before, row, tx);
          return row;
        }),
      'That crop already has a stage with this name.',
    );
  }

  /** A stage a protocol refers to cannot be removed: take it off the protocol first. */
  async deleteStage(id: string) {
    const before = await this.prisma.cropStage.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Stage not found.');
    const used = await this.prisma.protocol.count({ where: { stageIds: { has: id } } });
    if (used > 0)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        `${used} protocol${used === 1 ? '' : 's'} use this stage. Remove it from them first.`,
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.cropStage.delete({ where: { id } });
      await this.log('CROP_STAGE_DELETED', 'CropStage', id, before, null, tx);
    });
    return { ok: true };
  }

  // ------------------------------------------------------------------------------------------------ animals

  async listSpecies(q: Paged & { active: string }) {
    const where: Prisma.AnimalSpeciesWhereInput = {
      ...activeWhere(q.active),
      ...(q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [total, items] = await Promise.all([
      this.prisma.animalSpecies.count({ where }),
      this.prisma.animalSpecies.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { classes: { orderBy: { name: 'asc' } } },
      }),
    ]);
    return { items, page: q.page, pageSize: q.pageSize, total };
  }

  async createSpecies(input: { name: string }) {
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.animalSpecies.create({
            data: { name: input.name },
            include: { classes: true },
          });
          await this.log('SPECIES_CREATED', 'AnimalSpecies', row.id, null, row, tx);
          return row;
        }),
      `A species called "${input.name}" already exists.`,
    );
  }

  async updateSpecies(
    id: string,
    input: { name?: string | undefined; isActive?: boolean | undefined },
  ) {
    const before = await this.prisma.animalSpecies.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Species not found.');
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.animalSpecies.update({
            where: { id },
            data: {
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
            },
            include: { classes: { orderBy: { name: 'asc' } } },
          });
          await this.log('SPECIES_UPDATED', 'AnimalSpecies', id, before, row, tx);
          return row;
        }),
      `A species called "${input.name}" already exists.`,
    );
  }

  async addClass(
    speciesId: string,
    input: {
      name: string;
      minWeightKg?: string | undefined;
      maxWeightKg?: string | undefined;
      minAgeDays?: number | undefined;
      maxAgeDays?: number | undefined;
    },
  ) {
    const species = await this.prisma.animalSpecies.findUnique({ where: { id: speciesId } });
    if (!species) throw new AppError(ErrorCode.NOT_FOUND, 'Species not found.');
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.animalClass.create({
            data: {
              speciesId,
              name: input.name,
              minWeightKg: input.minWeightKg ?? null,
              maxWeightKg: input.maxWeightKg ?? null,
              minAgeDays: input.minAgeDays ?? null,
              maxAgeDays: input.maxAgeDays ?? null,
            },
          });
          await this.log('ANIMAL_CLASS_CREATED', 'AnimalClass', row.id, null, row, tx);
          return row;
        }),
      `"${species.name}" already has a class called "${input.name}".`,
    );
  }

  async updateClass(
    id: string,
    input: {
      name?: string | undefined;
      minWeightKg?: string | null | undefined;
      maxWeightKg?: string | null | undefined;
      minAgeDays?: number | null | undefined;
      maxAgeDays?: number | null | undefined;
    },
  ) {
    const before = await this.prisma.animalClass.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Class not found.');
    const next = {
      minWeightKg:
        input.minWeightKg !== undefined
          ? input.minWeightKg
          : (before.minWeightKg?.toString() ?? null),
      maxWeightKg:
        input.maxWeightKg !== undefined
          ? input.maxWeightKg
          : (before.maxWeightKg?.toString() ?? null),
      minAgeDays: input.minAgeDays !== undefined ? input.minAgeDays : before.minAgeDays,
      maxAgeDays: input.maxAgeDays !== undefined ? input.maxAgeDays : before.maxAgeDays,
    };
    // The request check only sees what was sent; this checks the range that would result.
    if (
      (next.minWeightKg !== null &&
        next.maxWeightKg !== null &&
        Number(next.minWeightKg) > Number(next.maxWeightKg)) ||
      (next.minAgeDays !== null && next.maxAgeDays !== null && next.minAgeDays > next.maxAgeDays)
    )
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A range cannot end before it starts.');
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.animalClass.update({
            where: { id },
            data: { ...(input.name !== undefined ? { name: input.name } : {}), ...next },
          });
          await this.log('ANIMAL_CLASS_UPDATED', 'AnimalClass', id, before, row, tx);
          return row;
        }),
      'That species already has a class with this name.',
    );
  }

  async deleteClass(id: string) {
    const before = await this.prisma.animalClass.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Class not found.');
    const used = await this.prisma.protocol.count({ where: { animalClassIds: { has: id } } });
    if (used > 0)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        `${used} protocol${used === 1 ? '' : 's'} use this class. Remove it from them first.`,
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.animalClass.delete({ where: { id } });
      await this.log('ANIMAL_CLASS_DELETED', 'AnimalClass', id, before, null, tx);
    });
    return { ok: true };
  }

  // ------------------------------------------------------------------------------------------------ symptoms

  async listSymptoms(q: Paged & { subject?: 'CROP' | 'ANIMAL' | undefined; active: string }) {
    const where: Prisma.SymptomWhereInput = {
      ...activeWhere(q.active),
      ...(q.subject ? { subject: q.subject } : {}),
      ...(q.q ? { description: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [total, items] = await Promise.all([
      this.prisma.symptom.count({ where }),
      this.prisma.symptom.findMany({
        where,
        orderBy: { description: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items, page: q.page, pageSize: q.pageSize, total };
  }

  async createSymptom(input: { description: string; subject: 'CROP' | 'ANIMAL' }) {
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.symptom.create({ data: input });
          await this.log('SYMPTOM_CREATED', 'Symptom', row.id, null, row, tx);
          return row;
        }),
      'That symptom is already in the list.',
    );
  }

  async updateSymptom(
    id: string,
    input: { description?: string | undefined; isActive?: boolean | undefined },
  ) {
    const before = await this.prisma.symptom.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Symptom not found.');
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.symptom.update({
            where: { id },
            data: {
              ...(input.description !== undefined ? { description: input.description } : {}),
              ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
            },
          });
          await this.log('SYMPTOM_UPDATED', 'Symptom', id, before, row, tx);
          return row;
        }),
      'That symptom is already in the list.',
    );
  }

  // ------------------------------------------------------------------------------------------------ ingredients

  async listIngredients(q: Paged) {
    const where: Prisma.ActiveIngredientWhereInput = q.q
      ? { name: { contains: q.q, mode: 'insensitive' } }
      : {};
    const [total, items] = await Promise.all([
      this.prisma.activeIngredient.count({ where }),
      this.prisma.activeIngredient.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { _count: { select: { products: true } } },
      }),
    ]);
    return {
      items: items.map(({ _count, ...i }) => ({ ...i, productCount: _count.products })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async createIngredient(input: {
    name: string;
    moaScheme: Prisma.ActiveIngredientCreateInput['moaScheme'];
    moaGroup?: string | undefined;
    notes?: string | undefined;
  }) {
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.activeIngredient.create({
            data: {
              name: input.name,
              moaScheme: input.moaScheme,
              moaGroup: input.moaGroup ?? null,
              notes: input.notes ?? null,
            },
          });
          await this.log('INGREDIENT_CREATED', 'ActiveIngredient', row.id, null, row, tx);
          return row;
        }),
      `An ingredient called "${input.name}" already exists.`,
    );
  }

  async updateIngredient(
    id: string,
    input: {
      name?: string | undefined;
      moaScheme?: Prisma.ActiveIngredientCreateInput['moaScheme'] | undefined;
      moaGroup?: string | null | undefined;
      notes?: string | null | undefined;
    },
  ) {
    const before = await this.prisma.activeIngredient.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Ingredient not found.');
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.activeIngredient.update({
            where: { id },
            data: {
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.moaScheme !== undefined ? { moaScheme: input.moaScheme } : {}),
              ...(input.moaGroup !== undefined ? { moaGroup: input.moaGroup } : {}),
              ...(input.notes !== undefined ? { notes: input.notes } : {}),
            },
          });
          await this.log('INGREDIENT_UPDATED', 'ActiveIngredient', id, before, row, tx);
          return row;
        }),
      `An ingredient called "${input.name}" already exists.`,
    );
  }

  // ------------------------------------------------------------------------------------------------ do not mix

  async listDoNotMix() {
    const rows = await this.prisma.doNotMix.findMany({
      include: { ingredientA: true, ingredientB: true },
      orderBy: { createdAt: 'desc' },
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        ingredientAId: r.ingredientAId,
        ingredientAName: r.ingredientA.name,
        ingredientBId: r.ingredientBId,
        ingredientBName: r.ingredientB.name,
        note: r.note,
      })),
    };
  }

  /** The pair is stored once, smaller id first, so (A, B) and (B, A) are the same pair. */
  async createDoNotMix(input: {
    ingredientAId: string;
    ingredientBId: string;
    note?: string | undefined;
  }) {
    const [a, b] = [input.ingredientAId, input.ingredientBId].sort() as [string, string];
    const found = await this.prisma.activeIngredient.findMany({ where: { id: { in: [a, b] } } });
    if (found.length !== 2) throw new AppError(ErrorCode.NOT_FOUND, 'Ingredient not found.');
    return onDuplicate(
      () =>
        this.prisma.$transaction(async (tx) => {
          const row = await tx.doNotMix.create({
            data: { ingredientAId: a, ingredientBId: b, note: input.note ?? null },
          });
          await this.log('DO_NOT_MIX_CREATED', 'DoNotMix', row.id, null, row, tx);
          return {
            id: row.id,
            ingredientAId: a,
            ingredientAName: found.find((f) => f.id === a)!.name,
            ingredientBId: b,
            ingredientBName: found.find((f) => f.id === b)!.name,
            note: row.note,
          };
        }),
      'Those two ingredients are already listed as not to be mixed.',
    );
  }

  async deleteDoNotMix(id: string) {
    const before = await this.prisma.doNotMix.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Pair not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.doNotMix.delete({ where: { id } });
      await this.log('DO_NOT_MIX_DELETED', 'DoNotMix', id, before, null, tx);
    });
    return { ok: true };
  }
}
