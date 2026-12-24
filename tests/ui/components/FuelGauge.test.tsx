import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FuelGauge } from '@/ui/components/FuelGauge';

const READING = { percent: 40, low: false, empty: false, cans: 0, room: true };

describe('FuelGauge', () => {
  it('is gone out of a vehicle, and shows the tank in one', () => {
    const { container, rerender } = render(<FuelGauge reading={null} onRefuel={() => {}} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<FuelGauge reading={READING} onRefuel={() => {}} />);
    expect(screen.getByRole('meter', { name: 'Gas' })).toHaveAttribute('aria-valuenow', '40');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers a carried can only while the tank has room for it', () => {
    const onRefuel = vi.fn();
    const { rerender } = render(<FuelGauge reading={{ ...READING, cans: 2 }} onRefuel={onRefuel} />);
    fireEvent.click(screen.getByRole('button', { name: /gas can \(2\)/i }));
    expect(onRefuel).toHaveBeenCalledOnce();
    rerender(<FuelGauge reading={{ ...READING, cans: 2, room: false }} onRefuel={onRefuel} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says where to find gas once it has run out and none is carried', () => {
    render(<FuelGauge reading={{ percent: 0, low: true, empty: true, cans: 0, room: true }} onRefuel={() => {}} />);
    expect(screen.getByText('OUT OF GAS')).toBeInTheDocument();
    expect(screen.getByText(/filling station/i)).toBeInTheDocument();
  });
});
