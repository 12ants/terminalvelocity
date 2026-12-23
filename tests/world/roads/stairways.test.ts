import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  createStairMesh,
  isGroundFlight,
  STAIR_GOING,
  STAIR_RISER,
  stairFooting,
  stairTreads,
  stairTreadsJob,
  TREAD_LIFT,
} from '@/world/roads/stairways';
import type { WorldRoad } from '@/world/types';

/** Ground rising `slope` metres a metre toward +x. */
const rising = (slope: number) => (x: number) => 10 + slope * x;

const flight = (extra: Partial<WorldRoad> = {}): WorldRoad => ({
  id: 'steps', kind: 'path', width: 2, steps: true, points: [{ x: 0, z: 0 }, { x: 10, z: 0 }], ...extra,
});

describe('stairTreads', () => {
  /** The ground under a tread, at its two ends and its middle. */
  const groundUnder = (tread: ReturnType<typeof stairTreads>[number], ground: (x: number, z: number) => number) =>
    [-0.5, 0, 0.5].map((t) => ground(tread.x + tread.alongX * tread.depth * t, tread.z + tread.alongZ * tread.depth * t));

  it('climbs a slope in risers of exactly a step, with landings between, none buried', () => {
    const ground = rising(0.2);
    const treads = stairTreads([{ x: 0, z: 0 }, { x: 10, z: 0 }], 2, ground);
    // Two metres up in steps of 0.16: twelve or thirteen risers.
    expect(treads.length).toBeGreaterThanOrEqual(12);
    expect(treads.length).toBeLessThanOrEqual(14);
    for (let index = 0; index < treads.length; index += 1) {
      const tread = treads[index];
      const under = groundUnder(tread, ground);
      expect(tread.top).toBeGreaterThanOrEqual(Math.max(...under));
      // Never more than a riser and a going's climb over the ground at its low end.
      expect(tread.top - Math.min(...under)).toBeLessThan(STAIR_RISER + 0.2 * tread.depth + TREAD_LIFT + 0.01);
      expect(tread.bottom).toBeLessThan(Math.min(...under));
      if (index > 0) expect(tread.top - treads[index - 1].top).toBeCloseTo(STAIR_RISER, 9);
    }
  });

  it('is over the ground across its whole width where the hill runs across it', () => {
    const across = (_x: number, z: number) => 10 + 0.3 * z;
    for (const tread of stairTreads([{ x: 0, z: 0 }, { x: 10, z: 0 }], 3, across)) {
      expect(tread.top).toBeGreaterThan(across(0, 1.5));
      expect(tread.bottom).toBeLessThan(across(0, -1.5));
    }
  });

  it('takes two risers in a going where the ground climbs that fast, and steps down as it falls', () => {
    const steep = stairTreads([{ x: 0, z: 0 }, { x: 6, z: 0 }], 2, rising(0.8));
    for (let index = 1; index < steep.length; index += 1) {
      const rise = steep[index].top - steep[index - 1].top;
      expect(rise / STAIR_RISER).toBeCloseTo(Math.round(rise / STAIR_RISER), 9);
      expect(rise).toBeGreaterThan(0);
    }
    expect(steep[0].depth).toBeCloseTo(STAIR_GOING, 1);
    const down = stairTreads([{ x: 10, z: 0 }, { x: 0, z: 0 }], 2, rising(0.2));
    expect(down.at(-1)!.top).toBeLessThan(down[0].top);
  });

  it('lays a level way as one landing, and a bend as a landing that turns with it', () => {
    const level = stairTreads([{ x: 0, z: 0 }, { x: 12, z: 0 }], 2, () => 3);
    expect(level).toHaveLength(1);
    expect(level[0].depth).toBeCloseTo(12, 6);
    const bend = stairTreads([{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 5 }], 1.5, () => 3);
    expect(bend.length).toBeGreaterThanOrEqual(2);
    expect(bend[0].alongX).toBeCloseTo(1, 6);
    expect(bend.at(-1)!.alongZ).toBeCloseTo(1, 6);
    expect(bend.every((tread) => tread.width === 1.5)).toBe(true);
  });

  it('lays nothing for a single step', () => {
    expect(stairTreads([{ x: 0, z: 0 }, { x: 0.6, z: 0 }], 2, rising(0.5))).toEqual([]);
  });
});

describe('flights in the world', () => {
  it('takes only the ways tagged steps that lie on the ground', () => {
    expect(isGroundFlight(flight())).toBe(true);
    expect(isGroundFlight(flight({ steps: undefined }))).toBe(false);
    expect(isGroundFlight(flight({ structure: 'bridge' }))).toBe(false);
    expect(isGroundFlight(flight({ structure: 'tunnel' }))).toBe(false);
    expect(isGroundFlight(flight({ layer: 1 }))).toBe(false);
  });

  it('lays many flights in slices', () => {
    const roads = Array.from({ length: 30 }, (_, index) => flight({ id: `steps:${index}`, points: [{ x: 0, z: index * 5 }, { x: 10, z: index * 5 }] }));
    const job = stairTreadsJob([...roads, { id: 'street', kind: 'minor', width: 8, points: [{ x: 0, z: 0 }, { x: 99, z: 0 }] }], rising(0.2));
    let slices = 0;
    let step = job.next();
    while (!step.done) {
      slices += 1;
      step = job.next();
    }
    expect(slices).toBeGreaterThan(2);
    expect(step.value).toHaveLength(30 * stairTreads(roads[0].points, 2, rising(0.2)).length);
  });

  it('is stood on at the tread under a point, and nowhere off the flight', () => {
    const treads = stairTreads([{ x: 0, z: 0 }, { x: 10, z: 0 }], 2, rising(0.2));
    const footing = stairFooting(treads)!;
    const third = treads[2];
    expect(footing.topAt(third.x, 0.9)).toBe(third.top);
    expect(footing.topAt(third.x, 1.1)).toBeNull();
    expect(footing.topAt(-0.5, 0)).toBeNull();
    expect(stairFooting([])).toBeNull();
  });

  it('draws each tread as a box from its foot to its top, never turned inside out', () => {
    const treads = stairTreads([{ x: 0, z: 0 }, { x: 4, z: 3 }], 2, rising(0.2));
    const mesh = createStairMesh(treads);
    expect(mesh.count).toBe(treads.length);
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    for (let index = 0; index < treads.length; index += 1) {
      mesh.getMatrixAt(index, matrix);
      expect(matrix.determinant()).toBeGreaterThan(0);
      matrix.decompose(position, new THREE.Quaternion(), scale);
      expect(position.y + scale.y / 2).toBeCloseTo(treads[index].top, 6);
      expect(position.y - scale.y / 2).toBeCloseTo(treads[index].bottom, 6);
    }
  });
});
