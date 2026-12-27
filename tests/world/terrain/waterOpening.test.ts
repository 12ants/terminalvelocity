import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { planeToWorld, subtractCuts, subtractCutsFromArea } from '@/world/terrain/groundCuts';
import { createWaterBasin, WATER_BED_DEPTH } from '@/world/terrain/waterBasin';
import { waterOpeningFor, waterOpeningJob } from '@/world/terrain/waterOpening';
import { polygonArea } from '@/world/orientedRect';
import type { WorldArea } from '@/world/types';

function run<T>(job: Generator<void, T, void>): T {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}
const box = (minX: number, maxX: number, minZ: number, maxZ: number) => [
  { x: minX, z: minZ }, { x: maxX, z: minZ }, { x: maxX, z: maxZ }, { x: minX, z: maxZ },
];
const lake: WorldArea = { id: 'l', kind: 'lake', rings: [box(-300, 500, -300, 500), box(20, 60, 20, 60)] };

/** The XZ area of a flat geometry. */
function areaOf(geometry: THREE.BufferGeometry): number {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  let sum = 0;
  for (let at = 0; at < (index?.count ?? position.count); at += 3) {
    const [a, b, c] = [0, 1, 2].map((corner) => (index ? index.getX(at + corner) : at + corner));
    sum += Math.abs((position.getX(b) - position.getX(a)) * (position.getY(c) - position.getY(a))
      - (position.getX(c) - position.getX(a)) * (position.getY(b) - position.getY(a))) / 2;
  }
  return sum;
}

describe('waterOpeningJob', () => {
  it('opens the ground over the water and leaves its islands', () => {
    const opening = run(waterOpeningJob([lake]))!;
    expect(opening.contains(-200, 100)).toBe(true);
    expect(opening.contains(40, 40)).toBe(false);
    expect(opening.contains(-310, 100)).toBe(false);
    const plane = new THREE.PlaneGeometry(2_000, 2_000, 16, 16);
    const open = subtractCuts(plane, opening, planeToWorld(0, 0));
    expect(areaOf(open)).toBeCloseTo(4_000_000 - 640_000 + 1_600, -1);
  });

  it('knows the boxes that are water all over', () => {
    const opening = run(waterOpeningJob([lake]))!;
    expect(opening.covers!({ minX: 130, maxX: 300, minZ: 130, maxZ: 300 })).toBe(true);
    expect(opening.covers!({ minX: 0, maxX: 300, minZ: 0, maxZ: 300 })).toBe(false);
    expect(opening.covers!({ minX: 300, maxX: 600, minZ: 0, maxZ: 100 })).toBe(false);
  });

  it('leaves an island that fills a cell of its own', () => {
    const wide: WorldArea = { id: 'i', kind: 'lake', rings: [box(-512, 512, -512, 512), box(-10, 266, -10, 266)] };
    const opening = run(waterOpeningJob([wide]))!;
    expect(opening.contains(64, 64)).toBe(false);
    expect(opening.covers!({ minX: 10, maxX: 100, minZ: 10, maxZ: 100 })).toBe(false);
    expect(opening.covers!({ minX: -500, maxX: -300, minZ: -500, maxZ: -300 })).toBe(true);
  });

  it('leaves no ground between the two halves a tile border cut a lake into', () => {
    const west: WorldArea = { id: 'w', kind: 'lake', rings: [box(-200, 7.123, -200, 200)], seams: [[false, true, false, false]] };
    const east: WorldArea = { id: 'e', kind: 'lake', rings: [box(7.123, 200, -200, 200)], seams: [[false, false, false, true]] };
    const opening = run(waterOpeningJob([west, east]))!;
    const open = subtractCuts(new THREE.PlaneGeometry(200, 200, 4, 4), opening, planeToWorld(0, 0));
    expect(open.getAttribute('position').count).toBe(0);
  });

  it('is worked out once for a snapshot', () => {
    const water = [lake];
    expect(run(waterOpeningFor(water))).toBe(run(waterOpeningFor(water)));
    expect(run(waterOpeningJob([]))).toBeNull();
  });

  it('cuts landuse at the shore, and leaves alone what only touches it', () => {
    const opening = run(waterOpeningJob([lake]))!;
    const across: WorldArea = { id: 'a', kind: 'park', rings: [box(400, 600, 0, 100)] };
    const [left, ...more] = subtractCutsFromArea(across, opening, { graze: true });
    expect(more).toHaveLength(0);
    expect(polygonArea(left.rings[0])).toBeCloseTo(10_000, 0);
    const beside: WorldArea = { id: 'b', kind: 'park', rings: [box(499.995, 600, 0, 100)] };
    expect(subtractCutsFromArea(beside, opening, { graze: true })).toEqual([beside]);
    expect(subtractCutsFromArea({ ...beside, rings: [box(200, 300, 200, 300)] }, opening)).toEqual([]);
  });
});

describe('createWaterBasin', () => {
  const basinOf = (area: WorldArea) => {
    const basin = createWaterBasin(() => 0, null);
    basin.add(area, () => -0.5);
    return basin.finish()!;
  };

  it('stands a bank from the ground to the bed along every shore, facing the water', () => {
    const basin = basinOf(lake);
    basin.computeBoundingBox();
    expect(basin.boundingBox!.max.y).toBe(0);
    expect(basin.boundingBox!.min.y).toBeCloseTo(-0.5 - WATER_BED_DEPTH, 5);
    const position = basin.getAttribute('position');
    const normal = basin.getAttribute('normal');
    const index = basin.getIndex()!;
    const corner = (at: number) => new THREE.Vector3().fromBufferAttribute(position, index.getX(at));
    let banks = 0;
    for (let at = 0; at < index.count; at += 3) {
      const [a, b, c] = [corner(at), corner(at + 1), corner(at + 2)];
      const wound = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      const laid = new THREE.Vector3().fromBufferAttribute(normal, index.getX(at));
      expect(wound.dot(laid)).toBeCloseTo(1, 5);
      if (laid.y > 0.5) continue;
      banks += 1;
      // A step the way it faces is in the lake.
      const middle = a.add(b).add(c).divideScalar(3).addScaledVector(laid, 1);
      expect(Math.abs(middle.x - 100) < 400 && Math.abs(middle.z - 100) < 400).toBe(true);
      expect(Math.abs(middle.x - 40) < 20 && Math.abs(middle.z - 40) < 20).toBe(false);
    }
    expect(banks).toBe(16);
  });

  it('has no bank where more water lies past the edge', () => {
    const seamed = basinOf({ ...lake, rings: [lake.rings[0]], seams: [[false, true, false, false]] });
    const position = seamed.getAttribute('position');
    for (let at = 0; at < position.count; at += 1) {
      if (position.getY(at) === 0) expect(position.getX(at) === 500 && Math.abs(position.getZ(at)) < 300).toBe(false);
    }
  });

  it('has a face down to a lower water past the edge, seen from down there', () => {
    const upper: WorldArea = { ...lake, rings: [box(0, 500, 0, 500)], seams: [[true, true, true, true]] };
    const count = (lower: { rings: WorldArea['rings']; surface: number }[]) => {
      const basin = createWaterBasin(() => 5, null);
      basin.add(upper, () => 1, false, lower);
      const made = basin.finish()!;
      const position = made.getAttribute('position');
      const index = made.getIndex()!;
      const faces: THREE.Vector3[] = [];
      for (let at = 0; at < index.count; at += 3) {
        const [a, b, c] = [0, 1, 2].map((corner) => new THREE.Vector3().fromBufferAttribute(position, index.getX(at + corner)));
        const wound = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
        if (Math.abs(wound.y) > 0.5) continue;
        faces.push(wound);
        for (const { x, y } of [a, b, c]) {
          expect(x).toBe(500);
          expect(y === 1 || Math.abs(y + 0.1) < 1e-6).toBe(true);
        }
      }
      return faces;
    };
    expect(count([])).toHaveLength(0);
    const faces = count([{ rings: [box(500, 900, 0, 500)], surface: 0 }]);
    expect(faces).toHaveLength(2);
    for (const face of faces) expect(face.x).toBeCloseTo(1, 5);
  });
});
