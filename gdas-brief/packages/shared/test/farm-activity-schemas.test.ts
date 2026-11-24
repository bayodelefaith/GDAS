import { describe, expect, it } from 'vitest';
import {
  createEquipmentLogSchema,
  createFarmTaskSchema,
  createTreatmentSchema,
  farmCalendarQuerySchema,
  nextOccurrence,
  nextServiceDue,
} from '../src';

describe('treatment requests', () => {
  const base = { kind: 'INSECTICIDE', productId: 'p', appliedDate: '2026-11-20' };
  const dosed = { dosePerKnapsack: '30', dosePerKnapsackUom: 'ML', knapsacks: '10' };

  it('need knapsacks and a dose, or a quantity', () => {
    expect(createTreatmentSchema.safeParse({ ...base, ...dosed }).success).toBe(true);
    expect(createTreatmentSchema.safeParse({ ...base, qtyUsedBase: '2.5' }).success).toBe(true);
    expect(createTreatmentSchema.safeParse(base).success).toBe(false);
    expect(
      createTreatmentSchema.safeParse({ ...base, knapsacks: '10', dosePerKnapsack: '30' }).success,
    ).toBe(false); // the dose has no unit
  });
  it('give the day it was done, or the day it is planned for, never both or neither', () => {
    const { appliedDate: _a, ...noDay } = base;
    expect(createTreatmentSchema.safeParse({ ...noDay, qtyUsedBase: '1' }).success).toBe(false);
    expect(
      createTreatmentSchema.safeParse({ ...noDay, qtyUsedBase: '1', plannedFor: '2026-11-25' })
        .success,
    ).toBe(true);
    expect(
      createTreatmentSchema.safeParse({ ...base, qtyUsedBase: '1', plannedFor: '2026-11-25' })
        .success,
    ).toBe(false);
  });
  it('refuse a quantity of zero and any money field', () => {
    expect(createTreatmentSchema.safeParse({ ...base, qtyUsedBase: '0' }).success).toBe(false);
    expect(createTreatmentSchema.safeParse({ ...base, ...dosed, cost: '5' }).success).toBe(false);
  });
});

describe('equipment, task and calendar requests', () => {
  it('a log is dated, has a kind, and has no cost', () => {
    expect(
      createEquipmentLogSchema.safeParse({ date: '2026-11-20', kind: 'SERVICE' }).success,
    ).toBe(true);
    expect(
      createEquipmentLogSchema.safeParse({ date: '2026-11-20', kind: 'PAINTING' }).success,
    ).toBe(false);
    expect(
      createEquipmentLogSchema.safeParse({ date: '2026-11-20', kind: 'REPAIR', cost: '5000' })
        .success,
    ).toBe(false);
  });
  it('a repeating task cannot end before it starts', () => {
    const t = { farmId: 'f', title: 'Scout', dueDate: '2026-11-20' };
    expect(
      createFarmTaskSchema.safeParse({ ...t, recurrence: { everyDays: 7, until: '2026-12-20' } })
        .success,
    ).toBe(true);
    expect(
      createFarmTaskSchema.safeParse({ ...t, recurrence: { everyDays: 7, until: '2026-11-01' } })
        .success,
    ).toBe(false);
    expect(createFarmTaskSchema.safeParse({ ...t, recurrence: { everyDays: 0 } }).success).toBe(
      false,
    );
  });
  it('the calendar is asked for a range of about three months at most', () => {
    expect(
      farmCalendarQuerySchema.safeParse({ from: '2026-11-01', to: '2026-11-30' }).success,
    ).toBe(true);
    expect(
      farmCalendarQuerySchema.safeParse({ from: '2026-11-01', to: '2027-03-30' }).success,
    ).toBe(false);
    expect(
      farmCalendarQuerySchema.safeParse({ from: '2026-11-10', to: '2026-11-01' }).success,
    ).toBe(false);
  });
  it('service due and repeats are dates counted from the last one', () => {
    expect(nextServiceDue('2026-11-01', 30)).toBe('2026-12-01');
    expect(nextServiceDue(null, 30)).toBeNull();
    expect(nextOccurrence('2026-11-20', { everyDays: 7, until: '2026-12-01' })).toBe('2026-11-27');
    expect(nextOccurrence('2026-11-27', { everyDays: 7, until: '2026-12-01' })).toBeNull();
  });
});
