import { describe, expect, it } from 'vitest';

import { clearOfRoad, cuttingGoresJob, inAnyGore, streetsLeft, type SunkWay } from '@/world/roads/gores';
import type { SurfaceWay } from '@/world/roads/roadSurface';
import type { TunnelPlan } from '@/world/roads/tunnelPlan';

const run = <T>(job: Generator<void, T, void>): T => {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
};

/** A street along x, and two roads 6 m wide down out of it that begin 1 m apart, kerb to kerb, and part. */
const street: SurfaceWay = { points: [{ x: -60, z: 0 }, { x: 60, z: 0 }], halfWidth: 4, layer: 'carriageway', pavement: 3.5 };
const sunk = (side: 1 | -1, slope = 0.05): SunkWay => ({
  line: Array.from({ length: 13 }, (_, step) => ({ x: side * (3.5 + step / 2), z: step * 5 })),
  halfWidth: 3,
  heightAt: (along) => -along * slope,
});

describe('the gap between two roads down out of a street', () => {
  it('is road from the street\'s edge to where the two have parted, at their heights', () => {
    const [gore, ...more] = run(cuttingGoresJob([sunk(1), sunk(-1)], [street], () => 0));
    expect(more).toEqual([]);
    expect(gore.covers(0, 10)).toBe(true);
    expect(gore.covers(0, 40)).toBe(false);
    expect(gore.covers(0, 0)).toBe(false);
    const heights = Array.from(gore.surface.y);
    expect(Math.max(...heights)).toBeLessThan(0.1);
    expect(Math.min(...heights)).toBeGreaterThan(-1.6);
  });

  it('is none with one road alone, or with no street at its head', () => {
    expect(run(cuttingGoresJob([sunk(1)], [street], () => 0))).toEqual([]);
    expect(run(cuttingGoresJob([sunk(1), sunk(-1)], [], () => 0))).toEqual([]);
  });

  it('keeps lines out of it, and says nothing where there are none', () => {
    const [gore] = run(cuttingGoresJob([sunk(1), sunk(-1)], [street], () => 0));
    const inside = inAnyGore(gore.polygons)!;
    expect(inside(0, 10)).toBe(true);
    expect(inside(30, 5)).toBe(false);
    expect(inAnyGore([])).toBeUndefined();
  });
});

describe('a cutting beside the street it leaves', () => {
  it('has no wall in the street\'s lanes, and its shoulder let down there', () => {
    const inLanes = streetsLeft([sunk(1)], [street]);
    expect(inLanes(10, 3.9)).toBe(true);
    expect(inLanes(10, 4.1)).toBe(false);
    const points = [0, 2, 6, 10, 14].map((z) => ({ x: 8.5, z }));
    const plan = {
      walls: [
        { kind: 'cutting', points, floor: points.map(({ z }) => -z / 20), top: points.map(() => 0) },
        { kind: 'tube', points, floor: points.map(() => -5), top: points.map(() => 0) },
      ],
      floors: [{ kind: 'cutting', points, halfWidth: 4, roadHalfWidth: 3, heights: points.map(({ z }) => -z / 20) }],
    } as unknown as Pick<TunnelPlan, 'walls' | 'floors'>;
    clearOfRoad(plan, inLanes);
    expect(plan.walls[0].points.map(({ z }) => z)).toEqual([6, 10, 14]);
    expect(plan.walls[0].floor).toEqual([-0.3, -0.5, -0.7]);
    // A tube's walls are under the street, not in it.
    expect(plan.walls[1].points).toHaveLength(5);
    expect(plan.floors[0].drops).toEqual([[0.5, 0.5, 0, 0, 0], [0.5, 0.5, 0, 0, 0]]);
  });
});
