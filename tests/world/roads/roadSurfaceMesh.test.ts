import { describe, expect, it } from 'vitest';

import { ringsToPaths, type Polygon } from '@/world/roads/polygonOps';
import { buildSurfaceGeometry, mergedTriangles, tileTriangles, triangulateOnGround, type SurfaceGround } from '@/world/roads/roadSurfaceMesh';

const square = (x0: number, z0: number, size: number): Polygon => ({
  outer: [{ x: x0, z: z0 }, { x: x0 + size, z: z0 }, { x: x0 + size, z: z0 + size }, { x: x0, z: z0 + size }],
  holes: [],
});

const flat: SurfaceGround = { heightAt: () => 0.05, contoursIn: () => [] };

/** Everything east of `x`, closed far outside anything a test lays. */
const eastOf = (x: number) => [{ x, z: -500 }, { x: 500, z: -500 }, { x: 500, z: 500 }, { x, z: 500 }];

/** A bank across the plane: level at 0.05 up to x = 20, rising to 0.65 at x = 23, level after. */
const bank: SurfaceGround = {
  heightAt: (x) => 0.05 + 0.6 * Math.min(1, Math.max(0, (x - 20) / 3)),
  contoursIn: () => ringsToPaths([eastOf(20), eastOf(23)]),
};

function triangles(geometry: NonNullable<ReturnType<typeof buildSurfaceGeometry>>) {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  const list: Array<[number, number, number]> = [];
  for (let at = 0; at < index.count; at += 3) list.push([index.getX(at), index.getX(at + 1), index.getX(at + 2)]);
  return { position, list };
}

function planArea({ position, list }: ReturnType<typeof triangles>): number {
  let area = 0;
  for (const [a, b, c] of list) {
    area += Math.abs((position.getX(b) - position.getX(a)) * (position.getZ(c) - position.getZ(a))
      - (position.getZ(b) - position.getZ(a)) * (position.getX(c) - position.getX(a))) / 2;
  }
  return area;
}

describe('buildSurfaceGeometry', () => {
  it('lays a square over flat ground as two triangles at the ground height', () => {
    const geometry = buildSurfaceGeometry([square(0, 0, 10)], flat)!;
    const { position, list } = triangles(geometry);
    expect(list).toHaveLength(2);
    for (let index = 0; index < position.count; index += 1) expect(position.getY(index)).toBeCloseTo(0.05, 6);
    // Facing up.
    const normal = geometry.getAttribute('normal');
    for (let index = 0; index < normal.count; index += 1) expect(normal.getY(index)).toBeCloseTo(1, 5);
  });

  it('carries the road shader attributes of an unpainted surface', () => {
    const geometry = buildSurfaceGeometry([square(0, 0, 10)], flat)!;
    const uv = geometry.getAttribute('aRoadUV');
    const paint = geometry.getAttribute('aRoadPaint');
    expect(geometry.getAttribute('aRoadSide').count).toBe(uv.count);
    for (let index = 0; index < uv.count; index += 1) {
      expect(uv.getY(index)).toBe(0);
      expect(uv.getZ(index)).toBe(1);
      expect(paint.getX(index)).toBe(0);
      expect(paint.getZ(index)).toBe(1);
    }
  });

  it('has nothing to draw for no polygons', () => {
    expect(buildSurfaceGeometry([], flat)).toBeNull();
    expect(buildSurfaceGeometry([{ outer: [{ x: 0, z: 0 }, { x: 1, z: 0 }], holes: [] }], flat)).toBeNull();
  });

  it('leaves no slit where three points of an outline are nearly in a line across the road', () => {
    // From the asphalt round Sergels torg: the line from the first point to the third passes
    // three millimetres from the second.
    const outer = [
      { x: 0, z: 0 }, { x: 1.41, z: -11.2 }, { x: 1.54, z: -12.19 }, { x: 1, z: -14 }, { x: 9, z: -9 }, { x: 9, z: -1 },
    ];
    for (const ring of [outer, [...outer].reverse()]) {
      const { list } = triangles(buildSurfaceGeometry([{ outer: ring, holes: [] }], flat)!);
      const open = new Set<string>();
      for (const [a, b, c] of list) for (const [from, to] of [[a, b], [b, c], [c, a]]) if (!open.delete(`${to}|${from}`)) open.add(`${from}|${to}`);
      // Only the outline's own edges have a triangle on one side.
      expect(open.size).toBe(outer.length);
    }
  });

  it('leaves a hole open', () => {
    const ring: Polygon = { ...square(0, 0, 30), holes: [square(10, 10, 10).outer.slice().reverse()] };
    const drawn = triangles(buildSurfaceGeometry([ring], flat)!);
    for (const [a, b, c] of drawn.list) {
      const cx = (drawn.position.getX(a) + drawn.position.getX(b) + drawn.position.getX(c)) / 3;
      const cz = (drawn.position.getZ(a) + drawn.position.getZ(b) + drawn.position.getZ(c)) / 3;
      expect(cx > 10 && cx < 20 && cz > 10 && cz < 20).toBe(false);
    }
    expect(planArea(drawn)).toBeCloseTo(800, 3);
  });

  it('cuts the surface along a bank so every triangle lies on the ground', () => {
    const drawn = triangles(buildSurfaceGeometry([square(0, 0, 40)], bank)!);
    const { position, list } = drawn;
    expect(list.length).toBeGreaterThan(2);
    // All of it is still there.
    expect(planArea(drawn)).toBeCloseTo(1600, 2);
    for (const [a, b, c] of list) {
      // No triangle lies across either bend of the ground: on one side of each or on it.
      for (const at of [20, 23]) {
        const sides = [a, b, c].map((corner) => Math.sign(Math.round((position.getX(corner) - at) * 100)));
        expect(sides.includes(1) && sides.includes(-1)).toBe(false);
      }
      // So the middle of it, and of each of its edges, is on the ground.
      const points = [
        [a, b, c], [a, b], [b, c], [c, a],
      ].map((corners) => [
        corners.reduce((sum, corner) => sum + position.getX(corner), 0) / corners.length,
        corners.reduce((sum, corner) => sum + position.getY(corner), 0) / corners.length,
      ]);
      for (const [x, y] of points) expect(Math.abs(y - bank.heightAt(x, 0))).toBeLessThan(0.002);
    }
  });

  it('puts the same vertices on the seam between two pieces cut on the same bank', () => {
    const seam = (polygon: Polygon) => {
      const { x, z } = triangulateOnGround([polygon], bank);
      return [...new Set(x.filter((_, index) => Math.abs(z[index] - 40) < 1e-9).map((value) => value.toFixed(2)))].sort();
    };
    const below = seam(square(0, 0, 40));
    expect(seam(square(0, 40, 40))).toEqual(below);
    expect(below).toContain('20.00');
    expect(below).toContain('23.00');
  });

  it('cuts a tile once for one ground and again when the ground under it changes', () => {
    const tile = { box: { minX: 0, minZ: 0, maxX: 40, maxZ: 40 } };
    let asked = 0;
    const counting: SurfaceGround = { heightAt: bank.heightAt, contoursIn: (box) => { asked += 1; return bank.contoursIn(box); } };
    const first = tileTriangles(tile, 'carriageway', [square(0, 0, 40)], counting, 7);
    expect(tileTriangles(tile, 'carriageway', [square(0, 0, 40)], counting, 7)).toBe(first);
    expect(asked).toBe(1);
    expect(tileTriangles(tile, 'carriageway', [square(0, 0, 40)], counting, 8)).not.toBe(first);
    expect(tileTriangles(tile, 'paths', [square(0, 0, 40)], counting, 8)).not.toBe(first);
    expect(asked).toBe(3);
    const both = mergedTriangles([first, first]);
    expect(both.x).toHaveLength(first.x.length * 2);
    expect(Math.max(...both.indices)).toBe(both.x.length - 1);
  });
});
