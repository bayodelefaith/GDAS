import { MONEY_BLIND_ROLES, Role } from '@gdas/shared';
import { describe, expect, it } from 'vitest';
import { ApprovalType } from '../generated/prisma/enums';
import {
  canDecide,
  gt,
  requiredApprover,
  type ApprovalTypeName,
  visibleTo,
} from './approval-rules';

const T = { po: '200000.00', expense: '100000.00' };

describe('gt (exact decimal compare)', () => {
  it.each([
    ['200000.01', '200000.00', true],
    ['200000.00', '200000', false],
    ['200000', '200000.00', false],
    ['99999.99', '100000', false],
    ['1000000', '200000', true],
    ['0.10', '0.1', false],
    ['0.11', '0.1', true],
  ])('%s > %s = %s', (a, b, expected) => expect(gt(a, b)).toBe(expected));
});

describe('requiredApprover (docs/03 §3)', () => {
  it.each<[ApprovalTypeName, string | null, string]>([
    ['PO', '200000.00', 'ADMIN_OR_OPS'],
    ['PO', '200000.01', 'ADMIN'],
    ['EXPENSE', '100000.00', 'ADMIN_OR_OPS'],
    ['EXPENSE', '100000.01', 'ADMIN'],
    ['DISCOUNT', null, 'ADMIN_OR_OPS'],
    ['REFUND', '50000.00', 'ADMIN_OR_OPS'],
    ['TRANSFER', null, 'ADMIN_OR_OPS'],
    ['STOCK_ADJUSTMENT', null, 'ADMIN_OR_OPS'],
    ['COUNT_VARIANCE', null, 'ADMIN_OR_OPS'],
    ['RESTRICTED_PRODUCT', null, 'ADMIN'],
    ['CREDIT_EXCEPTION', null, 'ADMIN'],
    ['REMINDER_BATCH', null, 'ADMIN'],
    ['PAYROLL_RUN', null, 'ADMIN'],
    ['CLOSED_DAY_EDIT', null, 'ADMIN'],
  ])('%s %s -> %s', (type, amount, expected) =>
    expect(requiredApprover(type, amount, T)).toBe(expected),
  );
});

describe('canDecide', () => {
  const base = { amount: null, requestedById: 'req', thresholds: T } as const;
  const ops = { id: 'ops', role: Role.OPS_MANAGER };
  const admin = { id: 'adm', role: Role.ADMIN };
  const att = { id: 'att', role: Role.STORE_ATTENDANT };

  it('OPS may decide an ordinary request; an attendant may not', () => {
    expect(canDecide({ ...base, type: 'TRANSFER', approver: ops }).allowed).toBe(true);
    expect(canDecide({ ...base, type: 'TRANSFER', approver: att }).allowed).toBe(false);
  });

  it('OPS may not decide an ADMIN-only or above-threshold request', () => {
    expect(canDecide({ ...base, type: 'RESTRICTED_PRODUCT', approver: ops }).allowed).toBe(false);
    expect(canDecide({ ...base, type: 'PO', amount: '250000.00', approver: ops }).allowed).toBe(
      false,
    );
    expect(canDecide({ ...base, type: 'PO', amount: '250000.00', approver: admin }).allowed).toBe(
      true,
    );
  });

  it('nobody but ADMIN approves their own request', () => {
    const r = canDecide({ ...base, type: 'STOCK_ADJUSTMENT', requestedById: 'ops', approver: ops });
    expect(r).toEqual({ allowed: false, reason: 'You cannot approve your own request.' });
    expect(
      canDecide({ ...base, type: 'STOCK_ADJUSTMENT', requestedById: 'adm', approver: admin })
        .allowed,
    ).toBe(true);
  });

  it('OPS may approve their own PO within the threshold, not above it', () => {
    expect(
      canDecide({ ...base, type: 'PO', amount: '150000.00', requestedById: 'ops', approver: ops })
        .allowed,
    ).toBe(true);
    expect(
      canDecide({ ...base, type: 'PO', amount: '250000.00', requestedById: 'ops', approver: ops })
        .allowed,
    ).toBe(false);
  });

  it('a delegate stands in for the Admin and the decision records on whose behalf', () => {
    const r = canDecide({
      ...base,
      type: 'RESTRICTED_PRODUCT',
      approver: att,
      delegation: { fromUserId: 'adm', poLimit: null },
    });
    expect(r).toEqual({ allowed: true, onBehalfOfId: 'adm' });
  });

  it('a delegation PO limit is enforced', () => {
    const d = { fromUserId: 'adm', poLimit: '300000.00' };
    expect(
      canDecide({ ...base, type: 'PO', amount: '250000.00', approver: att, delegation: d }).allowed,
    ).toBe(true);
    expect(
      canDecide({ ...base, type: 'PO', amount: '300000.01', approver: att, delegation: d }).allowed,
    ).toBe(false);
  });

  it('a delegate still cannot approve their own request', () => {
    const r = canDecide({
      ...base,
      type: 'TRANSFER',
      requestedById: 'att',
      approver: att,
      delegation: { fromUserId: 'adm', poLimit: null },
    });
    expect(r.allowed).toBe(false);
  });
});

describe('canDecide for the Sales Manager (D42)', () => {
  const base = { amount: null, requestedById: 'req', thresholds: T } as const;
  const sales = { id: 'sm', role: Role.SALES_MANAGER, locationIds: ['CAT', 'ODA'] };
  const at = (locationId: string | null, toLocationId: string | null = null) => ({
    places: { locationId, toLocationId },
  });

  it('decides store requests at their own stores', () => {
    for (const type of [
      'DISCOUNT',
      'REFUND',
      'CASH_VARIANCE',
      'STOCK_ADJUSTMENT',
      'WRITE_OFF',
      'COUNT_VARIANCE',
    ] as const)
      expect(canDecide({ ...base, type, approver: sales, ...at('CAT') }).allowed).toBe(true);
    expect(
      canDecide({ ...base, type: 'TRANSFER', approver: sales, ...at('CAT', 'ODA') }).allowed,
    ).toBe(true);
  });

  it('not at another place, nor a transfer leaving their stores, nor a request with no place', () => {
    expect(canDecide({ ...base, type: 'DISCOUNT', approver: sales, ...at('AKURE') }).allowed).toBe(
      false,
    );
    expect(
      canDecide({ ...base, type: 'TRANSFER', approver: sales, ...at('CAT', 'AKURE') }).allowed,
    ).toBe(false);
    expect(
      canDecide({ ...base, type: 'TRANSFER', approver: sales, ...at('AKURE', 'CAT') }).allowed,
    ).toBe(false);
    expect(canDecide({ ...base, type: 'DISCOUNT', approver: sales }).allowed).toBe(false);
  });

  it('purchase orders for their stores up to the threshold only', () => {
    expect(
      canDecide({ ...base, type: 'PO', amount: '200000.00', approver: sales, ...at('ODA') })
        .allowed,
    ).toBe(true);
    expect(
      canDecide({ ...base, type: 'PO', amount: '200000.01', approver: sales, ...at('ODA') })
        .allowed,
    ).toBe(false);
  });

  it('never the kinds that stay with the Admin or Operations Manager', () => {
    for (const type of [
      'EXPENSE',
      'RESTRICTED_PRODUCT',
      'CREDIT_EXCEPTION',
      'CLOSED_DAY_EDIT',
      'PAYROLL_RUN',
    ] as const)
      expect(
        canDecide({ ...base, type, amount: '1.00', approver: sales, ...at('CAT') }).allowed,
      ).toBe(false);
  });

  it('may approve their own order within the threshold, but no other request of their own', () => {
    expect(
      canDecide({
        ...base,
        type: 'PO',
        amount: '1000.00',
        requestedById: 'sm',
        approver: sales,
        ...at('CAT'),
      }).allowed,
    ).toBe(true);
    expect(
      canDecide({
        ...base,
        type: 'TRANSFER',
        requestedById: 'sm',
        approver: sales,
        ...at('CAT', 'ODA'),
      }).allowed,
    ).toBe(false);
  });
});

describe('visibleTo (docs/03 §4)', () => {
  const sees = (type: string, role: Role) =>
    'amount' in visibleTo({ id: 'r1', type, amount: '1234.56' }, role);
  const types = Object.values(ApprovalType);

  it('the Admin and Operations Manager see the amount of every kind of request in the database', () => {
    for (const role of [Role.ADMIN, Role.OPS_MANAGER])
      expect(types.filter((type) => !sees(type, role))).toEqual([]);
  });

  it('farm managers and the supply officer never see an amount', () => {
    for (const role of MONEY_BLIND_ROLES)
      expect(types.filter((type) => sees(type, role))).toEqual([]);
  });

  it('a store attendant sees selling-price and credit amounts only', () => {
    expect(types.filter((type) => sees(type, Role.STORE_ATTENDANT)).sort()).toEqual([
      'CASH_VARIANCE',
      'CLOSED_DAY_EDIT',
      'CREDIT_EXCEPTION',
      'DISCOUNT',
      'REFUND',
      'REMINDER_BATCH',
      'RESTRICTED_PRODUCT',
    ]);
  });

  it('a kind of request nobody has classified is hidden, and everything but the amount is kept', () => {
    expect(visibleTo({ id: 'r1', type: 'SOMETHING_NEW', amount: '5' }, Role.ADMIN)).toEqual({
      id: 'r1',
      type: 'SOMETHING_NEW',
    });
  });
});
