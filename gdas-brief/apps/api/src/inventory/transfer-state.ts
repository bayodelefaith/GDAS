export type TransferStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'DISPATCHED'
  | 'RECEIVED'
  | 'RECEIVED_WITH_DISCREPANCY'
  | 'CANCELLED';

export type TransferAction =
  'EDIT' | 'SUBMIT' | 'APPROVE' | 'REJECT' | 'DISPATCH' | 'RECEIVE' | 'CANCEL';

/** docs/modules/inventory section 4. REJECT sends the draft back to its author. */
const NEXT: Record<TransferStatus, Partial<Record<TransferAction, TransferStatus>>> = {
  DRAFT: { EDIT: 'DRAFT', SUBMIT: 'PENDING_APPROVAL', CANCEL: 'CANCELLED' },
  PENDING_APPROVAL: { APPROVE: 'APPROVED', REJECT: 'DRAFT', CANCEL: 'CANCELLED' },
  APPROVED: { DISPATCH: 'DISPATCHED', CANCEL: 'CANCELLED' },
  DISPATCHED: { RECEIVE: 'RECEIVED' },
  RECEIVED: {},
  RECEIVED_WITH_DISCREPANCY: {},
  CANCELLED: {},
};

export function nextTransferStatus(
  from: TransferStatus,
  action: TransferAction,
): TransferStatus | null {
  return NEXT[from][action] ?? null;
}

/** Cancelling is only possible before stock has left the source. */
export const isTerminal = (s: TransferStatus): boolean =>
  s === 'RECEIVED' || s === 'RECEIVED_WITH_DISCREPANCY' || s === 'CANCELLED';
