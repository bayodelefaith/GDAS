import { cn } from '@/lib/utils';

/**
 * A row of numbered steps (template `.stepper`): done steps have a green tick, the current step is the dark tile and
 * `aria-current="step"`, the rest are plain. The number and the tick carry the meaning as well as the colour, and a screen
 * reader is told "done" or "current". `current` past the last step means everything is done.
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
      className="grid grid-cols-2 gap-1.5 sm:grid-cols-[repeat(var(--steps),minmax(0,1fr))]"
    >
      {steps.map((name, i) => {
        const done = i < current;
        const now = i === current;
        return (
          <li
            key={name}
            aria-current={now ? 'step' : undefined}
            className={cn(
              'flex min-w-0 items-center gap-2 rounded-xl border px-2.5 py-2 text-[12.5px]',
              now
                ? 'border-transparent bg-dark text-on-dark'
                : 'border-[var(--card-line)] bg-surface text-ink-3',
              done && 'text-ink-2',
            )}
          >
            <span
              data-step-mark=""
              className={cn(
                'grid size-6 shrink-0 place-items-center rounded-full text-[11.5px] font-semibold',
                done || now ? 'bg-brand-bright text-white' : 'bg-surface-3 text-ink-2',
              )}
            >
              {done ? '✓' : i + 1}
            </span>{' '}
            <span className="truncate">
              <span className="sr-only">{done ? `${i + 1} · ` : '· '}</span>
              {name}
            </span>
            {done && <span className="sr-only"> (done)</span>}
            {now && <span className="sr-only"> (current step)</span>}
          </li>
        );
      })}
    </ol>
  );
}
