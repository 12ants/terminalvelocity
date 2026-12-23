import { describe, expect, it } from 'vitest';
import { ElevationSampler, type WorldElevation } from '@/world/terrain/elevation';
import { gradeElevationUnderRoads, isGradedRoad, type GradedRoad } from '@/world/terrain/gradedStreets';
import { joinedLines } from '@/world/terrain/roadGrading';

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

/** Flat ground with a hummock every 48 m along x, a metre high: the terrain model's noise. */
function hummocks(cellSize = 8, columns = 101, rows = 41): WorldElevation {
  const heights = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      heights[row * columns + column] = Math.sin((column * cellSize * 2 * Math.PI) / 48);
    }
  }
  return { minX: -400, minZ: -160, cellSize, columns, rows, heights };
}

/** The largest change of grade along z = 0 between x0 and x1, per metre: what a driver
 * feels as a bump. */
function roughness(sampler: ElevationSampler, x0: number, x1: number): number {
  let worst = 0;
  for (let x = x0 + 4; x <= x1 - 4; x += 4) {
    const bend = sampler.heightAt(x + 4, 0) - 2 * sampler.heightAt(x, 0) + sampler.heightAt(x - 4, 0);
    worst = Math.max(worst, Math.abs(bend) / 16);
  }
  return worst;
}

describe('gradeElevationUnderRoads', () => {
  it('lays a motorway flatter over small bumps than a residential street, and flattens both', () => {
    const ground = hummocks();
    const line: Array<[number, number]> = [[-380, 0], [380, 0]];
    const street = new ElevationSampler(gradeElevationUnderRoads(ground, [{ kind: 'residential', width: 8, points: line.map(([x, z]) => ({ x, z })) }]), 1);
    const motorway = new ElevationSampler(gradeElevationUnderRoads(ground, [{ kind: 'motorway', width: 12, points: line.map(([x, z]) => ({ x, z })) }]), 1);
    const before = roughness(new ElevationSampler(ground, 1), -300, 300);
    expect(roughness(street, -300, 300)).toBeLessThan(before * 0.15);
    expect(roughness(motorway, -300, 300)).toBeLessThan(roughness(street, -300, 300));
    // Flat over the hummocks, not just smoother: within a few centimetres of their mean.
    for (const x of [-200, -100, 0, 100, 200]) {
      expect(Math.abs(street.heightAt(x, 0))).toBeLessThan(0.2);
      expect(Math.abs(motorway.heightAt(x, 0))).toBeLessThan(0.08);
    }
  });

  it('grades a road split into two ways as the one road, with no bump where they meet', () => {
    const ground = hummocks();
    const whole = new ElevationSampler(gradeElevationUnderRoads(ground, [{ kind: 'motorway', width: 12, points: [{ x: -380, z: 0 }, { x: 380, z: 0 }] }]), 1);
    const split = new ElevationSampler(gradeElevationUnderRoads(ground, [
      { kind: 'motorway', width: 12, points: [{ x: -380, z: 0 }, { x: 12, z: 0 }] },
      // Drawn the other way, as OSM ways often are.
      { kind: 'motorway', width: 12, points: [{ x: 380, z: 0 }, { x: 12, z: 0 }] },
    ]), 1);
    for (const x of [-100, 0, 12, 20, 100]) expect(split.heightAt(x, 0)).toBeCloseTo(whole.heightAt(x, 0), 3);
  });

  it('leaves a motorway where it was graded when a street crosses it', () => {
    const ground = hummocks();
    const motorway: GradedRoad = { kind: 'motorway', width: 12, points: [{ x: -380, z: 0 }, { x: 380, z: 0 }] };
    const alone = new ElevationSampler(gradeElevationUnderRoads(ground, [motorway]), 1);
    const crossed = new ElevationSampler(gradeElevationUnderRoads(ground, [
      motorway,
      { kind: 'residential', width: 8, points: [{ x: 6, z: -150 }, { x: 6, z: 150 }] },
    ]), 1);
    // To the centimetre: the settling hears the side street out before the motorway's last word.
    for (const x of [-20, 0, 6, 12, 30]) expect(crossed.heightAt(x, 0)).toBeCloseTo(alone.heightAt(x, 0), 2);
  });

  it('keeps every street of a block on a hillside level across on the coarse default grid', () => {
    // Cells of 64 m and streets 80 m apart both ways: each node is near several of them, and
    // on the nearest one's height alone the triangles between leaned across the others.
    const grid = hillside(64, 13, 13);
    const at = [-150, -70, 10, 90, 170];
    const along = (line: number): GradedRoad[] => [street([[-200, line], [200, line]]), street([[line, -200], [line, 200]])];
    const after = new ElevationSampler(gradeElevationUnderRoads(grid, at.flatMap(along)), 1);
    const before = new ElevationSampler(grid, 1);
    const falls = (sampler: ElevationSampler) => at.flatMap((line) => [-120, -40, 30, 110].map((x) => crossFall(sampler, x, line, 4, 0) / 8));
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    expect(mean(falls(before))).toBeCloseTo(0.2, 2);
    // Not level: the streets up the hill between them have to climb it.
    expect(mean(falls(after))).toBeLessThan(0.11);
    // And the hill is still a hill.
    expect(after.heightAt(10, 170) - after.heightAt(10, -150)).toBeGreaterThan(50);
  });

  it('breaks the grade of each of several streets at a slant to the coarse grid less than the ground does', () => {
    const grid = hummocks(64, 13, 13);
    for (let node = 0; node < grid.heights.length; node += 1) grid.heights[node] = ((node * 7919) % 11) * 0.6;
    // Alongside each other 45 m apart, so every node is near two of them, and one across.
    const offsets = [-65, -20, 25, 70];
    const net = [...offsets.map((offset) => street([[-300, offset - 150], [300, offset + 150]])), street([[-120, 300], [150, -300]])];
    const bends = (sampler: ElevationSampler) => {
      const all: number[] = [];
      for (const offset of offsets) for (let x = -200; x <= 200; x += 2) {
        const height = (at: number) => sampler.heightAt(x + at, (x + at) / 2 + offset);
        all.push(Math.abs(height(4) - 2 * height(0) + height(-4)) / 4);
      }
      return all.reduce((sum, value) => sum + value, 0) / all.length;
    };
    expect(bends(new ElevationSampler(gradeElevationUnderRoads(grid, net), 1))).toBeLessThan(bends(new ElevationSampler(grid, 1)) / 8);
  });

  it('joins ways end to end only where two meet and carry straight on', () => {
    const way = (points: Array<[number, number]>, kind = 'motorway'): GradedRoad => ({ kind, width: 10, points: points.map(([x, z]) => ({ x, z })) });
    // Straight on, one drawn backwards: one line through all three points.
    const straight = joinedLines([way([[0, 0], [50, 0]]), way([[100, 2], [50, 0]])]);
    expect(straight).toHaveLength(1);
    expect(straight[0].points.map((point) => point.x)).toEqual([0, 50, 100]);
    // A right angle is a corner, not one road.
    expect(joinedLines([way([[0, 0], [50, 0]]), way([[50, 0], [50, 50]])])).toHaveLength(2);
    // Three ends at one node is a junction.
    expect(joinedLines([way([[0, 0], [50, 0]]), way([[50, 0], [100, 0]]), way([[50, 0], [100, 10]])])).toHaveLength(3);
    // A ring road of two ways comes back as one line, every point of it once but the one
    // it was entered at.
    const ring = Array.from({ length: 17 }, (_, at): [number, number] => [Math.round(Math.cos(at * Math.PI / 8) * 100), Math.round(Math.sin(at * Math.PI / 8) * 100)]);
    const loop = joinedLines([way(ring.slice(0, 9)), way(ring.slice(8))]);
    expect(loop).toHaveLength(1);
    expect(loop[0].points).toHaveLength(17);
  });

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
      expect(crossFall(after, x, z, 4, angle)).toBeLessThan(0.05);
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
    for (let at = 0; at < grid.heights.length; at += 1) {
      const z = grid.minZ + Math.floor(at / grid.columns) * grid.cellSize;
      // Under the street and its flat apron a node may be cut deeper; out in the blend,
      // where the cliff is, no further than the street's tier allows.
      const limit = Math.abs(z) <= 4 + 1.1 * grid.cellSize ? 12 : 6;
      expect(Math.abs(graded.heights[at] - grid.heights[at])).toBeLessThanOrEqual(limit + 1e-4);
    }
  });

  it('keeps two streets a block apart on different levels each level across', () => {
    // Two streets 34 m apart along a 20% hillside, 6.8 m between them, off the 16 m grid's
    // rows. An even share of both at the nodes between tilted the lower one 1.4 m across
    // its 8 m, and the upper 0.75 m.
    const grid = hillside();
    const graded = new ElevationSampler(gradeElevationUnderRoads(grid, [
      street([[-200, 3], [200, 3]]),
      street([[-200, 37], [200, 37]]),
    ]), 1);
    for (const x of [-100, 0, 100]) {
      expect(crossFall(graded, x, 3, 4, 0)).toBeLessThan(0.25);
      expect(crossFall(graded, x, 37, 4, 0)).toBeLessThan(0.05);
    }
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
