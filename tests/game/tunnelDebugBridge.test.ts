import { describe, expect, it, vi } from 'vitest';

import { installTunnelDebugBridge } from '@/game/tunnelDebugBridge';

const controls = () => ({
  tubes: () => [{ roadId: 'tube', x: 0, y: -6, z: 100, terrain: 0, heading: 0 }],
  ends: () => [{ kind: 'portal' as const, x: 0, y: -6, z: 0, across: { x: 1, z: 0 }, ceiling: -1, roadId: 'r' }],
  groundAt: vi.fn((_x: number, _z: number, maxHeight: number) => (maxHeight < 0 ? -6 : 0)),
  terrainAt: () => 3,
  track: () => ({ bed: 12, rails: 24, sleepers: 3, nearestRail: 1.5 }),
  standIn: vi.fn(() => true),
  trains: () => ({ shown: 5, all: 20, stopped: 0, first: null, standing: null, ridden: null, bodies: 0 }),
  trainCar: () => null,
  lookFrom: vi.fn(),
  drawn: (name: string) => (name === 'world:pavements' ? 300 : 0),
});

describe('installTunnelDebugBridge', () => {
  it('installs only under ?dev=1', () => {
    const target = {} as Window;
    expect(installTunnelDebugBridge({ target, search: '', ...controls() })).toBeNull();
    expect(target.__TERMINALVELOCITY_TUNNELS__).toBeUndefined();
  });

  it('hands a dev-mode page the tubes and the ground in them, and takes them back', () => {
    const target = {} as Window;
    const options = controls();
    const dispose = installTunnelDebugBridge({ target, search: '?dev=1', ...options });
    expect(target.__TERMINALVELOCITY_TUNNELS__!.schemaVersion).toBe(1);
    expect(target.__TERMINALVELOCITY_TUNNELS__!.tubes()).toEqual([{ roadId: 'tube', x: 0, y: -6, z: 100, terrain: 0, heading: 0 }]);
    expect(target.__TERMINALVELOCITY_TUNNELS__!.ends()).toEqual([{ kind: 'portal', x: 0, y: -6, z: 0, across: { x: 1, z: 0 }, ceiling: -1, roadId: 'r' }]);
    expect(target.__TERMINALVELOCITY_TUNNELS__!.groundAt(0, 100, -5)).toBe(-6);
    expect(options.groundAt).toHaveBeenCalledWith(0, 100, -5);
    expect(target.__TERMINALVELOCITY_TUNNELS__!.terrainAt(0, 100)).toBe(3);
    expect(target.__TERMINALVELOCITY_TUNNELS__!.track()).toEqual({ bed: 12, rails: 24, sleepers: 3, nearestRail: 1.5 });
    expect(target.__TERMINALVELOCITY_TUNNELS__!.trains()).toEqual({ shown: 5, all: 20, stopped: 0, first: null, standing: null, ridden: null, bodies: 0 });
    expect(target.__TERMINALVELOCITY_TUNNELS__!.trainCar('run', 0, 0)).toBeNull();
    expect(target.__TERMINALVELOCITY_TUNNELS__!.standIn(0, -6, 100, Math.PI)).toBe(true);
    expect(options.standIn).toHaveBeenCalledWith(0, -6, 100, Math.PI);
    target.__TERMINALVELOCITY_TUNNELS__!.lookFrom(10, 60, -20, 0.5, -0.8);
    expect(options.lookFrom).toHaveBeenCalledWith(10, 60, -20, 0.5, -0.8);
    expect(target.__TERMINALVELOCITY_TUNNELS__!.drawn('world:pavements')).toBe(300);
    expect(target.__TERMINALVELOCITY_TUNNELS__!.drawn('world:nothing')).toBe(0);
    dispose!();
    expect(target.__TERMINALVELOCITY_TUNNELS__).toBeUndefined();
  });
});
