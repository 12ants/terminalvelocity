import { describe, expect, it } from 'vitest';
import type { WorldArea } from '@/world/types';
import { tonedGroundPlaneGeometryJob } from '@/world/build/geometry/groundGeometry';
import { openWaterNodesJob } from '@/world/terrain/waterLattice';

function run<T>(job: Generator<void, T, void>): T {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}
const box = (minX: number, maxX: number, minZ: number, maxZ: number) => [
  { x: minX, z: minZ }, { x: maxX, z: minZ }, { x: maxX, z: maxZ }, { x: minX, z: maxZ },
];
const LATTICE = { minX: 0, minZ: 0, cellSize: 10, columns: 11, rows: 11 };
const openAt = (open: Uint8Array, x: number, z: number) => open[(z / 10) * 11 + x / 10];

describe('openWaterNodesJob', () => {
  it('takes the nodes with water all round them, and none beside a shore or an island', () => {
    const lake: WorldArea = { id: 'l', kind: 'lake', rings: [box(5, 95, 5, 95), box(42, 48, 42, 48)] };
    const open = run(openWaterNodesJob(LATTICE, [lake]));
    expect(openAt(open, 20, 20)).toBe(1);
    expect([openAt(open, 0, 50), openAt(open, 10, 50), openAt(open, 40, 40), openAt(open, 50, 50)]).toEqual([0, 0, 0, 0]);
  });

  it('runs on over a tile seam, where the map only cut the water', () => {
    const west: WorldArea = { id: 'w', kind: 'lake', rings: [box(5, 52, 5, 95)], seams: [[false, true, false, false]] };
    const east: WorldArea = { id: 'e', kind: 'lake', rings: [box(52, 95, 5, 95)], seams: [[false, false, false, true]] };
    const open = run(openWaterNodesJob(LATTICE, [west, east]));
    expect([openAt(open, 50, 50), openAt(open, 60, 50)]).toEqual([1, 1]);
  });
});

describe('the flat ground plane', () => {
  it('drops clear of the water under an open lake and lies at 0 on land', () => {
    const lake: WorldArea = { id: 'l', kind: 'lake', rings: [box(100, 1_100, 200, 1_200)] };
    const { geometry, sunk } = run(tonedGroundPlaneGeometryJob(null, 0, 0, [lake]));
    const position = geometry.getAttribute('position');
    expect(sunk).toBe(true);
    let dropped = 0;
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const z = -position.getY(index);
      if (position.getZ(index) === 0) continue;
      dropped += 1;
      expect(x > 100 && x < 1_100 && z > 200 && z < 1_200).toBe(true);
    }
    expect(dropped).toBeGreaterThan(100);
    expect(run(tonedGroundPlaneGeometryJob(null, 0, 0)).sunk).toBe(false);
  });
});
