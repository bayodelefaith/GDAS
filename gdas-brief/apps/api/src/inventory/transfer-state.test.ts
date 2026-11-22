import { describe, expect, it } from 'vitest';
import {
  isTerminal,
  nextTransferStatus,
  type TransferAction,
  type TransferStatus,
} from './transfer-state';

describe('transfer state machine', () => {
  it('walks the happy path', () => {
    let s: TransferStatus = 'DRAFT';
    for (const [action, expected] of [
      ['SUBMIT', 'PENDING_APPROVAL'],
      ['APPROVE', 'APPROVED'],
      ['DISPATCH', 'DISPATCHED'],
      ['RECEIVE', 'RECEIVED'],
    ] as [TransferAction, TransferStatus][]) {
      const n = nextTransferStatus(s, action);
      expect(n).toBe(expected);
      s = n!;
    }
    expect(isTerminal(s)).toBe(true);
  });

  it('a rejected request goes back to draft so it can be fixed', () => {
    expect(nextTransferStatus('PENDING_APPROVAL', 'REJECT')).toBe('DRAFT');
  });

  it('cancelling is possible only before dispatch', () => {
    for (const s of ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'] as TransferStatus[])
      expect(nextTransferStatus(s, 'CANCEL')).toBe('CANCELLED');
    for (const s of [
      'DISPATCHED',
      'RECEIVED',
      'RECEIVED_WITH_DISCREPANCY',
      'CANCELLED',
    ] as TransferStatus[])
      expect(nextTransferStatus(s, 'CANCEL')).toBeNull();
  });

  it('cannot skip steps', () => {
    expect(nextTransferStatus('DRAFT', 'DISPATCH')).toBeNull();
    expect(nextTransferStatus('PENDING_APPROVAL', 'DISPATCH')).toBeNull();
    expect(nextTransferStatus('APPROVED', 'RECEIVE')).toBeNull();
    expect(nextTransferStatus('DISPATCHED', 'APPROVE')).toBeNull();
  });

  it('only drafts can be edited', () => {
    expect(nextTransferStatus('DRAFT', 'EDIT')).toBe('DRAFT');
    expect(nextTransferStatus('APPROVED', 'EDIT')).toBeNull();
  });

  it('terminal states allow nothing', () => {
    for (const s of ['RECEIVED', 'RECEIVED_WITH_DISCREPANCY', 'CANCELLED'] as TransferStatus[]) {
      for (const a of [
        'EDIT',
        'SUBMIT',
        'APPROVE',
        'REJECT',
        'DISPATCH',
        'RECEIVE',
        'CANCEL',
      ] as TransferAction[])
        expect(nextTransferStatus(s, a)).toBeNull();
    }
  });
});
