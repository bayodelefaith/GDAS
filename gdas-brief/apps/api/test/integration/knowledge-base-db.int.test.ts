import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

/**
 * Phase 4, slice 1: the knowledge base tables and the rules the database holds by itself (docs/modules/advisory.md).
 * These tests write straight to the tables, so they prove the guarantee does not depend on the application code.
 */
describe('advisory knowledge base: tables and database rules', () => {
  let t: TestApp;
  let cropId: string;
  let speciesId: string;
  let productId: string;
  let problemId: string;
  let animalProblemId: string;
  let ingredientA: string;
  let ingredientB: string;
  const tag = randomBytes(3).toString('hex');
  const userId = 'user-for-tests';

  beforeAll(async () => {
    t = await startTestApp();
    cropId = (await t.prisma.crop.create({ data: { name: `Test crop ${tag}`, isDemo: true } })).id;
    speciesId = (
      await t.prisma.animalSpecies.create({ data: { name: `Test species ${tag}`, isDemo: true } })
    ).id;
    productId = (await mkProduct(t, { name: `KB product ${tag}` })).id;
    problemId = (
      await t.prisma.problem.create({
        data: { name: `Test pest ${tag}`, kind: 'PEST', subject: 'CROP', isDemo: true },
      })
    ).id;
    animalProblemId = (
      await t.prisma.problem.create({
        data: {
          name: `Test disease ${tag}`,
          kind: 'ANIMAL_DISEASE',
          subject: 'ANIMAL',
          isDemo: true,
        },
      })
    ).id;
    const ia = await t.prisma.activeIngredient.create({
      data: { name: `Ingredient A ${tag}`, moaScheme: 'FRAC', moaGroup: '3' },
    });
    const ib = await t.prisma.activeIngredient.create({ data: { name: `Ingredient B ${tag}` } });
    [ingredientA, ingredientB] = [ia.id, ib.id].sort() as [string, string];
  });
  afterAll(async () => {
    await t?.close();
  });

  const crop = (over: Record<string, unknown> = {}) =>
    t.prisma.protocol.create({
      data: {
        problemId,
        subject: 'CROP',
        cropId,
        productId,
        efficacyRating: 4,
        dosePerKnapsack: '30',
        dosePerKnapsackUom: 'ML',
        stageIds: [],
        animalClassIds: [],
        isDemo: true,
        ...over,
      },
    });
  const animal = (over: Record<string, unknown> = {}) =>
    t.prisma.protocol.create({
      data: {
        problemId: animalProblemId,
        subject: 'ANIMAL',
        speciesId,
        productId,
        efficacyRating: 3,
        dosePerKgBw: '0.1',
        dosePerKgBwUom: 'ML',
        stageIds: [],
        animalClassIds: [],
        isDemo: true,
        ...over,
      },
    });

  describe('ingredients', () => {
    it('start with an unknown mechanism of action, and keep the group they are given', async () => {
      const plain = await t.prisma.activeIngredient.findFirstOrThrow({
        where: { name: `Ingredient B ${tag}` },
      });
      expect([plain.moaScheme, plain.moaGroup, plain.isDemo]).toEqual(['OTHER', null, false]);
      const known = await t.prisma.activeIngredient.findFirstOrThrow({
        where: { name: `Ingredient A ${tag}` },
      });
      expect([known.moaScheme, known.moaGroup]).toEqual(['FRAC', '3']);
    });
  });

  describe('problems and their hosts', () => {
    it('a problem is listed once per crop and once per species', async () => {
      await t.prisma.problemHost.create({ data: { problemId, cropId } });
      await expect(t.prisma.problemHost.create({ data: { problemId, cropId } })).rejects.toThrow(
        /problem_hosts_problem_crop_key/,
      );
      await t.prisma.problemHost.create({ data: { problemId: animalProblemId, speciesId } });
      await expect(
        t.prisma.problemHost.create({ data: { problemId: animalProblemId, speciesId } }),
      ).rejects.toThrow(/problem_hosts_problem_species_key/);
    });

    it('a host is a crop or a species, never both and never neither', async () => {
      await expect(
        t.prisma.problemHost.create({ data: { problemId, cropId, speciesId } }),
      ).rejects.toThrow(/problem_hosts_one_host/);
      await expect(t.prisma.problemHost.create({ data: { problemId } })).rejects.toThrow(
        /problem_hosts_one_host/,
      );
    });

    it('a name is unique within crops and species, and within a subject for problems', async () => {
      await expect(t.prisma.crop.create({ data: { name: `Test crop ${tag}` } })).rejects.toThrow();
      await expect(
        t.prisma.animalSpecies.create({ data: { name: `Test species ${tag}` } }),
      ).rejects.toThrow();
      await expect(
        t.prisma.problem.create({
          data: { name: `Test pest ${tag}`, kind: 'PEST', subject: 'CROP' },
        }),
      ).rejects.toThrow();
      // The same name for the other subject is a different problem.
      await t.prisma.problem.create({
        data: { name: `Test pest ${tag}`, kind: 'PARASITE', subject: 'ANIMAL', isDemo: true },
      });
    });
  });

  describe('symptoms and weights', () => {
    it('a weight is 1 to 5, and a symptom is linked to a problem once', async () => {
      const s = await t.prisma.symptom.create({
        data: { description: `Spots ${tag}`, subject: 'CROP', isDemo: true },
      });
      await t.prisma.problemSymptom.create({ data: { problemId, symptomId: s.id, weight: 5 } });
      await expect(
        t.prisma.problemSymptom.create({ data: { problemId, symptomId: s.id, weight: 2 } }),
      ).rejects.toThrow();
      const s2 = await t.prisma.symptom.create({
        data: { description: `Curling ${tag}`, subject: 'CROP', isDemo: true },
      });
      for (const weight of [0, 6, -1])
        await expect(
          t.prisma.problemSymptom.create({ data: { problemId, symptomId: s2.id, weight } }),
          `weight ${weight}`,
        ).rejects.toThrow(/problem_symptoms_weight_range/);
    });
  });

  describe('do not mix', () => {
    it('a pair is stored once, smaller id first', async () => {
      await t.prisma.doNotMix.create({
        data: { ingredientAId: ingredientA, ingredientBId: ingredientB, note: 'Test pair' },
      });
      await expect(
        t.prisma.doNotMix.create({
          data: { ingredientAId: ingredientA, ingredientBId: ingredientB },
        }),
      ).rejects.toThrow();
      // The same pair the other way round is refused by the ordering rule.
      await expect(
        t.prisma.doNotMix.create({
          data: { ingredientAId: ingredientB, ingredientBId: ingredientA },
        }),
      ).rejects.toThrow(/do_not_mix_ordered/);
      await expect(
        t.prisma.doNotMix.create({
          data: { ingredientAId: ingredientA, ingredientBId: ingredientA },
        }),
      ).rejects.toThrow(/do_not_mix_ordered/);
    });
  });

  describe('animal classes', () => {
    it('a weight or age range never runs backwards or below zero', async () => {
      const make = (data: Record<string, unknown>) =>
        t.prisma.animalClass.create({
          data: {
            speciesId,
            name: `Class ${randomBytes(3).toString('hex')}`,
            isDemo: true,
            ...data,
          },
        });
      await make({ minWeightKg: '10', maxWeightKg: '50', minAgeDays: 30, maxAgeDays: 90 });
      await expect(make({ minWeightKg: '50', maxWeightKg: '10' })).rejects.toThrow(
        /animal_classes_ranges/,
      );
      await expect(make({ minWeightKg: '-1' })).rejects.toThrow(/animal_classes_ranges/);
      await expect(make({ minAgeDays: 90, maxAgeDays: 30 })).rejects.toThrow(
        /animal_classes_ranges/,
      );
      await expect(make({ maxAgeDays: -5 })).rejects.toThrow(/animal_classes_ranges/);
    });
  });

  describe('protocols', () => {
    it('a complete crop protocol and a complete animal protocol are accepted', async () => {
      const c = await crop({
        dosePerHa: '1',
        dosePerHaUom: 'L',
        roundsRecommended: 3,
        phiDays: 7,
        sourceRef: 'Test label',
      });
      expect(c.version).toBe(1);
      expect((await animal({ withdrawalDaysMeat: 28, durationDays: 3 })).subject).toBe('ANIMAL');
      expect(
        (
          await crop({
            dosePerKnapsack: null,
            dosePerKnapsackUom: null,
            dosePerHa: '2',
            dosePerHaUom: 'L',
          })
        ).dosePerHa?.toString(),
      ).toBe('2');
    });

    it('a crop protocol is for a crop and an animal protocol for a species', async () => {
      await expect(crop({ cropId: null, speciesId })).rejects.toThrow(
        /protocols_host_matches_subject/,
      );
      await expect(crop({ cropId: null })).rejects.toThrow(/protocols_host_matches_subject/);
      await expect(crop({ speciesId })).rejects.toThrow(/protocols_host_matches_subject/); // both
      await expect(animal({ speciesId: null, cropId })).rejects.toThrow(
        /protocols_host_matches_subject/,
      );
    });

    it('each protocol carries a dose of its own kind', async () => {
      await expect(crop({ dosePerKnapsack: null, dosePerKnapsackUom: null })).rejects.toThrow(
        /protocols_has_crop_dose/,
      );
      await expect(animal({ dosePerKgBw: null, dosePerKgBwUom: null })).rejects.toThrow(
        /protocols_has_animal_dose/,
      );
      // A crop protocol with only an animal dose is not a crop protocol.
      await expect(
        crop({
          dosePerKnapsack: null,
          dosePerKnapsackUom: null,
          dosePerHead: '1',
          dosePerHeadUom: 'ML',
        }),
      ).rejects.toThrow(/protocols_has_crop_dose/);
    });

    it('a dose always has its unit, and a unit never stands alone', async () => {
      await expect(crop({ dosePerKnapsackUom: null })).rejects.toThrow(/protocols_dose_units/);
      await expect(crop({ dosePerHaUom: 'L' })).rejects.toThrow(/protocols_dose_units/);
      await expect(animal({ dosePerHead: '2' })).rejects.toThrow(/protocols_dose_units/);
    });

    it('doses and sizes are above zero', async () => {
      for (const over of [
        { dosePerKnapsack: '0' },
        { dosePerKnapsack: '-5' },
        { knapsackLitres: '0' },
        { sprayVolumeLitresPerHa: '-1' },
      ])
        await expect(crop(over), JSON.stringify(over)).rejects.toThrow(
          /protocols_positive_amounts/,
        );
      await expect(animal({ dosePerKgBw: '0' })).rejects.toThrow(/protocols_positive_amounts/);
    });

    it('efficacy is 1 to 5', async () => {
      for (const efficacyRating of [0, 6])
        await expect(crop({ efficacyRating }), `efficacy ${efficacyRating}`).rejects.toThrow(
          /protocols_efficacy_range/,
        );
    });

    it('rounds, intervals, limits and safety periods are in range', async () => {
      for (const over of [
        { roundsRecommended: 0 },
        { intervalDays: 0 },
        { maxApplicationsPerSeason: 0 },
        { phiDays: -1 },
        { reiHours: -1 },
        { durationDays: 0 },
        { withdrawalDaysMeat: -1 },
      ])
        await expect(crop(over), JSON.stringify(over)).rejects.toThrow(/protocols_schedule_ranges/);
      // Zero is a real answer for a safety period: no wait needed.
      await crop({ phiDays: 0, reiHours: 0 });
      await animal({ withdrawalDaysMeat: 0, withdrawalDaysMilk: 0, withdrawalDaysEggs: 0 });
    });

    it('stages belong to crop protocols and classes to animal protocols', async () => {
      await crop({ stageIds: ['stage-1', 'stage-2'] });
      await animal({ animalClassIds: ['class-1'] });
      await expect(animal({ stageIds: ['stage-1'] })).rejects.toThrow(
        /protocols_stage_or_class_for_subject/,
      );
      await expect(crop({ animalClassIds: ['class-1'] })).rejects.toThrow(
        /protocols_stage_or_class_for_subject/,
      );
    });

    it('the next review is not before the review it follows', async () => {
      await crop({ reviewedAt: new Date('2026-06-01'), nextReviewDue: new Date('2027-06-01') });
      await expect(
        crop({ reviewedAt: new Date('2026-06-01'), nextReviewDue: new Date('2026-05-01') }),
      ).rejects.toThrow(/protocols_version_and_review/);
      await expect(crop({ version: 0 })).rejects.toThrow(/protocols_version_and_review/);
    });

    it('a product that has a protocol cannot be deleted', async () => {
      await expect(t.prisma.product.delete({ where: { id: productId } })).rejects.toThrow();
    });
  });

  describe('protocol history', () => {
    it('revisions are added to and never changed or removed', async () => {
      const p = await crop({ sourceRef: 'History test' });
      const rev = await t.prisma.protocolRevision.create({
        data: {
          protocolId: p.id,
          version: 1,
          snapshot: { dosePerKnapsack: '30' },
          changedById: userId,
          changeNote: 'First',
        },
      });
      await expect(
        t.prisma.protocolRevision.update({
          where: { id: rev.id },
          data: { changeNote: 'Rewritten' },
        }),
      ).rejects.toThrow(/append-only/);
      await expect(t.prisma.protocolRevision.delete({ where: { id: rev.id } })).rejects.toThrow(
        /append-only/,
      );
      await expect(t.prisma.$executeRawUnsafe('TRUNCATE "protocol_revisions"')).rejects.toThrow(
        /append-only/,
      );
      expect(
        (await t.prisma.protocolRevision.findUniqueOrThrow({ where: { id: rev.id } })).changeNote,
      ).toBe('First');
    });

    it('a protocol has one revision per version, and the version is positive', async () => {
      const p = await crop({ sourceRef: 'Versions' });
      const make = (version: number) =>
        t.prisma.protocolRevision.create({
          data: { protocolId: p.id, version, snapshot: {}, changedById: userId },
        });
      await make(1);
      await expect(make(1)).rejects.toThrow();
      await expect(make(0)).rejects.toThrow(/protocol_revisions_version_positive/);
    });
  });

  describe('flags', () => {
    const flag = (data: Record<string, unknown>) =>
      t.prisma.protocolFlag.create({
        data: { raisedById: userId, message: 'This dose looks wrong', ...data } as never,
      });

    it('is about a protocol or a problem, and starts open', async () => {
      const p = await crop({ sourceRef: 'Flagged' });
      expect((await flag({ protocolId: p.id })).status).toBe('OPEN');
      expect((await flag({ problemId })).status).toBe('OPEN');
      await expect(flag({})).rejects.toThrow(/protocol_flags_has_subject/);
    });

    it('once closed it says who closed it and when; an open one has not been closed', async () => {
      const f = await flag({ problemId });
      await expect(
        t.prisma.protocolFlag.update({ where: { id: f.id }, data: { status: 'RESOLVED' } }),
      ).rejects.toThrow(/protocol_flags_closed_has_who/);
      await expect(
        t.prisma.protocolFlag.update({
          where: { id: f.id },
          data: { resolvedById: userId, resolvedAt: new Date() },
        }),
      ).rejects.toThrow(/protocol_flags_closed_has_who/);
      const closed = await t.prisma.protocolFlag.update({
        where: { id: f.id },
        data: {
          status: 'DISMISSED',
          resolvedById: userId,
          resolvedAt: new Date(),
          resolutionNote: 'Checked the label',
        },
      });
      expect(closed.status).toBe('DISMISSED');
    });
  });
  describe('consultations', () => {
    let seq = 0;
    const consult = async (over: Record<string, unknown> = {}) => {
      const loc = await t.prisma.location.findFirstOrThrow({ where: { code: 'LOC-CAT' } });
      return t.prisma.consultation.create({
        data: {
          number: `CON-T-${tag}-${(seq += 1)}`,
          locationId: loc.id,
          advisorId: userId,
          subject: 'CROP',
          cropId,
          ...over,
        },
      });
    };

    it('a crop consultation has a crop and no animal details; an animal one the reverse', async () => {
      expect((await consult()).status).toBe('DRAFT');
      expect(
        (await consult({ subject: 'ANIMAL', cropId: null, speciesId, animalCount: 5 })).subject,
      ).toBe('ANIMAL');
      await expect(consult({ cropId: null })).rejects.toThrow(/consultations_host_matches_subject/);
      await expect(consult({ speciesId })).rejects.toThrow(/consultations_host_matches_subject/);
      await expect(consult({ animalCount: 3 })).rejects.toThrow(
        /consultations_host_matches_subject/,
      );
      await expect(consult({ subject: 'ANIMAL', cropId: null })).rejects.toThrow(
        /consultations_host_matches_subject/,
      );
      await expect(
        consult({ subject: 'ANIMAL', cropId: null, speciesId, farmSize: '1', farmSizeUom: 'HA' }),
      ).rejects.toThrow(/consultations_host_matches_subject/);
    });

    it('a farm size has its unit, a plot has its size, and sizes and counts are above zero', async () => {
      expect((await consult({ farmSize: '2.5', farmSizeUom: 'ACRE' })).farmSizeUom).toBe('ACRE');
      expect(
        (
          await consult({ farmSize: '10', farmSizeUom: 'PLOT', plotSizeM2: '400' })
        ).farmSize?.toString(),
      ).toBe('10');
      await expect(consult({ farmSize: '2' })).rejects.toThrow(/consultations_farm_size/);
      await expect(consult({ farmSizeUom: 'HA' })).rejects.toThrow(/consultations_farm_size/);
      await expect(consult({ farmSize: '0', farmSizeUom: 'HA' })).rejects.toThrow(
        /consultations_farm_size/,
      );
      await expect(consult({ farmSize: '3', farmSizeUom: 'PLOT' })).rejects.toThrow(
        /consultations_farm_size/,
      );
      await expect(
        consult({ subject: 'ANIMAL', cropId: null, speciesId, animalCount: 0 }),
      ).rejects.toThrow(/consultations_animals/);
      await expect(
        consult({ subject: 'ANIMAL', cropId: null, speciesId, avgWeightKg: '0' }),
      ).rejects.toThrow(/consultations_animals/);
      await expect(consult({ spreadPct: 101 })).rejects.toThrow(/consultations_spread_pct/);
    });

    it('a consultation closed without a prescription, or cancelled, says why', async () => {
      await expect(consult({ status: 'CLOSED_NO_PRESCRIPTION' })).rejects.toThrow(
        /consultations_close_reason/,
      );
      await expect(consult({ status: 'CANCELLED', closeReason: '  ' })).rejects.toThrow(
        /consultations_close_reason/,
      );
      expect((await consult({ status: 'CANCELLED', closeReason: 'Customer left' })).status).toBe(
        'CANCELLED',
      );
      await expect(consult({ version: 0 })).rejects.toThrow(/consultations_version/);
    });

    it('a prescription is numbered only when issued, needs its confirmation to be issued, and says why it was cancelled', async () => {
      const rx = async (over: Record<string, unknown> = {}) =>
        t.prisma.prescription.create({
          data: {
            consultationId: (await consult()).id,
            createdById: userId,
            safetyStatement: 'Read the label',
            ...over,
          },
        });
      expect((await rx()).status).toBe('DRAFT');
      const issued = {
        status: 'ISSUED',
        number: `RX-T-${tag}-1`,
        issuedAt: new Date(),
        issuedById: userId,
      };
      expect((await rx(issued)).status).toBe('ISSUED');
      await expect(rx({ status: 'ISSUED' })).rejects.toThrow(/prescriptions_issue_fields/);
      await expect(rx({ number: `RX-T-${tag}-2` })).rejects.toThrow(/prescriptions_issue_fields/);
      await expect(
        rx({ ...issued, number: `RX-T-${tag}-3`, requiresAdminConfirmation: true }),
      ).rejects.toThrow(/prescriptions_confirmation/);
      expect(
        (
          await rx({
            ...issued,
            number: `RX-T-${tag}-4`,
            requiresAdminConfirmation: true,
            confirmedById: userId,
            confirmedAt: new Date(),
          })
        ).status,
      ).toBe('ISSUED');
      await expect(rx({ confirmedById: userId })).rejects.toThrow(/prescriptions_confirmation/);
      await expect(rx({ status: 'CANCELLED' })).rejects.toThrow(/prescriptions_cancelled/);
      await expect(
        rx({
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelledById: userId,
          cancelReason: ' ',
        }),
      ).rejects.toThrow(/prescriptions_cancelled/);
      expect(
        (
          await rx({
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancelledById: userId,
            cancelReason: 'Wrong crop',
          })
        ).status,
      ).toBe('CANCELLED');
      // one prescription per consultation, and numbers are unique
      const c = await consult();
      await t.prisma.prescription.create({
        data: { consultationId: c.id, createdById: userId, safetyStatement: 'x' },
      });
      await expect(
        t.prisma.prescription.create({
          data: { consultationId: c.id, createdById: userId, safetyStatement: 'x' },
        }),
      ).rejects.toThrow();
    });

    it('a prescription line has a rounds, packs and quantities above zero, and one line per protocol', async () => {
      const p = await crop();
      const header = await t.prisma.prescription.create({
        data: { consultationId: (await consult()).id, createdById: userId, safetyStatement: 'x' },
      });
      const line = (over: Record<string, unknown> = {}) =>
        t.prisma.prescriptionLine.create({
          data: {
            prescriptionId: header.id,
            protocolId: p.id,
            productId,
            doseSnapshot: {},
            qtyPerApplicationBase: '300',
            rounds: 3,
            totalQtyBase: '900',
            packsToBuy: 4,
            sortOrder: 0,
            ...over,
          },
        });
      await expect(line({ rounds: 0 })).rejects.toThrow(/prescription_lines_amounts/);
      await expect(line({ packsToBuy: 0 })).rejects.toThrow(/prescription_lines_amounts/);
      await expect(line({ totalQtyBase: '0' })).rejects.toThrow(/prescription_lines_amounts/);
      expect((await line()).packsToBuy).toBe(4);
      await expect(line()).rejects.toThrow();
    });

    it('document numbers are unique', async () => {
      const a = await consult();
      await expect(consult({ number: a.number })).rejects.toThrow();
    });
  });
});
