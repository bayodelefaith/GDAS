import { describe, expect, it } from 'vitest';
import {
  createAnimalClassSchema,
  createDoNotMixSchema,
  createProblemSchema,
  createProtocolSchema,
  dosePreviewSchema,
  protocolProblems,
  setProblemSymptomsSchema,
  updateProtocolSchema,
} from '../src';

const crop = {
  problemId: 'p1',
  cropId: 'c1',
  productId: 'x1',
  efficacyRating: 4,
  dosePerKnapsack: '30',
  dosePerKnapsackUom: 'ML',
  sourceRef: 'label',
};
const animal = {
  problemId: 'p2',
  speciesId: 's1',
  productId: 'x2',
  efficacyRating: 3,
  dosePerKgBw: '0.1',
  dosePerKgBwUom: 'ML',
  sourceRef: 'leaflet',
};

describe('protocol field rules', () => {
  it('accepts a crop protocol and an animal protocol', () => {
    expect(createProtocolSchema.safeParse(crop).success).toBe(true);
    expect(createProtocolSchema.safeParse(animal).success).toBe(true);
  });
  it('needs exactly one host', () => {
    expect(createProtocolSchema.safeParse({ ...crop, cropId: undefined }).success).toBe(false);
    expect(createProtocolSchema.safeParse({ ...crop, speciesId: 's1' }).success).toBe(false);
  });
  it('needs a dose of the right kind, with its unit, and nothing of the other kind', () => {
    expect(protocolProblems({ cropId: 'c', dosePerKnapsack: null })[0]?.path).toBe(
      'dosePerKnapsack',
    );
    expect(protocolProblems({ cropId: 'c', dosePerHa: '1' })[0]?.path).toBe('dosePerHaUom');
    expect(
      protocolProblems({
        cropId: 'c',
        dosePerHa: '1',
        dosePerHaUom: 'L',
        dosePerKgBw: '1',
        dosePerKgBwUom: 'ML',
      })[0]?.path,
    ).toBe('dosePerKgBw');
    expect(
      protocolProblems({ speciesId: 's', dosePerHead: '2', dosePerHeadUom: 'ML', phiDays: 3 })[0]
        ?.path,
    ).toBe('phiDays');
    expect(protocolProblems({ speciesId: 's', dosePerHead: '2' })[0]?.path).toBe('dosePerHeadUom');
    expect(protocolProblems({ speciesId: 's', dosePerHeadUom: 'ML' }).map((i) => i.path)).toContain(
      'dosePerHead',
    );
    expect(
      protocolProblems({ cropId: 'c', dosePerHa: '1', dosePerHaUom: 'L', animalClassIds: ['a'] })[0]
        ?.path,
    ).toBe('animalClassIds');
  });
  it('wants a source, a rating from 1 to 5, and amounts above zero', () => {
    expect(createProtocolSchema.safeParse({ ...crop, sourceRef: undefined }).success).toBe(false);
    expect(createProtocolSchema.safeParse({ ...crop, efficacyRating: 0 }).success).toBe(false);
    expect(createProtocolSchema.safeParse({ ...crop, dosePerKnapsack: '0' }).success).toBe(false);
    expect(createProtocolSchema.safeParse({ ...crop, dosePerKnapsack: '1.2345' }).success).toBe(
      false,
    );
  });
  it('an edit carries the version it started from and refuses unknown fields', () => {
    expect(updateProtocolSchema.safeParse({ dosePerKnapsack: '40' }).success).toBe(false);
    expect(updateProtocolSchema.safeParse({ version: 1, dosePerKnapsack: '40' }).success).toBe(
      true,
    );
    expect(updateProtocolSchema.safeParse({ version: 1, isDemo: true }).success).toBe(false);
    expect(createProtocolSchema.safeParse({ ...crop, isDemo: true }).success).toBe(false);
  });
});

describe('other knowledge base requests', () => {
  it('a problem needs a host, each a crop or a species', () => {
    const p = { name: 'x', kind: 'PEST', subject: 'CROP' };
    expect(createProblemSchema.safeParse({ ...p, hosts: [] }).success).toBe(false);
    expect(createProblemSchema.safeParse({ ...p, hosts: [{ cropId: 'c' }] }).success).toBe(true);
    expect(
      createProblemSchema.safeParse({ ...p, hosts: [{ cropId: 'c', speciesId: 's' }] }).success,
    ).toBe(false);
  });
  it('symptom weights are 1 to 5 and a symptom appears once', () => {
    expect(
      setProblemSymptomsSchema.safeParse({ symptoms: [{ symptomId: 'a', weight: 5 }] }).success,
    ).toBe(true);
    expect(
      setProblemSymptomsSchema.safeParse({ symptoms: [{ symptomId: 'a', weight: 6 }] }).success,
    ).toBe(false);
    expect(
      setProblemSymptomsSchema.safeParse({
        symptoms: [
          { symptomId: 'a', weight: 1 },
          { symptomId: 'a', weight: 2 },
        ],
      }).success,
    ).toBe(false);
  });
  it('a class range cannot run backwards; a do-not-mix pair needs two ingredients', () => {
    expect(
      createAnimalClassSchema.safeParse({ name: 'g', minWeightKg: '5', maxWeightKg: '2' }).success,
    ).toBe(false);
    expect(
      createAnimalClassSchema.safeParse({ name: 'g', minAgeDays: 1, maxAgeDays: 9 }).success,
    ).toBe(true);
    expect(createDoNotMixSchema.safeParse({ ingredientAId: 'a', ingredientBId: 'a' }).success).toBe(
      false,
    );
  });
  it('a dose preview is for a protocol or its fields, and a farm or animals', () => {
    const farm = { crop: { size: '1', uom: 'HA' } };
    expect(dosePreviewSchema.safeParse({ protocolId: 'p', ...farm }).success).toBe(true);
    expect(dosePreviewSchema.safeParse({ protocol: crop, ...farm }).success).toBe(true);
    expect(dosePreviewSchema.safeParse({ ...farm }).success).toBe(false);
    expect(dosePreviewSchema.safeParse({ protocolId: 'p', protocol: crop, ...farm }).success).toBe(
      false,
    );
    expect(
      dosePreviewSchema.safeParse({ protocolId: 'p', ...farm, animal: { count: 1 } }).success,
    ).toBe(false);
  });
});
