import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { DocumentDataService } from '../../src/pdf/document-data.service';
import { renderTemplate } from '../../src/pdf/render';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Body = Record<string, unknown>;
type Warn = { code: string; severity: string; acknowledgedById?: string };
type Line = {
  id: string;
  productName: string;
  rounds: number;
  packsToBuy: number;
  packsPurchased: string;
  packsRemaining: string;
  warnings: Warn[];
  doseText: string[];
};
type Rx = {
  id: string;
  number: string | null;
  status: string;
  requiresAdminConfirmation: boolean;
  followUpDate: string | null;
  lines: Line[];
  purchase: { status: string };
  sales: { id: string; status: string }[];
};
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Phase 4, slice 5: prescriptions (docs/modules/advisory.md §3 steps 6 to 8). All content is made up for the tests. */
describe('advisory prescriptions', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let cathedral: Client;
  let oda: Client;
  let loc: Record<string, string>;
  let adminId: string;
  const today = businessDate();

  let maize: string, armyworm: string, pig: string, worms: string;
  let A: { id: string },
    B: { id: string },
    R: { id: string },
    M: { id: string },
    drench: { id: string };
  let protoA: string, protoB: string, protoR: string, protoM: string, protoDrench: string;
  let ingOne: string, ingTwo: string;

  const id = (r: { body: unknown }) => (r.body as { id: string }).id;
  const tag = randomBytes(2).toString('hex');
  let seq = 0;

  async function product(name: string, packUnits: string, price: string, extra: Body = {}) {
    const p = await mkProduct(t, { name, baseUom: 'ML', kind: 'AGROCHEMICAL' });
    const pack = await t.prisma.productPack.create({
      data: {
        productId: p.id,
        name: `${packUnits} ml`,
        uom: 'BOTTLE',
        unitsPerPack: packUnits,
        isDefaultSale: true,
      },
    });
    await t.prisma.productPrice.create({
      data: {
        productId: p.id,
        packId: pack.id,
        sellingPrice: price,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        setById: 'seed',
      },
    });
    if (Object.keys(extra).length)
      await t.prisma.product.update({ where: { id: p.id }, data: extra });
    await t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId: p.id,
        locationId: loc['LOC-CAT']!,
        qty: '5000',
        unitCost: '5',
        refType: 'OpeningStock',
        refId: 'test',
        createdById: adminId,
      }),
    );
    return p;
  }
  const protocol = (b: Body) =>
    admin.post('/advisory/protocols', { sourceRef: 'Made-up label', ...b });
  const customer = async (over: Body = {}) =>
    (
      await t.prisma.customer.create({
        data: {
          name: 'Test Farmer',
          phone: `+234803${String((seq += 1)).padStart(7, '0')}`,
          ...over,
        },
      })
    ).id;
  const cropBody = (customerId: string | undefined, over: Body = {}): Body => ({
    locationId: loc['LOC-CAT'],
    subject: 'CROP',
    customerId,
    cropId: maize,
    farmSize: '0.5',
    farmSizeUom: 'HA',
    ...over,
  });
  async function consult(c: Client, body: Body, problemId = armyworm) {
    const r = await c.post('/advisory/consultations', body);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const cid = id(r);
    expect(
      (await c.post(`/advisory/consultations/${cid}/confirm-problem`, { problemId })).status,
    ).toBe(200);
    return cid;
  }
  const lineOf = (protocolId: string, over: Body = {}) => ({ protocolId, ...over });
  const write = (c: Client, consultationId: string, lines: Body[], extra: Body = {}) =>
    c.post(`/advisory/consultations/${consultationId}/prescription`, {
      lines,
      acknowledgements: [],
      ...extra,
    });
  /** Writes a prescription with every warning ticked, the way the screen does after the advisor has read them. */
  async function written(c: Client, consultationId: string, lines: Body[], extra: Body = {}) {
    const preview = await c.post(`/advisory/consultations/${consultationId}/prescription-preview`, {
      lines,
    });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const acknowledgements = (
      preview.body as {
        lines: { protocolId: string; warnings: { code: string; needsTick: boolean }[] }[];
      }
    ).lines.flatMap((l) =>
      l.warnings
        .filter((w) => w.needsTick)
        .map((w) => ({ protocolId: l.protocolId, code: w.code })),
    );
    const r = await write(c, consultationId, lines, { acknowledgements, ...extra });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as Rx;
  }
  const issue = async (c: Client, rx: string) => {
    const r = await c.post(`/advisory/prescriptions/${rx}/issue`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as Rx;
  };
  /** A finished prescription for a customer: consult, write, issue. */
  async function prescribed(
    c: Client,
    customerId: string,
    lines: Body[],
    problemId = armyworm,
    over: Body = {},
  ) {
    const cid = await consult(c, cropBody(customerId, over), problemId);
    return issue(c, (await written(c, cid, lines)).id);
  }

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    cathedral = await t.as(
      await t.createUser({
        role: Role.STORE_ATTENDANT,
        locationCodes: ['LOC-CAT'],
        isAdvisor: true,
      }),
    );
    oda = await t.as(
      await t.createUser({
        role: Role.STORE_ATTENDANT,
        locationCodes: ['LOC-ODA'],
        isAdvisor: true,
      }),
    );
    loc = Object.fromEntries((await t.prisma.location.findMany()).map((l) => [l.code, l.id]));
    expect(
      (await cathedral.post('/shifts/open', { locationId: loc['LOC-CAT'], openingFloat: '10000' }))
        .status,
    ).toBe(201);

    maize = id(await admin.post('/advisory/crops', { name: `Maize ${tag}` }));
    pig = id(await admin.post('/advisory/species', { name: `Pig ${tag}` }));
    armyworm = id(
      await admin.post('/advisory/problems', {
        name: `Armyworm ${tag}`,
        kind: 'PEST',
        subject: 'CROP',
        hosts: [{ cropId: maize }],
      }),
    );
    worms = id(
      await admin.post('/advisory/problems', {
        name: `Worms ${tag}`,
        kind: 'PARASITE',
        subject: 'ANIMAL',
        hosts: [{ speciesId: pig }],
      }),
    );
    const ing = async (name: string, scheme: string, group: string) =>
      id(
        await admin.post('/advisory/ingredients', {
          name: `${name} ${tag}`,
          moaScheme: scheme,
          moaGroup: group,
        }),
      );
    ingOne = await ing('One', 'IRAC', '3A');
    ingTwo = await ing('Two', 'FRAC', 'M5');
    const ingThree = await ing('Three', 'IRAC', '3A'); // the same group as One
    await admin.post('/advisory/do-not-mix', { ingredientAId: ingOne, ingredientBId: ingTwo });

    A = await product(`Spray A ${tag}`, '250', '3600.00');
    B = await product(`Spray B ${tag}`, '250', '2000.00');
    R = await product(`Restricted ${tag}`, '100', '9000.00', { isRestricted: true });
    M = await product(`Spray M ${tag}`, '250', '3000.00');
    drench = await product(`Drench ${tag}`, '50', '2400.00');
    for (const [p, i] of [
      [A, ingOne],
      [B, ingTwo],
      [M, ingThree],
    ] as const)
      await t.prisma.productIngredient.create({ data: { productId: p.id, activeIngredientId: i } });

    const crop = {
      cropId: maize,
      problemId: armyworm,
      dosePerKnapsack: '30',
      dosePerKnapsackUom: 'ML',
      knapsackLitres: '15',
      sprayVolumeLitresPerHa: '300',
      roundsRecommended: 3,
      intervalDays: 7,
    };
    protoA = id(
      await protocol({
        ...crop,
        productId: A.id,
        efficacyRating: 4,
        isFirstLine: true,
        phiDays: 14,
      }),
    );
    protoB = id(await protocol({ ...crop, productId: B.id, efficacyRating: 3, intervalDays: 10 }));
    protoR = id(await protocol({ ...crop, productId: R.id, efficacyRating: 3 }));
    protoM = id(
      await protocol({ ...crop, productId: M.id, efficacyRating: 3, maxApplicationsPerSeason: 3 }),
    );
    protoDrench = id(
      await protocol({
        problemId: worms,
        speciesId: pig,
        productId: drench.id,
        efficacyRating: 4,
        dosePerKgBw: '0.1',
        dosePerKgBwUom: 'ML',
        durationDays: 1,
        withdrawalDaysMeat: 28,
      }),
    );
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('writing one', () => {
    it('works the doses out itself, and asks for a tick on each warning before it will save', async () => {
      const cid = await consult(
        cathedral,
        cropBody(await customer(), { plannedHarvestDate: addDays(today, 5) }),
      );
      const preview = await cathedral.post(`/advisory/consultations/${cid}/prescription-preview`, {
        lines: [lineOf(protoA), lineOf(protoM)],
      });
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      const body = preview.body as {
        followUpDate: string;
        requiresAdminConfirmation: boolean;
        lines: {
          protocolId: string;
          packsToBuy: number;
          dose: Body;
          warnings: { code: string; needsTick: boolean }[];
          doseText: string[];
        }[];
      };
      expect(body.requiresAdminConfirmation).toBe(false);
      const a = body.lines.find((l) => l.protocolId === protoA)!;
      expect(a).toMatchObject({
        packsToBuy: 4,
        dose: { knapsacksPerApplication: 10, totalQtyBase: '900.000' },
      });
      expect(a.warnings).toEqual([
        { code: 'PHI_CONFLICT', severity: 'WARNING', message: expect.any(String), needsTick: true },
      ]);
      expect(a.doseText[0]).toBe('Mix 30 ml in each 15 litre knapsack.');
      expect(a.doseText).toContain('Total 900 ml: buy 4 × 250 ml.');
      expect(body.followUpDate).toBe(addDays(today, 7)); // the shortest interval among the lines
      expect(await t.prisma.prescription.count({ where: { consultationId: cid } })).toBe(0); // a preview saves nothing

      // not ticked: refused, and says which
      const refused = await write(cathedral, cid, [lineOf(protoA)]);
      expect(refused.status).toBe(400);
      expect(
        (refused.body as { error: { details: { missing: Body[] } } }).error.details.missing,
      ).toEqual([
        {
          protocolId: protoA,
          productName: `Spray A ${tag}`,
          code: 'PHI_CONFLICT',
          message: expect.any(String),
        },
      ]);
      // ticked for a different code: still refused
      expect(
        (
          await write(cathedral, cid, [lineOf(protoA)], {
            acknowledgements: [{ protocolId: protoA, code: 'NEAR_EXPIRY' }],
          })
        ).status,
      ).toBe(400);

      const rx = await written(cathedral, cid, [lineOf(protoA), lineOf(protoM)]);
      expect(rx).toMatchObject({ status: 'DRAFT', number: null, requiresAdminConfirmation: false });
      const line = rx.lines.find((l) => l.productName.startsWith('Spray A'))!;
      expect(line.warnings[0]).toMatchObject({
        code: 'PHI_CONFLICT',
        acknowledgedById: expect.any(String),
      });
    });

    it('lets the advisor change rounds, the pack and the packs to buy, and recomputes from the server’s figures', async () => {
      const cid = await consult(cathedral, cropBody(await customer()));
      const rx = await written(cathedral, cid, [
        lineOf(protoA, { rounds: 2, packsToBuy: 5, instructions: 'Spray in the evening' }),
      ]);
      expect(rx.lines[0]).toMatchObject({
        rounds: 2,
        packsToBuy: 5,
        productName: `Spray A ${tag}`,
      });
      const stored = await t.prisma.prescriptionLine.findFirstOrThrow({
        where: { prescriptionId: rx.id },
      });
      expect(stored).toMatchObject({ rounds: 2, instructions: 'Spray in the evening' });
      expect(stored.totalQtyBase.toString()).toBe('600'); // 300 ml an application, two rounds
      const doseSnapshot = stored.doseSnapshot as {
        protocol: { id: string; version: number };
        dose: { packsToBuy: number };
      };
      expect(doseSnapshot.protocol).toMatchObject({ id: protoA, version: 1 });
      expect(doseSnapshot.dose.packsToBuy).toBe(3); // what the dose needed, whatever was chosen to buy
      // a second pack of the same product
      const pack = await t.prisma.productPack.create({
        data: { productId: A.id, name: '1 L', uom: 'BOTTLE', unitsPerPack: '1000' },
      });
      const bigger = await written(cathedral, cid, [lineOf(protoA, { packId: pack.id })]);
      expect(bigger.lines[0]).toMatchObject({ packsToBuy: 1 }); // 900 ml in a 1 L bottle
      await t.prisma.productPack.update({ where: { id: pack.id }, data: { isActive: false } });
    });

    it('refuses what does not fit', async () => {
      const c1 = await customer();
      const cid = await consult(cathedral, cropBody(c1));
      const bad = async (lines: Body[], status = 400) =>
        expect((await write(cathedral, cid, lines)).status, JSON.stringify(lines)).toBe(status);
      await bad([]);
      await bad([lineOf(protoA), lineOf(protoA)]);
      await bad([lineOf(protoDrench)]); // an animal protocol for a crop problem
      await bad([lineOf('missing')]);
      await bad([lineOf(protoB, { packId: 'missing' })]);
      await bad([lineOf(protoB, { rounds: 0 })]);
      await bad([lineOf(protoB, { packsToBuy: 0 })]);
      // nothing without a confirmed problem, a customer, or at a farm
      const open = id(await cathedral.post('/advisory/consultations', cropBody(c1)));
      expect((await write(cathedral, open, [lineOf(protoB)])).status).toBe(409);
      const noCustomer = await consult(cathedral, cropBody(undefined));
      expect((await write(cathedral, noCustomer, [lineOf(protoB)])).status).toBe(400);
      // an animal course is set in days, not rounds
      const animal = await consult(
        cathedral,
        {
          locationId: loc['LOC-CAT'],
          subject: 'ANIMAL',
          customerId: await customer(),
          speciesId: pig,
          animalCount: 20,
          avgWeightKg: '40',
        },
        worms,
      );
      expect((await write(cathedral, animal, [lineOf(protoDrench, { rounds: 2 })])).status).toBe(
        400,
      );
    });

    it('rewriting a draft replaces it; a different advisor at another place cannot touch it', async () => {
      const cid = await consult(cathedral, cropBody(await customer()));
      const first = await written(cathedral, cid, [lineOf(protoB)]);
      const second = await written(cathedral, cid, [lineOf(protoB, { packsToBuy: 9 })]);
      expect(second.id).toBe(first.id);
      expect(second.lines).toHaveLength(1);
      expect(second.lines[0]!.packsToBuy).toBe(9);
      expect((await oda.get(`/advisory/prescriptions/${first.id}`)).status).toBe(404);
      expect((await oda.post(`/advisory/prescriptions/${first.id}/issue`)).status).toBe(404);
      expect(
        ((await oda.get('/advisory/prescriptions')).body as { items: { id: string }[] }).items.map(
          (x) => x.id,
        ),
      ).not.toContain(first.id);
      expect((await cathedral.get(`/advisory/prescriptions/${first.id}`)).status).toBe(200);
    });
  });

  describe('do-not-mix, rotation and maximum applications', () => {
    it('two lines whose ingredients must not be mixed each carry a warning that needs a tick', async () => {
      const cid = await consult(cathedral, cropBody(await customer()));
      const preview = (
        await cathedral.post(`/advisory/consultations/${cid}/prescription-preview`, {
          lines: [lineOf(protoA), lineOf(protoB)],
        })
      ).body as {
        lines: { productName: string; warnings: { code: string; message: string }[] }[];
      };
      for (const l of preview.lines) {
        const mix = l.warnings.find((w) => w.code === 'DO_NOT_MIX');
        expect(mix?.message, l.productName).toMatch(/^Do not mix with Spray [AB]/);
      }
      expect((await write(cathedral, cid, [lineOf(protoA), lineOf(protoB)])).status).toBe(400);
      const rx = await written(cathedral, cid, [lineOf(protoA), lineOf(protoB)]);
      expect(
        rx.lines.every((l) =>
          l.warnings.some((w) => w.code === 'DO_NOT_MIX' && w.acknowledgedById),
        ),
      ).toBe(true);
    });

    it('a product that works the same way as one issued within 21 days is flagged, ranked lower, and only for that customer', async () => {
      const farmer = await customer();
      await prescribed(cathedral, farmer, [lineOf(protoA, { rounds: 1 })]);
      const again = await consult(cathedral, cropBody(farmer));
      const opts = (await cathedral.post(`/advisory/consultations/${again}/options`)).body as {
        options: { productName: string; warnings: { code: string }[] }[];
      };
      const flagged = (n: string) =>
        opts.options.find((o) => o.productName.startsWith(n))!.warnings.map((w) => w.code);
      expect(flagged('Spray A')).toContain('ROTATION_SAME_MOA'); // the same product
      expect(flagged('Spray M')).toContain('ROTATION_SAME_MOA'); // another product, the same group (IRAC 3A)
      expect(flagged('Spray B')).not.toContain('ROTATION_SAME_MOA'); // FRAC M5
      expect(opts.options.findIndex((o) => o.productName.startsWith('Spray B'))).toBeLessThan(
        opts.options.findIndex((o) => o.productName.startsWith('Spray A')),
      );

      const stranger = await consult(cathedral, cropBody(await customer()));
      const clean = (await cathedral.post(`/advisory/consultations/${stranger}/options`)).body as {
        options: { warnings: { code: string }[] }[];
      };
      expect(clean.options.flatMap((o) => o.warnings.map((w) => w.code))).not.toContain(
        'ROTATION_SAME_MOA',
      );
    });

    it('prescribed applications add up towards the most a protocol allows', async () => {
      const farmer = await customer();
      await prescribed(cathedral, farmer, [lineOf(protoM, { rounds: 3 })]);
      const again = await consult(cathedral, cropBody(farmer));
      const opts = (await cathedral.post(`/advisory/consultations/${again}/options`)).body as {
        options: { productName: string; warnings: { code: string }[] }[];
      };
      expect(
        opts.options.find((o) => o.productName.startsWith('Spray M'))!.warnings.map((w) => w.code),
      ).toContain('MAX_APPLICATIONS');
      expect(
        opts.options.find((o) => o.productName.startsWith('Spray B'))!.warnings.map((w) => w.code),
      ).not.toContain('MAX_APPLICATIONS');
    });
  });

  describe('restricted products', () => {
    it('are held for an Admin; cannot be issued or sold until confirmed; only an Admin confirms', async () => {
      const farmer = await customer();
      const cid = await consult(cathedral, cropBody(farmer));
      const rx = await written(cathedral, cid, [lineOf(protoR)]);
      expect(rx).toMatchObject({
        status: 'AWAITING_CONFIRMATION',
        requiresAdminConfirmation: true,
      });
      const request = await t.prisma.approvalRequest.findFirstOrThrow({
        where: { entityType: 'Prescription', entityId: rx.id },
      });
      expect(request).toMatchObject({ type: 'RESTRICTED_PRODUCT', status: 'PENDING' });

      const early = await cathedral.post(`/advisory/prescriptions/${rx.id}/issue`);
      expect(early.status).toBe(409);
      expect((early.body as { error: { code: string } }).error.code).toBe('APPROVAL_REQUIRED');
      expect((await cathedral.post(`/advisory/prescriptions/${rx.id}/to-cart`)).status).toBe(409);
      expect(
        (await cathedral.post(`/advisory/prescriptions/${rx.id}/confirm-restricted`, {})).status,
      ).toBe(403);
      expect(
        (await ops.post(`/advisory/prescriptions/${rx.id}/confirm-restricted`, {})).status,
      ).toBe(403);

      // a cart made for it directly still cannot be completed
      const sale = id(
        await cathedral.post('/sales', {
          locationId: loc['LOC-CAT'],
          customerId: farmer,
          prescriptionId: rx.id,
        }),
      );
      await cathedral.put(`/sales/${sale}/lines`, { lines: [{ productId: R.id, qty: '1' }] });
      const blocked = await cathedral
        .post(`/sales/${sale}/complete`, { payments: [{ method: 'CASH', amount: '9000' }] })
        .set('Idempotency-Key', `k-${tag}-1`);
      expect(blocked.status).toBe(409);
      expect((blocked.body as { error: { code: string } }).error.code).toBe('APPROVAL_REQUIRED');
      await cathedral.post(`/sales/${sale}/void`, { reason: 'test' });

      const confirmed = await admin.post(`/advisory/prescriptions/${rx.id}/confirm-restricted`, {
        note: 'Checked the customer',
      });
      expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
      expect(confirmed.body).toMatchObject({ status: 'DRAFT', requiresAdminConfirmation: true });
      expect(
        (await t.prisma.prescription.findUniqueOrThrow({ where: { id: rx.id } })).confirmedById,
      ).toBe(adminId);
      expect((await issue(cathedral, rx.id)).status).toBe('ISSUED');
      for (const action of [
        'PRESCRIPTION_DRAFTED',
        'PRESCRIPTION_RESTRICTED_CONFIRMED',
        'PRESCRIPTION_ISSUED',
      ])
        expect(await t.prisma.auditLog.count({ where: { action, entityId: rx.id } }), action).toBe(
          1,
        );
    });

    it('an Admin refusing it cancels that prescription, and the advisor can write another', async () => {
      const cid = await consult(cathedral, cropBody(await customer()));
      const rx = await written(cathedral, cid, [lineOf(protoR)]);
      const request = await t.prisma.approvalRequest.findFirstOrThrow({
        where: { entityId: rx.id, status: 'PENDING' },
      });
      expect((await admin.post(`/approvals/${request.id}/reject`, {})).status).toBe(400); // a reason is needed
      expect([200, 201]).toContain(
        (await admin.post(`/approvals/${request.id}/reject`, { note: 'Not for this customer' }))
          .status,
      );
      const after = (await cathedral.get(`/advisory/prescriptions/${rx.id}`)).body as Rx & {
        cancelReason: string;
      };
      expect(after.status).toBe('CANCELLED');
      expect(after.cancelReason).toContain('Not for this customer');
      const other = await written(cathedral, cid, [lineOf(protoB)]); // the consultation is still open
      expect(other).toMatchObject({ id: rx.id, status: 'DRAFT' });
    });

    it('an Admin who writes one confirms it in the same step', async () => {
      const cid = await consult(admin, cropBody(await customer()));
      const rx = await written(admin, cid, [lineOf(protoR)]);
      expect(rx).toMatchObject({ status: 'DRAFT', requiresAdminConfirmation: true });
      expect((await issue(admin, rx.id)).status).toBe('ISSUED');
    });
  });

  describe('issuing', () => {
    it('numbers it, closes the consultation, sets the follow-up date, and freezes it', async () => {
      const cid = await consult(cathedral, cropBody(await customer()));
      const draft = await written(cathedral, cid, [lineOf(protoB)], {
        followUpDate: addDays(today, 14),
      });
      expect(draft.followUpDate).toBe(addDays(today, 14));
      const rx = await issue(cathedral, draft.id);
      expect(rx.number).toMatch(new RegExp(`^RX-${today.slice(0, 4)}-\\d{6}$`));
      expect((await t.prisma.consultation.findUniqueOrThrow({ where: { id: cid } })).status).toBe(
        'PRESCRIBED',
      );

      expect((await cathedral.post(`/advisory/prescriptions/${rx.id}/issue`)).status).toBe(409);
      expect((await write(cathedral, cid, [lineOf(protoB)])).status).toBe(409); // the consultation is closed
      // the database itself refuses to change what was prescribed
      await expect(
        t.prisma.prescriptionLine.updateMany({
          where: { prescriptionId: rx.id },
          data: { packsToBuy: 99 },
        }),
      ).rejects.toThrow(/cannot be changed or removed/);
      await expect(
        t.prisma.prescriptionLine.deleteMany({ where: { prescriptionId: rx.id } }),
      ).rejects.toThrow(/cannot be changed or removed/);
      await expect(
        t.prisma.prescription.update({ where: { id: rx.id }, data: { number: 'RX-FAKE' } }),
      ).rejects.toThrow(/cannot be rewritten/);
      // a later edit to the protocol does not change what was prescribed
      await admin.patch(`/advisory/protocols/${protoB}`, {
        version: 1,
        dosePerKnapsack: '99',
        changeNote: 'label changed',
      });
      const reread = (await cathedral.get(`/advisory/prescriptions/${rx.id}`)).body as Rx;
      expect(reread.lines[0]!.doseText[0]).toBe('Mix 30 ml in each 15 litre knapsack.');
      await admin.patch(`/advisory/protocols/${protoB}`, { version: 2, dosePerKnapsack: '30' });
    });

    it('the follow-up date cannot be in the past; with no interval on any protocol it uses the setting', async () => {
      const N = await product(`Spray N ${tag}`, '250', '1000.00');
      const protoN = id(
        await protocol({
          cropId: maize,
          problemId: armyworm,
          productId: N.id,
          efficacyRating: 2,
          dosePerHa: '100',
          dosePerHaUom: 'ML',
        }),
      );
      const cid = await consult(cathedral, cropBody(await customer()));
      expect(
        (await write(cathedral, cid, [lineOf(protoB)], { followUpDate: addDays(today, -1) }))
          .status,
      ).toBe(400);
      const preview = (
        await cathedral.post(`/advisory/consultations/${cid}/prescription-preview`, {
          lines: [lineOf(protoN)],
        })
      ).body as { followUpDate: string };
      expect(preview.followUpDate).toBe(addDays(today, 7)); // advisory.defaultFollowUpDays
      const sooner = (
        await cathedral.post(`/advisory/consultations/${cid}/prescription-preview`, {
          lines: [lineOf(protoN), lineOf(protoB)],
          followUpDate: addDays(today, 3),
        })
      ).body as { followUpDate: string };
      expect(sooner.followUpDate).toBe(addDays(today, 3));
    });

    it('cancelling a draft leaves the consultation open; an issued one can be cancelled until something is sold', async () => {
      const cid = await consult(cathedral, cropBody(await customer()));
      const draft = await written(cathedral, cid, [lineOf(protoB)]);
      expect((await cathedral.post(`/advisory/prescriptions/${draft.id}/cancel`, {})).status).toBe(
        400,
      );
      const gone = await cathedral.post(`/advisory/prescriptions/${draft.id}/cancel`, {
        reason: 'Customer changed their mind',
      });
      expect(gone.body).toMatchObject({ status: 'CANCELLED' });
      expect((await t.prisma.consultation.findUniqueOrThrow({ where: { id: cid } })).status).toBe(
        'DRAFT',
      );
      expect(
        (await cathedral.post(`/advisory/prescriptions/${draft.id}/cancel`, { reason: 'again' }))
          .status,
      ).toBe(409);

      const rx = await prescribed(cathedral, await customer(), [lineOf(protoB)]);
      expect(
        (await cathedral.post(`/advisory/prescriptions/${rx.id}/cancel`, { reason: 'Wrong crop' }))
          .status,
      ).toBe(200);
      expect((await cathedral.get(`/advisory/prescriptions/${rx.id}/pdf`)).status).toBe(409); // cancelled: not printable
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'PRESCRIPTION_CANCELLED', entityId: rx.id },
        }),
      ).toBe(1);
    });
  });

  describe('giving it to the customer', () => {
    it('asks for the PDF only once issued, and the document carries the dose and safety wording but no prices', async () => {
      const farmer = await customer({ email: 'farmer@example.com' });
      const cid = await consult(cathedral, cropBody(farmer));
      const draft = await written(cathedral, cid, [lineOf(protoB)]);
      expect((await cathedral.get(`/advisory/prescriptions/${draft.id}/pdf`)).status).toBe(409);
      const rx = await issue(cathedral, draft.id);
      const doc = await cathedral.get(`/advisory/prescriptions/${rx.id}/pdf`);
      expect(doc.status, JSON.stringify(doc.body)).toBe(200);
      expect(doc.body).toMatchObject({ kind: 'PRESCRIPTION', status: 'QUEUED', entityId: rx.id });
      expect((await oda.get(`/advisory/prescriptions/${rx.id}/pdf`)).status).toBe(404);

      const data = await t.app.get(DocumentDataService).prescription(rx.id);
      const html = renderTemplate('PRESCRIPTION', data);
      expect(html).toContain(rx.number!);
      expect(html).toContain('Test Farmer');
      expect(html).toContain('Mix 30 ml in each 15 litre knapsack.');
      expect(html).toContain('Always read and follow the product label.');
      expect(html).not.toContain('DEMO');
      expect(html).not.toMatch(/₦|3600|2000\.00/);
    });

    it('emails it to the customer on a person’s say-so, and records when', async () => {
      const farmer = await customer({ email: 'farmer@example.com' });
      const rx = await prescribed(cathedral, farmer, [lineOf(protoB)]);
      const sent = await cathedral.post(`/advisory/prescriptions/${rx.id}/email`, {});
      expect(sent.status, JSON.stringify(sent.body)).toBe(200);
      expect(sent.body).toMatchObject({ queued: true, to: 'farmer@example.com' });
      const msg = await t.prisma.outboundMessage.findFirstOrThrow({
        where: { entityType: 'Prescription', entityId: rx.id },
      });
      expect(msg).toMatchObject({
        templateKey: 'prescription.send',
        toAddress: 'farmer@example.com',
        channel: 'EMAIL',
      });
      expect(msg.body).toContain(rx.number!);
      expect(
        (await t.prisma.prescription.findUniqueOrThrow({ where: { id: rx.id } })).emailedAt,
      ).not.toBeNull();

      const noAddress = await prescribed(cathedral, await customer(), [lineOf(protoB)]);
      expect(
        (await cathedral.post(`/advisory/prescriptions/${noAddress.id}/email`, {})).status,
      ).toBe(400);
      expect(
        (
          await cathedral.post(`/advisory/prescriptions/${noAddress.id}/email`, {
            email: 'someone@example.com',
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await cathedral.post(`/advisory/prescriptions/${noAddress.id}/email`, {
            email: 'not an email',
          })
        ).status,
      ).toBe(400);
      const draft = await written(cathedral, await consult(cathedral, cropBody(farmer)), [
        lineOf(protoB),
      ]);
      expect((await cathedral.post(`/advisory/prescriptions/${draft.id}/email`, {})).status).toBe(
        409,
      );
      expect((await oda.post(`/advisory/prescriptions/${rx.id}/email`, {})).status).toBe(404);
    });
  });

  describe('add to cart, and purchased against prescribed', () => {
    it('makes a held cart linked to the prescription; a partial purchase shows what is left; the rest can be bought later', async () => {
      const farmer = await customer();
      const rx = await prescribed(cathedral, farmer, [lineOf(protoA, { rounds: 3 })]); // 4 bottles
      expect(rx.purchase.status).toBe('NONE');
      const cart = await cathedral.post(`/advisory/prescriptions/${rx.id}/to-cart`);
      expect(cart.status, JSON.stringify(cart.body)).toBe(200);
      const saleId = id(cart);
      const held = await t.prisma.sale.findUniqueOrThrow({
        where: { id: saleId },
        include: { lines: true },
      });
      expect(held).toMatchObject({ status: 'HELD', prescriptionId: rx.id, customerId: farmer });
      expect(held.lines).toHaveLength(1);
      expect(held.lines[0]).toMatchObject({ productId: A.id, prescriptionLineId: rx.lines[0]!.id });
      expect(held.lines[0]!.qty.toString()).toBe('4');
      // asking again returns the open cart
      expect(id(await cathedral.post(`/advisory/prescriptions/${rx.id}/to-cart`))).toBe(saleId);

      // the till edits the cart down to one bottle: the link survives the rebuild
      await cathedral.put(`/sales/${saleId}/lines`, { lines: [{ productId: A.id, qty: '1' }] });
      expect(
        (await t.prisma.saleLine.findFirstOrThrow({ where: { saleId } })).prescriptionLineId,
      ).toBe(rx.lines[0]!.id);
      const total = ((await cathedral.get(`/sales/${saleId}`)).body as { total: string }).total;
      const paid = await cathedral
        .post(`/sales/${saleId}/complete`, { payments: [{ method: 'CASH', amount: total }] })
        .set('Idempotency-Key', `k-${tag}-2`);
      expect(paid.status, JSON.stringify(paid.body)).toBe(201);

      const part = (await cathedral.get(`/advisory/prescriptions/${rx.id}`)).body as Rx;
      expect(part.purchase).toMatchObject({
        status: 'PARTIAL',
        packsPrescribed: 4,
        packsPurchased: 1,
      });
      expect(part.lines[0]).toMatchObject({ packsPurchased: '1.000', packsRemaining: '3' });
      expect(part.sales.map((s) => s.status)).toEqual(['COMPLETED']);

      // cancelling is no longer possible once something has been sold
      expect(
        (await cathedral.post(`/advisory/prescriptions/${rx.id}/cancel`, { reason: 'x' })).status,
      ).toBe(409);

      const rest = await cathedral.post(`/advisory/prescriptions/${rx.id}/to-cart`);
      const second = await t.prisma.saleLine.findFirstOrThrow({ where: { saleId: id(rest) } });
      expect(second.qty.toString()).toBe('3');
      const total2 = ((await cathedral.get(`/sales/${id(rest)}`)).body as { total: string }).total;
      expect(
        (
          await cathedral
            .post(`/sales/${id(rest)}/complete`, { payments: [{ method: 'CASH', amount: total2 }] })
            .set('Idempotency-Key', `k-${tag}-3`)
        ).status,
      ).toBe(201);
      const all = (await cathedral.get(`/advisory/prescriptions/${rx.id}`)).body as Rx;
      expect(all.purchase.status).toBe('ALL');
      expect(all.lines[0]).toMatchObject({ packsRemaining: '0' });
      expect((await cathedral.post(`/advisory/prescriptions/${rx.id}/to-cart`)).status).toBe(409);
    });

    it('needs an issued prescription, an open shift, and the same cashier for an open cart', async () => {
      const draft = await written(cathedral, await consult(cathedral, cropBody(await customer())), [
        lineOf(protoB),
      ]);
      expect((await cathedral.post(`/advisory/prescriptions/${draft.id}/to-cart`)).status).toBe(
        409,
      );
      const rx = await prescribed(cathedral, await customer(), [lineOf(protoB)]);
      expect((await oda.post(`/advisory/prescriptions/${rx.id}/to-cart`)).status).toBe(404);
      const other = await t.as(
        await t.createUser({
          role: Role.STORE_ATTENDANT,
          locationCodes: ['LOC-CAT'],
          isAdvisor: true,
        }),
      );
      expect((await other.post(`/advisory/prescriptions/${rx.id}/to-cart`)).status).toBe(409); // no open shift of their own
      expect((await cathedral.post(`/advisory/prescriptions/${rx.id}/to-cart`)).status).toBe(200);
      expect(
        (await other.post('/shifts/open', { locationId: loc['LOC-CAT'], openingFloat: '1000' }))
          .status,
      ).toBe(201);
      expect((await other.post(`/advisory/prescriptions/${rx.id}/to-cart`)).status).toBe(409); // someone else's cart is open
    });

    it('a cancelled prescription cannot be sold against', async () => {
      const farmer = await customer();
      const rx = await prescribed(cathedral, farmer, [lineOf(protoB)]);
      const sale = id(
        await cathedral.post('/sales', {
          locationId: loc['LOC-CAT'],
          customerId: farmer,
          prescriptionId: rx.id,
        }),
      );
      await cathedral.put(`/sales/${sale}/lines`, { lines: [{ productId: B.id, qty: '1' }] });
      await cathedral.post(`/advisory/prescriptions/${rx.id}/cancel`, { reason: 'Wrong product' });
      const r = await cathedral
        .post(`/sales/${sale}/complete`, { payments: [{ method: 'CASH', amount: '2000' }] })
        .set('Idempotency-Key', `k-${tag}-4`);
      expect(r.status).toBe(409);
      expect((r.body as { error: { message: string } }).error.message).toMatch(/not issued/);
    });
  });
});
