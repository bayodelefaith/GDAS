import { Check } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { clock } from '@/lib/format';

/**
 * The one button for anything that sends money or documents out: purchase orders, supply invoices, payslips, reminders
 * (CLAUDE.md rule 6, docs/design/screen-behaviour.md). It is a person's button, never an automatic one.
 *
 *   not ready  ->  disabled, dashed, and the label says why:   "Send · approve first"
 *   pressed    ->  "Sending…"
 *   done       ->  "✓ Sent 14:05" (Africa/Lagos)
 *
 * The server still decides whether a send is allowed; this only stops a premature press and explains the wait.
 */
export function SendButton({
  label = 'Send',
  ready,
  notReady = 'approve first',
  pending,
  sentAt,
  onClick,
  variant = 'default',
  ...rest
}: {
  label?: string;
  /** Approved, and everything else that must be true before sending. */
  ready: boolean;
  /** Why it is not ready yet, in a few words. Shown in the label. */
  notReady?: string;
  pending?: boolean;
  /** When it was sent, if it has been. */
  sentAt?: string | Date | null;
  onClick?: () => void;
} & Omit<ButtonProps, 'onClick' | 'children' | 'disabled'>) {
  if (sentAt) {
    return (
      <Button variant="outline" disabled {...rest}>
        <Check aria-hidden /> Sent {clock(sentAt)}
      </Button>
    );
  }
  if (pending) {
    return (
      <Button variant={variant} disabled aria-busy="true" {...rest}>
        Sending…
      </Button>
    );
  }
  if (!ready) {
    return (
      <Button variant={variant} disabled {...rest}>
        {label} · {notReady}
      </Button>
    );
  }
  return (
    <Button variant={variant} onClick={onClick} {...rest}>
      {label}
    </Button>
  );
}
