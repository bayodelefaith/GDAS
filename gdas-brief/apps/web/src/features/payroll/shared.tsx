import { NavLink, Outlet } from 'react-router';

const TABS: { to: string; label: string; end?: boolean }[] = [
  { to: '/payroll', label: 'Payroll runs', end: true },
  { to: '/payroll/employees', label: 'Employees' },
  { to: '/payroll/attendance', label: 'Attendance' },
  { to: '/payroll/advances', label: 'Advances' },
  { to: '/payroll/remittances', label: 'Tax and pension' },
  { to: '/payroll/tax-rules', label: 'Tax rules' },
];

/** Section layout: a tab strip above whichever payroll page is open. Payroll is for the Admin and Operations Manager only. */
export function PayrollLayout() {
  return (
    <div>
      <nav aria-label="Payroll sections" className="tabs mb-[18px]">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}

export const RUN_TONE: Record<string, 'neutral' | 'good' | 'warn' | 'bad' | 'info'> = {
  DRAFT: 'neutral',
  IN_REVIEW: 'warn',
  APPROVED: 'info',
  PARTIALLY_PAID: 'warn',
  PAID: 'good',
  LOCKED: 'good',
  CANCELLED: 'bad',
};

export interface EmployeeRow {
  id: string;
  staffCode: string;
  fullName: string;
  designation: string;
  unitId: string;
  unitName: string;
  status: 'ACTIVE' | 'ON_LEAVE' | 'EXITED';
  payFrequency: 'MONTHLY' | 'WEEKLY';
  rateBasis: 'FIXED' | 'DAILY' | 'HOURLY';
  email: string | null;
  phone: string | null;
  bankName: string | null;
  accountNumber: string | null;
  bankAccountName: string | null;
  bankDetailsChangedAt: string | null;
  pensionApplies: boolean;
  nhfOptIn: boolean;
  nhisAmount: string | null;
  annualRentPaid: string | null;
  hasPayslipPassword: boolean;
  startDate: string;
  endDate: string | null;
  version: number;
}
