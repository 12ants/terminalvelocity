// Vitest suite for the bends of the road network (src/world/roads/roadCurves.ts): that a
// bend is rounded where one way ends and the next begins, that what met still meets, and
// that crossings on other levels and the profiles' own node snap are left alone.
// Run: pnpm test
import { describe, expect, it } from 'vitest';
import { roundRoadBendsJob } from '@/world/roads/roadCurves';
import type { LocalPoint, WorldRoad } from '@/world/types';

const road = (id: string, points: Array<[number, number]>, extra: Partial<WorldRoad> = {}): WorldRoad => ({
  id, kind: 'minor', width: 6, points: points.map(([x, z]) => ({ x, z })), ...extra,
});

const round = (...roads: WorldRoad[]) => {
  const job = roundRoadBendsJob(roads);
  while (!job.next().done) { /* no frames here */ }
  return roads;
};

const turn = (a: LocalPoint, b: LocalPoint, c: LocalPoint) => Math.abs(Math.atan2(
  (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x),
  (b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z),
)) * 180 / Math.PI;
const sharpest = (points: readonly LocalPoint[]) => Math.max(...points.slice(1, -1).map((point, index) => turn(points[index], point, points[index + 2])));
const last = (way: WorldRoad) => way.points[way.points.length - 1];
const start = (way: WorldRoad) => way.points[0];

describe('roundRoadBendsJob', () => {
  // 40 degrees between two ways that carry on into each other.
  const bend = (): [WorldRoad, WorldRoad] => [road('in', [[-60, 0], [0, 0]]), road('out', [[0, 0], [46, 38.6]])];

  it('rounds a bend that falls between two ways as one along a way', () => {
    const [a, b] = round(...bend());
    expect(last(a)).toEqual(start(b));
    expect(sharpest([...a.points, ...b.points.slice(1)])).toBeLessThan(15);
    // On the inside of the corner, and near where the map has it.
    expect(Math.hypot(start(b).x, start(b).z)).toBeGreaterThan(0.5);
    expect(Math.hypot(start(b).x, start(b).z)).toBeLessThanOrEqual(2 + 1e-6);
  });

  it('does so whichever way each is drawn', () => {
    const [a, b] = bend();
    b.points = [...b.points].reverse();
    round(a, b);
    expect(last(a)).toEqual(last(b));
    expect(sharpest([...a.points, ...[...b.points].reverse().slice(1)])).toBeLessThan(15);
  });

  it('takes a side street that ends there along with it', () => {
    const [a, b] = bend();
    const side = road('side', [[0, 0], [10, -50]]);
    round(a, b, side);
    expect(start(side)).toEqual(start(b));
    expect(last(side)).toEqual({ x: 10, z: -50 });
  });

  it('leaves a street corner, a straight joint and a dead end where they are', () => {
    const [a, b] = round(road('a', [[-60, 0], [0, 0]]), road('b', [[0, 0], [0, 60]]));
    expect(a.points).toEqual([{ x: -60, z: 0 }, { x: 0, z: 0 }]);
    expect(b.points).toEqual([{ x: 0, z: 0 }, { x: 0, z: 60 }]);
    const [c, d] = round(road('c', [[-60, 0], [0, 0]]), road('d', [[0, 0], [60, 1]]));
    expect(last(c)).toEqual({ x: 0, z: 0 });
    expect(start(d)).toEqual({ x: 0, z: 0 });
  });

  it('moves a side street onto the curve of the way it ends on, at a vertex of both', () => {
    const main = road('main', [[-60, 0], [0, 0], [40, 40]]);
    const side = road('side', [[0, 0], [10, -50]]);
    round(main, side);
    expect(main.points).toContainEqual(start(side));
    expect(start(side)).not.toEqual({ x: 0, z: 0 });
  });

  it('does not join a way to one that passes on another level', () => {
    const deck = road('deck', [[-60, 0], [0, 0], [40, 40]], { structure: 'bridge', layer: 1 });
    const side = road('side', [[0, 0], [10, -50]]);
    round(deck, side);
    expect(start(side)).toEqual({ x: 0, z: 0 });
  });

  it('joins a street the map ends a step off the one it runs into', () => {
    const [main, side] = round(road('main', [[-60, 0], [60, 0]]), road('side', [[40, 30], [10, 1.1]]));
    expect(last(side).z).toBeCloseTo(0, 6);
    expect(main.points).toContainEqual(last(side));
    // Further off it is a dead end beside it.
    const [, beside] = round(road('main', [[-60, 0], [60, 0]]), road('side', [[40, 30], [10, 2]]));
    expect(last(beside)).toEqual({ x: 10, z: 2 });
  });

  it('joins a ramp on a layer of its own to the street it ends on, but not one ending on a bridge', () => {
    const [main, ramp] = round(road('main', [[-60, 0], [60, 0]]), road('ramp', [[40, 30], [10, 1]], { structure: 'ground', layer: 1 }));
    expect(last(ramp).z).toBeCloseTo(0, 6);
    expect(main.points).toContainEqual(last(ramp));
    const [bridge, under] = round(road('main', [[-60, 0], [60, 0]], { structure: 'bridge', layer: 1 }), road('ramp', [[40, 30], [10, 1]], { structure: 'ground' }));
    expect(last(under)).toEqual({ x: 10, z: 1 });
    expect(bridge.points).toHaveLength(2);
  });

  it('leaves an end that lies along the other road, or by the end of it, where the map has it', () => {
    const [, slip] = round(road('main', [[-60, 0], [60, 0]]), road('slip', [[60, 9], [10, 1]]));
    expect(last(slip)).toEqual({ x: 10, z: 1 });
    const [, arm] = round(road('main', [[-60, 0], [60, 0]]), road('arm', [[56, 40], [56, 1]]));
    expect(last(arm)).toEqual({ x: 56, z: 1 });
    // Further from it where the road climbs onto a bridge there.
    const near = () => road('near', [[45, 40], [45, 1]]);
    expect(last(round(road('main', [[-60, 0], [60, 0]]), near())[1]).z).toBeCloseTo(0, 6);
    const [, climbing] = round(road('main', [[-60, 0], [60, 0]]), near(), road('bridge', [[60, 0], [120, 0]], { structure: 'bridge', layer: 1 }));
    expect(last(climbing)).toEqual({ x: 45, z: 1 });
  });

  it('leaves the shapes of stairs alone', () => {
    const steps = road('steps', [[-20, 0], [0, 0]], { kind: 'path', steps: true });
    const path = road('path', [[0, 0], [20, 12]], { kind: 'path' });
    round(steps, path);
    expect(last(steps)).toEqual({ x: 0, z: 0 });
  });

  it('keeps every vertex out of the square the road profiles take for one node', () => {
    const [ring] = round(road('ring', [[0, 0], [3, 1], [5, 4], [4, 7], [1, 8], [-2, 6], [-2, 2], [0, 0]]));
    for (let index = 1; index < ring.points.length; index += 1) {
      const gap = Math.hypot(ring.points[index].x - ring.points[index - 1].x, ring.points[index].z - ring.points[index - 1].z);
      expect(gap).toBeGreaterThanOrEqual(1.1);
    }
  });

  it('cuts a wide bend of long pieces finer than two passes would', () => {
    const [wide] = round(road('wide', [[0, 0], [40, 0], [75, 20], [95, 55]]));
    expect(sharpest(wide.points)).toBeLessThan(6);
  });
});
