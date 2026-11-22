import { describe, expect, it } from 'vitest';
import {
  FIELD_CLASSES,
  FIELD_CLASS_VISIBILITY,
  FieldClass,
  MONEY_BLIND_ROLES,
  ROLES,
  Role,
  canSeeFieldClass,
  fieldVisibility,
} from '../src';

describe('field class visibility (docs/03 §4)', () => {
  it('defines every class for every role', () => {
    for (const fc of FIELD_CLASSES) {
      for (const role of ROLES) {
        expect(FIELD_CLASS_VISIBILITY[fc][role]).toBeDefined();
      }
    }
  });

  it('ADMIN sees everything', () => {
    for (const fc of FIELD_CLASSES) expect(fieldVisibility(Role.ADMIN, fc)).toBe('FULL');
  });

  it('only ADMIN sees consolidated finance', () => {
    for (const role of ROLES) {
      expect(canSeeFieldClass(role, FieldClass.FINANCE_CONSOLIDATED)).toBe(role === Role.ADMIN);
    }
  });

  it('store attendants never see cost, profit, vendor, payroll or bank data', () => {
    for (const fc of [
      FieldClass.COST,
      FieldClass.PROFIT,
      FieldClass.VENDOR_PRICE,
      FieldClass.SUPPLY_MONEY,
      FieldClass.FARM_MONEY,
      FieldClass.PAYROLL,
      FieldClass.BANK_DETAILS,
    ]) {
      expect(canSeeFieldClass(Role.STORE_ATTENDANT, fc)).toBe(false);
    }
  });

  it('attendants see selling price and limited credit control only', () => {
    expect(fieldVisibility(Role.STORE_ATTENDANT, FieldClass.SELLING_PRICE_STORE)).toBe('FULL');
    expect(fieldVisibility(Role.STORE_ATTENDANT, FieldClass.CREDIT_CONTROL)).toBe('LIMITED');
  });

  it('money-blind roles receive no field class at all', () => {
    expect(MONEY_BLIND_ROLES).toEqual([Role.SUPPLY_OFFICER, Role.FARM_MANAGER]);
    for (const role of MONEY_BLIND_ROLES) {
      for (const fc of FIELD_CLASSES) expect(canSeeFieldClass(role, fc)).toBe(false);
    }
  });

  it('ops manager sees all money classes except consolidated finance', () => {
    for (const fc of FIELD_CLASSES) {
      expect(canSeeFieldClass(Role.OPS_MANAGER, fc)).toBe(fc !== FieldClass.FINANCE_CONSOLIDATED);
    }
  });
});
