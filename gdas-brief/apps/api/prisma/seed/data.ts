// Base seed data (docs/01 §4, docs/12 §2, docs/05 §12). Pure data, no I/O, so it is unit-testable.
// Production-safe: contains no advisory content and nothing flagged isDemo (CLAUDE.md rule 8).

import {
  DEFAULT_KPI_COLOURS,
  DEFAULT_KPI_RULES,
  DEFAULT_PART_WEIGHTS,
  DEFAULT_RATING_BANDS,
} from '@gdas/shared';

export const UNITS = [
  { code: 'CATHEDRAL', name: 'Cathedral store', type: 'STORE' },
  { code: 'ODA', name: 'Oda store', type: 'STORE' },
  { code: 'SUPPLY', name: 'Supply', type: 'SUPPLY' },
  { code: 'AKURE_FARM', name: 'Akure farm', type: 'FARM' },
  { code: 'IBADAN_FARM', name: 'Ibadan farm', type: 'FARM' },
  { code: 'PIGGERY', name: 'Piggery', type: 'PIGGERY' },
  { code: 'HEAD_OFFICE', name: 'Head office', type: 'HEAD_OFFICE' },
] as const;

export const LOCATIONS = [
  { code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE', unit: 'CATHEDRAL' },
  { code: 'LOC-ODA', name: 'Oda store', type: 'STORE', unit: 'ODA' },
  { code: 'LOC-SUP-HOLD', name: 'Supply holding', type: 'SUPPLY_HOLDING', unit: 'SUPPLY' },
  { code: 'LOC-AKR', name: 'Akure farm store', type: 'FARM', unit: 'AKURE_FARM' },
  { code: 'LOC-IBD', name: 'Ibadan farm store', type: 'FARM', unit: 'IBADAN_FARM' },
  // Internal receiving point for POs delivered straight to the piggery. Hidden from pickers.
  { code: 'LOC-PIG-RECV', name: 'Piggery receiving (internal)', type: 'PIGGERY', unit: 'PIGGERY' },
] as const;

/** Location codes that must never appear in user-facing pickers or stock reports. */
export const HIDDEN_LOCATION_CODES: readonly string[] = ['LOC-PIG-RECV'];

export const SETTINGS_EFFECTIVE_FROM = new Date('2026-01-01T00:00:00+01:00');

export const SETTINGS: ReadonlyArray<readonly [string, unknown]> = [
  ['system.timezone', 'Africa/Lagos'],
  ['system.currency', 'NGN'],
  ['system.goLiveDate', null],
  ['inventory.allowNegativeStock', false],
  ['inventory.costingMethod', 'WAC'],
  ['inventory.reorderLookbackDays', 56],
  ['inventory.defaultCoverDays', 14],
  ['inventory.defaultLeadTimeDays', 7],
  ['inventory.expiryWarnDays1', 90],
  ['inventory.expiryWarnDays2', 30],
  // TODO(GDAS): Q29 when does low stock become "out soon"? Default: at or below half of the reorder level.
  ['inventory.outSoonFraction', 0.5],
  // TODO(GDAS): Q30 monthly margin target shown on the dashboard bullet chart. Default: 20%.
  ['dashboard.marginTargetPct', 20],
  ['inventory.transferRequiresApproval', true],
  ['inventory.blindCounts', true],
  ['sales.attendantDiscountLimitPct', '0.0500'],
  ['sales.refundApprovalThreshold', '20000.00'],
  // TODO(GDAS): confirm the returns policy wording (and any time limit) printed at the foot of receipts.
  ['sales.returnsPolicyText', 'Please keep this receipt. Goods can be returned with this receipt.'],
  ['sales.cashVarianceTolerance', '500.00'],
  ['sales.creditTermsDays', 30],
  ['sales.creditPauseDaysOverdue', 30],
  ['sales.creditAutoPauseEnabled', true],
  ['sales.reminderDaysBeforeDue', 3],
  ['sales.reminderRepeatDays', 7],
  ['purchasing.poApprovalThreshold', '200000.00'],
  ['purchasing.unsentReminderHours', 24],
  ['purchasing.vendorDueWarnDays', 3],
  ['purchasing.priceVariancePct', '0.0200'],
  ['advisory.defaultKnapsackLitres', 15],
  ['advisory.defaultSprayVolumeLPerHa', 300],
  ['advisory.rotationWindowDays', 21],
  // TODO(GDAS): how far back should earlier prescriptions count towards the maximum applications per season?
  ['advisory.applicationsWindowDays', 120],
  ['advisory.defaultFollowUpDays', 7],
  ['advisory.protocolReviewMonths', 12],
  ['advisory.repeatProblemWindowDays', 30],
  // TODO(GDAS): confirm the wording of the two safety statements printed on screens and prescriptions (advisory.md section 8).
  [
    'advisory.safetyStatement',
    'Always read and follow the product label. Wear the protective equipment listed.',
  ],
  [
    'advisory.animalSafetyStatement',
    'Do not sell or slaughter treated animals, or sell their milk or eggs, before the withdrawal date shown.',
  ],
  ['supply.wasteAlertPct', '0.1000'],
  // TODO(GDAS): days a farm sale may wait for a price before Admin and Ops are reminded (docs/13 #5).
  ['farms.unpricedSaleAlertDays', 2],
  // TODO(GDAS): hours another place keeps stock for a referred customer (docs/13 C3).
  ['sales.referralHoldHours', 24],
  // TODO(GDAS): days without use before a farm is prompted to send an input back (docs/13 C5).
  ['farms.unusedInputDays', 14],
  // A whole-system reset or restore waits this long after the Admin asks, so it can be cancelled (GDAS 4 Dec 2026).
  ['system.resetDelayHours', 24],
  // How many nightly restore points are kept. Hand-made ones and those made before a reset or restore are kept until deleted.
  ['backups.keepNightly', 30],
  ['finance.expenseApprovalThreshold', '100000.00'],
  // TODO(GDAS): Q31 how big a move in someone's net pay should the Admin be asked to look at on a payroll run? Default: 10%.
  ['payroll.reviewPayChangePct', '0.1000'],
  // TODO(GDAS): Q32 how many more overtime hours than the last run count as a spike on a payroll run? Default: 20 hours.
  ['payroll.reviewOvertimeSpikeHours', 20],
  ['payroll.workingDaysPerMonth', 22],
  ['payroll.weekStartsOn', 'MONDAY'],
  ['payroll.weeklyPayDay', 'FRIDAY'],
  ['payroll.monthlyPayDay', 'LAST_WORKING_DAY'],
  ['notifications.quietHoursStart', '07:00'],
  ['notifications.quietHoursEnd', '20:00'],
  ['notifications.smsPerHour', 300],
  ['notifications.smsLowBalance', 1000],
  ['notifications.smsSenderId', 'GDAS'],
  ['notifications.emailFrom', 'GDAS <notifications@example.com>'],
  ['reports.weeklySummaryCron', '0 18 * * 6'],
  ['reports.weeklySummaryRecipients', 'ALL_ADMINS'],
  ['reports.monthEndPackTime', '20:00'],
  ['reports.endOfDayRecipients', 'ALL_ADMINS'],
  ['security.idleTimeoutMinutesAdminOps', 15],
  ['security.idleTimeoutMinutesOthers', 60],
  ['security.posLockMinutes', 5],
  ['security.absoluteSessionHours', 12],
  // TODO(GDAS): Q12 company details for documents (RC number, addresses, phones, email, logo, bank details).
  ['company.legalName', 'Green Development and Agro-Allied Services Limited'],
  ['company.rcNumber', null],
  ['company.addresses', []],
  ['company.phones', []],
  ['company.email', null],
  ['company.logoFileId', null],
  ['company.customerBankDetails', null],
  // D43 staff KPI scorecards (the KPI proposal). The Admin changes these from a chosen month on; past scorecards keep
  // the rules they were scored under.
  ['kpi.partWeights', DEFAULT_PART_WEIGHTS],
  ['kpi.rules', DEFAULT_KPI_RULES],
  ['kpi.ratingBands', DEFAULT_RATING_BANDS],
  ['kpi.colours', DEFAULT_KPI_COLOURS],
  ['kpi.cashAllowedDifference', '2000.00'],
  // TODO(GDAS): working hours for approval speed and working days for invoicing. Default: Monday to Saturday, 08:00 to 17:00.
  ['kpi.workingHours', { days: [1, 2, 3, 4, 5, 6], start: '08:00', end: '17:00' }],
  // GDAS chose January for the trial; the proposal says 2 to 3 months with no consequences. Default: 3.
  ['kpi.trial', { from: '2027-01', months: 3 }],
  // Scorecards are worked out automatically from this month on (the Admin can still work out any month by hand).
  ['kpi.firstMonth', '2027-01'],
  ['kpi.appealDays', 14],
];

// docs/05 §12. Yearly reset, padding 6. Rendered as PREFIX-YYYY-NNNNNN.
const yearly = (key: string, prefix: string) =>
  ({ key, prefix, padding: 6, resetPolicy: 'YEARLY' }) as const;

/**
 * The tax rule set the payroll starts with (docs/05 section 18, Nigeria Tax Act 2025, effective 1 Jan 2026).
 * TODO(GDAS): these bands and rates must be confirmed by GDAS's accountant before the first live payroll run; the seeded row
 * carries no sign-off (approvedNote is empty) so the screens can show it as unconfirmed. Rates are fractions.
 */
export const TAX_RULE_SEED = {
  name: 'Nigeria Tax Act 2025 (seed values, not yet confirmed)',
  // A date-only column: UTC midnight keeps it on 1 January.
  effectiveFrom: new Date('2026-01-01T00:00:00Z'),
  bands: [
    { upTo: '800000', rate: '0' },
    { upTo: '3000000', rate: '0.15' },
    { upTo: '10000000', rate: '0.18' },
    { upTo: '25000000', rate: '0.21' },
    { upTo: '50000000', rate: '0.23' },
    { upTo: null, rate: '0.25' },
  ],
  rentReliefPct: '0.2',
  rentReliefCap: '500000',
  pensionEmployeePct: '0.08',
  pensionEmployerPct: '0.1',
  nhfPct: '0.025',
  nsitfEmployerPct: '0.01',
  minimumWageAnnual: '840000',
} as const;

export const SEQUENCES = [
  yearly('receipt.LOC-CAT', 'CAT-R'),
  yearly('receipt.LOC-ODA', 'ODA-R'),
  yearly('invoice', 'INV'),
  yearly('customerPayment', 'RCP'),
  yearly('saleReturn', 'RTN'),
  yearly('purchaseOrder', 'PO'),
  yearly('grn', 'GRN'),
  yearly('vendorReturn', 'VRN'),
  yearly('vendorPayment', 'VPY'),
  yearly('transfer', 'TRF'),
  yearly('requisition', 'REQ'),
  yearly('piggeryIssue', 'PIG'),
  yearly('stockCount', 'CNT'),
  yearly('adjustment', 'ADJ'),
  yearly('consultation', 'CON'),
  yearly('prescription', 'RX'),
  yearly('supplyOrder', 'SUP'),
  yearly('trip', 'TRP'),
  yearly('sourcePayment', 'SPY'),
  yearly('cropCycle', 'CC'),
  yearly('nursery', 'NUR'),
  yearly('treatment', 'TRT'),
  yearly('harvest', 'HRV'),
  yearly('farmSale', 'FS'),
  yearly('expense', 'EXP'),
  yearly('pigSale', 'PGS'),
  yearly('advance', 'ADV'),
] as const;

export const CATEGORIES = [
  ['Agrochemicals', 'AGROCHEMICAL'],
  ['Fertilizers', 'FERTILIZER'],
  ['Seeds', 'SEED'],
  ['Veterinary drugs', 'VET_DRUG'],
  ['Vaccines', 'VACCINE'],
  ['Feed', 'FEED'],
  ['Equipment', 'EQUIPMENT'],
  ['Kits', 'KIT'],
  ['Growth boosters', 'GROWTH_BOOSTER'],
  ['Produce', 'PRODUCE'],
  ['Services', 'SERVICE'],
  ['Other', 'OTHER'],
] as const;

export const TEMPLATES = [
  {
    key: 'report.weekly_summary',
    channel: 'EMAIL',
    subject: 'GDAS weekly summary',
    body: 'Hello {{name}},\n\nThe weekly summary is attached.\n{{subtitle}}\n\n{{summary}}\n\nThis message is confidential.',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL', 'COST', 'PROFIT', 'SELLING_PRICE_STORE', 'PAYROLL'],
  },
  {
    key: 'report.month_end_pack',
    channel: 'EMAIL',
    subject: 'GDAS month-end pack',
    body: 'Hello {{name}},\n\nThe month-end pack is attached as a PDF and an Excel workbook.\n{{subtitle}}\n\n{{summary}}\n\nThis message is confidential.',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL', 'COST', 'PROFIT', 'SELLING_PRICE_STORE', 'PAYROLL'],
  },
  {
    key: 'report.end_of_day',
    channel: 'EMAIL',
    subject: '{{store}}: end of day {{date}}',
    body: 'Hello {{name}},\n\n{{store}} closed its day on {{date}}.\n\n{{summary}}',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL', 'SELLING_PRICE_STORE'],
  },
  {
    key: 'payroll.payslip',
    channel: 'EMAIL',
    subject: 'Your payslip for {{period}}',
    body: 'Hello {{name}},\n\nYour payslip for {{period}} is attached.\n\nThe file is protected. Open it with the payslip password you were given in person. If you do not have it, ask the Operations Manager or Admin.\n\nThis message is confidential.',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'auth.password_reset',
    channel: 'EMAIL',
    subject: 'Reset your GDAS password',
    body: 'Hello {{name}},\n\nUse this link to set a new password. It expires in {{expiresInMinutes}} minutes:\n{{link}}\n\nIf you did not ask for this, ignore this email.',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'auth.new_device',
    channel: 'EMAIL',
    subject: 'New sign-in to your GDAS account',
    body: 'Hello {{name}},\n\nWe saw a sign-in from a new device on {{when}} (IP {{ip}}).\nIf this was not you, tell an Admin straight away.',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'auth.invite',
    channel: 'EMAIL',
    subject: 'Your GDAS account',
    body: 'Hello {{name}},\n\nAn account has been created for you. Sign in here and set your password:\n{{link}}',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'approval.requested',
    channel: 'IN_APP',
    subject: 'Approval needed',
    body: '{{requesterName}} asked for approval: {{summary}}',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'approval.decided',
    channel: 'IN_APP',
    subject: 'Approval {{decision}}',
    body: 'Your request "{{summary}}" was {{decision}}.',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  // Customer messages (Phase 2). Nothing customer-facing carries more than invoice numbers, amounts due and due dates.
  {
    key: 'sale.receipt',
    channel: 'EMAIL',
    subject: 'Your receipt {{receiptNumber}} from GDAS',
    body: 'Hello {{firstName}},\n\nThank you for shopping at GDAS {{storeName}}. Your receipt {{receiptNumber}} for {{total}} is attached.\n\n{{companyName}}',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'sale.thank_you',
    channel: 'SMS',
    subject: null,
    body: 'Thank you for shopping at GDAS {{storeName}}, {{firstName}}. We appreciate your patronage.',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'customer.payment_receipt',
    channel: 'EMAIL',
    subject: 'Payment receipt {{receiptNumber}} from GDAS',
    body: 'Hello {{firstName}},\n\nWe received your payment of {{amount}} on {{date}}. Your receipt {{receiptNumber}} is attached.\n\nWhat you still owe: {{balance}}.\n\n{{companyName}}',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'prescription.send',
    channel: 'EMAIL',
    subject: 'Your prescription {{prescriptionNumber}} from GDAS',
    body: 'Hello {{firstName}},\n\nYour prescription {{prescriptionNumber}} for {{problem}} is attached. Please follow the product label and the instructions on it.\n\n{{companyName}}',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'invoice.send',
    channel: 'EMAIL',
    subject: 'Invoice {{invoiceNumber}} from GDAS',
    body: 'Hello {{firstName}},\n\nInvoice {{invoiceNumber}} for {{amount}} is attached. It is due on {{dueDate}}.\n\n{{companyName}}',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'po.send',
    channel: 'EMAIL',
    subject: 'Purchase order {{poNumber}} from GDAS',
    body: 'Hello {{vendorName}},\n\nPlease find purchase order {{poNumber}} attached. We would like delivery to {{deliverTo}} by {{expectedDate}}.\n\nPlease reply to confirm that you have received it and tell us the date you can deliver.\n\nThank you,\n{{senderName}}\n{{companyName}}',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'po.revised',
    channel: 'EMAIL',
    subject: 'Revised purchase order {{poNumber}} from GDAS',
    body: 'Hello {{vendorName}},\n\nPurchase order {{poNumber}} has been changed. The attached copy replaces the earlier one. We would like delivery to {{deliverTo}} by {{expectedDate}}.\n\nPlease reply to confirm the changes and the date you can deliver.\n\nThank you,\n{{senderName}}\n{{companyName}}',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'po.cancelled',
    channel: 'EMAIL',
    subject: 'Purchase order {{poNumber}} is cancelled',
    body: 'Hello {{vendorName}},\n\nPurchase order {{poNumber}} is cancelled. Please do not deliver it. We are sorry for the trouble.\n\nThank you,\n{{senderName}}\n{{companyName}}',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'po.send_notice',
    channel: 'SMS',
    subject: null,
    body: 'GDAS: Purchase order {{poNumber}} has been sent to {{vendorEmail}}. Please confirm delivery date. Thank you.',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'po.revised_notice',
    channel: 'SMS',
    subject: null,
    body: 'GDAS: Purchase order {{poNumber}} has been changed. A revised copy was sent to {{vendorEmail}}. Please confirm the new delivery date. Thank you.',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'po.cancelled',
    channel: 'SMS',
    subject: null,
    body: 'GDAS: Purchase order {{poNumber}} is cancelled. Please do not deliver it. Thank you.',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'customer.statement',
    channel: 'EMAIL',
    subject: 'Your GDAS statement',
    body: 'Hello {{firstName}},\n\nYour statement is attached. What you owe now: {{balance}}.\n\n{{companyName}}',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'customer.reminder_due',
    channel: 'EMAIL',
    subject: 'Payment due soon: invoice {{invoiceNumber}}',
    body: 'Hello {{firstName}},\n\nInvoice {{invoiceNumber}} for {{amount}} is due on {{dueDate}}.\n\n{{companyName}}',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'customer.reminder_due',
    channel: 'SMS',
    subject: null,
    body: 'GDAS: invoice {{invoiceNumber}} for {{amount}} is due on {{dueDate}}.',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'customer.reminder_overdue',
    channel: 'EMAIL',
    subject: 'Payment overdue: invoice {{invoiceNumber}}',
    body: 'Hello {{firstName}},\n\nInvoice {{invoiceNumber}} for {{amount}} was due on {{dueDate}} and is still unpaid.\n\n{{companyName}}',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'customer.reminder_overdue',
    channel: 'SMS',
    subject: null,
    body: 'GDAS: invoice {{invoiceNumber}} for {{amount}} was due on {{dueDate}} and is unpaid.',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'alert.credit_paused',
    channel: 'EMAIL',
    subject: 'Credit paused: {{customerName}}',
    body: "{{customerName}}'s credit was paused because invoice {{invoiceNumber}} ({{amount}}, due {{dueDate}}) is more than {{days}} days overdue.\n\nYou can reinstate it from the customer's page once they have paid.",
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'alert.message_failed',
    channel: 'IN_APP',
    subject: 'A message could not be sent',
    body: 'The {{channel}} to {{to}} failed: {{reason}}',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'alert.low_stock',
    channel: 'EMAIL',
    subject: 'Low stock: {{product}} at {{location}}',
    body: '{{product}} at {{location}} is down to {{qty}} {{unit}} (minimum {{min}}).\n\nOpen the product in GDAS to see its stock card, or draft a purchase order from the reorder list.',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'alert.expiry',
    channel: 'EMAIL',
    subject: 'Stock expiring within {{window}} at {{location}}',
    body: '{{count}} batch(es) at {{location}} will expire within {{window}}:\n\n{{items}}\n\nSell these first, move them to another store, or return them to the vendor.',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'alert.expired',
    channel: 'EMAIL',
    subject: 'Expired stock at {{location}}',
    body: '{{count}} batch(es) at {{location}} have expired and cannot be sold:\n\n{{items}}\n\nWrite them off or return them to the vendor.',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'alert.po_late',
    channel: 'EMAIL',
    subject: 'Late order {{number}} from {{vendor}}',
    body: 'Purchase order {{number}} from {{vendor}} was due {{due}} ({{days}} day(s) ago) and has not been fully received.\n\nContact the vendor, or close the order short if the rest is not coming.',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'alert.po_unsent',
    channel: 'EMAIL',
    subject: 'Order {{number}} has not been sent',
    body: 'Purchase order {{number}} for {{vendor}} was approved {{hours}} hours ago and has not been sent to the vendor.\n\nOpen it and press Send, or cancel it if it is no longer needed.',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'alert.vendor_payment_due',
    channel: 'EMAIL',
    subject: '{{count}} vendor invoice(s) to pay ({{overdue}} overdue)',
    body: 'These vendor invoices are due or overdue, {{total}} in all:\n\n{{items}}\n\nOpen Payables in GDAS to pay them.',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'alert.sms_balance_low',
    channel: 'EMAIL',
    subject: 'The SMS balance is low',
    body: 'The SMS balance is {{balance}} {{currency}}, below the warning level of {{threshold}}.\n\nTop up the account so customer and vendor messages keep going out.',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'alert.system_operation',
    channel: 'EMAIL',
    subject: '{{title}}',
    body: '{{details}}\n\nOpen Settings, then Backups and reset in GDAS to see it or to cancel it.',
    allowedFieldClasses: ['PUBLIC'],
  },
  {
    key: 'task.farm_digest',
    channel: 'EMAIL',
    subject: '{{farm}}: {{count}} thing(s) to do today',
    body: 'Good morning {{name}},\n\nThese are due at {{farm}} on {{date}}, {{late}} of them already late:\n\n{{items}}\n\nOpen the farm calendar in GDAS to mark them done.',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'supply.deliveries_due',
    channel: 'EMAIL',
    subject: 'Supply orders to deal with, {{date}}',
    body: 'Good morning {{name}},\n\nFor {{date}}:\n\n{{items}}\n\nOpen the supply orders in GDAS to see them.',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
  {
    key: 'supply.invoice_send',
    channel: 'EMAIL',
    subject: 'Invoice {{invoiceNumber}} from {{companyName}}',
    body: 'Hello {{firstName}},\n\nInvoice {{invoiceNumber}} for {{amount}}, for supply order {{orderNumber}}, is attached. It is due on {{dueDate}}.\n\n{{companyName}}',
    allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
  },
] as const;

const ALL_UNIT_TYPES = ['STORE', 'SUPPLY', 'FARM', 'PIGGERY', 'HEAD_OFFICE'] as const;

/**
 * Expense categories (docs/04 section 11) and the kinds of unit each applies to. The two "(auto)" ones are made by the system.
 * TODO(GDAS): confirm which categories each kind of unit should be offered.
 */
export const EXPENSE_CATEGORIES: ReadonlyArray<{ name: string; unitTypes: readonly string[] }> = [
  { name: 'Transportation', unitTypes: ALL_UNIT_TYPES },
  { name: 'Chemicals', unitTypes: ['FARM'] },
  { name: 'Custom hire', unitTypes: ['FARM'] },
  { name: 'Fertilizer and lime', unitTypes: ['FARM'] },
  { name: 'Gasoline fuel and oil', unitTypes: ALL_UNIT_TYPES },
  { name: 'Farm workers', unitTypes: ['FARM'] },
  { name: 'Professional fees', unitTypes: ALL_UNIT_TYPES },
  { name: 'Land rent', unitTypes: ['FARM'] },
  { name: 'Seeds and seedlings', unitTypes: ['FARM'] },
  { name: 'Utilities', unitTypes: ALL_UNIT_TYPES },
  { name: 'Machinery', unitTypes: ALL_UNIT_TYPES },
  { name: 'Maintenance', unitTypes: ALL_UNIT_TYPES },
  { name: 'Construction', unitTypes: ALL_UNIT_TYPES },
  { name: 'Feed', unitTypes: ['PIGGERY'] },
  { name: 'Drugs and vaccines', unitTypes: ['PIGGERY'] },
  { name: 'Labour (casual)', unitTypes: ALL_UNIT_TYPES },
  { name: 'Rent', unitTypes: ALL_UNIT_TYPES },
  { name: 'Salaries (auto)', unitTypes: ALL_UNIT_TYPES },
  { name: 'Stock consumed (auto)', unitTypes: ALL_UNIT_TYPES },
  { name: 'Miscellaneous', unitTypes: ALL_UNIT_TYPES },
  { name: 'Others', unitTypes: ALL_UNIT_TYPES },
];

/** One farm per farm unit, with its own stock location. They are also supply sources (docs/modules/supply.md section 1). */
export const FARMS = [
  { unit: 'AKURE_FARM', location: 'LOC-AKR', name: 'Akure farm' },
  { unit: 'IBADAN_FARM', location: 'LOC-IBD', name: 'Ibadan farm' },
] as const;
