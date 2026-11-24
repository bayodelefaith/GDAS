import {
  MOA_SCHEMES,
  PROBLEM_KINDS,
  ADVISORY_SUBJECTS,
  Role,
  UOM_VALUES,
  businessDate,
  nextReviewDue,
  protocolProblems,
} from '@gdas/shared';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import { assertUnitsFit, type DoseProtocol } from '../advisory/dose';
import { Prisma } from '../generated/prisma/client';
import type { ImportType, ParsedRow } from './import-types';
import { dupInFile, norm, run, type RowReader } from './import-helpers';

/**
 * Knowledge base imports (docs/08 §2). GDAS supplies the content; nothing here invents any (CLAUDE.md rule 8). Imports add
 * and update, and never remove: a crop's stage, a problem's host or a symptom's link is taken away on its own page, where the
 * protocols that depend on it are visible. Everything imported is real content, so `isDemo` is never set.
 */

const ADMIN_OPS = [Role.ADMIN, Role.OPS_MANAGER] as const;
type Subject = (typeof ADVISORY_SUBJECTS)[number];
const pipes = (v: string | undefined): string[] =>
  (v ?? '')
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean);
const NUM = '\\d+(?:\\.\\d{1,3})?';

// ------------------------------------------------------------------------------------------------ kb-crops

interface CropPlan {
  create: { name: string; botanicalName: string | null; stages: string[] }[];
  update: {
    id: string;
    botanicalName: string | undefined;
    newStages: { name: string; sortOrder: number }[];
  }[];
}
export const kbCrops: ImportType<CropPlan> = {
  key: 'kb-crops',
  label: 'Knowledge base: crops and growth stages',
  roles: ADMIN_OPS,
  columns: [
    {
      name: 'name',
      required: true,
      note: 'The crop. An existing crop with this name is updated.',
      example: 'Maize',
    },
    { name: 'botanicalName', note: 'The Latin name, if you want it shown.', example: 'Zea mays' },
    {
      name: 'stages',
      note: 'Growth stages in order, separated by | . Stages already on the crop are kept; none are removed here.',
      example: 'Seedling | Vegetative | Tasselling | Grain filling',
    },
  ],
  async plan(rows, db) {
    const have = await db.crop.findMany({ include: { stages: true } });
    const byName = new Map(have.map((c) => [norm(c.name), c]));
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as CropPlan,
      (r, plan, seen) => {
        const name = r.str('name', { required: true, max: 80 });
        if (!name || dupInFile(r, seen, norm(name), 'name')) return;
        const botanical = r.str('botanicalName', { max: 120 });
        const stages = pipes(r.str('stages'));
        if (new Set(stages.map(norm)).size !== stages.length)
          return r.fail('stages', 'A stage is listed twice.');
        if (stages.some((s) => s.length > 80)) return r.fail('stages', 'A stage name is too long.');
        const crop = byName.get(norm(name));
        if (!crop) {
          plan.create.push({ name, botanicalName: botanical ?? null, stages });
          counts.create += 1;
          return;
        }
        const known = new Set(crop.stages.map((s) => norm(s.name)));
        const newStages = stages
          .map((s, i) => ({ name: s, sortOrder: i }))
          .filter((s) => !known.has(norm(s.name)));
        const botanicalChanged = botanical !== undefined && botanical !== crop.botanicalName;
        if (!botanicalChanged && newStages.length === 0) counts.skip += 1;
        else {
          plan.update.push({
            id: crop.id,
            botanicalName: botanicalChanged ? botanical : undefined,
            newStages,
          });
          counts.update += 1;
        }
      },
      counts,
    );
  },
  async apply(tx, plan) {
    for (const c of plan.create)
      await tx.crop.create({
        data: {
          name: c.name,
          botanicalName: c.botanicalName,
          stages: { create: c.stages.map((name, sortOrder) => ({ name, sortOrder })) },
        },
      });
    for (const u of plan.update) {
      if (u.botanicalName !== undefined)
        await tx.crop.update({ where: { id: u.id }, data: { botanicalName: u.botanicalName } });
      for (const s of u.newStages) await tx.cropStage.create({ data: { cropId: u.id, ...s } });
    }
  },
};

// ------------------------------------------------------------------------------------------------ kb-species

interface ClassSpec {
  name: string;
  minWeightKg: string | null;
  maxWeightKg: string | null;
}
interface SpeciesPlan {
  create: { name: string; classes: ClassSpec[] }[];
  update: { id: string; classes: ClassSpec[] }[];
}
/** `Grower:20-60`, `Sow:150-` (no upper limit), `Piglet` (no weight range). */
function parseClass(text: string): ClassSpec | string {
  const m = new RegExp(`^([^:]+?)\\s*(?::\\s*(${NUM})?\\s*-\\s*(${NUM})?)?$`).exec(text);
  if (!m) return `"${text}" is not written as name:minKg-maxKg.`;
  const [, name, lo, hi] = m;
  if (lo !== undefined && hi !== undefined && Number(lo) > Number(hi))
    return `"${text}": the range ends before it starts.`;
  return { name: name!.trim(), minWeightKg: lo ?? null, maxWeightKg: hi ?? null };
}
export const kbSpecies: ImportType<SpeciesPlan> = {
  key: 'kb-species',
  label: 'Knowledge base: animal species and classes',
  roles: ADMIN_OPS,
  columns: [
    {
      name: 'name',
      required: true,
      note: 'The species. An existing one is updated.',
      example: 'Pig',
    },
    {
      name: 'classes',
      note: 'Age or size classes, separated by | , each as name:minKg-maxKg. The weights are optional. Classes already on the species are kept (a range that differs is updated).',
      example: 'Piglet:1-15 | Grower:15-60 | Finisher:60-110 | Sow',
    },
  ],
  async plan(rows, db) {
    const have = await db.animalSpecies.findMany({ include: { classes: true } });
    const byName = new Map(have.map((s) => [norm(s.name), s]));
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as SpeciesPlan,
      (r, plan, seen) => {
        const name = r.str('name', { required: true, max: 80 });
        if (!name || dupInFile(r, seen, norm(name), 'name')) return;
        const classes: ClassSpec[] = [];
        for (const part of pipes(r.str('classes'))) {
          const c = parseClass(part);
          if (typeof c === 'string') return r.fail('classes', c);
          classes.push(c);
        }
        if (new Set(classes.map((c) => norm(c.name))).size !== classes.length)
          return r.fail('classes', 'A class is listed twice.');
        const sp = byName.get(norm(name));
        if (!sp) {
          plan.create.push({ name, classes });
          counts.create += 1;
          return;
        }
        const changed = classes.filter((c) => {
          const old = sp.classes.find((k) => norm(k.name) === norm(c.name));
          return (
            !old ||
            Number(old.minWeightKg ?? NaN) !== Number(c.minWeightKg ?? NaN) ||
            Number(old.maxWeightKg ?? NaN) !== Number(c.maxWeightKg ?? NaN)
          );
        });
        if (changed.length === 0) counts.skip += 1;
        else {
          plan.update.push({ id: sp.id, classes: changed });
          counts.update += 1;
        }
      },
      counts,
    );
  },
  async apply(tx, plan) {
    for (const s of plan.create)
      await tx.animalSpecies.create({
        data: { name: s.name, classes: { create: s.classes } },
      });
    for (const u of plan.update)
      for (const c of u.classes) {
        const { name, ...range } = c;
        await tx.animalClass.upsert({
          where: { speciesId_name: { speciesId: u.id, name } },
          create: { speciesId: u.id, name, ...range },
          update: range,
        });
      }
  },
};

// ------------------------------------------------------------------------------------------------ kb-active-ingredients

interface IngredientPlan {
  create: { name: string; moaScheme: (typeof MOA_SCHEMES)[number]; moaGroup: string | null }[];
  update: { id: string; moaScheme: (typeof MOA_SCHEMES)[number]; moaGroup: string | null }[];
}
export const kbIngredients: ImportType<IngredientPlan> = {
  key: 'kb-active-ingredients',
  label: 'Knowledge base: active ingredients',
  roles: ADMIN_OPS,
  columns: [
    {
      name: 'name',
      required: true,
      note: 'The active ingredient. An existing one is updated.',
      example: 'Lambda-cyhalothrin',
    },
    {
      name: 'moaScheme',
      required: true,
      note: `How it works, for the rotation warning. One of: ${MOA_SCHEMES.join(', ')}. Use OTHER if you do not know.`,
      example: 'IRAC',
    },
    {
      name: 'moaGroup',
      note: 'The group within that scheme, for example 3A. Leave blank if unknown: a blank group never triggers the rotation warning.',
      example: '3A',
    },
  ],
  async plan(rows, db) {
    const have = await db.activeIngredient.findMany();
    const byName = new Map(have.map((i) => [norm(i.name), i]));
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as IngredientPlan,
      (r, plan, seen) => {
        const name = r.str('name', { required: true, max: 120 });
        const scheme = r.enum('moaScheme', MOA_SCHEMES, { required: true });
        const group = r.str('moaGroup', { max: 20 }) ?? null;
        if (!name || !scheme || dupInFile(r, seen, norm(name), 'name')) return;
        const old = byName.get(norm(name));
        if (!old) {
          plan.create.push({ name, moaScheme: scheme, moaGroup: group });
          counts.create += 1;
        } else if (old.moaScheme === scheme && old.moaGroup === group) counts.skip += 1;
        else {
          plan.update.push({ id: old.id, moaScheme: scheme, moaGroup: group });
          counts.update += 1;
        }
      },
      counts,
    );
  },
  async apply(tx, plan) {
    for (const c of plan.create) await tx.activeIngredient.create({ data: c });
    for (const { id, ...data } of plan.update)
      await tx.activeIngredient.update({ where: { id }, data });
  },
};

// ------------------------------------------------------------------------------------------------ kb-product-ingredients

interface ProductIngredientPlan {
  create: { productId: string; activeIngredientId: string; concentration: string | null }[];
  update: { id: string; concentration: string | null }[];
}
export const kbProductIngredients: ImportType<ProductIngredientPlan> = {
  key: 'kb-product-ingredients',
  label: 'Knowledge base: what is in each product',
  roles: ADMIN_OPS,
  columns: [
    { name: 'sku', required: true, note: 'SKU of an existing product.', example: 'AGR-000001' },
    {
      name: 'ingredient',
      required: true,
      note: 'An existing active ingredient. Import ingredients first.',
      example: 'Lambda-cyhalothrin',
    },
    { name: 'concentration', note: 'As printed on the label.', example: '25 g/L' },
  ],
  async plan(rows, db) {
    const skus = [
      ...new Set(
        rows
          .map((r) =>
            String(r.cells['sku'] ?? '')
              .trim()
              .toUpperCase(),
          )
          .filter(Boolean),
      ),
    ];
    const products = await db.product.findMany({ where: { sku: { in: skus } } });
    const bySku = new Map(products.map((p) => [p.sku, p]));
    const ingredients = await db.activeIngredient.findMany();
    const byName = new Map(ingredients.map((i) => [norm(i.name), i]));
    const links = await db.productIngredient.findMany({
      where: { productId: { in: products.map((p) => p.id) } },
    });
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as ProductIngredientPlan,
      (r, plan, seen) => {
        const sku = r.str('sku', { required: true })?.toUpperCase();
        const name = r.str('ingredient', { required: true, max: 120 });
        const conc = r.str('concentration', { max: 60 }) ?? null;
        if (!sku || !name || dupInFile(r, seen, `${sku}|${norm(name)}`, 'ingredient')) return;
        const product = bySku.get(sku);
        if (!product) return r.fail('sku', `Product ${sku} does not exist. Import products first.`);
        const ing = byName.get(norm(name));
        if (!ing)
          return r.fail(
            'ingredient',
            `There is no active ingredient called "${name}". Import ingredients first.`,
          );
        const link = links.find(
          (l) => l.productId === product.id && l.activeIngredientId === ing.id,
        );
        if (!link) {
          plan.create.push({
            productId: product.id,
            activeIngredientId: ing.id,
            concentration: conc,
          });
          counts.create += 1;
        } else if (link.concentration === conc) counts.skip += 1;
        else {
          plan.update.push({ id: link.id, concentration: conc });
          counts.update += 1;
        }
      },
      counts,
    );
  },
  async apply(tx, plan) {
    for (const c of plan.create) await tx.productIngredient.create({ data: c });
    for (const u of plan.update)
      await tx.productIngredient.update({
        where: { id: u.id },
        data: { concentration: u.concentration },
      });
  },
};

// ------------------------------------------------------------------------------------------------ kb-problems

type Kind = (typeof PROBLEM_KINDS)[number];
interface ProblemPlan {
  create: {
    name: string;
    kind: Kind;
    subject: Subject;
    description: string | null;
    hosts: string[];
  }[];
  update: { id: string; kind: Kind; description: string | undefined; addHosts: string[] }[];
}
export const kbProblems: ImportType<ProblemPlan> = {
  key: 'kb-problems',
  label: 'Knowledge base: pests, diseases and animal conditions',
  roles: ADMIN_OPS,
  columns: [
    {
      name: 'name',
      required: true,
      note: 'The problem. With the subject, it identifies an existing one.',
      example: 'Fall armyworm',
    },
    { name: 'kind', required: true, note: `One of: ${PROBLEM_KINDS.join(', ')}.`, example: 'PEST' },
    { name: 'subject', required: true, note: 'CROP or ANIMAL.', example: 'CROP' },
    {
      name: 'hosts',
      required: true,
      note: 'Crops (or animal species) it affects, separated by | . They must already exist. Hosts already on the problem are kept; none are removed here.',
      example: 'Maize | Sorghum',
    },
    {
      name: 'description',
      note: 'A sentence for the advisor.',
      example: 'Larvae feed in the whorl and leave ragged holes.',
    },
  ],
  async plan(rows, db) {
    const problems = await db.problem.findMany({ include: { hosts: true } });
    const byKey = new Map(problems.map((p) => [`${norm(p.name)}|${p.subject}`, p]));
    const crops = new Map(
      (await db.crop.findMany({ where: { isActive: true } })).map((c) => [norm(c.name), c.id]),
    );
    const species = new Map(
      (await db.animalSpecies.findMany({ where: { isActive: true } })).map((s) => [
        norm(s.name),
        s.id,
      ]),
    );
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as ProblemPlan,
      (r, plan, seen) => {
        const name = r.str('name', { required: true, max: 120 });
        const kind = r.enum('kind', PROBLEM_KINDS, { required: true });
        const subject = r.enum('subject', ADVISORY_SUBJECTS, { required: true });
        const hostNames = pipes(r.str('hosts', { required: true }));
        const description = r.str('description', { max: 2000 });
        if (!name || !kind || !subject) return;
        if (dupInFile(r, seen, `${norm(name)}|${subject}`, 'name')) return;
        const pool = subject === 'CROP' ? crops : species;
        const hosts: string[] = [];
        for (const h of hostNames) {
          const id = pool.get(norm(h));
          if (!id)
            return r.fail(
              'hosts',
              `There is no active ${subject === 'CROP' ? 'crop' : 'animal species'} called "${h}". Import it first.`,
            );
          hosts.push(id);
        }
        if (new Set(hosts).size !== hosts.length) return r.fail('hosts', 'A host is listed twice.');
        if (hosts.length === 0) return r.fail('hosts', 'This is required.');
        const old = byKey.get(`${norm(name)}|${subject}`);
        if (!old) {
          plan.create.push({ name, kind, subject, description: description ?? null, hosts });
          counts.create += 1;
          return;
        }
        const known = new Set(old.hosts.map((h) => h.cropId ?? h.speciesId));
        const addHosts = hosts.filter((h) => !known.has(h));
        const descChanged = description !== undefined && description !== old.description;
        if (old.kind === kind && !descChanged && addHosts.length === 0) counts.skip += 1;
        else {
          plan.update.push({
            id: old.id,
            kind,
            description: descChanged ? description : undefined,
            addHosts,
          });
          counts.update += 1;
        }
      },
      counts,
    );
  },
  async apply(tx, plan) {
    for (const c of plan.create)
      await tx.problem.create({
        data: {
          name: c.name,
          kind: c.kind,
          subject: c.subject,
          description: c.description,
          hosts: {
            create: c.hosts.map((id) =>
              c.subject === 'CROP' ? { cropId: id } : { speciesId: id },
            ),
          },
        },
      });
    for (const u of plan.update) {
      const p = await tx.problem.update({
        where: { id: u.id },
        data: {
          kind: u.kind,
          ...(u.description !== undefined ? { description: u.description } : {}),
        },
      });
      for (const id of u.addHosts)
        await tx.problemHost.create({
          data: { problemId: u.id, ...(p.subject === 'CROP' ? { cropId: id } : { speciesId: id }) },
        });
    }
  },
};

// ------------------------------------------------------------------------------------------------ kb-symptoms

interface SymptomPlan {
  create: {
    description: string;
    subject: Subject;
    links: { problemId: string; weight: number }[];
  }[];
  update: { id: string; links: { problemId: string; weight: number }[] }[];
}
export const kbSymptoms: ImportType<SymptomPlan> = {
  key: 'kb-symptoms',
  label: 'Knowledge base: symptoms and which problems they point to',
  roles: ADMIN_OPS,
  columns: [
    {
      name: 'description',
      required: true,
      note: 'What the advisor can see or the farmer describes. With the subject, it identifies an existing one.',
      example: 'Ragged holes in leaves',
    },
    { name: 'subject', required: true, note: 'CROP or ANIMAL.', example: 'CROP' },
    {
      name: 'problems',
      note: 'Problems it points to, separated by | , each as problem:weight. The weight is 1 (weak) to 5 (strong). The problems must already exist. Links already there are kept (a different weight is updated).',
      example: 'Fall armyworm:5 | Stem borer:2',
    },
  ],
  async plan(rows, db) {
    const symptoms = await db.symptom.findMany({ include: { problems: true } });
    const byKey = new Map(symptoms.map((s) => [`${norm(s.description)}|${s.subject}`, s]));
    const problems = await db.problem.findMany({ where: { isActive: true } });
    const problemByKey = new Map(problems.map((p) => [`${norm(p.name)}|${p.subject}`, p.id]));
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as SymptomPlan,
      (r, plan, seen) => {
        const description = r.str('description', { required: true, max: 300 });
        const subject = r.enum('subject', ADVISORY_SUBJECTS, { required: true });
        if (!description || !subject) return;
        if (dupInFile(r, seen, `${norm(description)}|${subject}`, 'description')) return;
        const links: { problemId: string; weight: number }[] = [];
        for (const part of pipes(r.str('problems'))) {
          const m = /^(.+):\s*([1-5])$/.exec(part);
          if (!m)
            return r.fail(
              'problems',
              `"${part}" is not written as problem:weight with a weight from 1 to 5.`,
            );
          const id = problemByKey.get(`${norm(m[1]!)}|${subject}`);
          if (!id)
            return r.fail(
              'problems',
              `There is no active ${subject === 'CROP' ? 'crop' : 'animal'} problem called "${m[1]!.trim()}". Import problems first.`,
            );
          links.push({ problemId: id, weight: Number(m[2]) });
        }
        if (new Set(links.map((l) => l.problemId)).size !== links.length)
          return r.fail('problems', 'A problem is listed twice.');
        const old = byKey.get(`${norm(description)}|${subject}`);
        if (!old) {
          plan.create.push({ description, subject, links });
          counts.create += 1;
          return;
        }
        const changed = links.filter(
          (l) => old.problems.find((p) => p.problemId === l.problemId)?.weight !== l.weight,
        );
        if (changed.length === 0) counts.skip += 1;
        else {
          plan.update.push({ id: old.id, links: changed });
          counts.update += 1;
        }
      },
      counts,
    );
  },
  async apply(tx, plan) {
    const link = (symptomId: string, l: { problemId: string; weight: number }) =>
      tx.problemSymptom.upsert({
        where: { problemId_symptomId: { problemId: l.problemId, symptomId } },
        create: { problemId: l.problemId, symptomId, weight: l.weight },
        update: { weight: l.weight },
      });
    for (const c of plan.create) {
      const s = await tx.symptom.create({
        data: { description: c.description, subject: c.subject },
      });
      for (const l of c.links) await link(s.id, l);
    }
    for (const u of plan.update) for (const l of u.links) await link(u.id, l);
  },
};

// ------------------------------------------------------------------------------------------------ kb-do-not-mix

interface MixPlan {
  create: { ingredientAId: string; ingredientBId: string; note: string | null }[];
  update: { id: string; note: string | null }[];
}
export const kbDoNotMix: ImportType<MixPlan> = {
  key: 'kb-do-not-mix',
  label: 'Knowledge base: ingredients that must not be mixed',
  roles: ADMIN_OPS,
  columns: [
    {
      name: 'ingredientA',
      required: true,
      note: 'An existing active ingredient.',
      example: 'Lambda-cyhalothrin',
    },
    {
      name: 'ingredientB',
      required: true,
      note: 'Another existing active ingredient. The order does not matter.',
      example: 'Copper hydroxide',
    },
    { name: 'note', note: 'Why, if you know.', example: 'Reduces effectiveness in the tank.' },
  ],
  async plan(rows, db) {
    const ing = new Map((await db.activeIngredient.findMany()).map((i) => [norm(i.name), i.id]));
    const have = await db.doNotMix.findMany();
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as MixPlan,
      (r, plan, seen) => {
        const a = r.str('ingredientA', { required: true, max: 120 });
        const b = r.str('ingredientB', { required: true, max: 120 });
        const note = r.str('note', { max: 300 }) ?? null;
        if (!a || !b) return;
        const ida = ing.get(norm(a));
        const idb = ing.get(norm(b));
        if (!ida)
          return r.fail(
            'ingredientA',
            `There is no active ingredient called "${a}". Import ingredients first.`,
          );
        if (!idb)
          return r.fail(
            'ingredientB',
            `There is no active ingredient called "${b}". Import ingredients first.`,
          );
        if (ida === idb) return r.fail('ingredientB', 'Choose two different ingredients.');
        const [x, y] = [ida, idb].sort() as [string, string];
        if (dupInFile(r, seen, `${x}|${y}`, 'ingredientA')) return;
        const old = have.find((h) => h.ingredientAId === x && h.ingredientBId === y);
        if (!old) {
          plan.create.push({ ingredientAId: x, ingredientBId: y, note });
          counts.create += 1;
        } else if (old.note === note) counts.skip += 1;
        else {
          plan.update.push({ id: old.id, note });
          counts.update += 1;
        }
      },
      counts,
    );
  },
  async apply(tx, plan) {
    for (const c of plan.create) await tx.doNotMix.create({ data: c });
    for (const u of plan.update)
      await tx.doNotMix.update({ where: { id: u.id }, data: { note: u.note } });
  },
};

// ------------------------------------------------------------------------------------------------ kb-protocols

const DOSE_COLUMNS = [
  ['dosePerKnapsack', 'dosePerKnapsackUom'],
  ['dosePerHa', 'dosePerHaUom'],
  ['dosePerKgBw', 'dosePerKgBwUom'],
  ['dosePerHead', 'dosePerHeadUom'],
] as const;
const INT_COLUMNS = [
  ['durationDays', 1],
  ['intervalDays', 1],
  ['roundsRecommended', 1],
  ['maxApplicationsPerSeason', 1],
  ['phiDays', 0],
  ['reiHours', 0],
  ['withdrawalDaysMeat', 0],
  ['withdrawalDaysMilk', 0],
  ['withdrawalDaysEggs', 0],
] as const;
const TEXT_COLUMNS = [
  ['route', 60],
  ['method', 300],
  ['ppe', 300],
  ['warnings', 1000],
] as const;

interface ProtocolPlan {
  create: ProtocolItem[];
  update: (ProtocolItem & { id: string; contentChanged: boolean })[];
}
interface ProtocolItem {
  fields: Record<string, unknown>;
  reviewedAt: string;
  nextReviewDue: string;
}

/** Whether a stored protocol already says what the row says. Numbers compare as numbers ("30" and "30.000" are the same dose). */
function sameContent(row: Record<string, unknown>, fields: Record<string, unknown>): boolean {
  return Object.keys(fields).every((k) => {
    const a = row[k] instanceof Prisma.Decimal ? (row[k] as Prisma.Decimal).toString() : row[k];
    const b = fields[k];
    if (Array.isArray(a) || Array.isArray(b))
      return (
        JSON.stringify([...((a as string[]) ?? [])].sort()) ===
        JSON.stringify([...((b as string[]) ?? [])].sort())
      );
    const x = a ?? null;
    const y = b ?? null;
    if (
      typeof x === 'string' &&
      typeof y === 'string' &&
      /^-?\d+(\.\d+)?$/.test(x) &&
      /^-?\d+(\.\d+)?$/.test(y)
    )
      return Number(x) === Number(y);
    return x === y;
  });
}

export const kbProtocols: ImportType<ProtocolPlan> = {
  key: 'kb-protocols',
  label: 'Knowledge base: protocols (product, dose and schedule for a problem)',
  roles: ADMIN_OPS,
  columns: [
    {
      name: 'problem',
      required: true,
      note: 'An existing problem. Import problems first.',
      example: 'Fall armyworm',
    },
    {
      name: 'subject',
      required: true,
      note: 'CROP or ANIMAL. It must match the problem.',
      example: 'CROP',
    },
    {
      name: 'host',
      required: true,
      note: 'The crop or animal species. The problem must list it as a host.',
      example: 'Maize',
    },
    {
      name: 'stages',
      note: 'Crop stages, separated by | . Blank means any stage. Crop protocols only.',
      example: 'Vegetative | Tasselling',
    },
    {
      name: 'animalClasses',
      note: 'Animal classes, separated by | . Blank means any. Animal protocols only.',
      example: 'Grower',
    },
    {
      name: 'sku',
      required: true,
      note: 'SKU of an existing, active farm input.',
      example: 'AGR-000001',
    },
    { name: 'efficacyRating', required: true, note: '1 (weak) to 5 (strong).', example: '4' },
    { name: 'isFirstLine', note: 'yes or no: the first choice for this problem.', example: 'yes' },
    {
      name: 'dosePerKnapsack',
      note: 'Crop. Amount per knapsack, in the unit below.',
      example: '30',
    },
    {
      name: 'dosePerKnapsackUom',
      note: `The unit of that dose. One of: ${UOM_VALUES.join(', ')}.`,
      example: 'ML',
    },
    {
      name: 'knapsackLitres',
      note: 'Litres in the knapsack the dose is for. Blank uses the setting.',
      example: '15',
    },
    {
      name: 'sprayVolumeLitresPerHa',
      note: 'Water per hectare. Blank uses the setting.',
      example: '300',
    },
    {
      name: 'dosePerHa',
      note: 'Crop. Amount per hectare, for products not mixed by knapsack.',
      example: '',
    },
    { name: 'dosePerHaUom', note: 'The unit of that dose.', example: '' },
    { name: 'dosePerKgBw', note: 'Animal. Amount per kilogram of body weight.', example: '' },
    { name: 'dosePerKgBwUom', note: 'The unit of that dose.', example: '' },
    { name: 'dosePerHead', note: 'Animal. Amount per animal.', example: '' },
    { name: 'dosePerHeadUom', note: 'The unit of that dose.', example: '' },
    { name: 'route', note: 'Animal. For example oral or injection.', example: '' },
    { name: 'durationDays', note: 'Animal. Days of treatment.', example: '' },
    {
      name: 'intervalDays',
      note: 'Days between applications; also the follow-up date.',
      example: '7',
    },
    { name: 'roundsRecommended', note: 'How many applications.', example: '3' },
    { name: 'maxApplicationsPerSeason', note: 'The most allowed in one season.', example: '4' },
    { name: 'phiDays', note: 'Crop. Days between the last spray and harvest.', example: '14' },
    { name: 'reiHours', note: 'Crop. Hours before anyone re-enters the field.', example: '24' },
    { name: 'withdrawalDaysMeat', note: 'Animal. Days before meat may be sold.', example: '' },
    { name: 'withdrawalDaysMilk', note: 'Animal. Days before milk may be sold.', example: '' },
    { name: 'withdrawalDaysEggs', note: 'Animal. Days before eggs may be sold.', example: '' },
    { name: 'method', note: 'How to apply it.', example: 'Spray onto the whorl in the evening.' },
    {
      name: 'ppe',
      note: 'What the person applying it must wear.',
      example: 'Gloves, mask, long sleeves',
    },
    { name: 'warnings', note: 'Anything else the advisor must pass on.', example: '' },
    {
      name: 'sourceRef',
      required: true,
      note: 'Where these figures come from (a product label, a leaflet). Required so every dose can be traced.',
      example: 'Product label, edition 2025',
    },
    {
      name: 'reviewedAt',
      required: true,
      note: 'The date someone at GDAS checked this against its source. It sets the next review date.',
      example: '2026-12-01',
    },
  ],
  async plan(rows, db) {
    const today = businessDate();
    const setting = await db.setting.findFirst({
      where: { key: 'advisory.protocolReviewMonths', effectiveFrom: { lte: new Date() } },
      orderBy: { effectiveFrom: 'desc' },
    });
    const months = setting ? Number(setting.value) : 12;

    const problems = await db.problem.findMany({
      where: { isActive: true },
      include: { hosts: true },
    });
    const problemByKey = new Map(problems.map((p) => [`${norm(p.name)}|${p.subject}`, p]));
    const crops = await db.crop.findMany({ where: { isActive: true }, include: { stages: true } });
    const species = await db.animalSpecies.findMany({
      where: { isActive: true },
      include: { classes: true },
    });
    const cropByName = new Map(crops.map((c) => [norm(c.name), c]));
    const speciesByName = new Map(species.map((s) => [norm(s.name), s]));
    const skus = [
      ...new Set(
        rows
          .map((r: ParsedRow) =>
            String(r.cells['sku'] ?? '')
              .trim()
              .toUpperCase(),
          )
          .filter(Boolean),
      ),
    ];
    const products = await db.product.findMany({
      where: { sku: { in: skus }, isActive: true, type: 'INPUT' },
    });
    const bySku = new Map(products.map((p) => [p.sku, p]));
    const existing = await db.protocol.findMany({
      where: {
        problemId: { in: problems.map((p) => p.id) },
        productId: { in: products.map((p) => p.id) },
      },
    });

    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as ProtocolPlan,
      (r: RowReader, plan, seen) => {
        const problemName = r.str('problem', { required: true, max: 120 });
        const subject = r.enum('subject', ADVISORY_SUBJECTS, { required: true });
        const hostName = r.str('host', { required: true, max: 80 });
        const sku = r.str('sku', { required: true })?.toUpperCase();
        const efficacy = r.int('efficacyRating', { required: true, min: 1, max: 5 });
        const sourceRef = r.str('sourceRef', { required: true, max: 300 });
        const reviewedAt = r.date('reviewedAt', { required: true });
        const stageNames = pipes(r.str('stages'));
        const classNames = pipes(r.str('animalClasses'));
        const isFirstLine = r.bool('isFirstLine') ?? false;

        const f: Record<string, unknown> = {};
        for (const [dose, uom] of DOSE_COLUMNS) {
          f[dose] = r.qty(dose, { allowZero: false }) ?? null;
          f[uom] = r.enum(uom, UOM_VALUES) ?? null;
        }
        f['knapsackLitres'] = r.qty('knapsackLitres', { allowZero: false }) ?? null;
        f['sprayVolumeLitresPerHa'] = r.qty('sprayVolumeLitresPerHa', { allowZero: false }) ?? null;
        for (const [c, min] of INT_COLUMNS) f[c] = r.int(c, { min, max: 3650 }) ?? null;
        for (const [c, max] of TEXT_COLUMNS) f[c] = r.str(c, { max }) ?? null;

        if (
          !problemName ||
          !subject ||
          !hostName ||
          !sku ||
          efficacy === undefined ||
          !sourceRef ||
          !reviewedAt
        )
          return;
        if (reviewedAt > today)
          return r.fail('reviewedAt', 'The review date cannot be in the future.');

        const problem = problemByKey.get(`${norm(problemName)}|${subject}`);
        if (!problem)
          return r.fail(
            'problem',
            `There is no active ${subject === 'CROP' ? 'crop' : 'animal'} problem called "${problemName}". Import problems first.`,
          );
        const host =
          subject === 'CROP' ? cropByName.get(norm(hostName)) : speciesByName.get(norm(hostName));
        if (!host)
          return r.fail(
            'host',
            `There is no active ${subject === 'CROP' ? 'crop' : 'animal species'} called "${hostName}".`,
          );
        if (!problem.hosts.some((h) => (h.cropId ?? h.speciesId) === host.id))
          return r.fail(
            'host',
            `"${problemName}" is not listed as affecting ${host.name}. Add the host to the problem first.`,
          );
        const product = bySku.get(sku);
        if (!product)
          return r.fail('sku', `${sku} is not an active farm input. Import products first.`);

        const ids = (
          names: string[],
          pool: { id: string; name: string }[],
          col: string,
        ): string[] | null => {
          const out: string[] = [];
          for (const n of names) {
            const hit = pool.find((p) => norm(p.name) === norm(n));
            if (!hit) {
              r.fail(
                col,
                `"${n}" is not one of ${host.name}'s ${col === 'stages' ? 'growth stages' : 'classes'}.`,
              );
              return null;
            }
            out.push(hit.id);
          }
          return out;
        };
        const stageIds =
          subject === 'CROP'
            ? ids(stageNames, (host as (typeof crops)[number]).stages, 'stages')
            : stageNames.length
              ? (r.fail('stages', 'Stages belong on crop protocols.'), null)
              : [];
        const classIds =
          subject === 'ANIMAL'
            ? ids(classNames, (host as (typeof species)[number]).classes, 'animalClasses')
            : classNames.length
              ? (r.fail('animalClasses', 'Classes belong on animal protocols.'), null)
              : [];
        if (!stageIds || !classIds) return;

        const fields: Record<string, unknown> = {
          ...f,
          problemId: problem.id,
          ...(subject === 'CROP'
            ? { cropId: host.id, speciesId: null }
            : { speciesId: host.id, cropId: null }),
          stageIds,
          animalClassIds: classIds,
          productId: product.id,
          efficacyRating: efficacy,
          isFirstLine,
          sourceRef,
        };
        const issues = protocolProblems(fields as never);
        for (const i of issues) r.fail(i.path, i.message);
        if (issues.length) return;
        try {
          assertUnitsFit(fields as Partial<DoseProtocol>, product.baseUom);
        } catch (e) {
          if (e instanceof AppError) return r.fail('sku', e.message);
          throw e;
        }

        const key = `${problem.id}|${host.id}|${product.id}|${[...(subject === 'CROP' ? stageIds : classIds)].sort().join(',')}`;
        if (dupInFile(r, seen, key, 'sku')) return;
        const next = nextReviewDue(reviewedAt, months);
        const item: ProtocolItem = { fields, reviewedAt, nextReviewDue: next };

        const old = existing.find(
          (p) =>
            p.problemId === problem.id &&
            p.productId === product.id &&
            (p.cropId ?? p.speciesId) === host.id &&
            [...(subject === 'CROP' ? p.stageIds : p.animalClassIds)].sort().join(',') ===
              [...(subject === 'CROP' ? stageIds : classIds)].sort().join(','),
        );
        if (!old) {
          plan.create.push(item);
          counts.create += 1;
          return;
        }
        const same = sameContent(old as unknown as Record<string, unknown>, fields);
        const reviewDiffers = old.reviewedAt ? dateToBd(old.reviewedAt) !== reviewedAt : true;
        if (same && !reviewDiffers) counts.skip += 1;
        else {
          plan.update.push({ ...item, id: old.id, contentChanged: !same });
          counts.update += 1;
        }
      },
      counts,
    );
  },
  async apply(tx, plan, ctx) {
    const review = (i: ProtocolItem) => ({
      reviewedAt: bdToDate(i.reviewedAt),
      reviewedById: ctx.userId,
      nextReviewDue: bdToDate(i.nextReviewDue),
    });
    for (const c of plan.create) {
      const subject = c.fields['cropId'] ? 'CROP' : 'ANIMAL';
      await tx.protocol.create({
        data: {
          ...(c.fields as Prisma.ProtocolUncheckedCreateInput),
          subject,
          version: 1,
          createdById: ctx.userId,
          ...review(c),
        },
      });
    }
    for (const u of plan.update) {
      if (!u.contentChanged) {
        await tx.protocol.update({ where: { id: u.id }, data: review(u) });
        continue;
      }
      const current = await tx.protocol.findUniqueOrThrow({ where: { id: u.id } });
      await tx.protocolRevision.create({
        data: {
          protocolId: u.id,
          version: current.version,
          snapshot: JSON.parse(JSON.stringify(current)) as Prisma.InputJsonValue,
          changedById: ctx.userId,
          changeNote: 'Changed by an import',
        },
      });
      await tx.protocol.update({
        where: { id: u.id },
        data: {
          ...(u.fields as Prisma.ProtocolUncheckedUpdateInput),
          version: { increment: 1 },
          ...review(u),
        },
      });
    }
  },
};

export const KB_IMPORT_TYPES = [
  kbCrops,
  kbSpecies,
  kbIngredients,
  kbProductIngredients,
  kbProblems,
  kbSymptoms,
  kbProtocols,
  kbDoNotMix,
];
