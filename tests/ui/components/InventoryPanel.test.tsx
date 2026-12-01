import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InventoryPanel } from '@/ui/components/InventoryPanel';
import type { Inventory } from '@/game/inventory/inventory';

const inventory: Inventory = [
  { item: 'crowbar', count: 1 },
  { item: 'water', count: 3 },
  { item: 'pistol-rounds', count: 18 },
  { item: 'pistol', count: 1 },
  { item: 'shotgun', count: 1 },
  null, null, null, null, null, null, null,
];

function renderPanel(overrides: Partial<Parameters<typeof InventoryPanel>[0]> = {}) {
  const props = {
    inventory,
    drawn: null,
    inspectorEnabled: false,
    lngLat: { lng: 18.0985, lat: 59.3210 },
    area: 'Nacka',
    phoneUnread: 0,
    onUse: vi.fn(),
    onDrop: vi.fn(),
    onPhone: vi.fn(),
    onToggleInspector: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<InventoryPanel {...props} />);
  return props;
}

const slot = (n: number) => screen.getByRole('button', { name: new RegExp(`^Slot ${n}`) });

describe('InventoryPanel', () => {
  it('is a dialog with twelve slots, showing weapon ammo counters on the weapon slots', () => {
    renderPanel();
    expect(screen.getByRole('dialog', { name: 'Inventory' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Slot \d+/ })).toHaveLength(12);
    expect(slot(2)).toHaveAccessibleName('Slot 2: WATER, 3');
    expect(slot(4)).toHaveAccessibleName('Slot 4: PISTOL, 18');
    expect(slot(5)).toHaveAccessibleName('Slot 5: SHOTGUN, 0');
    expect(slot(6)).toHaveAccessibleName('Slot 6: empty');
  });

  it('offers Use for a consumable, and uses that slot', () => {
    const props = renderPanel();
    fireEvent.click(slot(2));
    expect(props.onUse).not.toHaveBeenCalled();
    const details = screen.getByRole('region', { name: 'Selected item' });
    expect(within(details).getByText('WATER')).toBeInTheDocument();
    fireEvent.click(within(details).getByRole('button', { name: 'Use' }));
    expect(props.onUse).toHaveBeenCalledWith(1);
  });

  it('draws a weapon immediately on click, offers Holster when drawn, and Drop for anything', () => {
    const props = renderPanel();
    fireEvent.click(slot(4));
    expect(props.onUse).toHaveBeenCalledTimes(1);
    expect(props.onUse).toHaveBeenLastCalledWith(3);

    const details = screen.getByRole('region', { name: 'Selected item' });
    expect(within(details).getByRole('button', { name: 'Draw' })).toBeInTheDocument();
    fireEvent.click(within(details).getByRole('button', { name: 'Drop' }));
    expect(props.onDrop).toHaveBeenCalledWith(3);
  });

  it('marks the weapon in hand and offers Holster without holstering on re-select', () => {
    const props = renderPanel({ drawn: 'pistol' });
    expect(slot(4)).toHaveAccessibleName('Slot 4: PISTOL, 18, in hand');
    fireEvent.click(slot(4));
    expect(props.onUse).not.toHaveBeenCalled();
    const details = screen.getByRole('region', { name: 'Selected item' });
    fireEvent.click(within(details).getByRole('button', { name: 'Holster' }));
    expect(props.onUse).toHaveBeenCalledWith(3);
  });

  it('offers no Use for ammunition, which goes in as the gun fires', () => {
    renderPanel();
    fireEvent.click(slot(3));
    const details = screen.getByRole('region', { name: 'Selected item' });
    expect(within(details).queryByRole('button', { name: 'Use' })).toBeNull();
    expect(within(details).getByRole('button', { name: 'Drop' })).toBeInTheDocument();
  });

  it('provides a GPS reader, phone launcher, and building info switch', () => {
    const props = renderPanel({ inspectorEnabled: true, phoneUnread: 2 });
    const gps = screen.getByRole('region', { name: 'GPS reader' });
    expect(gps).toHaveTextContent('Nacka');
    expect(gps).toHaveTextContent('59.32100° N');
    expect(gps).toHaveTextContent('18.09850° E');

    fireEvent.click(screen.getByRole('button', { name: 'Pull out phone, 2 unread' }));
    expect(props.onPhone).toHaveBeenCalledTimes(1);

    const buildingSwitch = screen.getByRole('switch', { name: 'Building info' });
    expect(buildingSwitch).toBeChecked();
    fireEvent.click(buildingSwitch);
    expect(props.onToggleInspector).toHaveBeenCalledTimes(1);
  });

  it('closes from its own button', () => {
    const props = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Close inventory' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});
