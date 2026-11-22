import { describe, expect, it } from 'vitest';
import { reminderKind, selectReminders, shouldRemind } from '../src/calc/credit';

const today = '2026-11-21';

describe('which kind of reminder an invoice needs (docs/modules/sales-pos §8)', () => {
  it('due within the next 3 days (including today) is a "due soon" reminder', () => {
    expect(reminderKind({ dueDate: '2026-11-24', today, daysBeforeDue: 3 })).toBe('DUE'); // in 3 days
    expect(reminderKind({ dueDate: '2026-11-22', today, daysBeforeDue: 3 })).toBe('DUE');
    expect(reminderKind({ dueDate: '2026-11-21', today, daysBeforeDue: 3 })).toBe('DUE'); // due today
  });

  it('further out than that is not reminded yet', () => {
    expect(reminderKind({ dueDate: '2026-11-25', today, daysBeforeDue: 3 })).toBeNull(); // in 4 days
    expect(reminderKind({ dueDate: '2027-01-01', today, daysBeforeDue: 3 })).toBeNull();
  });

  it('past the due date is an overdue reminder, however late', () => {
    expect(reminderKind({ dueDate: '2026-11-20', today, daysBeforeDue: 3 })).toBe('OVERDUE');
    expect(reminderKind({ dueDate: '2025-01-01', today, daysBeforeDue: 3 })).toBe('OVERDUE');
  });

  it('follows the configured number of days, including none', () => {
    expect(reminderKind({ dueDate: '2026-11-28', today, daysBeforeDue: 7 })).toBe('DUE');
    expect(reminderKind({ dueDate: '2026-11-22', today, daysBeforeDue: 0 })).toBeNull();
    expect(reminderKind({ dueDate: '2026-11-21', today, daysBeforeDue: 0 })).toBe('DUE');
  });
});

describe('once per invoice per 7 days', () => {
  it('an invoice never reminded is due a reminder', () => {
    expect(shouldRemind(null, today, 7)).toBe(true);
  });

  it('not again until the repeat period has passed', () => {
    expect(shouldRemind('2026-11-21', today, 7)).toBe(false); // same day
    expect(shouldRemind('2026-11-15', today, 7)).toBe(false); // 6 days ago
    expect(shouldRemind('2026-11-14', today, 7)).toBe(true); // exactly 7 days ago
    expect(shouldRemind('2026-10-01', today, 7)).toBe(true);
  });
});

describe('choosing the invoices to remind about', () => {
  const inv = (
    id: string,
    dueDate: string,
    balance: string,
    lastRemindedOn: string | null = null,
  ) => ({ id, dueDate, balance, lastRemindedOn });

  it('picks due-soon and overdue invoices with something owing, and labels them', () => {
    const picked = selectReminders({
      today,
      daysBeforeDue: 3,
      repeatDays: 7,
      invoices: [
        inv('soon', '2026-11-23', '1000'),
        inv('late', '2026-11-01', '500'),
        inv('far', '2026-12-30', '700'),
        inv('paid', '2026-11-01', '0'),
      ],
    });
    expect(picked).toEqual([
      { id: 'soon', kind: 'DUE' },
      { id: 'late', kind: 'OVERDUE' },
    ]);
  });

  it('leaves out one that was reminded in the last 7 days, and takes it again after', () => {
    const base = { today, daysBeforeDue: 3, repeatDays: 7 };
    expect(
      selectReminders({ ...base, invoices: [inv('a', '2026-11-01', '10', '2026-11-18')] }),
    ).toEqual([]);
    expect(
      selectReminders({ ...base, invoices: [inv('a', '2026-11-01', '10', '2026-11-14')] }),
    ).toEqual([{ id: 'a', kind: 'OVERDUE' }]);
  });

  it('a due-soon invoice that turns overdue is reminded again as overdue once the period has passed', () => {
    const base = { daysBeforeDue: 3, repeatDays: 7 };
    // reminded "due soon" on the 18th; due on the 20th; on the 21st it is overdue but the 7 days have not passed
    expect(
      selectReminders({ ...base, today, invoices: [inv('a', '2026-11-20', '10', '2026-11-18')] }),
    ).toEqual([]);
    expect(
      selectReminders({
        ...base,
        today: '2026-11-25',
        invoices: [inv('a', '2026-11-20', '10', '2026-11-18')],
      }),
    ).toEqual([{ id: 'a', kind: 'OVERDUE' }]);
  });
});
