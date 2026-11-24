import { useState } from 'react';
import { Delete } from 'lucide-react';
import { dec, round2 } from '@gdas/shared';
import { Button } from '@/components/ui/button';
import { naira } from '@/lib/format';

const KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '.', '0'] as const;
const VALID = /^\d{1,6}(\.\d{0,3})?$/;

/**
 * Weigh-in keypad for produce sold by weight: type the weight, see the price per unit and the line total, then add.
 * Three decimals at most, like the stock ledger. The total is worked out with exact decimals, never floating point.
 */
export function WeightDialog({
  name,
  unit,
  unitPrice,
  onAdd,
  onCancel,
}: {
  name: string;
  unit: string;
  unitPrice: string;
  onAdd: (qty: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const press = (k: string) =>
    setText((t) => {
      const next = k === '.' && t === '' ? '0.' : t + k;
      return VALID.test(next) ? next : t;
    });
  const qty = text !== '' && !text.endsWith('.') ? text : text.replace(/\.$/, '');
  const valid = qty !== '' && dec(qty).gt(0);
  const total = valid ? round2(dec(qty).times(unitPrice)).toFixed(2) : null;
  const u = unit.toLowerCase();

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        {name} · {naira(unitPrice)} per {u}
      </p>
      <p
        className="rounded-md border bg-background px-4 py-3 text-right text-3xl font-semibold tabular-nums"
        aria-label="Weight"
        aria-live="polite"
      >
        {text || '0'} {u}
      </p>
      <p className="text-right text-lg" aria-label="Line total">
        {total ? naira(total) : '—'}
      </p>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Keypad">
        {KEYS.map((k) => (
          <Button
            key={k}
            variant="outline"
            size="lg"
            className="h-14 text-xl"
            onClick={() => press(k)}
          >
            {k}
          </Button>
        ))}
        <Button
          variant="outline"
          size="lg"
          className="h-14"
          aria-label="Delete the last digit"
          onClick={() => setText((t) => t.slice(0, -1))}
        >
          <Delete aria-hidden />
        </Button>
      </div>
      <div className="flex justify-between gap-2">
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="lg"
          disabled={!valid}
          onClick={() =>
            onAdd(
              dec(qty)
                .toFixed(3)
                .replace(/\.?0+$/, ''),
            )
          }
        >
          Add to cart
        </Button>
      </div>
    </div>
  );
}
