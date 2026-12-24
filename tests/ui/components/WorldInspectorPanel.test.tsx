import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { InspectionHit } from '@/game/terminalVelocityRuntime';
import { WorldInspectorPanel } from '@/ui/components/WorldInspectorPanel';

const hit: InspectionHit = {
  id: 'maplibre:building:1', category: 'building', title: 'Building maplibre:building:1', source: 'maplibre',
  properties: { render_height: 19 }, distanceMeters: 42, held: false,
  details: { title: 'Katarina kyrka', subtitle: 'Place of worship', facts: [{ label: 'Height', value: '19 m' }] },
};

function show(overrides: Partial<Parameters<typeof WorldInspectorPanel>[0]> = {}) {
  const props = { hit, touchMode: false, aimed: false, onRelease: vi.fn(), onClose: vi.fn(), ...overrides };
  render(<WorldInspectorPanel {...props} />);
  return props;
}

describe('WorldInspectorPanel', () => {
  it('leads with the name and keeps the map data folded away', () => {
    show();
    expect(screen.getByRole('heading', { name: 'Katarina kyrka' })).toBeInTheDocument();
    expect(screen.getByText('42 m away')).toBeInTheDocument();
    expect(screen.getByText('Map data').closest('details')).not.toHaveAttribute('open');
  });

  it('closes, and lets go of what is held', () => {
    const props = show({ hit: { ...hit, held: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Let go' }));
    expect(props.onRelease).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Close inspector' }));
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it('says how to use it when it has nothing to say', () => {
    show({ hit: null, aimed: true, touchMode: true });
    expect(screen.getByText('Aim at something to see what it is.')).toBeInTheDocument();
  });
});
