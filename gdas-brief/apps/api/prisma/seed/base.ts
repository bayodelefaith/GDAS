import { GDAS_ACTIVE_INGREDIENTS, ingredientKey } from '@gdas/shared';
import { hashSecret } from '../../src/auth/password';
import { Prisma, type PrismaClient } from '../../src/generated/prisma/client';
import {
  CATEGORIES,
  EXPENSE_CATEGORIES,
  FARMS,
  LOCATIONS,
  SEQUENCES,
  SETTINGS,
  SETTINGS_EFFECTIVE_FROM,
  TAX_RULE_SEED,
  TEMPLATES,
  UNITS,
} from './data';
import { GDAS_PRODUCT_INGREDIENTS } from './gdas-product-ingredients';

/**
 * The active ingredients in GDAS's own stock (live inventory workbook), so products can be given their ingredients from a
 * list instead of typed names. Create-if-missing only: mode-of-action groups and notes are left for GDAS to fill in.
 * Products whose name matches the workbook and that have no ingredients yet are linked to theirs.
 */
async function seedGdasIngredients(prisma: PrismaClient): Promise<void> {
  const ids = new Map<string, string>();
  for (const i of GDAS_ACTIVE_INGREDIENTS) {
    // An earlier typed spelling (an alias) is kept as it is rather than duplicated.
    const existing = await prisma.activeIngredient.findMany({
      where: { name: { in: [i.name, ...(i.aliases ?? [])], mode: 'insensitive' } },
      take: 1,
    });
    const row =
      existing[0] ??
      (await prisma.activeIngredient.create({ data: { name: i.name, isDemo: false } }));
    ids.set(ingredientKey(i.name), row.id);
  }
  for (const p of GDAS_PRODUCT_INGREDIENTS) {
    const product = await prisma.product.findFirst({
      where: { name: { equals: p.product, mode: 'insensitive' } },
      select: { id: true, _count: { select: { ingredients: true } } },
    });
    if (!product || product._count.ingredients > 0) continue;
    for (const ing of p.ingredients) {
      const activeIngredientId = ids.get(ingredientKey(ing.name));
      if (!activeIngredientId) continue;
      await prisma.productIngredient.create({
        data: {
          productId: product.id,
          activeIngredientId,
          concentration: ing.concentration ?? null,
        },
      });
    }
  }
}

/**
 * Base seed. Idempotent: safe to run on every deploy. It never overwrites values an Admin has changed
 * (everything is create-if-missing; the admin user is created only when no ADMIN exists).
 */
export async function runBaseSeed(
  prisma: PrismaClient,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const units = new Map<string, string>();
  for (const u of UNITS) {
    const row = await prisma.unit.upsert({
      where: { code: u.code },
      update: {},
      create: { code: u.code, name: u.name, type: u.type },
    });
    units.set(u.code, row.id);
  }

  for (const l of LOCATIONS) {
    await prisma.location.upsert({
      where: { code: l.code },
      update: {},
      create: { code: l.code, name: l.name, type: l.type, unitId: units.get(l.unit)! },
    });
  }

  // The two farms and the supply sources that are the farms themselves.
  for (const f of FARMS) {
    const location = await prisma.location.findUniqueOrThrow({ where: { code: f.location } });
    await prisma.farm.upsert({
      where: { unitId: units.get(f.unit)! },
      update: {},
      create: { unitId: units.get(f.unit)!, locationId: location.id, name: f.name },
    });
    await prisma.supplySource.upsert({
      where: { name: f.name },
      update: {},
      create: { name: f.name, type: 'OWN_FARM', unitId: units.get(f.unit)! },
    });
  }
  for (const c of EXPENSE_CATEGORIES) {
    await prisma.expenseCategory.upsert({
      where: { name: c.name },
      update: {},
      create: { name: c.name, unitTypes: [...c.unitTypes] as never },
    });
  }

  for (const [key, value] of SETTINGS) {
    await prisma.setting.upsert({
      where: { key_effectiveFrom: { key, effectiveFrom: SETTINGS_EFFECTIVE_FROM } },
      update: {},
      create: {
        key,
        value: value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue),
        effectiveFrom: SETTINGS_EFFECTIVE_FROM,
        note: 'Base seed default (docs/12-open-items.md)',
      },
    });
  }

  await prisma.taxRuleSet.upsert({
    where: {
      name_effectiveFrom: { name: TAX_RULE_SEED.name, effectiveFrom: TAX_RULE_SEED.effectiveFrom },
    },
    update: {},
    create: {
      ...TAX_RULE_SEED,
      bands: TAX_RULE_SEED.bands as unknown as Prisma.InputJsonValue,
    },
  });

  for (const s of SEQUENCES) {
    await prisma.numberSequence.upsert({
      where: { key: s.key },
      update: {},
      create: { key: s.key, prefix: s.prefix, padding: s.padding, resetPolicy: s.resetPolicy },
    });
  }

  for (const [name, kind] of CATEGORIES) {
    await prisma.category.upsert({ where: { name }, update: {}, create: { name, kind } });
  }

  await seedGdasIngredients(prisma);

  for (const t of TEMPLATES) {
    await prisma.notificationTemplate.upsert({
      where: { key_channel_version: { key: t.key, channel: t.channel, version: 1 } },
      update: {},
      create: {
        key: t.key,
        channel: t.channel,
        subject: t.subject,
        body: t.body,
        allowedFieldClasses: [...t.allowedFieldClasses],
        version: 1,
      },
    });
  }

  // First ADMIN from env, only when the system has none (docs/03 admin continuity).
  if ((await prisma.user.count({ where: { role: 'ADMIN' } })) === 0) {
    await prisma.user.create({
      data: {
        name: required(env, 'SEED_ADMIN_NAME'),
        email: required(env, 'SEED_ADMIN_EMAIL'),
        phone: required(env, 'SEED_ADMIN_PHONE'),
        role: 'ADMIN',
        status: 'ACTIVE',
        passwordHash: await hashSecret(required(env, 'SEED_ADMIN_PASSWORD')),
        mustChangePassword: true, // forced change and 2FA enrolment at first login
      },
    });
  }
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const v = env[key];
  if (!v) throw new Error(`${key} is required to create the first admin`);
  return v;
}
