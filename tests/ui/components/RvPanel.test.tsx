import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RvPanel } from '@/ui/components/RvPanel';
import { addAll, emptyInventory } from '@/game/inventory/inventory';
import { newRvStore } from '@/game/inventory/rvStore';

function renderPanel(overrides: Partial<Parameters<typeof RvPanel>[0]> = {}) {
  const props = {
    station: 'storage' as const, pockets: addAll(emptyInventory(), [{ item: 'cola', count: 2 }])!, store: newRvStore(),
    onStore: vi.fn(), onTake: vi.fn(), onMake: vi.fn(), onClose: vi.fn(), ...overrides,
  };
  render(<RvPanel {...props} />);
  return props;
}

describe('RvPanel', () => {
  it('moves a stack into and out of the locker with one press', () => {
    const props = renderPanel();
    fireEvent.click(within(screen.getByRole('region', { name: 'Carried' })).getByRole('button', { name: 'Store COLA, 2' }));
    expect(props.onStore).toHaveBeenCalledWith(0);
    fireEvent.click(within(screen.getByRole('region', { name: 'In the locker' })).getByRole('button', { name: 'Take WATER, 3' }));
    expect(props.onTake).toHaveBeenCalledWith(1);
  });

  it('offers at the stove what there is enough for, out of the locker too', () => {
    const props = renderPanel({ station: 'cook' });
    expect(screen.getByRole('dialog', { name: 'Stove' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cook STEW' }));
    expect(props.onMake).toHaveBeenCalledWith('stew');
    expect(screen.queryByRole('button', { name: /CROWBAR/ })).toBeNull();
  });

  it('holds back at the workbench what there is too little for, and says of what', () => {
    renderPanel({ station: 'craft', store: emptyInventory() });
    expect(screen.getByRole('button', { name: 'Make CROWBAR' })).toBeDisabled();
    expect(screen.getAllByText('SCRAP 0/1').length).toBeGreaterThan(0);
  });

  it('closes on Escape', () => {
    const props = renderPanel();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalled();
  });
});
