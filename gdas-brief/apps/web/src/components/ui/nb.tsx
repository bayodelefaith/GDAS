import { Lock } from 'lucide-react';
import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Neubrutalism harvest building blocks (design-system/gdas-operations-platform/MASTER.md): 3px black borders, hard offset
 * shadows, square corners. Status is always symbol + word + colour, never colour alone.
 */

type CardTone = 'default' | 'hero' | 'cta';

const TONE: Record<CardTone, string> = {
  default: '',
  hero: 'nb-card-hero',
  cta: 'nb-card-cta',
};

/** A bento tile. `hero` is the green tile with the main figure; `cta` is the yellow "needs you" tile. */
export const NbCard = React.forwardRef<
  HTMLElement,
  React.HTMLAttributes<HTMLElement> & { tone?: CardTone }
>(({ tone = 'default', className, ...props }, ref) => (
  <section
    ref={ref}
    className={cn('nb-card nb-card-bento flex flex-col gap-3 p-5', TONE[tone], className)}
    {...props}
  />
));
NbCard.displayName = 'NbCard';

/** Card heading: 13px Lexend Mega, uppercase. Headings only, never figures. */
export function NbTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={cn('nb-heading text-[13px] leading-snug', className)} {...props} />;
}

type BadgeTone = 'ok' | 'low' | 'out' | 'info' | 'neutral' | 'demo';

const BADGE: Record<BadgeTone, { cls: string; mark: string | null }> = {
  ok: { cls: 'bg-card text-card-foreground', mark: '✓' },
  low: { cls: 'bg-cta text-cta-foreground', mark: '▲' },
  out: { cls: 'bg-danger text-white', mark: '●' },
  info: { cls: 'bg-card text-card-foreground', mark: 'i' },
  neutral: { cls: 'bg-panel text-subtle', mark: null },
  demo: { cls: 'bg-black text-cta', mark: null },
};

/** Status chip: symbol, word, colour. The symbol is decoration for the eye; the word carries the meaning. */
export function NbBadge({ tone, children }: { tone: BadgeTone; children: React.ReactNode }) {
  const b = BADGE[tone];
  return (
    <span className={cn('nb-chip inline-flex items-center uppercase', b.cls)}>
      {b.mark && <span aria-hidden="true">{b.mark}&nbsp;</span>}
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
    <section
      style={style}
      className={cn(
        'nb-card nb-card-locked flex items-center gap-3 p-5 text-[15px] font-bold',
        className,
      )}
    >
      <Lock className="size-7 shrink-0" strokeWidth={2.5} aria-hidden />
      <p>{children}</p>
    </section>
  );
}
