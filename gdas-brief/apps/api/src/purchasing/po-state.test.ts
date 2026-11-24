import { describe, expect, it } from 'vitest';
import {
  canDo,
  poDisplayNumber,
  receiptStatus,
  type PoAction,
  type PoStatusName,
} from './po-state';

const ALL: PoStatusName[] = [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'SENT',
  'CONFIRMED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CLOSED',
  'CANCELLED',
];
const allowedFor = (a: PoAction) => ALL.filter((s) => canDo(a, s));

describe('what can be done to a purchase order in each state (docs/modules/purchasing §2)', () => {
  it('lines and delivery can only be edited while it is a draft', () => {
    expect(allowedFor('edit')).toEqual(['DRAFT']);
  });

  it('a draft is submitted once; a submitted order is not submitted again', () => {
    expect(allowedFor('submit')).toEqual(['DRAFT']);
  });

  it('approval is for a draft or an order waiting for approval, never one already approved or sent', () => {
    expect(allowedFor('approve')).toEqual(['DRAFT', 'PENDING_APPROVAL']);
  });

  it('only an approved order is sent for the first time; a sent one is re-sent, never re-approved', () => {
    expect(allowedFor('send')).toEqual(['APPROVED']);
    expect(allowedFor('resend')).toEqual(['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED']);
  });

  it('the vendor confirms an order that has been sent', () => {
    expect(allowedFor('confirm')).toEqual(['SENT']);
  });

  it('an order is amended after it has gone out, including after part of it arrived', () => {
    expect(allowedFor('amend')).toEqual(['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED']);
  });

  it('goods can be received only against an order that has gone out', () => {
    expect(allowedFor('receive')).toEqual(['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED']);
  });

  it('an order is cancelled before anything has arrived, never once it is received or closed', () => {
    expect(allowedFor('cancel')).toEqual([
      'DRAFT',
      'PENDING_APPROVAL',
      'APPROVED',
      'SENT',
      'CONFIRMED',
    ]);
    expect(canDo('cancel', 'RECEIVED')).toBe(false);
    expect(canDo('cancel', 'PARTIALLY_RECEIVED')).toBe(false); // the rest is closed short instead
  });

  it('what is still owed on a part-delivered order is closed short; a fully delivered one is closed', () => {
    expect(allowedFor('close')).toEqual(['PARTIALLY_RECEIVED', 'RECEIVED']);
  });

  it('nothing at all can be done to a cancelled or closed order', () => {
    for (const a of [
      'edit',
      'submit',
      'approve',
      'send',
      'resend',
      'confirm',
      'amend',
      'receive',
      'cancel',
      'close',
    ] as PoAction[]) {
      expect(canDo(a, 'CANCELLED'), `${a} on cancelled`).toBe(false);
      expect(canDo(a, 'CLOSED'), `${a} on closed`).toBe(false);
    }
  });
});

describe('PO numbers with a revision', () => {
  it('the first version has no suffix', () => {
    expect(poDisplayNumber('PO-2026-000001', 0)).toBe('PO-2026-000001');
  });
  it('an amended order shows its revision', () => {
    expect(poDisplayNumber('PO-2026-000001', 1)).toBe('PO-2026-000001/R1');
    expect(poDisplayNumber('PO-2026-000001', 12)).toBe('PO-2026-000001/R12');
  });
});

describe('the state an order is in after goods arrive', () => {
  const line = (qtyPacks: string, unitsPerPack: string, receivedBase: string) => ({
    qtyPacks,
    unitsPerPack,
    qtyReceivedBase: receivedBase,
  });

  it('nothing received yet leaves it as it was', () => {
    expect(receiptStatus([line('5', '12', '0')])).toBe('NONE');
  });
  it('some of it received is partially received', () => {
    expect(receiptStatus([line('5', '12', '24')])).toBe('PARTIAL');
  });
  it('all of every line received is received', () => {
    expect(receiptStatus([line('5', '12', '60'), line('2', '6000', '12000')])).toBe('FULL');
  });
  it('one line complete and another untouched is still partial', () => {
    expect(receiptStatus([line('5', '12', '60'), line('2', '6000', '0')])).toBe('PARTIAL');
  });
  it('more than ordered counts as complete', () => {
    expect(receiptStatus([line('5', '12', '72')])).toBe('FULL');
  });
  it('an order with no lines has nothing to receive', () => {
    expect(receiptStatus([])).toBe('NONE');
  });
});
