import { describe, expect, it } from 'vitest';
import { areaGeometry } from '@/world/build/geometry/buildingGeometry';
import { ElevationSampler } from '@/world/terrain/elevation';
import { bentSheet, fallingRivers, withShortEdges } from '@/world/terrain/riverFall';
import { buildTerrainIndex, WATER_SURFACE_EPSILON } from '@/world/terrain/terrain';
import { buildWaterIndex, waterHeightAtXZ, waterSampleAtXZ } from '@/world/terrain/waterIndex';
import type { WorldArea } from '@/world/types';

const ground = (heightAt: (x: number, z: number) => number) => {
  const side = 65;
  const heights = new Float32Array(side * side).map((_, at) => heightAt((at % side) * 16 - 512, Math.floor(at / side) * 16 - 512));
  return buildTerrainIndex([], undefined, new ElevationSampler({ minX: -512, minZ: -512, cellSize: 16, columns: side, rows: side, heights }, 1));
};
/** A river `width` across, running along x. */
const river = (minX: number, maxX: number, extra: Partial<WorldArea> = {}): WorldArea => ({
  id: `river:${minX}`, kind: 'river', rings: [[{ x: minX, z: -8 }, { x: maxX, z: -8 }, { x: maxX, z: 8 }, { x: minX, z: 8 }]], ...extra,
});
/** Falls 5 m in a hundred toward +x. */
const valley = (x: number) => 50 - x * 0.05;

describe('fallingRivers', () => {
  it('runs with the ground it falls through, where one level stood over one end', () => {
    const area = river(-400, 400);
    const index = ground(valley);
    const surface = fallingRivers([area], index).get(area)!;
    for (const x of [-350, -100, 0, 200, 350]) {
      expect(Math.abs(surface(x, 0) - valley(x))).toBeLessThan(0.6);
      expect(surface(x, -8)).toBeCloseTo(surface(x, 8), 3);
    }
    const water = buildWaterIndex([area], index);
    expect(waterHeightAtXZ(200, 0, water)).toBe(surface(200, 0));
    expect(waterSampleAtXZ(200, 0, water)!.surface).toBe(surface(200, 0));
  });

  it('is level from bank to bank on a hillside, at the lower bank', () => {
    const area = river(-400, 400);
    const surface = fallingRivers([area], ground((x, z) => valley(x) + z * 0.2)).get(area)!;
    expect(surface(0, 8)).toBeCloseTo(surface(0, -8), 1);
    expect(surface(0, 8)).toBeLessThanOrEqual(valley(0) - 1.6 + WATER_SURFACE_EPSILON + 0.6);
  });

  it('meets itself at a tile border', () => {
    const west = river(-400, 0, { seams: [[false, true, false, false]] });
    const east = river(0, 400, { seams: [[false, false, false, true]] });
    const falling = fallingRivers([west, east], ground(valley));
    expect(falling.get(west)!(0, 3)).toBe(falling.get(east)!(0, 3));
  });

  it('comes down to the lake it runs into', () => {
    const lake: WorldArea = { id: 'lake', kind: 'lake', rings: [[{ x: 200, z: -200 }, { x: 500, z: -200 }, { x: 500, z: 200 }, { x: 200, z: 200 }]] };
    const area = river(-400, 200);
    // The bank at the mouth is surveyed 2 m over the lake.
    const surface = fallingRivers([area, lake], ground((x) => (x > 215 ? 38 : valley(x)))).get(area)!;
    expect(surface(200, 0)).toBeLessThan(38.5);
    expect(surface(0, 0)).toBeGreaterThan(49);
  });

  it('leaves alone a level river, one with a bank or two over it, and every lake', () => {
    const area = river(-400, 400);
    expect(fallingRivers([area], ground((x) => 3 + x * 0.001)).size).toBe(0);
    expect(fallingRivers([area], ground((x) => (Math.abs(x) < 10 ? 12 : 3))).size).toBe(0);
    expect(fallingRivers([{ ...area, kind: 'lake' }], ground(valley)).size).toBe(0);
    expect(fallingRivers([area], buildTerrainIndex([])).size).toBe(0);
  });
});

describe('withShortEdges', () => {
  it('cuts long edges and keeps each piece of a seam a seam', () => {
    const cut = withShortEdges(river(0, 24, { seams: [[false, true, false, false]] }));
    expect(cut.rings[0]).toHaveLength(8);
    expect(cut.seams![0]).toEqual([false, false, true, true, false, false, false, false]);
  });
});

describe('bentSheet', () => {
  it('follows a dip along a straight bank, facing up, over the same area and without a crack', () => {
    const dip = (x: number) => Math.abs(x) * 0.1;
    // Bank points in a straight line, which the triangulation spans with one long triangle.
    const ring = withShortEdges(river(-100, 100)).rings[0];
    const sheet = bentSheet(areaGeometry(ring, 5), dip);
    const at = sheet.getAttribute('position');
    const index = sheet.getIndex()!;
    let area = 0;
    const edges = new Map<string, number>();
    for (let face = 0; face < index.count; face += 3) {
      const corners = [0, 1, 2].map((corner) => index.getX(face + corner));
      const [a, b, c] = corners.map((corner) => ({ x: at.getX(corner), z: at.getZ(corner) }));
      const up = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
      expect(up).toBeGreaterThan(-1e-3);
      area += up / 2;
      corners.forEach((corner, side) => {
        const next = corners[(side + 1) % 3];
        expect(Math.hypot(at.getX(corner) - at.getX(next), at.getZ(corner) - at.getZ(next))).toBeLessThanOrEqual(20);
        const key = [corner, next].sort((p, q) => p - q).join();
        edges.set(key, (edges.get(key) ?? 0) + 1);
      });
    }
    expect(area).toBeCloseTo(200 * 16, 0);
    for (let corner = 0; corner < at.count; corner += 1) expect(at.getY(corner)).toBeCloseTo(dip(at.getX(corner)), 4);
    // An edge of one triangle only is the sheet's own outline.
    for (const [key, count] of edges) {
      if (count > 1) continue;
      const [p, q] = key.split(',').map(Number);
      const onOutline = (Math.abs(at.getZ(p)) === 8 && at.getZ(p) === at.getZ(q)) || (Math.abs(at.getX(p)) === 100 && at.getX(p) === at.getX(q));
      expect(onOutline).toBe(true);
    }
  });
});
