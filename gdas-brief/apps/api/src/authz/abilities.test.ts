import { subject } from '@casl/ability';
import { Action, ROLES, Role, Subject } from '@gdas/shared';
import { describe, expect, it } from 'vitest';
import { buildAbility, locationScope } from './abilities';

const user = (role: Role, locationIds: string[] = ['L1'], isAdvisor = true) => ({
  role,
  locationIds,
  unitIds: [],
  isAdvisor,
});

const ACTIONS = [
  Action.Read,
  Action.Create,
  Action.Update,
  Action.Delete,
  Action.Approve,
  Action.Send,
] as const;
const SUBJECTS = Object.values(Subject).filter((s) => s !== Subject.All);

describe('role snapshot harness (docs/03 §2)', () => {
  // Any change to who-can-do-what shows up as a snapshot diff and has to be reviewed on purpose.
  for (const role of ROLES) {
    it(`${role} permission grid`, () => {
      const ability = buildAbility(user(role));
      const grid: Record<string, string> = {};
      for (const subject of SUBJECTS) {
        grid[subject] = ACTIONS.filter((a) => ability.can(a, subject)).join(',') || '-';
      }
      expect(grid).toMatchSnapshot();
    });
  }
});

describe('explicit rules from the permission matrix', () => {
  it('only ADMIN manages users, settings and the audit log', () => {
    for (const role of ROLES) {
      const a = buildAbility(user(role));
      const expected = role === Role.ADMIN;
      expect(a.can(Action.Read, Subject.AuditLog)).toBe(expected);
      expect(a.can(Action.Update, Subject.Setting)).toBe(expected);
      expect(a.can(Action.Create, Subject.User)).toBe(expected);
    }
  });

  it('an attendant sees stock only at assigned locations', () => {
    const a = buildAbility(user(Role.STORE_ATTENDANT, ['L1']));
    expect(a.can(Action.Read, subject(Subject.Stock, { locationId: 'L1' }) as never)).toBe(true);
    expect(a.can(Action.Read, subject(Subject.Stock, { locationId: 'L2' }) as never)).toBe(false);
  });

  it('an attendant can see a transfer into or out of their location but not an unrelated one', () => {
    const a = buildAbility(user(Role.STORE_ATTENDANT, ['L1']));
    const t = (from: string, to: string) =>
      subject(Subject.Transfer, { fromLocationId: from, toLocationId: to }) as never;
    expect(a.can(Action.Read, t('L1', 'L9'))).toBe(true);
    expect(a.can(Action.Read, t('L9', 'L1'))).toBe(true);
    expect(a.can(Action.Read, t('L8', 'L9'))).toBe(false);
  });

  it('nobody but ADMIN and OPS can approve; delegation lends ADMIN approval to a named user', () => {
    expect(buildAbility(user(Role.STORE_ATTENDANT)).can(Action.Approve, Subject.Approval)).toBe(
      false,
    );
    const lent = buildAbility(user(Role.STORE_ATTENDANT), [
      { fromUserId: 'a', fromRole: Role.ADMIN, poLimit: null },
    ]);
    expect(lent.can(Action.Approve, Subject.Approval)).toBe(true);
  });

  it('attendants and farm managers can propose adjustments but never approve them', () => {
    for (const role of [Role.STORE_ATTENDANT, Role.FARM_MANAGER]) {
      const a = buildAbility(user(role));
      expect(a.can(Action.Create, Subject.StockAdjustment)).toBe(true);
      expect(a.can(Action.Approve, Subject.StockAdjustment)).toBe(false);
    }
  });

  it('only advisors get consultation access', () => {
    expect(
      buildAbility(user(Role.STORE_ATTENDANT, ['L1'], false)).can(
        Action.Create,
        Subject.Consultation,
      ),
    ).toBe(false);
    expect(
      buildAbility(user(Role.STORE_ATTENDANT, ['L1'], true)).can(
        Action.Create,
        Subject.Consultation,
      ),
    ).toBe(true);
  });

  it('location scope is unrestricted for ADMIN and OPS only', () => {
    expect(locationScope(user(Role.ADMIN))).toBeNull();
    expect(locationScope(user(Role.OPS_MANAGER))).toBeNull();
    expect(locationScope(user(Role.FARM_MANAGER, ['L7']))).toEqual(['L7']);
  });
});

describe('Sales Manager (D42)', () => {
  const a = buildAbility(user(Role.SALES_MANAGER, ['CAT', 'ODA'], true));
  const at = (s: Subject, locationId: string) => subject(s, { locationId }) as never;

  it('works at their own stores only', () => {
    expect(locationScope(user(Role.SALES_MANAGER, ['CAT', 'ODA']))).toEqual(['CAT', 'ODA']);
    expect(a.can(Action.Read, at(Subject.Stock, 'ODA'))).toBe(true);
    expect(a.can(Action.Read, at(Subject.Stock, 'AKURE'))).toBe(false);
    expect(a.can(Action.Approve, at(Subject.Shift, 'CAT'))).toBe(true);
    expect(a.can(Action.Approve, at(Subject.Shift, 'AKURE'))).toBe(false);
  });

  it('buys, prices, edits the catalogue and the knowledge base, and approves', () => {
    expect(a.can(Action.Approve, Subject.PurchaseOrder)).toBe(true);
    expect(a.can(Action.Update, Subject.Price)).toBe(true);
    expect(a.can(Action.Create, Subject.Product)).toBe(true);
    expect(a.can(Action.Update, Subject.KnowledgeBase)).toBe(true);
    expect(a.can(Action.Approve, Subject.Approval)).toBe(true);
  });

  it('has no finance, payroll, supply, farms, credit control, settings or users', () => {
    for (const s of [
      Subject.Finance,
      Subject.PayrollRun,
      Subject.Employee,
      Subject.SupplyOrder,
      Subject.Farm,
      Subject.Expense,
      Subject.Invoice,
      Subject.Setting,
      Subject.User,
    ])
      expect(a.can(Action.Read, s)).toBe(false);
    expect(a.can(Action.Update, Subject.Credit)).toBe(false);
  });
});
