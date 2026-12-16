import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SubtleNumber } from './SubtleNumber';

describe('SubtleNumber', () => {
  it('shows the figure plainly the first time', () => {
    const { container } = render(<SubtleNumber value="₦1,250.00" />);
    expect(container.textContent).toBe('₦1,250.00');
    expect(container.querySelector('.t-subtle-slot')).toBeNull();
  });

  it('animates only the changed characters, rising when the figure goes up', () => {
    const { container, rerender } = render(<SubtleNumber value="₦1,250.00" />);
    rerender(<SubtleNumber value="₦1,280.00" />);
    const root = container.querySelector('.t-subtle-number') as HTMLElement;
    expect(root.style.getPropertyValue('--subtle-dir')).toBe('1');
    const slots = container.querySelectorAll('.t-subtle-slot');
    expect(slots).toHaveLength(1);
    expect(slots[0]!.querySelector('.t-subtle-old')!.textContent).toBe('5');
    // What is read out is the new figure; the old digit is hidden from screen readers.
    expect(slots[0]!.querySelector('.t-subtle-old')).toHaveAttribute('aria-hidden', 'true');
    expect(
      [...root.childNodes]
        .map((n) =>
          n instanceof HTMLElement
            ? (n.querySelector('.t-subtle-new')?.textContent ?? '')
            : n.textContent,
        )
        .join(''),
    ).toBe('₦1,280.00');
  });

  it('falls when the figure goes down', () => {
    const { container, rerender } = render(<SubtleNumber value="12" />);
    rerender(<SubtleNumber value="9" />);
    const root = container.querySelector('.t-subtle-number') as HTMLElement;
    expect(root.style.getPropertyValue('--subtle-dir')).toBe('-1');
  });
});
