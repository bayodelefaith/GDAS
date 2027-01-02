/**
 * Every scheduled job (docs/modules/notifications-jobs §4), in one place: the worker registers these schedules, and the
 * Jobs screen lists them. Times are Africa/Lagos.
 */
export interface JobDefinition {
  /** The BullMQ job name and schedule id. */
  name: string;
  label: string;
  /** Plain-English "what it does" for the Jobs screen. */
  description: string;
  /** Cron pattern, evaluated in Africa/Lagos. */
  pattern: string;
  /** Shown beside the schedule, for people who do not read cron. */
  when: string;
  /** Admin can press "Run now". Safe because each of these can run twice without doing anything twice. */
  runNow: boolean;
  /** Every run is written to the run history. The per-minute jobs only record failures, or they would fill it. */
  recordSuccess: boolean;
}

export const JOB_DEFINITIONS: readonly JobDefinition[] = [
  {
    name: 'system-backup-nightly',
    label: 'Nightly restore point',
    description:
      'Makes a restore point of all the data, then keeps only the newest nightly ones (backups.keepNightly). Restore points made by hand or before a reset are kept until an Admin deletes them.',
    pattern: '30 1 * * *',
    when: 'Every night at 01:30',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'integrity-check',
    label: 'Stock check',
    description:
      'Confirms the stock on hand adds up to the movement ledger and warns Admins if not.',
    pattern: '0 2 * * *',
    when: 'Every night at 02:00',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'approvals-expire',
    label: 'Expire old approvals',
    description: 'Marks approval requests that nobody decided for 14 days as expired.',
    pattern: '30 2 * * *',
    when: 'Every night at 02:30',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'alerts-low-stock-scan',
    label: 'Low stock scan',
    description:
      'Re-checks every reorder level and raises any low-stock alert that was missed. It never repeats an alert that is already open.',
    pattern: '0 6 * * *',
    when: 'Every morning at 06:00',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'alerts-expiry-scan',
    label: 'Expiry scan',
    description: 'Raises the 90-day, 30-day and expired alerts for batches that still have stock.',
    pattern: '5 6 * * *',
    when: 'Every morning at 06:05',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'receivables-overdue-scan',
    label: 'Overdue customers',
    description:
      'Marks overdue invoices, pauses credit that is too late and drafts the reminders for Admin to approve.',
    pattern: '10 6 * * *',
    when: 'Every morning at 06:10',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'purchasing-late-scan',
    label: 'Late and unsent orders',
    description:
      'Flags purchase orders that are past their delivery date, and approved orders nobody has sent.',
    pattern: '15 6 * * *',
    when: 'Every morning at 06:15',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'purchasing-vendor-due-scan',
    label: 'Vendor payments due',
    description:
      'Marks vendor invoices overdue and tells Admin and Operations Manager what is due soon or late.',
    pattern: '20 6 * * *',
    when: 'Every morning at 06:20',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'advisory-follow-up-scan',
    label: 'Customer follow-ups due',
    description:
      'Tells the advisors at each store how many customer follow-ups are due or late. Once a day per store.',
    pattern: '30 6 * * *',
    when: 'Every morning at 06:30',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'farms-task-digest',
    label: 'Farm tasks due today',
    description:
      'Emails each farm manager the tasks due today or late and the equipment due for service. Once a day per person; it follows their notification choices.',
    pattern: '0 7 * * *',
    when: 'Every morning at 07:00',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'farms-unused-inputs',
    label: 'Farm inputs to use or send back',
    description:
      'Tells each farm manager which requisitioned inputs have not been used for farms.unusedInputDays and which are close to expiry, so they can be used or sent back to the store. Mondays, once per person.',
    pattern: '30 7 * * 1',
    when: 'Mondays at 07:30',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'farms-unpriced-sales',
    label: 'Farm sales waiting for a price',
    description:
      'Tells the Admin and Operations Manager how many farm sales have waited for a price longer than the setting farms.unpricedSaleAlertDays, and the oldest. Once a day per person.',
    pattern: '15 7 * * *',
    when: 'Every morning at 07:15',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'supply-digest',
    label: 'Supply orders to deal with',
    description:
      'Tells the supply officer what is due today and tomorrow and what is not yet sourced, and the Admin and Operations Manager which collections have no price, which trips have no cost and which delivered orders are not invoiced. Once a day per person.',
    pattern: '10 7 * * *',
    when: 'Every morning at 07:10',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'finance-recurring-expenses',
    label: 'Recurring expenses',
    description:
      'Writes the approved expense for each recurring rule (rent, standing fees) that has come due. A date is never written twice, and a closed month waits for the Admin.',
    pattern: '25 6 * * *',
    when: 'Every morning at 06:25',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'payroll-unpaid-scan',
    label: 'Approved payroll not paid',
    description:
      'Tells the Admin about approved payroll runs whose pay date has come and that have no payment recorded. Once a day per run.',
    pattern: '30 8 * * *',
    when: 'Every morning at 08:30',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'payroll-attendance-reminder',
    label: 'Weekly attendance missing',
    description:
      'Tells the Operations Manager and Admin which weekly staff have no confirmed attendance, ahead of Friday pay day. Once a week per person.',
    pattern: '0 12 * * 4',
    when: 'Every Thursday at 12:00',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'reports-weekly-summary',
    label: 'Saturday weekly summary',
    description:
      'Emails the Admin the weekly summary (PDF and key numbers) for every business date that is ready: dates with a till still open wait for next time, and a date is never covered twice.',
    pattern: '0 18 * * 6',
    when: 'Every Saturday at 18:00',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'reports-month-end-pack',
    label: 'Month-end pack',
    description:
      'On the last day of the month, makes the month-end pack (PDF and Excel) and emails it to the Admin. Does nothing on other days, and sends a month only once.',
    pattern: '0 20 * * *',
    when: 'Every evening at 20:00 (acts on the last day of the month)',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'kpi-scorecards',
    label: 'Staff scorecards',
    description:
      "Works out this month's staff scorecards so far from the records, and makes last month's final if it is not yet (D43). Starts from the first scored month (kpi.firstMonth). Ratings and appeals already given are kept.",
    pattern: '15 3 * * *',
    when: 'Every night at 03:15',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'reports-end-of-day',
    label: 'End-of-day store summaries',
    description:
      'Emails the Admin a summary of each store day that has been closed. One email per store day.',
    pattern: '*/10 * * * *',
    when: 'Every 10 minutes',
    runNow: false,
    recordSuccess: false,
  },
  {
    name: 'notifications-sms-balance',
    label: 'SMS balance check',
    description: 'Warns Admins by email and bell when the SMS balance is below the warning level.',
    pattern: '0 8 * * *',
    when: 'Every morning at 08:00',
    runNow: true,
    recordSuccess: true,
  },
  {
    name: 'alerts-dispatch',
    label: 'Send stock alerts',
    description: 'Tells people about stock alerts that have fired and not yet been announced.',
    pattern: '* * * * *',
    when: 'Every minute',
    runNow: false,
    recordSuccess: false,
  },
  {
    name: 'system-work',
    label: 'Restore points and resets',
    description:
      'Makes the restore points and the download of everything that were asked for, and runs a reset or restore of all data once its waiting time is over.',
    pattern: '* * * * *',
    when: 'Every minute',
    runNow: false,
    recordSuccess: false,
  },
  {
    name: 'messages-sweep',
    label: 'Message safety net',
    description:
      'Queues any email or SMS whose delivery job was lost, so nothing is silently dropped.',
    pattern: '* * * * *',
    when: 'Every minute',
    runNow: false,
    recordSuccess: false,
  },
] as const;

export const jobDefinition = (name: string): JobDefinition | undefined =>
  JOB_DEFINITIONS.find((j) => j.name === name);
