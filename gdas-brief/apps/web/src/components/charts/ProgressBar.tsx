import { cn } from '@/lib/utils';

/** A 14px bar with a 3px border and a green fill, with its value written beside it (MASTER.md: never colour alone). */
export function ProgressBar({
  value,
  label,
  className,
}: {
  /** Whole percentage, 0 to 100. */
  value: number;
  label: string;
  className?: string;
}) {
  return (
    <div className={cn('grid gap-1', className)}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        className="h-3.5 border-[3px] border-ink bg-background"
      >
        <div className="h-full bg-primary" style={{ width: `${value}%` }} />
      </div>
      <p className="text-[13px] font-semibold">
        {value}% · {label}
      </p>
    </div>
  );
}
