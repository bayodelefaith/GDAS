import { Banknote, Leaf, ShoppingCart, Sprout, Truck, type LucideIcon } from 'lucide-react';
import type * as React from 'react';
import { Outlet } from 'react-router';
import { PlotDrawing } from '@/features/farms/CycleSpotlight';
import { cn } from '@/lib/utils';

/** What the system covers, in the four tiles under the drawing. Words only: nothing is known before sign-in. */
const AREAS: { icon: LucideIcon; label: string; text: string }[] = [
  { icon: ShoppingCart, label: 'Stores', text: 'Till, stock and advice at Cathedral and Oda' },
  { icon: Sprout, label: 'Farms', text: 'Cycles, tasks and harvests' },
  { icon: Truck, label: 'Supply', text: 'Produce, orders and vendors' },
  { icon: Banknote, label: 'Finance', text: 'Expenses, month-end and payroll' },
];

/**
 * Sign-in pages (templates/login.html): the form on the left, a green panel on the right from 1024 px. The panel is
 * decoration only (an original drawing of a growing plot and what each area covers) and carries no figures.
 */
export function AuthLayout() {
  return (
    <div className="grid min-h-dvh bg-surface lg:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)]">
      <section className="flex flex-col justify-center px-6 py-12 sm:px-[clamp(24px,7vw,110px)]">
        <div className="w-full max-w-[420px]">
          <div className="flex items-center gap-2.5 text-base font-semibold">
            <img src="/gdas-logo.png" alt="" width={44} height={44} className="size-11" />
            GDAS Operations
          </div>
          <div className="mt-10">
            <Outlet />
          </div>
          <p className="mt-8 text-[11px] text-ink-3">
            Internal system for Green Development and Agro-Allied Services Limited. Every sign-in is
            recorded in the audit log. New accounts are created by an Admin.
          </p>
        </div>
      </section>

      <section className="auth-art hidden items-center py-12 pl-12 lg:flex" aria-hidden="true">
        <div className="auth-card">
          <div className="flex items-center gap-2">
            <span className="auth-badge">
              <Leaf className="size-3.5" />
            </span>
            <span className="text-sm font-medium">Farms, stores and supply in one place</span>
          </div>
          <div className="plot-scene mx-auto max-w-[440px]">
            <PlotDrawing status="HARVESTING" />
          </div>
          <ul className="grid max-w-[680px] grid-cols-4 gap-2.5">
            {AREAS.map(({ icon: Icon, label, text }, i) => (
              <li key={label} className={cn('auth-tile', i === 0 && 'lead')}>
                <Icon className="size-4" />
                <p className="mt-2.5 text-[13px] font-medium">{label}</p>
                <p className="auth-tile-sub mt-0.5 text-[11.5px]">{text}</p>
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
