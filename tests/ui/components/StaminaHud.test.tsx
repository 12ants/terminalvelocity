import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StaminaHud } from '@/ui/components/StaminaHud';

const reading = (current: number, max = 100, balled = false, climbing = false) => ({ current, max, balled, climbing });

describe('StaminaHud', () => {
  it('shows nothing for a full bar nobody is using', () => {
    const { container } = render(<StaminaHud reading={reading(100)} pickup={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the meter while curled up, even full, with its value and maximum', () => {
    render(<StaminaHud reading={reading(100, 100, true)} pickup={null} />);
    const meter = screen.getByRole('meter', { name: 'Stamina' });
    expect(meter).toHaveAttribute('aria-valuenow', '100');
    expect(meter).toHaveAttribute('aria-valuemax', '100');
  });

  it('stays up while stamina is below its maximum, filled to the share left, and marks a climb', () => {
    const { container } = render(<StaminaHud reading={reading(60, 125, false, true)} pickup={null} />);
    const meter = screen.getByRole('meter', { name: 'Stamina' });
    expect(meter).toHaveAttribute('aria-valuenow', '60');
    expect((meter.firstChild as HTMLElement).style.width).toBe('48%');
    // A longer bar for a larger maximum.
    expect(meter.style.width).toBe('120px');
    expect(container.querySelector('.stamina-meter')).toHaveClass('is-climbing');
  });

  it('warns once there is too little left to start a climb', () => {
    const { container } = render(<StaminaHud reading={reading(10, 100, true)} pickup={null} />);
    expect(container.querySelector('.stamina-meter')).toHaveClass('is-low');
  });

  it('announces a pickup, and lets it go again', () => {
    vi.useFakeTimers();
    try {
      render(<StaminaHud reading={reading(125, 125)} pickup={{ max: 125, grew: true, key: 1 }} />);
      expect(screen.getByText('STAMINA UP · MAX 125')).toBeInTheDocument();
      expect(screen.queryByRole('meter')).not.toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(3000); });
      expect(screen.queryByText('STAMINA UP · MAX 125')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('announces a second pickup that says the same thing', () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(<StaminaHud reading={reading(250, 250)} pickup={{ max: 250, grew: false, key: 1 }} />);
      act(() => { vi.advanceTimersByTime(3000); });
      rerender(<StaminaHud reading={reading(250, 250)} pickup={{ max: 250, grew: false, key: 2 }} />);
      expect(screen.getByText('STAMINA REFILLED')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
