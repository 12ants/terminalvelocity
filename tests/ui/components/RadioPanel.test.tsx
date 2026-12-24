import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RadioPanel, type RadioControls } from '@/ui/components/RadioPanel';

function props(patch: Partial<RadioControls> = {}): RadioControls {
  return {
    on: true, station: 'klaver', volume: 0.5, title: 'Norrsken',
    onPower: vi.fn(), onStation: vi.fn(), onVolume: vi.fn(), onNextTrack: vi.fn(),
    ...patch,
  };
}

describe('RadioPanel', () => {
  it('is one switch while it is off', () => {
    const off = props({ on: false });
    render(<RadioPanel {...off} />);
    expect(screen.queryByRole('group', { name: 'Radio controls' })).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: /^Radio/ }));
    expect(off.onPower).toHaveBeenCalledWith(true);
  });

  it('says what is playing, and changes station, song and volume', () => {
    const on = props();
    render(<RadioPanel {...on} />);
    expect(screen.getByText('Norrsken')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Klaver/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /Puls/ }));
    expect(on.onStation).toHaveBeenCalledWith('puls');
    fireEvent.click(screen.getByRole('button', { name: 'Next song' }));
    expect(on.onNextTrack).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole('slider', { name: 'Volume' }), { target: { value: '80' } });
    expect(on.onVolume).toHaveBeenCalledWith(0.8);
  });
});
