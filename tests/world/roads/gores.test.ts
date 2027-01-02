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
    clearOfRoad(plan, inLanes, () => false, () => 0);
    const [lip, wall, tube] = plan.walls;
    // On to the street's own edge: the ground is open that far, and the sky showed through it.
    expect(wall.lip).toBeUndefined();
    expect(wall.points[0].z).toBeCloseTo(4, 1);
    expect(wall.floor[0]).toBeCloseTo(-0.2, 1);
    expect(wall.points.slice(1).map(({ z }) => z)).toEqual([6, 10, 14]);
    expect(wall.floor.slice(1)).toEqual([-0.3, -0.5, -0.7]);
    // In the lanes only the face under the asphalt's edge, from the shoulder let down there.
    expect(lip.lip).toBe(true);
    expect(lip.points.map(({ z }) => z)).toEqual([0, 2, 6]);
    expect(lip.floor).toEqual([-0.5, -0.5, -0.5]);
    // A tube's walls are under the street, not in it.
    expect(tube.points).toHaveLength(5);
    // Let down as far as the lanes and no further, and never more than out of sight.
    const { points: stations, drops, heights } = plan.floors[0];
    expect(stations).toHaveLength(heights.length);
    stations.forEach(({ z }, at) => {
      const down = z < 4.02 ? 0.5 - z / 20 : 0;
      for (const side of drops!) expect(side[at]).toBeCloseTo(down, 2);
    });
    expect(stations.filter(({ z }) => z > 3.9 && z < 4.1)).toHaveLength(2);
  });

  it('keeps nothing of its wall in a gap closed with road, whose asphalt goes down with the two', () => {
    const points = [0, 2, 6, 10].map((z) => ({ x: 8.5, z }));
    const plan = {
      walls: [{ kind: 'cutting', points, floor: points.map(() => -1), top: points.map(() => 0) }],
      floors: [],
    } as unknown as Pick<TunnelPlan, 'walls' | 'floors'>;
    clearOfRoad(plan, () => false, (_, z) => z < 4, () => 0);
    expect(plan.walls).toHaveLength(1);
    expect(plan.walls[0].lip).toBeUndefined();
    expect(plan.walls[0].points[0].z).toBeCloseTo(4, 1);
  });

  it('has no railing on a short stretch between two of road', () => {
    const walls = (gap: number) => {
      const points = [0, 10, 10 + gap / 2, 10 + gap, 30 + gap].map((z) => ({ x: 8.5, z }));
      const plan = {
        walls: [{ kind: 'cutting', points, floor: points.map(() => -2), top: points.map(() => 0) }],
        floors: [],
      } as unknown as Pick<TunnelPlan, 'walls' | 'floors'>;
      clearOfRoad(plan, (_, z) => z < 10.5 || z > 9.5 + gap, () => false, () => 0);
      return plan.walls.filter((wall) => !wall.lip).length;
    };
    expect(walls(5)).toBe(0);
    expect(walls(20)).toBe(1);
  });
});
