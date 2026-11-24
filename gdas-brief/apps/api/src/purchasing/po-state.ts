import { dec } from '@gdas/shared';

/** Purchase order states and what may be done in each (docs/modules/purchasing §2). Pure: no I/O. */

export type PoStatusName =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'SENT'
  | 'CONFIRMED'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED'
  | 'CLOSED'
  | 'CANCELLED';

export type PoAction =
  | 'edit'
  | 'submit'
  | 'approve'
  | 'send'
  | 'resend'
  | 'confirm'
  | 'amend'
  | 'receive'
  | 'cancel'
  | 'close';

const OUT: PoStatusName[] = ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'];

const ALLOWED: Record<PoAction, readonly PoStatusName[]> = {
  edit: ['DRAFT'],
  submit: ['DRAFT'],
  approve: ['DRAFT', 'PENDING_APPROVAL'],
  send: ['APPROVED'],
  resend: OUT,
  confirm: ['SENT'],
  amend: OUT,
  receive: OUT,
  // Once something has arrived the rest is closed short, not cancelled.
  cancel: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'CONFIRMED'],
  close: ['PARTIALLY_RECEIVED', 'RECEIVED'],
};

export const canDo = (action: PoAction, status: PoStatusName): boolean =>
  ALLOWED[action].includes(status);

const WORDS: Record<PoStatusName, string> = {
  DRAFT: 'a draft',
  PENDING_APPROVAL: 'waiting for approval',
  APPROVED: 'approved but not sent',
  SENT: 'sent',
  CONFIRMED: 'confirmed by the vendor',
  PARTIALLY_RECEIVED: 'partly received',
  RECEIVED: 'fully received',
  CLOSED: 'closed',
  CANCELLED: 'cancelled',
};
const VERBS: Record<PoAction, string> = {
  edit: 'edited',
  submit: 'submitted',
  approve: 'approved',
  send: 'sent',
  resend: 're-sent',
  confirm: 'confirmed',
  amend: 'amended',
  receive: 'received against',
  cancel: 'cancelled',
  close: 'closed',
};

/** A plain sentence for the person who pressed a button that is not allowed in this state. */
export const refusal = (action: PoAction, status: PoStatusName): string =>
  `This order is ${WORDS[status]}, so it cannot be ${VERBS[action]}.`;

/** `PO-2026-000001`, or `PO-2026-000001/R1` once it has been amended. */
export const poDisplayNumber = (number: string, revision: number): string =>
  revision > 0 ? `${number}/R${revision}` : number;

/** How much of an order has arrived: nothing, some of it, or at least all of every line. */
export function receiptStatus(
  lines: readonly { qtyPacks: string; unitsPerPack: string; qtyReceivedBase: string }[],
): 'NONE' | 'PARTIAL' | 'FULL' {
  if (lines.length === 0) return 'NONE';
  let any = false;
  let all = true;
  for (const l of lines) {
    const ordered = dec(l.qtyPacks).times(dec(l.unitsPerPack));
    const got = dec(l.qtyReceivedBase);
    if (got.gt(0)) any = true;
    if (got.lt(ordered)) all = false;
  }
  if (!any) return 'NONE';
  return all ? 'FULL' : 'PARTIAL';
}
