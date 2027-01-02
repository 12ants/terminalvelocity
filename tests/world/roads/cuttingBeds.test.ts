import { describe, expect, it } from 'vitest';

import { cuttingBedsJob } from '@/world/roads/cuttingBeds';
import { polygonArea, ringsToPaths, type Polygon } from '@/world/roads/polygonOps';
import type { SidewalkPiece } from '@/world/roads/sidewalks';
import type { TunnelPlan } from '@/world/roads/tunnelPlan';

function run<T>(job: Generator<void, T, void>): T {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

const square = (minX: number, minZ: number, maxX: number, maxZ: number): Polygon => ({
  outer: [{ x: minX, z: minZ }, { x: maxX, z: minZ }, { x: maxX, z: maxZ }, { x: minX, z: maxZ }], holes: [],
});
const box = { minX: -50, minZ: -50, maxX: 50, maxZ: 50 };

/** A road 6 m wide along z, 1 m down, its shoulders 1 m wide; the ground opened `minX` to `maxX`. */
const dug = (minX: number, maxX: number, drops?: [number[], number[]]) => ({
  cuttings: ringsToPaths([square(minX, -20, maxX, 20).outer]),
  floors: [{ kind: 'cutting', roadId: 'a', points: [{ x: 0, z: -20 }, { x: 0, z: 20 }], heights: [-1, -1], halfWidth: 4, roadHalfWidth: 3, ...(drops ? { drops } : {}) }],
  walls: [],
  corners: [],
}) as unknown as Pick<TunnelPlan, 'cuttings' | 'floors' | 'walls' | 'corners'>;

const extent = (pieces: readonly SidewalkPiece[]) => {
  const x = pieces.flatMap(({ top }) => top.x);
  const y = pieces.flatMap(({ top }) => top.y);
  return { minX: Math.min(...x), maxX: Math.max(...x), low: Math.min(...y), high: Math.max(...y) };
};

describe('what is left open over a cutting', () => {
  it('is nothing where lanes and shoulders cover it', () => {
    expect(run(cuttingBedsJob(dug(-4, 4), [], [], () => 0, () => 0))).toEqual([]);
  });

  it('is paved from the shoulder up to the ground', () => {
    const pieces = run(cuttingBedsJob(dug(-4, 6), [], [], () => 0, () => 0));
    expect(pieces).toHaveLength(1);
    const { minX, maxX, low, high } = extent(pieces);
    // In under what is either side of it, or the sky showed along the joint.
    expect(minX).toBeLessThan(4);
    expect(maxX).toBeGreaterThan(6);
    expect(low).toBeCloseTo(-1, 1);
    expect(high).toBeCloseTo(0, 1);
  });

  it('is not paved where a pavement or a street lies', () => {
    const over = square(3, -30, 8, 30);
    expect(polygonArea(over)).toBe(300);
    expect(run(cuttingBedsJob(dug(-4, 6), [], [over], () => 0, () => 0))).toEqual([]);
    expect(run(cuttingBedsJob(dug(-4, 6), [{ box, carriageway: [over], cobble: [], gravel: [] }], [], () => -1, () => -1))).toEqual([]);
  });

  it('is paved over a shoulder let down under a street that is not there', () => {
    const pieces = run(cuttingBedsJob(dug(-4, 4, [[0, 0], [0.5, 0.5]]), [], [], () => 0, () => 0));
    expect(pieces).toHaveLength(1);
    // Its +1 side, which is toward -x on a road that runs along +z.
    expect(extent(pieces).maxX).toBeLessThan(-2.5);
  });
});

describe('a street that ends over a cutting', () => {
  const street = { box, carriageway: [square(-30, -30, 30, 0)], cobble: [], gravel: [] };

  it('goes down from its edge in a slope, beside the lanes and not in them', () => {
    const pieces = run(cuttingBedsJob(dug(-4, 4), [street], [], () => 0, () => 0));
    expect(pieces).toHaveLength(2);
    const { low, high } = extent(pieces);
    expect(high).toBeGreaterThan(-0.1);
    expect(low).toBeCloseTo(-1, 1);
    for (const x of pieces.flatMap(({ top }) => top.x)) expect(Math.abs(x)).toBeGreaterThan(2.9);
  });

  it('has none under what is road between two roads', () => {
    expect(run(cuttingBedsJob(dug(-4, 4), [street], [square(-30, -10, 30, 10)], () => 0, () => 0))).toEqual([]);
  });

  it('has none where a bridge begins there, or where there is no step', () => {
    const deck = ringsToPaths([square(-30, -10, 30, 10).outer]);
    expect(run(cuttingBedsJob(dug(-4, 4), [street], [], () => 0, () => 0, deck))).toEqual([]);
    expect(run(cuttingBedsJob(dug(-4, 4), [street], [], () => 0, () => -1))).toEqual([]);
  });
});
