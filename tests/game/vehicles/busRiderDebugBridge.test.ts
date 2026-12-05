import { describe, expect, it, vi } from 'vitest';

import { installBusRiderDebugBridge } from '@/game/vehicles/busRiderDebugBridge';

const controls = () => ({
  read: () => null,
  board: () => false,
  teleport: vi.fn(),
  standUp: () => false,
  sendBusAway: vi.fn(() => true),
});

describe('installBusRiderDebugBridge', () => {
  it('hands a dev-mode page the bus controls, sending the bus away among them', () => {
    const target = {} as Window;
    const options = controls();
    const dispose = installBusRiderDebugBridge({ target, search: '?dev=1', ...options });
    expect(target.__TERMINALVELOCITY_BUS_RIDER__!.sendBusAway()).toBe(true);
    expect(options.sendBusAway).toHaveBeenCalledOnce();
    dispose!();
    expect(target.__TERMINALVELOCITY_BUS_RIDER__).toBeUndefined();
  });

  it('gives a player without ?dev=1 nothing', () => {
    const target = {} as Window;
    expect(installBusRiderDebugBridge({ target, search: '', ...controls() })).toBeNull();
    expect(target.__TERMINALVELOCITY_BUS_RIDER__).toBeUndefined();
  });
});
