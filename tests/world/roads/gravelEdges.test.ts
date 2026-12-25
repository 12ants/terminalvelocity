import { describe, expect, it } from 'vitest';

import { gravelEdges } from '@/world/roads/gravelEdges';
import { polygonArea, toPolygons } from '@/world/roads/polygonOps';
import type { SurfaceWay } from '@/world/roads/roadSurface';
import { buildSurfaceGeometry, surfaceGeometry, triangulateOnGround } from '@/world/roads/roadSurfaceMesh';

const way = (points: SurfaceWay['points'], halfWidth: number, layer: SurfaceWay['layer'] = 'gravel'): SurfaceWay => ({ points, halfWidth, layer, pavement: 0 });
const road = way([{ x: -200, z: 0 }, { x: 200, z: 0 }], 2.25);
const box = { minX: -48, minZ: -48, maxX: 48, maxZ: 48 };
const strip = { outer: [{ x: -48, z: -2.25 }, { x: 48, z: -2.25 }, { x: 48, z: 2.25 }, { x: -48, z: 2.25 }], holes: [] };

describe('gravelEdges', () => {
  it('is all gravel along the middle and nothing at the edge, rising between', () => {
    const { outAt } = gravelEdges([road]);
    expect(outAt(10, 0)).toBe(0);
    expect(outAt(10, 1)).toBe(0);
    expect(outAt(10, 2.25)).toBeCloseTo(1, 6);
    expect(outAt(10, -2.25)).toBeCloseTo(1, 6);
    expect(outAt(10, 1.9)).toBeGreaterThan(outAt(10, 1.6));
    expect(outAt(10, 9)).toBe(1);
  });

  it('leaves a footpath a middle, and asphalt alone', () => {
    const { outAt } = gravelEdges([way(road.points, 0.6), way([{ x: 0, z: 30 }, { x: 50, z: 30 }], 3, 'carriageway')]);
    expect(outAt(10, 0.2)).toBe(0);
    expect(outAt(10, 0.6)).toBeCloseTo(1, 6);
    expect(outAt(10, 30)).toBe(1);
  });

  it('has no edge across the middle of a crossing', () => {
    const { outAt, coresIn } = gravelEdges([road, way([{ x: 0, z: -40 }, { x: 0, z: 40 }], 2.25)]);
    for (let z = -20; z <= 20; z += 1) expect(outAt(0, z)).toBe(0);
    const cores = toPolygons(coresIn(box));
    expect(cores).toHaveLength(1);
    expect(polygonArea(cores[0])).toBeLessThan((104 + 80) * 2.6);
  });

  it('gives the surface corners between its edges, and does not thin it at a tile\'s seam', () => {
    const edges = gravelEdges([road]);
    const flat = { heightAt: () => 0, contoursIn: () => [] };
    const plain = buildSurfaceGeometry([strip], flat)!;
    const geometry = surfaceGeometry(triangulateOnGround([strip], { ...flat, contoursIn: edges.coresIn }, box), edges.outAt)!;
    const position = geometry.getAttribute('position');
    const uv = geometry.getAttribute('aRoadUV');
    expect(plain.getAttribute('aRoadUV').getY(0)).toBe(0);
    let atSeam = 0;
    for (let index = 0; index < position.count; index += 1) {
      const across = Math.abs(position.getZ(index));
      expect(uv.getY(index)).toBeCloseTo(across > 2 ? 1 : 0, 1);
      if (Math.abs(position.getX(index)) > 47.9 && across < 2) atSeam += 1;
    }
    expect(atSeam).toBeGreaterThanOrEqual(4);
  });
});
