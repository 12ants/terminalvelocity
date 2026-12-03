import { describe, expect, it } from 'vitest';
import { minAreaOrientedRect, polygonArea, type OrientedRect } from '@/world/orientedRect';
import type { LocalPoint } from '@/world/types';

const ring = (points: Array<[number, number]>): LocalPoint[] => points.map(([x, z]) => ({ x, z }));

const closeTo = (actual: number, expected: number, epsilon = 1e-6) => {
  expect(Math.abs(actual - expected)).toBeLessThan(epsilon);
};

/** Every point of `points` lies within the rectangle, in the rectangle's own frame. */
function expectEncloses(rect: OrientedRect, points: readonly LocalPoint[]): void {
  const cos = Math.cos(-rect.angle);
  const sin = Math.sin(-rect.angle);
  const centerU = rect.center.x * cos - rect.center.z * sin;
  const centerV = rect.center.x * sin + rect.center.z * cos;
  for (const p of points) {
    const u = p.x * cos - p.z * sin;
    const v = p.x * sin + p.z * cos;
    expect(Math.abs(u - centerU)).toBeLessThanOrEqual(rect.halfWidth + 1e-6);
    expect(Math.abs(v - centerV)).toBeLessThanOrEqual(rect.halfDepth + 1e-6);
  }
}

describe('polygonArea', () => {
  it('is the area of a unit square', () => {
    closeTo(polygonArea(ring([[0, 0], [1, 0], [1, 1], [0, 1]])), 1);
  });

  it('is half the area of a right triangle', () => {
    closeTo(polygonArea(ring([[0, 0], [2, 0], [0, 2]])), 2);
  });

  it('ignores winding order', () => {
    const ccw = ring([[0, 0], [1, 0], [1, 1], [0, 1]]);
    const cw = [...ccw].reverse();
    closeTo(polygonArea(cw), polygonArea(ccw));
  });
});

describe('minAreaOrientedRect', () => {
  it('is axis-aligned for an axis-aligned square', () => {
    const rect = minAreaOrientedRect(ring([[0, 0], [1, 0], [1, 1], [0, 1]]));
    closeTo(rect.angle, 0);
    closeTo(rect.center.x, 0.5);
    closeTo(rect.center.z, 0.5);
    closeTo(rect.halfWidth, 0.5);
    closeTo(rect.halfDepth, 0.5);
  });

  it('matches the sides of a 4x2 rectangle', () => {
    const rect = minAreaOrientedRect(ring([[0, 0], [4, 0], [4, 2], [0, 2]]));
    closeTo(rect.angle, 0);
    closeTo(rect.halfWidth, 2);
    closeTo(rect.halfDepth, 1);
  });

  it('recovers the rotation of a diamond (a square turned 45 degrees)', () => {
    const rect = minAreaOrientedRect(ring([[0, 1], [1, 0], [0, -1], [-1, 0]]));
    closeTo(rect.center.x, 0);
    closeTo(rect.center.z, 0);
    // A square: both half-extents equal, and the area is the diamond's (side sqrt 2).
    closeTo(rect.halfWidth, rect.halfDepth);
    closeTo(4 * rect.halfWidth * rect.halfDepth, 2);
  });

  it('encloses every point of an irregular convex polygon', () => {
    const points = ring([[0, 0], [3, 0], [4, 2], [2, 3], [-1, 1]]);
    const rect = minAreaOrientedRect(points);
    expectEncloses(rect, points);
    // The rectangle is no smaller than the polygon it encloses.
    expect(4 * rect.halfWidth * rect.halfDepth).toBeGreaterThanOrEqual(polygonArea(points) - 1e-6);
  });

  it('falls back to a small box for a single point', () => {
    const rect = minAreaOrientedRect(ring([[2, 3]]));
    closeTo(rect.center.x, 2);
    closeTo(rect.center.z, 3);
    closeTo(rect.angle, 0);
    closeTo(rect.halfWidth, 0.1);
    closeTo(rect.halfDepth, 0.1);
  });

  it('is a thin box for two points', () => {
    const rect = minAreaOrientedRect(ring([[0, 0], [2, 0]]));
    closeTo(rect.center.x, 1);
    closeTo(rect.center.z, 0);
    closeTo(rect.halfWidth, 1);
    closeTo(rect.halfDepth, 0.1);
  });
});