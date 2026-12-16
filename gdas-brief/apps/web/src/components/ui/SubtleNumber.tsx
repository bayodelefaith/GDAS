import { useState } from 'react';

/** The figure's size for comparing old and new: digits and the decimal point only ("₦12,500.00" → 12500). */
const magnitude = (s: string) => Number(s.replace(/[^0-9.-]/g, '')) || 0;

/**
 * A formatted figure that changes quietly (transitions.dev "number subtle change", styles/motion.css): when the value
 * changes, only the characters that changed cross-fade in place, rising when the figure went up and falling when it went
 * down. The first render, and a change of length, show the new text with every character fading in. The old characters
 * are hidden from screen readers; the text read out is always the new figure.
 */
export function SubtleNumber({ value }: { value: string }) {
  // The previous value is kept in state and updated during render (React's "storing information from previous renders"),
  // so the change is drawn in the same render that brings the new value.
  const [seen, setSeen] = useState({ value, from: null as string | null, run: 0 });
  if (seen.value !== value) setSeen({ value, from: seen.value, run: seen.run + 1 });
  const from = seen.value !== value ? seen.value : seen.from;
  if (from === null) return <span className="t-subtle-number">{value}</span>;
  const sameLength = from.length === value.length;
  const dir = magnitude(value) >= magnitude(from) ? 1 : -1;
  return (
    <span
      key={seen.run}
      className="t-subtle-number is-animating"
      style={{ '--subtle-dir': dir } as React.CSSProperties}
    >
      {[...value].map((ch, i) =>
        sameLength && from[i] === ch ? (
          ch
        ) : (
          <span key={i} className="t-subtle-slot">
            {sameLength && (
              <span className="t-subtle-old" aria-hidden="true">
                {from[i]}
              </span>
            )}
            <span className="t-subtle-new">{ch}</span>
          </span>
        ),
      )}
    </span>
  );
}
