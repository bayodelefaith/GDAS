import { describe, expect, it } from 'vitest';
import { maskPhone, trailText } from './po-detail';

describe('the phone number shown on the purchase order screen', () => {
  it('hides the middle digits, keeping the start and the last four', () => {
    expect(maskPhone('08032212210')).toBe('0803 *** 2210');
    expect(maskPhone('+2348032212210')).toBe('0803 *** 2210'); // international form shown as people write it here
    expect(maskPhone('+441234567890')).toBe('+4412 *** 7890'); // another country keeps its prefix
  });

  it('ignores spaces and dashes in how it was typed', () => {
    expect(maskPhone('0803 221 2210')).toBe('0803 *** 2210');
    expect(maskPhone('0803-221-2210')).toBe('0803 *** 2210');
  });

  it('shows a short number as stars rather than leaking it', () => {
    expect(maskPhone('12345')).toBe('***');
    expect(maskPhone('')).toBe('***');
  });
});

describe('the audit trail line for a purchase order', () => {
  it('says in plain words what each recorded action was', () => {
    expect(trailText('PO_CREATED')).toBe('created the draft');
    expect(trailText('PO_SUBMITTED')).toBe('sent it for approval');
    expect(trailText('PO_APPROVED')).toBe('approved it');
    expect(trailText('PO_SENT')).toBe('sent it to the vendor');
    expect(trailText('PO_RESENT')).toBe('sent it to the vendor again');
    expect(trailText('PO_CONFIRMED')).toBe("recorded the vendor's confirmation");
  });

  it('adds the reason when there is one', () => {
    expect(trailText('PO_CANCELLED', 'Vendor out of stock')).toBe(
      'cancelled it: Vendor out of stock',
    );
    expect(trailText('PO_CANCELLED')).toBe('cancelled it');
    expect(trailText('PO_CANCELLED', '   ')).toBe('cancelled it');
  });

  it('is nothing for an action that is not part of the story, so it never leaks internals', () => {
    expect(trailText('PO_SOMETHING_ELSE')).toBeNull();
    expect(trailText('USER_UPDATED')).toBeNull();
  });
});
