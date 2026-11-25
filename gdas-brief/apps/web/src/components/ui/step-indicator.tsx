import { cn } from '@/lib/utils';

/**
 * A row of numbered steps (MASTER.md "StepIndicator"): done steps are green with a tick, the current step is yellow and
 * `aria-current="step"`, the rest are white. The number and the tick carry the meaning as well as the colour, and a screen reader
 * is told "done" or "current". `current` past the last step means everything is done.
 */
export function StepIndicator({
  steps,
  current,
  label,
}: {
  steps: string[];
  /** Zero-based index of the current step. */
  current: number;
  /** What the steps are the progress of: the list's accessible name. */
  label: string;
}) {
  return (
    <ol
      aria-label={label}
      style={{ '--steps': steps.length } as React.CSSProperties}
      className="nb-card grid grid-cols-1 p-0 sm:grid-cols-[repeat(var(--steps),minmax(0,1fr))]"
    >
      {steps.map((name, i) => {
        const done = i < current;
        const now = i === current;
        return (
          <li
            key={name}
            aria-current={now ? 'step' : undefined}
            className={cn(
              'border-b-[3px] border-ink px-3.5 py-3 text-sm last:border-b-0 sm:border-b-0 sm:border-r-[3px] sm:last:border-r-0',
              done && 'bg-primary font-extrabold text-primary-foreground',
              now && 'bg-cta font-extrabold text-cta-foreground',
              !done && !now && 'font-bold',
            )}
          >
            {done && <span aria-hidden="true">✓ </span>}
            {i + 1} · {name}
            {done && <span className="sr-only"> (done)</span>}
            {now && <span className="sr-only"> (current step)</span>}
          </li>
        );
      })}
    </ol>
  );
}
