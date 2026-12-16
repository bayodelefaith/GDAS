import { bulletScale } from '@gdas/shared';

/**
 * A number against a target (docs/design/screen-behaviour.md): a green bar for the value, a 4px black tick for the target, and the figures written
 * out as text so nothing depends on seeing the chart. The scale runs from 0 to one and a half times the target.
 */
export function BulletChart({
  value,
  target,
  unit = '%',
  label,
}: {
  value: number;
  target: number;
  unit?: string;
  /** What is being measured, for the text description: "Margin this month". */
  label: string;
}) {
  const s = bulletScale({ value, target });
  const text = `${label}: ${value}${unit}, target ${target}${unit}`;
  return (
    <div>
      <div
        role="img"
        aria-label={text}
        className="relative h-[22px] border border-line bg-background"
      >
        <div className="absolute inset-y-0 left-0 bg-primary" style={{ width: `${s.valuePct}%` }} />
        <div
          className="absolute -inset-y-2 w-1 bg-ink"
          style={{ left: `${s.targetPct}%` }}
          aria-hidden="true"
        />
      </div>
      <div className="relative mt-2 flex justify-between text-xs font-bold" aria-hidden="true">
        <span>0{unit}</span>
        {/* Sits under the tick, so the word and the mark read as one. */}
        <span
          className="absolute top-0 -translate-x-1/2 whitespace-nowrap"
          style={{ left: `calc(${s.targetPct}% + 2px)` }}
        >
          Target {target}
          {unit}
        </span>
        <span>
          {s.max}
          {unit}
        </span>
      </div>
    </div>
  );
}
