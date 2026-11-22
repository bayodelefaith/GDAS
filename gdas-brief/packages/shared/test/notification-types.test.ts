import { describe, expect, it } from 'vitest';
import { Role } from '../src/enums';
import {
  DEFAULT_PREFERENCE,
  effectivePreference,
  isMandatory,
  NOTIFICATION_TYPES,
  notificationTypeByKey,
} from '../src/notification-types';

const type = (key: string) => notificationTypeByKey(key)!;

describe('notification preferences (docs/modules/notifications-jobs §7)', () => {
  it('everything is on by default except the digest', () => {
    expect(effectivePreference(type('alert.low_stock'), Role.STORE_ATTENDANT)).toEqual({
      ...DEFAULT_PREFERENCE,
      mandatory: false,
    });
  });

  it('a saved choice is honoured', () => {
    const p = effectivePreference(type('alert.low_stock'), Role.STORE_ATTENDANT, {
      email: false,
      digest: true,
    });
    expect(p).toMatchObject({ email: false, inApp: true, digest: true, mandatory: false });
  });

  it('a channel a type never uses is always off', () => {
    expect(
      effectivePreference(type('alert.cash_variance'), Role.ADMIN, { email: true }).email,
    ).toBe(false); // in-app only
    expect(effectivePreference(type('alert.new_device'), Role.STORE_ATTENDANT).inApp).toBe(false); // email only
  });

  it('approvals cannot be switched off for approvers, but can for everyone else', () => {
    const off = { email: false, inApp: false };
    expect(effectivePreference(type('approval.requested'), Role.OPS_MANAGER, off)).toMatchObject({
      email: true,
      inApp: true,
      mandatory: true,
    });
    expect(effectivePreference(type('approval.requested'), Role.ADMIN, off).mandatory).toBe(true);
    expect(
      effectivePreference(type('approval.requested'), Role.STORE_ATTENDANT, off),
    ).toMatchObject({ email: false, inApp: false, mandatory: false });
  });

  it('security alerts cannot be switched off by anyone', () => {
    for (const role of Object.values(Role)) {
      expect(isMandatory(type('alert.login_lockout'), role), role).toBe(true);
      expect(
        effectivePreference(type('alert.new_device'), role, { email: false }).email,
        role,
      ).toBe(true);
    }
  });

  it('payroll approval and the weekly summary are mandatory for the Admin only', () => {
    expect(isMandatory(type('payroll.submitted'), Role.ADMIN)).toBe(true);
    expect(isMandatory(type('payroll.submitted'), Role.OPS_MANAGER)).toBe(false);
    expect(
      effectivePreference(type('report.weekly_summary'), Role.ADMIN, { email: false }).email,
    ).toBe(true);
    expect(isMandatory(type('report.weekly_summary'), Role.OPS_MANAGER)).toBe(false);
  });

  it('keys are unique and every type uses at least one channel', () => {
    const keys = NOTIFICATION_TYPES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(NOTIFICATION_TYPES.every((t) => t.channels.length > 0)).toBe(true);
  });
});
