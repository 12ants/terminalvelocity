import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { SkyPanel } from '@/ui/components/SkyOptions';

function open(settings: Partial<Parameters<typeof SkyPanel>[0]['settings']> = {}) {
  const props = { settings: { timeOfDay: 12, autoTimeOfDay: true, weather: 'changing' as const, ...settings }, onSettings: vi.fn(), onClose: vi.fn() };
  render(<SkyPanel {...props} />);
  return props;
}

describe('SkyPanel', () => {
  it('sets the weather and leaves the clock alone', () => {
    const { onSettings } = open();
    expect(screen.getByRole('button', { name: 'Changing' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Rain' }));
    expect(onSettings).toHaveBeenCalledExactlyOnceWith({ weather: 'rain' });
  });

  it('stops the clock at the hour asked for, by button or slider', () => {
    const { onSettings } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Evening' }));
    expect(onSettings).toHaveBeenLastCalledWith({ timeOfDay: 19, autoTimeOfDay: false });
    fireEvent.change(screen.getByRole('slider', { name: 'Set time of day' }), { target: { value: '3.5' } });
    expect(onSettings).toHaveBeenLastCalledWith({ timeOfDay: 3.5, autoTimeOfDay: false });
  });

  it('marks an hour only while the clock is held at it', () => {
    open({ autoTimeOfDay: false });
    expect(screen.getByRole('button', { name: 'Midday' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Night' })).toHaveAttribute('aria-pressed', 'false');
  });
});
