import { PLOT_TYPES, Role } from '@gdas/shared';
import type { ImportType } from './import-types';
import { dupInFile, norm, run } from './import-helpers';

/**
 * Plots (docs/08 §2). A farm is named by its unit code (AKURE_FARM, IBADAN_FARM), its store's code (LOC-AKR, LOC-IBD) or its name.
 * Re-running the same file changes nothing; a plot already there is updated from the row and never removed.
 */

type PlotType = (typeof PLOT_TYPES)[number];
interface PlotPlan {
  create: {
    farmId: string;
    code: string;
    name: string | null;
    areaM2: string;
    type: PlotType;
    beds: number | null;
  }[];
  update: {
    id: string;
    name: string | null;
    areaM2: string;
    type: PlotType;
    beds: number | null;
  }[];
}

export const plots: ImportType<PlotPlan> = {
  key: 'plots',
  label: 'Farm plots',
  roles: [Role.ADMIN, Role.OPS_MANAGER],
  columns: [
    {
      name: 'farmCode',
      required: true,
      note: 'Which farm: AKURE_FARM or IBADAN_FARM (the farm’s store code or name also works).',
      example: 'AKURE_FARM',
    },
    {
      name: 'plotCode',
      required: true,
      note: 'The plot’s code, unique within the farm. An existing plot with this code is updated.',
      example: 'A-01',
    },
    { name: 'name', note: 'A friendly name.', example: 'Lower field' },
    {
      name: 'areaM2',
      required: true,
      note: 'Area in square metres (10,000 m² is one hectare).',
      example: '5000',
    },
    {
      name: 'type',
      required: true,
      note: `One of: ${PLOT_TYPES.join(', ')}.`,
      example: 'OPEN_FIELD',
    },
    { name: 'beds', note: 'Number of beds, if it has them.', example: '12' },
  ],
  async plan(rows, db) {
    const farms = await db.farm.findMany({ include: { unit: true, location: true } });
    const farmBy = new Map<string, string>();
    for (const f of farms)
      for (const k of [f.unit.code, f.location.code, f.name]) farmBy.set(norm(k), f.id);
    const existing = await db.plot.findMany();
    const counts = { create: 0, update: 0, skip: 0 };
    return run(
      rows,
      { create: [], update: [] } as PlotPlan,
      (r, plan, seen) => {
        const farmName = r.str('farmCode', { required: true, max: 80 });
        const code = r.str('plotCode', { required: true, max: 20 })?.toUpperCase();
        const name = r.str('name', { max: 80 }) ?? null;
        const area = r.qty('areaM2', { required: true, allowZero: false });
        const type = r.enum('type', PLOT_TYPES, { required: true });
        const beds = r.int('beds', { min: 1, max: 10_000 }) ?? null;
        if (!farmName || !code || !area || !type) return;
        const farmId = farmBy.get(norm(farmName));
        if (!farmId)
          return r.fail(
            'farmCode',
            `There is no farm called "${farmName}". Use AKURE_FARM or IBADAN_FARM.`,
          );
        if (dupInFile(r, seen, `${farmId}|${code}`, 'plotCode')) return;
        const old = existing.find((p) => p.farmId === farmId && p.code === code);
        if (!old) {
          plan.create.push({ farmId, code, name, areaM2: area, type, beds });
          counts.create += 1;
        } else if (
          Number(old.areaM2) === Number(area) &&
          old.type === type &&
          old.beds === beds &&
          (old.name ?? null) === name
        )
          counts.skip += 1;
        else {
          plan.update.push({ id: old.id, name, areaM2: area, type, beds });
          counts.update += 1;
        }
      },
      counts,
    );
  },
  async apply(tx, plan) {
    for (const c of plan.create) await tx.plot.create({ data: c });
    for (const { id, ...data } of plan.update) await tx.plot.update({ where: { id }, data });
  },
};
