import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StepIndicator } from './step-indicator';

const STEPS = ['Drafted', 'Approve', 'Send to vendor', 'Receive goods', 'Match invoice'];

describe('StepIndicator', () => {
  it('is a numbered list with a name, marking the current step for assistive technology', () => {
    render(<StepIndicator label="Purchase order progress" steps={STEPS} current={1} />);
    const list = screen.getByRole('list', { name: 'Purchase order progress' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[0]).not.toHaveAttribute('aria-current');
    expect(items[2]).not.toHaveAttribute('aria-current');
  });

  it('shows a done step with a tick and its number, so it never depends on colour', () => {
    render(<StepIndicator label="Progress" steps={STEPS} current={2} />);
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('✓ 1 · Drafted');
    expect(items[1]).toHaveTextContent('✓ 2 · Approve');
    expect(items[2]).toHaveTextContent('3 · Send to vendor');
    expect(items[2]).not.toHaveTextContent('✓');
    expect(items[4]).toHaveTextContent('5 · Match invoice');
  });

  it('says which steps are done and which is current in words for a screen reader', () => {
    render(<StepIndicator label="Progress" steps={STEPS} current={1} />);
    const items = screen.getAllByRole('listitem');
    expect(within(items[0]!).getByText('done', { exact: false })).toBeInTheDocument();
    expect(within(items[1]!).getByText('current', { exact: false })).toBeInTheDocument();
    expect(within(items[3]!).queryByText(/done|current/)).not.toBeInTheDocument();
  });

  it('marks every step done when the work is finished (current past the end)', () => {
    render(<StepIndicator label="Progress" steps={STEPS} current={5} />);
    for (const item of screen.getAllByRole('listitem')) {
      expect(item).toHaveTextContent('✓');
      expect(item).not.toHaveAttribute('aria-current');
    }
  });

  it('gives the current step the yellow fill and a done step the green one', () => {
    render(<StepIndicator label="Progress" steps={STEPS} current={1} />);
    const items = screen.getAllByRole('listitem');
    expect(items[0]!.className).toContain('bg-primary');
    expect(items[1]!.className).toContain('bg-cta');
    expect(items[2]!.className).not.toMatch(/bg-primary|bg-cta/);
  });
});
