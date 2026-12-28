import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { VehicleSpawnMenu } from '@/ui/components/VehicleSpawnMenu';
import { TRAFFIC_MODELS } from '@/game/vehicles/trafficVehicles';

function renderMenu() {
  const props = {
    onSpawnCar: vi.fn(),
    onSpawnHorse: vi.fn(),
    onSpawnVehicle: vi.fn(),
    onClear: vi.fn(),
    onClose: vi.fn(),
  };
  render(<VehicleSpawnMenu {...props} />);
  return props;
}

describe('VehicleSpawnMenu', () => {
  it('offers every model in the vehicle library, each by a name of its own', () => {
    const { onSpawnVehicle } = renderMenu();
    const names = TRAFFIC_MODELS.map((model) => model.label);
    for (const name of names) expect(screen.getByRole('button', { name: `Spawn ${name}` })).toBeInTheDocument();
    const bus = names.indexOf('SL bus');
    fireEvent.click(screen.getByRole('button', { name: 'Spawn SL bus' }));
    expect(onSpawnVehicle).toHaveBeenCalledWith('traffic', bus);
    expect(TRAFFIC_MODELS[bus].file).toBe('bus_sl_red.glb');
  });

  it('says how many a library model seats', () => {
    renderMenu();
    // The camper, and the three ships.
    expect(screen.getAllByText(/10 seats/).length).toBe(4);
  });

  it('brings the horse', () => {
    const { onSpawnHorse } = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Spawn Horse' }));
    expect(onSpawnHorse).toHaveBeenCalledTimes(1);
  });

  it('still spawns the hand-built vehicles by kind alone', () => {
    const { onSpawnVehicle } = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Spawn Helicopter' }));
    expect(onSpawnVehicle).toHaveBeenCalledWith('helicopter');
  });
});
