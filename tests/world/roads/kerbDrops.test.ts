import { describe, expect, it } from 'vitest';

import { DROP_RAMP, KERB_DROP, droppedAt, kerbDropsFor, withKerbDropVertices } from '@/world/roads/kerbDrops';
import { polygonArea } from '@/world/roads/polygonOps';
import { planRoadSurface, planTileSidewalk, tileKerbDrops, type SurfaceWay } from '@/world/roads/roadSurface';
import { BACK_LIP, KERB_HEIGHT, buildSidewalkPiece, type SidewalkGround } from '@/world/roads/sidewalks';

const ROAD = 0.05;
const ground: SidewalkGround = {
  paving: { heightAt: () => BACK_LIP, contoursIn: () => [] },
  roadAt: () => ROAD,
};

/** A street along z = 60, 8m wide with a 2.5m sidewalk either side. */
const street: SurfaceWay = { points: [{ x: 14, z: 60 }, { x: 114, z: 60 }], halfWidth: 4, layer: 'carriageway', pavement: 2.5 };
/** The carriageway's outline as the kerb line: a box round the street, x 14..114, z 56..64. */
const kerbLine = [[{ x: 14, z: 56 }, { x: 114, z: 56 }, { x: 114, z: 64 }, { x: 14, z: 64 }]];

describe('kerbDropsFor', () => {
  it('drops the kerb where a footway crosses it, over its width and a margin, facing off the road', () => {
    const drops = kerbDropsFor([{ points: [{ x: 60, z: 40 }, { x: 60, z: 80 }], halfWidth: 1 }], kerbLine);
    expect(drops).toHaveLength(2);
    for (const drop of drops) {
      expect(drop.x).toBeCloseTo(60, 6);
      expect(drop.halfWidth).toBeCloseTo(1.3, 6);
      // Off the carriageway: away from z = 60.
      expect(Math.sign(drop.nz)).toBe(Math.sign(drop.z - 60));
    }
  });

  it('widens a drop for a path crossing at a slant, and makes none for one drifting along the kerb', () => {
    // 10 across for 20 along: the kerb is crossed at sin = 20 / sqrt(500).
    const slant = kerbDropsFor([{ points: [{ x: 55, z: 50 }, { x: 65, z: 70 }], halfWidth: 1 }], kerbLine);
    expect(slant).toHaveLength(2);
    expect(slant[0].halfWidth).toBeCloseTo(Math.sqrt(500) / 20 + 0.3, 6);
    const drifting = kerbDropsFor([{ points: [{ x: 20, z: 62 }, { x: 80, z: 66 }], halfWidth: 1 }], kerbLine);
    expect(drifting).toHaveLength(0);
  });
});

describe('withKerbDropVertices', () => {
  it('puts a vertex on the kerb at each side of a drop and the foot of each ramp, and changes nothing else', () => {
    const plan = planRoadSurface([street]);
    const sidewalk = planTileSidewalk(plan.tiles[0]);
    const drops = kerbDropsFor([{ points: [{ x: 60, z: 40 }, { x: 60, z: 80 }], halfWidth: 1 }], kerbLine);
    const marked = withKerbDropVertices(sidewalk, drops);
    const area = (polygons: typeof sidewalk) => polygons.reduce((sum, polygon) => sum + polygonArea(polygon), 0);
    expect(Math.abs(area(marked) - area(sidewalk))).toBeLessThan(1e-6);
    const onKerb = marked.flatMap((polygon) => [polygon.outer, ...polygon.holes].flat())
      .filter((point) => Math.abs(Math.abs(point.z - 60) - 4) < 0.03 && Math.abs(point.x - 60) < 3)
      .map((point) => Number((point.x - 60).toFixed(2)))
      .sort((a, b) => a - b);
    // Four along each kerb: -2.1, -1.3, 1.3, 2.1.
    expect(onKerb).toEqual([-2.1, -2.1, -1.3, -1.3, 1.3, 1.3, 2.1, 2.1]);
    expect(withKerbDropVertices(sidewalk, [])).toEqual(sidewalk);
  });
});

describe('a sidewalk with a footway crossing its street', () => {
  const plan = planRoadSurface([
    street,
    { points: [{ x: 60, z: 30 }, { x: 60, z: 90 }], halfWidth: 1, layer: 'paved', pavement: 0 },
  ]);
  const tile = plan.tileAt(60, 60)!;

  it('finds the drops on the tile, where the footway meets each kerb', () => {
    const drops = tileKerbDrops(tile);
    expect(drops).toHaveLength(2);
    expect(drops.map((drop) => Math.round(drop.z)).sort()).toEqual([56, 64]);
    expect(tileKerbDrops(tile)).toBe(drops);
  });

  it('lowers the kerb over the footway and ramps it back up to its height either side', () => {
    const drops = tileKerbDrops(tile);
    const piece = buildSidewalkPiece(planTileSidewalk(tile), tile.carriageway, ground, tile.box, drops);
    const lowered = droppedAt(drops);
    let low = 0;
    let high = 0;
    const { x, y, z } = piece.top;
    for (let index = 0; index < x.length; index += 1) {
      if (Math.abs(Math.abs(z[index] - 60) - 4) > 0.03 || x[index] < 15 || x[index] > 113) continue;
      if (lowered(x[index], z[index])) {
        expect(y[index]).toBeCloseTo(ROAD + KERB_DROP, 6);
        low += 1;
      } else {
        expect(y[index]).toBeCloseTo(ROAD + KERB_HEIGHT, 6);
        // Nothing at full height closer to the drop than its ramp.
        expect(Math.abs(x[index] - 60)).toBeGreaterThan(1.3 + DROP_RAMP - 0.05);
        high += 1;
      }
    }
    // Both sides of both drops, and the kerb's far ends.
    expect(low).toBeGreaterThanOrEqual(4);
    expect(high).toBeGreaterThanOrEqual(4);
  });

  it('keeps the kerb faces along the carriageway only, lowered over the drop', () => {
    const drops = tileKerbDrops(tile);
    const piece = buildSidewalkPiece(planTileSidewalk(tile), tile.carriageway, ground, tile.box, drops);
    for (let face = 0; face < piece.kerbFaces; face += 1) {
      const [ax, az, aTop, , bx, bz, bTop] = piece.faces.slice(face * 8, face * 8 + 8);
      // The straight of it: round the street's two ends the kerb is an arc.
      if (Math.min(ax, bx) < 14 || Math.max(ax, bx) > 114) continue;
      expect(Math.abs(Math.abs(az - 60) - 4)).toBeLessThan(0.06);
      expect(Math.abs(Math.abs(bz - 60) - 4)).toBeLessThan(0.06);
      const middle = (ax + bx) / 2;
      if (Math.abs(middle - 60) < 1.2) {
        expect(aTop).toBeCloseTo(ROAD + KERB_DROP, 6);
        expect(bTop).toBeCloseTo(ROAD + KERB_DROP, 6);
      }
    }
  });
});
