import {
  Banknote,
  Boxes,
  Leaf,
  ShoppingCart,
  Sprout,
  Stethoscope,
  Truck,
  type LucideIcon,
} from 'lucide-react';
import type * as React from 'react';
import { Outlet } from 'react-router';
import { cn } from '@/lib/utils';

const AREAS: { icon: LucideIcon; label: string; text: string }[] = [
  {
    icon: ShoppingCart,
    label: 'Stores',
    text: 'Point of sale, shifts and customers at Cathedral and Oda',
  },
  { icon: Boxes, label: 'Inventory', text: 'Stock from the movement ledger, transfers and counts' },
  { icon: Sprout, label: 'Farms', text: 'Crop cycles, tasks, treatments and harvests' },
  {
    icon: Truck,
    label: 'Supply and purchasing',
    text: 'Produce supply, purchase orders and vendors',
  },
  { icon: Stethoscope, label: 'Advisory', text: 'Staff-assisted consultations and prescriptions' },
  { icon: Banknote, label: 'Finance and payroll', text: 'Expenses, month-end and staff payroll' },
];

/**
 * Sign-in pages (templates/login.html): the form on the left, a green panel on the right from 1024 px. The panel is decoration
 * only and carries no figures.
 */
export function AuthLayout() {
  return (
    <div className="grid min-h-dvh bg-surface lg:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)]">
      <section className="flex flex-col justify-center px-6 py-12 sm:px-[clamp(24px,7vw,110px)]">
        <div className="w-full max-w-[420px]">
          <div className="flex items-center gap-2.5 text-base font-semibold">
            <span className="grid size-[30px] place-items-center rounded-full bg-brand-bright text-white">
              <Leaf className="size-4" aria-hidden />
            </span>
            GDAS Operations
          </div>
          <div className="mt-10">
            <Outlet />
          </div>
          <p className="mt-8 text-[11px] text-ink-3">
            Internal system for Green Development and Agro-Allied Services Limited. For authorised
            staff only. Every sign-in is recorded in the audit log. New accounts are created by an
            Admin.
          </p>
        </div>
      </section>

      <section className="auth-art hidden items-center py-12 pl-12 lg:flex" aria-hidden="true">
        <div className="relative w-[120%] rounded-l-[22px] bg-white/95 p-6 text-[#141813] shadow-[0_40px_80px_-20px_rgba(0,0,0,.35)]">
          <div className="flex items-center gap-2">
            <span className="grid size-6 place-items-center rounded-full bg-[#4cae1b] text-white">
              <Leaf className="size-3.5" />
            </span>
            <span className="text-sm font-medium">One place for the whole business</span>
          </div>
          <ul className="mt-5 grid max-w-[560px] grid-cols-2 gap-2.5">
            {AREAS.map(({ icon: Icon, label, text }, i) => (
              <li
                key={label}
                className={cn(
                  'rounded-[14px] p-3.5',
                  i === 0 ? 'bg-[#2f850c] text-white' : 'bg-[#f6f7f5]',
                )}
              >
                <span
                  className={cn(
                    'grid size-7 place-items-center rounded-full',
                    i === 0 ? 'bg-white/15' : 'border border-[#e6e8e3] bg-white',
                  )}
                >
                  <Icon className="size-4" />
                </span>
                <p className="mt-3 text-[13px] font-medium">{label}</p>
                <p
                  className={cn(
                    'mt-0.5 text-[11.5px]',
                    i === 0 ? 'text-white/85' : 'text-[#626a5e]',
                  )}
                >
                  {text}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}

/** Heading block of a sign-in step. */
export function AuthHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mb-6', className)} {...props} />;
}
export function AuthTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h1
      className={cn('text-[28px] font-semibold leading-tight tracking-[-0.03em]', className)}
      {...props}
    />
  );
}
export function AuthText({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('mt-1.5 text-[14px] text-ink-3', className)} {...props} />;
}
export function AuthBody({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(className)} {...props} />;
}
