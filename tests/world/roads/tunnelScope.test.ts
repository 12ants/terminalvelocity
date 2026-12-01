import { describe, expect, it } from 'vitest';
import { drivableTunnelIds, isBuildingPassage } from '@/world/roads/tunnelScope';
import type { WorldRoad } from '@/world/types';

/** A tunnel way along x from 0 to `length`. */
const tunnel = (id: string, kind: string, length: number, patch: Partial<WorldRoad> = {}): WorldRoad => ({
  id, kind, width: 6, structure: 'tunnel', points: [{ x: 0, z: 0 }, { x: length, z: 0 }], ...patch,
});

/** A building over x from 5 to 20, the whole width of any way along z = 0. */
const underBuilding = (x: number, z: number) => x >= 5 && x <= 20 && Math.abs(z) < 10;

describe('isBuildingPassage', () => {
  it('treats a short service tunnel mostly under a building as a passage', () => {
    expect(isBuildingPassage(tunnel('s', 'service', 20), underBuilding)).toBe(true);
  });

  it('never treats a motorway or trunk under a building as a passage', () => {
    expect(isBuildingPassage(tunnel('m', 'motorway', 20), underBuilding)).toBe(false);
    expect(isBuildingPassage(tunnel('t', 'trunk', 20), underBuilding)).toBe(false);
  });

  it('does not treat a long tunnel under a building as a passage', () => {
    expect(isBuildingPassage(tunnel('l', 'minor', 120), () => true)).toBe(false);
  });

  it('does not treat a short tunnel mostly in the open as a passage', () => {
    // 15 of 40 m under the building: an underpass beside a house, not an archway through it.
    expect(isBuildingPassage(tunnel('o', 'minor', 40), underBuilding)).toBe(false);
  });
});

describe('drivableTunnelIds', () => {
  it('selects road tunnels and leaves path tunnels, passages and ground roads out', () => {
    const roads: WorldRoad[] = [
      tunnel('primary-tunnel', 'primary', 200, { points: [{ x: 0, z: 100 }, { x: 200, z: 100 }] }),
      tunnel('footway-tunnel', 'footway', 200, { points: [{ x: 0, z: 200 }, { x: 200, z: 200 }] }),
      tunnel('passage', 'service', 20),
      { id: 'primary-ground', kind: 'primary', width: 8, points: [{ x: 0, z: 300 }, { x: 200, z: 300 }] },
    ];
    expect(drivableTunnelIds(roads, underBuilding)).toEqual(new Set(['primary-tunnel']));
  });
});
