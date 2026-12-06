import { describe, expect, it } from 'vitest';
import { ElevationSampler, type WorldElevation } from '@/world/terrain/elevation';
import { gradeElevationUnderRoads, isGradedRoad, type GradedRoad } from '@/world/terrain/roadGrading';

/** A hillside rising toward +z at 20%: the worst case for a street's cross-section. */
function hillside(cellSize = 16, columns = 41, rows = 41): WorldElevation {
  const heights = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) heights[row * columns + column] = row * cellSize * 0.2;
  }
  return { minX: -320, minZ: -320, cellSize, columns, rows, heights };
}

const street = (points: Array<[number, number]>, extra: Partial<GradedRoad> = {}): GradedRoad => ({
  kind: 'residential',
  width: 8,
  points: points.map(([x, z]) => ({ x, z })),
  ...extra,
});

/** How far a street's two edges stand from each other, across it. */
function crossFall(sampler: ElevationSampler, x: number, z: number, halfWidth: number, angle: number): number {
  const nx = -Math.sin(angle);
  const nz = Math.cos(angle);
  return Math.abs(sampler.heightAt(x + nx * halfWidth, z + nz * halfWidth) - sampler.heightAt(x - nx * halfWidth, z - nz * halfWidth));
}

describe('gradeElevationUnderRoads', () => {
  it('levels a street running across a hillside from side to side', () => {
    const before = new ElevationSampler(hillside(), 1);
    // Along x, across the slope: 20% fall between its two edges before.
    const road = street([[-200, 3], [200, 3]]);
    expect(crossFall(before, 0, 3, 4, 0)).toBeGreaterThan(1.4);
    const after = new ElevationSampler(gradeElevationUnderRoads(hillside(), [road]), 1);
    for (const x of [-120, -33, 0, 41, 118]) expect(crossFall(after, x, 3, 4, 0)).toBeLessThan(0.05);
  });

  it('levels a street cutting the lattice on a diagonal', () => {
    const road = street([[-200, -150], [150, 200]]);
    const after = new ElevationSampler(gradeElevationUnderRoads(hillside(), [road]), 1);
    const angle = Math.atan2(350, 350);
    for (const along of [-100, 0, 90]) {
      const x = -25 + along * Math.cos(angle);
      const z = 25 + along * Math.sin(angle);
      expect(crossFall(after, x, z, 4, angle)).toBeLessThan(0.15);
    }
  });

  it('leaves the ground away from a street as it was', () => {
    const grid = hillside();
    const graded = gradeElevationUnderRoads(grid, [street([[-200, -200], [200, -200]])]);
    const far = (320 + 100) / 16 * 41;
    expect(graded.heights[Math.floor(far)]).toBe(grid.heights[Math.floor(far)]);
    for (let column = 0; column < grid.columns; column += 1) {
      const node = 35 * grid.columns + column;
      expect(graded.heights[node]).toBe(grid.heights[node]);
    }
  });

  it('does not touch the grid it was given', () => {
    const grid = hillside();
    const copy = grid.heights.slice();
    gradeElevationUnderRoads(grid, [street([[-200, 3], [200, 3]])]);
    expect(Array.from(grid.heights)).toEqual(Array.from(copy));
  });

  it('keeps a street on the hill it climbs', () => {
    const grid = hillside();
    const after = new ElevationSampler(gradeElevationUnderRoads(grid, [street([[0, -200], [0, 200]])]), 1);
    const before = new ElevationSampler(grid, 1);
    expect(after.heightAt(0, 100)).toBeCloseTo(before.heightAt(0, 100), 0);
    expect(after.heightAt(0, 100)).toBeGreaterThan(after.heightAt(0, -100) + 30);
  });

  it('never moves the ground more than a cliff-side street may', () => {
    const grid = hillside();
    for (let at = 0; at < grid.heights.length; at += 1) if (at % grid.columns > 20) grid.heights[at] += 40;
    const graded = gradeElevationUnderRoads(grid, [street([[-200, 0], [200, 0]])]);
    for (let at = 0; at < grid.heights.length; at += 1) expect(Math.abs(graded.heights[at] - grid.heights[at])).toBeLessThanOrEqual(4.0001);
  });

  it('grades both tiers and keeps the inner seam on the outer edges', () => {
    const outer = hillside();
    const innerColumns = 41;
    const inner = {
      minX: -160, minZ: -160, cellSize: 8, columns: innerColumns, rows: innerColumns,
      heights: new Float32Array(innerColumns * innerColumns),
    };
    // The same hillside, from the inner grid's own nodes.
    for (let row = 0; row < innerColumns; row += 1) {
      for (let column = 0; column < innerColumns; column += 1) inner.heights[row * innerColumns + column] = (inner.minZ + row * 8 + 320) * 0.2;
    }
    const grid: WorldElevation = { ...outer, inner };
    const graded = gradeElevationUnderRoads(grid, [street([[-200, 3], [200, 3]])]);
    const sampler = new ElevationSampler(graded, 1);
    for (const x of [-60, 0, 70]) expect(crossFall(sampler, x, 3, 4, 0)).toBeLessThan(0.05);
    expect(graded.inner).toBeDefined();
    // The seam: an inner perimeter node is the outer edge's interpolation.
    const edge = graded.inner!.heights[0];
    const outerRow = Math.round((graded.inner!.minZ - graded.minZ) / graded.cellSize);
    const outerColumn = Math.round((graded.inner!.minX - graded.minX) / graded.cellSize);
    expect(edge).toBeCloseTo(graded.heights[outerRow * graded.columns + outerColumn], 4);
  });

  it('returns the same grid when no street reaches it', () => {
    const grid = hillside();
    expect(gradeElevationUnderRoads(grid, [street([[5000, 5000], [5200, 5000]])])).toBe(grid);
    expect(gradeElevationUnderRoads(grid, [])).toBe(grid);
  });
});

describe('isGradedRoad', () => {
  it('grades streets, not paths, bridges or tunnels', () => {
    expect(isGradedRoad(street([[0, 0], [10, 0]]))).toBe(true);
    expect(isGradedRoad(street([[0, 0], [10, 0]], { kind: 'footway' }))).toBe(false);
    expect(isGradedRoad(street([[0, 0], [10, 0]], { kind: 'pedestrian', pedestrian: true }))).toBe(true);
    expect(isGradedRoad(street([[0, 0], [10, 0]], { structure: 'bridge' }))).toBe(false);
    expect(isGradedRoad(street([[0, 0], [10, 0]], { structure: 'tunnel' }))).toBe(false);
    expect(isGradedRoad(street([[0, 0]]))).toBe(false);
  });
});
