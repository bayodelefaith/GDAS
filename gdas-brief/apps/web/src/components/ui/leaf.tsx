import { Lock } from 'lucide-react';
import * as React from 'react';
import { NavLink } from 'react-router';
import { cn } from '@/lib/utils';

/**
 * Leaf building blocks (templates/assets/css/gdas.css): cards, card titles, status chips, lock notes, KPI tiles, banners
 * and section tabs. Status is always symbol + word + colour, never colour alone.
 */

type CardTone = 'default' | 'hero' | 'cta' | 'attn';

const TONE: Record<CardTone, string> = {
  default: '',
  hero: 'leaf-card-hero',
  cta: 'leaf-card-cta',
  attn: 'leaf-card-attn',
};

/**
 * A dashboard tile. `hero` is the green tile with the main figure; `cta` is the yellow "needs you" tile; `attn` is the
 * deep-forest "Needs your attention" list.
 */
export const LeafCard = React.forwardRef<
  HTMLElement,
  React.HTMLAttributes<HTMLElement> & { tone?: CardTone }
>(({ tone = 'default', className, ...props }, ref) => (
  <section
    ref={ref}
    className={cn('leaf-card flex flex-col gap-3 p-[18px]', TONE[tone], className)}
    {...props}
  />
));
LeafCard.displayName = 'LeafCard';

/** Card heading: 15px, medium weight. */
export function LeafTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn('card-title leading-snug', className)} {...props} />;
}

type BadgeTone = 'ok' | 'low' | 'out' | 'info' | 'neutral' | 'demo';

const BADGE: Record<BadgeTone, { cls: string; mark: string | null }> = {
  ok: { cls: 'chip ok', mark: '✓' },
  low: { cls: 'chip warn', mark: '▲' },
  out: { cls: 'chip bad', mark: '●' },
  info: { cls: 'chip info', mark: 'i' },
  neutral: { cls: 'chip', mark: null },
  demo: { cls: 'chip yellow', mark: null },
};

/** Status chip: symbol, word, colour. The symbol is decoration for the eye; the word carries the meaning. */
export function LeafBadge({ tone, children }: { tone: BadgeTone; children: React.ReactNode }) {
  const b = BADGE[tone];
  return (
    <span className={b.cls}>
      {b.mark && <span aria-hidden="true">{b.mark}</span>}
      {children}
    </span>
  );
}

/**
 * Shown where the server left a money field out for this role. The field is removed by the API; this only explains the gap
 * (docs/03 section 4), it never holds a hidden value.
 */
export function LockedField({
  className,
  style,
  children,
}: {
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  return (
    <section style={style} className={cn('lock-panel', className)}>
      <span className="lp-ico">
        <Lock className="size-4" aria-hidden />
      </span>
      <p className="self-center font-medium">{children}</p>
    </section>
  );
}

/** Inline version of LockedField, for a table cell or a figure in a sentence. */
export function LockNote({ children = 'Hidden for your role' }: { children?: React.ReactNode }) {
  return (
    <span className="lock-note">
      <Lock className="size-3" aria-hidden />
      {children}
    </span>
  );
}

/** A KPI tile: label with an icon, a big light figure, a caption. `brand` is the green tile. */
export function Kpi({
  label,
  icon: Icon,
  value,
  unit,
  caption,
  tone = 'default',
  className,
  children,
}: {
  label: React.ReactNode;
  icon?: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  value: React.ReactNode;
  unit?: React.ReactNode;
  caption?: React.ReactNode;
  tone?: 'default' | 'brand' | 'white';
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn('kpi', tone !== 'default' && tone, className)}>
      <div className="kpi-label">
        {Icon && (
          <span className="kpi-ico">
            <Icon className="size-3.5" aria-hidden />
          </span>
        )}
        {label}
      </div>
      <div className="kpi-value">
        {value}
        {unit && <small>{unit}</small>}
      </div>
      {caption && <div className="kpi-cap">{caption}</div>}
      {children}
    </div>
  );
}

type BannerTone = 'info' | 'warn' | 'bad' | 'ok' | 'yellow';

/** A coloured note across a card or page. */
export function Banner({
  tone = 'info',
  icon: Icon,
  className,
  children,
  role,
}: {
  tone?: BannerTone;
  icon?: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  className?: string;
  children: React.ReactNode;
  role?: string;
}) {
  return (
    <div role={role} className={cn('banner', tone !== 'info' && tone, className)}>
      {Icon && <Icon className="mt-px size-4 shrink-0" aria-hidden />}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Section tabs under a page header (template `.tabs`): links, with the current one underlined in green. */
export function TabLinks({
  items,
  label,
  className,
}: {
  items: { to: string; label: string; end?: boolean; count?: number }[];
  label: string;
  className?: string;
}) {
  return (
    <nav aria-label={label} className={cn('tabs mb-4', className)}>
      {items.map((t) => (
        <NavLink key={t.to} to={t.to} end={t.end}>
          {t.label}
          {t.count !== undefined && <span className="count">{t.count}</span>}
        </NavLink>
      ))}
    </nav>
  );
}
