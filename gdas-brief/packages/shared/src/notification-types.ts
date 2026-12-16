import { Role } from './enums';

/**
 * The kinds of notification a person can choose how to receive (docs/modules/notifications-jobs §7), keyed like the
 * templates. `mandatoryFor` lists roles for whom the type cannot be switched off.
 */
export interface NotificationTypeDef {
  key: string;
  label: string;
  /** The channels this type can use. A channel not listed here is never used for it. */
  channels: readonly ('EMAIL' | 'IN_APP')[];
  mandatoryFor?: readonly Role[] | 'ALL';
}

const APPROVERS = [Role.ADMIN, Role.OPS_MANAGER, Role.SALES_MANAGER] as const;

export const NOTIFICATION_TYPES: readonly NotificationTypeDef[] = [
  {
    key: 'approval.requested',
    label: 'Someone asks for my approval',
    channels: ['IN_APP', 'EMAIL'],
    mandatoryFor: APPROVERS,
  },
  { key: 'approval.decided', label: 'My request is approved or rejected', channels: ['IN_APP'] },
  { key: 'alert.low_stock', label: 'Stock is running low', channels: ['IN_APP', 'EMAIL'] },
  {
    key: 'alert.expiry',
    label: 'Stock is close to its expiry date',
    channels: ['IN_APP', 'EMAIL'],
  },
  { key: 'alert.expired', label: 'Stock has expired', channels: ['IN_APP', 'EMAIL'] },
  { key: 'alert.po_late', label: 'A purchase order is late', channels: ['IN_APP', 'EMAIL'] },
  {
    key: 'alert.po_unsent',
    label: 'An approved purchase order has not been sent',
    channels: ['IN_APP', 'EMAIL'],
  },
  {
    key: 'alert.po_split',
    label: 'Purchase orders to one vendor add up to more than the limit',
    channels: ['IN_APP', 'EMAIL'],
  },
  {
    key: 'alert.vendor_payment_due',
    label: 'A vendor payment is due',
    channels: ['IN_APP', 'EMAIL'],
  },
  {
    key: 'alert.invoice_variance',
    label: 'A vendor invoice does not match what was ordered and received',
    channels: ['IN_APP'],
  },
  { key: 'alert.receivable_overdue', label: 'A customer is overdue', channels: ['IN_APP'] },
  {
    key: 'alert.credit_paused',
    label: "A customer's credit was paused",
    channels: ['IN_APP', 'EMAIL'],
  },
  { key: 'alert.cash_variance', label: 'A till is out of balance', channels: ['IN_APP'] },
  { key: 'alert.waste_threshold', label: 'Waste is above the limit', channels: ['IN_APP'] },
  { key: 'alert.message_failed', label: 'A message could not be sent', channels: ['IN_APP'] },
  {
    key: 'alert.field_entry_failed',
    label: 'Something recorded without signal could not be saved',
    channels: ['IN_APP'],
    mandatoryFor: APPROVERS,
  },
  { key: 'alert.sms_balance_low', label: 'The SMS balance is low', channels: ['IN_APP', 'EMAIL'] },
  {
    key: 'alert.integrity_mismatch',
    label: 'The stock check found a mismatch',
    channels: ['IN_APP', 'EMAIL'],
  },
  {
    key: 'alert.system_operation',
    label: 'A whole-system reset or restore is scheduled, cancelled or finished',
    channels: ['IN_APP', 'EMAIL'],
    mandatoryFor: APPROVERS,
  },
  {
    key: 'alert.login_lockout',
    label: 'An account was locked after failed sign-ins',
    channels: ['IN_APP', 'EMAIL'],
    mandatoryFor: 'ALL',
  },
  {
    key: 'alert.new_device',
    label: 'A new device signed in to my account',
    channels: ['EMAIL'],
    mandatoryFor: 'ALL',
  },
  {
    key: 'alert.bank_detail_changed',
    label: 'A bank detail was changed',
    channels: ['IN_APP', 'EMAIL'],
  },
  {
    key: 'payroll.submitted',
    label: 'A payroll run is waiting for my approval',
    channels: ['IN_APP', 'EMAIL'],
    mandatoryFor: [Role.ADMIN],
  },
  {
    key: 'report.weekly_summary',
    label: 'The Saturday weekly summary',
    channels: ['EMAIL'],
    mandatoryFor: [Role.ADMIN],
  },
  { key: 'report.end_of_day', label: 'End-of-day summary for a store', channels: ['EMAIL'] },
  { key: 'task.farm_digest', label: 'Farm tasks due today', channels: ['EMAIL'] },
  {
    key: 'supply.deliveries_due',
    label: 'Supply deliveries due today',
    channels: ['IN_APP', 'EMAIL'],
  },
  {
    key: 'expense.submitted',
    label: 'An expense report is waiting for me to confirm',
    channels: ['IN_APP'],
  },
  { key: 'expense.queried', label: 'An expense report of mine was queried', channels: ['IN_APP'] },
  { key: 'supply.to_do', label: 'Supply work waiting for me', channels: ['IN_APP'] },
  { key: 'supply.waste_alert', label: 'A supply order has a lot of waste', channels: ['IN_APP'] },
  {
    key: 'farm.unused_inputs',
    label: 'Farm inputs to use or send back',
    channels: ['IN_APP'],
  },
  {
    key: 'farm.sales_unpriced',
    label: 'Farm sales waiting for a price',
    channels: ['IN_APP'],
  },
  { key: 'advisory.follow_ups_due', label: 'Customer follow-ups due', channels: ['IN_APP'] },
  // D43 staff KPI scorecards
  {
    key: 'kpi.scorecard',
    label: 'My scorecard is ready, rated, or my appeal is decided',
    channels: ['IN_APP'],
  },
  {
    key: 'kpi.team',
    label: 'My team needs rating, or an appeal needs me',
    channels: ['IN_APP'],
  },
];

export interface StoredPreference {
  email: boolean;
  inApp: boolean;
  digest: boolean;
}

export const DEFAULT_PREFERENCE: StoredPreference = { email: true, inApp: true, digest: false };

export function isMandatory(def: NotificationTypeDef, role: Role): boolean {
  if (!def.mandatoryFor) return false;
  return def.mandatoryFor === 'ALL' || def.mandatoryFor.includes(role);
}

/**
 * What actually applies for this person: their saved choice (or the default), with every channel the type uses forced
 * on when it is mandatory for their role, and every channel the type does not use forced off.
 */
export function effectivePreference(
  def: NotificationTypeDef,
  role: Role,
  stored?: Partial<StoredPreference> | null,
): StoredPreference & { mandatory: boolean } {
  const base = { ...DEFAULT_PREFERENCE, ...stored };
  const mandatory = isMandatory(def, role);
  return {
    email: def.channels.includes('EMAIL') && (mandatory || base.email),
    inApp: def.channels.includes('IN_APP') && (mandatory || base.inApp),
    digest: base.digest,
    mandatory,
  };
}

export const notificationTypeByKey = (key: string): NotificationTypeDef | undefined =>
  NOTIFICATION_TYPES.find((t) => t.key === key);
