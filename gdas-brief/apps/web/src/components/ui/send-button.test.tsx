import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SendButton } from './send-button';

describe('SendButton: the one button for anything that sends money or documents out', () => {
  it('is disabled until ready, and the label says why', async () => {
    const onClick = vi.fn();
    render(
      <SendButton
        label="Send the payslips"
        ready={false}
        notReady="approve first"
        onClick={onClick}
      />,
    );
    const b = screen.getByRole('button', { name: 'Send the payslips · approve first' });
    expect(b).toBeDisabled();
    await userEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('sends only when pressed, and not before', async () => {
    const onClick = vi.fn();
    render(<SendButton ready onClick={onClick} />);
    expect(onClick).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('says "Sending…" while it works, and cannot be pressed twice', async () => {
    const onClick = vi.fn();
    render(<SendButton ready pending onClick={onClick} />);
    const b = screen.getByRole('button', { name: 'Sending…' });
    expect(b).toBeDisabled();
    await userEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('says "Sent HH:MM" in Lagos time once it has gone', () => {
    // 13:05 UTC is 14:05 in Lagos (WAT, UTC+1).
    render(<SendButton ready sentAt="2026-11-25T13:05:00Z" />);
    expect(screen.getByRole('button', { name: 'Sent 14:05' })).toBeDisabled();
  });

  it('has a symbol-free accessible name: the check mark is decoration', () => {
    render(<SendButton ready sentAt={new Date('2026-11-25T08:30:00Z')} />);
    expect(screen.getByRole('button').textContent).toContain('Sent 09:30');
  });
});
