import { describe, expect, it } from 'vitest';
import {
  extendConnectedBridgeChainsJob,
  extendConnectedRailChainsJob,
  snapshotBoundaryTest,
} from '@/world/roads/structureReach';
import type { WorldRailway, WorldRoad } from '@/world/types';

function run<T>(job: Generator<void, T, void>): T {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

const road = (id: string, x0: number, x1: number, structure?: 'bridge' | 'ground'): WorldRoad => ({
  id,
  kind: 'primary',
  width: 10,
  structure,
  points: [{ x: x0, z: 0 }, { x: x1, z: 0 }],
});

const rail = (id: string, x0: number, x1: number, kind = 'rail'): WorldRailway => ({
  id,
  kind,
  points: [{ x: x0, z: 0 }, { x: x1, z: 0 }],
});

describe('structureReach connected chain closure', () => {
  it('pulls in a multi-way bridge chain and its abutting ground approach past the draw cutoff without crawling ordinary streets', () => {
    const roads: WorldRoad[] = [
      road('bridge-near', 900, 1250, 'bridge'),
      road('bridge-mid', 1250, 1550, 'bridge'),
      road('bridge-far', 1550, 1750, 'bridge'),
      road('approach-far', 1750, 1950, 'ground'),
      road('beyond-street', 1950, 2100, 'ground'),
      road('unrelated-far', 1500, 1700, 'ground'),
    ];
    const extended = run(extendConnectedBridgeChainsJob(roads, new Set(['bridge-near']), { x: 0, z: 0 }, 2_200));
    expect(extended.map((item) => item.id)).toEqual([
      'bridge-near',
      'bridge-mid',
      'bridge-far',
      'approach-far',
    ]);
  });

  it('extends connected railway corridors of the same kind out to maxReach', () => {
    const rails: WorldRailway[] = [
      rail('r1', 800, 1250, 'rail'),
      rail('r2', 1250.5, 1700, 'rail'),
      rail('r3', 1700, 2100, 'rail'),
      rail('tram-touching', 2100, 2200, 'tram'),
      rail('r-too-far', 2500, 2900, 'rail'),
    ];
    const extended = run(extendConnectedRailChainsJob(rails, new Set(['r1']), { x: 0, z: 0 }, 2_200));
    expect(extended.map((item) => item.id)).toEqual(['r1', 'r2', 'r3']);
  });

  it('identifies endpoints on the outer snapshot boundary and leaves interior points unmarked', () => {
    const boundary = snapshotBoundaryTest([
      { points: [{ x: -1500, z: -1500 }, { x: 1500, z: 1500 }] },
    ]);
    expect(boundary(1490, 0)).toBe(true);
    expect(boundary(-1480, 200)).toBe(true);
    expect(boundary(0, 0)).toBe(false);
    expect(boundary(900, -400)).toBe(false);
  });
});
