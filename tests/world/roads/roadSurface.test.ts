import { describe, expect, it } from 'vitest';

import { polygonArea, type Polygon } from '@/world/roads/polygonOps';
import {
  CLOSE_RADIUS,
  SURFACE_TILE,
  onCarriageway,
  planRoadSurface,
  planTileSidewalk,
  pointInPolygons,
  type SurfaceWay,
} from '@/world/roads/roadSurface';
import type { LocalPoint } from '@/world/types';

const street = (points: LocalPoint[], halfWidth = 4, pavement = 0): SurfaceWay => ({ points, halfWidth, layer: 'carriageway', pavement });
const street4 = (points: LocalPoint[]) => street(points, 4, 2.5);
const area = (polygons: readonly Polygon[]) => polygons.reduce((sum, polygon) => sum + polygonArea(polygon), 0);

/** A ring of `count` points round (cx, cz), closed back on its first. */
function ring(cx: number, cz: number, radius: number, count = 32): LocalPoint[] {
  const points: LocalPoint[] = [];
  for (let index = 0; index <= count; index += 1) {
    const angle = (index / count) * Math.PI * 2;
    points.push({ x: cx + Math.cos(angle) * radius, z: cz + Math.sin(angle) * radius });
  }
  return points;
}

describe('planRoadSurface', () => {
  it('makes a crossroads one surface with its four corners rounded', () => {
    const plan = planRoadSurface([
      street([{ x: 20, z: 60 }, { x: 100, z: 60 }]),
      street([{ x: 60, z: 20 }, { x: 60, z: 100 }]),
    ]);
    expect(plan.tiles).toHaveLength(1);
    const { carriageway } = plan.tiles[0];
    expect(carriageway).toHaveLength(1);
    expect(carriageway[0].holes).toHaveLength(0);
    // Two 80m strips 8m wide with round ends, less the square they share, plus a fillet a corner.
    const strips = 2 * (80 * 8 + Math.PI * 16) - 64;
    const fillets = 4 * CLOSE_RADIUS * CLOSE_RADIUS * (1 - Math.PI / 4);
    expect(Math.abs(area(carriageway) - (strips + fillets))).toBeLessThan(6);
    // Just inside where the kerbs used to meet at a right angle.
    expect(onCarriageway(plan, 64.5, 64.5)).toBe(true);
    expect(onCarriageway(plan, 68, 68)).toBe(false);
    expect(onCarriageway(plan, 60, 60)).toBe(true);
    expect(onCarriageway(plan, 500, 500)).toBe(false);
  });

  it('paves the seam between two carriageways side by side', () => {
    const plan = planRoadSurface([
      street([{ x: 10, z: 40 }, { x: 110, z: 40 }]),
      street([{ x: 110, z: 50 }, { x: 10, z: 50 }]),
    ]);
    const { carriageway } = plan.tiles[0];
    expect(carriageway).toHaveLength(1);
    expect(carriageway[0].holes).toHaveLength(0);
    expect(onCarriageway(plan, 60, 45)).toBe(true);
  });

  it('leaves a roundabout its island and joins its arms to the ring', () => {
    const plan = planRoadSurface([
      street(ring(64, 64, 14)),
      street([{ x: 64, z: 50 }, { x: 64, z: 10 }]),
      street([{ x: 76, z: 71 }, { x: 115, z: 92 }]),
      street([{ x: 52, z: 71 }, { x: 13, z: 92 }]),
    ]);
    const { carriageway } = plan.tiles[0];
    expect(carriageway).toHaveLength(1);
    expect(carriageway[0].holes).toHaveLength(1);
    expect(onCarriageway(plan, 64, 64)).toBe(false);
    expect(onCarriageway(plan, 64, 50)).toBe(true);
  });

  it('paves over a small traffic island and keeps one a roundabout goes round', () => {
    // A slip lane cutting the corner of a T-junction leaves a triangle of kerb some 8m a
    // side between itself and the two streets.
    const slip = planRoadSurface([
      street([{ x: 10, z: 60 }, { x: 118, z: 60 }]),
      street([{ x: 64, z: 60 }, { x: 64, z: 118 }]),
      street([{ x: 40, z: 60 }, { x: 64, z: 84 }], 2),
    ]);
    const junction = slip.tiles[0].carriageway;
    expect(junction).toHaveLength(1);
    expect(junction[0].holes).toHaveLength(0);
    expect(onCarriageway(slip, 56, 68)).toBe(true);
    // The island in the middle of a roundabout is a place, not a scrap.
    // however small the roundabout: a ring 8m round has an island of some 50m².
    for (const radius of [14, 8]) {
      const roundabout = planRoadSurface([street(ring(64, 64, radius))]);
      expect(roundabout.tiles[0].carriageway[0].holes).toHaveLength(1);
      expect(onCarriageway(roundabout, 64, 64)).toBe(false);
    }
    // And a sidewalk does not come back up through the island that was paved.
    const paved = planRoadSurface([
      street([{ x: 10, z: 60 }, { x: 118, z: 60 }], 4, 2.5),
      street([{ x: 64, z: 60 }, { x: 64, z: 118 }], 4, 2.5),
      street([{ x: 40, z: 60 }, { x: 64, z: 84 }], 2, 2.5),
    ]);
    expect(pointInPolygons(planTileSidewalk(paved.tiles[0]), 56, 68)).toBe(false);
  });

  it('grows a sidewalk beside a street without laying it on the carriageway', () => {
    const plan = planRoadSurface([street([{ x: 14, z: 60 }, { x: 114, z: 60 }], 4, 2.5)]);
    const tile = plan.tiles[0];
    const sidewalk = planTileSidewalk(tile);
    expect(planTileSidewalk(tile)).toBe(sidewalk);
    // A band either side and round both ends.
    const expected = 2 * 100 * 2.5 + Math.PI * (6.5 * 6.5 - 16);
    expect(Math.abs(area(sidewalk) - expected) / expected).toBeLessThan(0.03);
    expect(pointInPolygons(sidewalk, 60, 65.5)).toBe(true);
    expect(pointInPolygons(sidewalk, 60, 54.5)).toBe(true);
    expect(pointInPolygons(sidewalk, 60, 62)).toBe(false);
    expect(pointInPolygons(sidewalk, 60, 68)).toBe(false);
  });

  it('ends a sidewalk square where its street carries on off the ground, round where it stops', () => {
    // A street ending at x = 64, carried on east by a ramp the surface does not have.
    const street = (cut: boolean) => planRoadSurface([
      street4([{ x: 14, z: 60 }, { x: 64, z: 60 }]),
      ...(cut ? [{ points: [{ x: 64, z: 60 }, { x: 80, z: 60 }], halfWidth: 4 + 6.7, layer: 'cut' as const, pavement: 0 }] : []),
    ]);
    const deadEnd = planTileSidewalk(street(false).tiles[0]);
    const ramp = planTileSidewalk(street(true).tiles[0]);
    // A dead end's sidewalk goes round it, across where the road would go on: 5m past
    // its end, beyond the carriageway's own round end.
    expect(pointInPolygons(deadEnd, 69, 60)).toBe(true);
    expect(pointInPolygons(deadEnd, 66, 65.5)).toBe(true);
    // One the road carries on from stops square at the line it leaves the ground on.
    expect(pointInPolygons(ramp, 69, 60)).toBe(false);
    expect(pointInPolygons(ramp, 66, 65.5)).toBe(false);
    expect(pointInPolygons(ramp, 62, 65.5)).toBe(true);
    expect(pointInPolygons(ramp, 62, 54.5)).toBe(true);
    // And the carriageway itself is untouched by it.
    expect(onCarriageway(street(true), 62, 60)).toBe(true);
  });

  it('draws a sidewalk in beside the ramp its street climbs, and keeps it off the ramp', () => {
    const plan = planRoadSurface([
      street4([{ x: 14, z: 60 }, { x: 64, z: 60 }]),
      { points: [{ x: 64, z: 60 }, { x: 80, z: 60 }], halfWidth: 4, layer: 'ramp', pavement: 0 },
    ]);
    const sidewalk = planTileSidewalk(plan.tiles[0]);
    // On past the joint beside the ramp, its back edge coming in to the ramp's side.
    for (const side of [-1, 1]) {
      expect(pointInPolygons(sidewalk, 66, 60 + side * 5)).toBe(true);
      expect(pointInPolygons(sidewalk, 68, 60 + side * 4.2)).toBe(true);
      expect(pointInPolygons(sidewalk, 68.5, 60 + side * 5.5)).toBe(false);
    }
    for (const z of [57, 60, 63]) expect(pointInPolygons(sidewalk, 68, z)).toBe(false);
  });

  it('takes a wedge out of the carriageway and gives it to the sidewalk beside', () => {
    // From 1.6 m at the joint to nothing 20 m back along the south kerb.
    const wedge: SurfaceWay = { points: [{ x: 64, z: 56.8 }, { x: 44, z: 56 }], halfWidth: 0.85, endHalfWidth: 0.05, layer: 'narrow', pavement: 0 };
    const plan = planRoadSurface([street4([{ x: 14, z: 60 }, { x: 114, z: 60 }]), wedge]);
    const sidewalk = planTileSidewalk(plan.tiles[0]);
    expect(onCarriageway(plan, 63, 57.2)).toBe(false);
    expect(pointInPolygons(sidewalk, 63, 57.2)).toBe(true);
    // Half as far in half way along, and the other kerb where it was.
    expect(onCarriageway(plan, 54, 57.2)).toBe(true);
    expect(pointInPolygons(sidewalk, 54, 56.5)).toBe(true);
    expect(onCarriageway(plan, 63, 63.8)).toBe(true);
  });

  it('leaves no scrap of a round end between the cuts of two ramps going different ways', () => {
    // A street ending at x = 64, where two ramps leave it 140 degrees apart: their cuts
    // take the round end's sides and leave a wedge of it dead ahead, between them.
    const ramp = (angle: number) => ({
      points: [{ x: 64, z: 60 }, { x: 64 + Math.cos(angle) * 16, z: 60 + Math.sin(angle) * 16 }],
      halfWidth: 5,
      layer: 'cut' as const,
      pavement: 0,
    });
    const angle = (70 * Math.PI) / 180;
    const plan = planRoadSurface([street4([{ x: 14, z: 60 }, { x: 64, z: 60 }]), ramp(angle), ramp(-angle)]);
    const sidewalk = planTileSidewalk(plan.tiles[0]);
    // Dead ahead, the wedge between the two is gone too.
    expect(pointInPolygons(sidewalk, 69, 60)).toBe(false);
    // And the street's own sidewalk is still there, both sides.
    expect(pointInPolygons(sidewalk, 40, 65.5)).toBe(true);
    expect(pointInPolygons(sidewalk, 40, 54.5)).toBe(true);
    for (const piece of sidewalk) expect(polygonArea(piece)).toBeGreaterThan(30);
  });

  it('takes a paved footway into the sidewalk it leaves', () => {
    const plan = planRoadSurface([
      street([{ x: 14, z: 60 }, { x: 114, z: 60 }], 4, 2.5),
      { points: [{ x: 60, z: 64 }, { x: 60, z: 110 }], halfWidth: 1, layer: 'paved', pavement: 0 },
    ]);
    const sidewalk = planTileSidewalk(plan.tiles[0]);
    expect(pointInPolygons(sidewalk, 60, 90)).toBe(true);
    // One piece with the band on its side of the street.
    const piece = sidewalk.find((polygon) => pointInPolygons([polygon], 60, 90));
    expect(piece && pointInPolygons([piece], 30, 65.5)).toBe(true);
  });

  it('paves a square as sidewalk, joined to the pavement beside it and kerbed at the street', () => {
    // A street along z = 60 with its pavement, and a square north of it from its kerb to z = 110,
    // drawn with a hole where a pavilion stands. Its south edge lies on the carriageway, as a
    // square mapped to the building line across the street would.
    const square = {
      outer: [{ x: 30, z: 58 }, { x: 90, z: 58 }, { x: 90, z: 110 }, { x: 30, z: 110 }],
      holes: [[{ x: 55, z: 80 }, { x: 65, z: 80 }, { x: 65, z: 90 }, { x: 55, z: 90 }]],
    };
    const plan = planRoadSurface([street([{ x: 4, z: 60 }, { x: 124, z: 60 }], 4, 2.5)], { areas: [square] });
    const sidewalk = planTileSidewalk(plan.tileAt(60, 60)!);
    expect(pointInPolygons(sidewalk, 40, 100)).toBe(true);
    expect(pointInPolygons(sidewalk, 60, 85)).toBe(false);
    // The carriageway is cut out of it.
    expect(pointInPolygons(sidewalk, 60, 61)).toBe(false);
    expect(onCarriageway(plan, 60, 61)).toBe(true);
    // One paving with the pavement on its side of the street, which still runs on past it.
    const piece = sidewalk.find((polygon) => pointInPolygons([polygon], 40, 100));
    expect(piece && pointInPolygons([piece], 10, 65.5)).toBe(true);
    // Where the two meet, the corner is rounded into the pavement rather than square.
    expect(pointInPolygons(sidewalk, 29, 67)).toBe(true);
    expect(pointInPolygons(sidewalk, 20, 70)).toBe(false);
  });

  it('plans a tile with nothing in it but a square, whichever way round its outline runs', () => {
    const outline = [{ x: 20, z: 20 }, { x: 80, z: 20 }, { x: 80, z: 70 }, { x: 20, z: 70 }];
    for (const outer of [outline, outline.slice().reverse()]) {
      const plan = planRoadSurface([], { areas: [{ outer, holes: [] }] });
      expect(plan.tiles).toHaveLength(1);
      const sidewalk = planTileSidewalk(plan.tiles[0]);
      expect(Math.abs(area(sidewalk) - 60 * 50)).toBeLessThan(30);
    }
  });

  it('puts the same vertices on the edge two tiles share', () => {
    const plan = planRoadSurface([street([{ x: 40, z: 61 }, { x: 220, z: 77 }])]);
    expect(plan.tiles).toHaveLength(2);
    const onEdge = (polygons: readonly Polygon[]) => polygons
      .flatMap((polygon) => polygon.outer)
      .filter((point) => Math.abs(point.x - SURFACE_TILE) < 1e-9)
      .map((point) => point.z)
      .sort((a, b) => a - b);
    const [left, right] = plan.tiles.map((tile) => onEdge(tile.carriageway));
    expect(left).toHaveLength(2);
    expect(right).toEqual(left);
    expect(left[1] - left[0]).toBeGreaterThan(8);
    // Nothing of either lies in the other.
    for (const tile of plan.tiles) {
      for (const point of tile.carriageway.flatMap((polygon) => polygon.outer)) {
        expect(point.x).toBeGreaterThanOrEqual(tile.box.minX);
        expect(point.x).toBeLessThanOrEqual(tile.box.maxX);
      }
    }
  });

  it('keeps paths apart from the carriageway and rounds where two meet', () => {
    const plan = planRoadSurface([
      { points: [{ x: 20, z: 30 }, { x: 100, z: 30 }], halfWidth: 1, layer: 'gravel', pavement: 0 },
      { points: [{ x: 60, z: 30 }, { x: 60, z: 90 }], halfWidth: 1, layer: 'gravel', pavement: 0 },
    ]);
    const tile = plan.tiles[0];
    expect(tile.carriageway).toHaveLength(0);
    expect(tile.gravel).toHaveLength(1);
    expect(pointInPolygons(tile.gravel, 60, 60)).toBe(true);
  });

  it('plans only the tiles within the focus', () => {
    const ways = [street([{ x: 10, z: 10 }, { x: 900, z: 10 }])];
    expect(planRoadSurface(ways).tiles.length).toBeGreaterThan(6);
    const near = planRoadSurface(ways, { focus: { x: 60, z: 10, radius: 100 } });
    expect(near.tiles.length).toBeLessThanOrEqual(3);
    expect(near.tileAt(60, 10)).not.toBeNull();
    expect(near.tileAt(800, 10)).toBeNull();
  });

  it('drops ways with nothing to draw rather than throwing', () => {
    const plan = planRoadSurface([
      street([]),
      street([{ x: 5, z: 5 }]),
      street([{ x: 5, z: 5 }, { x: 5, z: 5 }]),
      street([{ x: 5, z: 5 }, { x: 50, z: 5 }], 0),
      street([{ x: 30, z: 30 }, { x: 30, z: 30 }, { x: 60, z: 30 }]),
    ]);
    expect(plan.tiles).toHaveLength(1);
    expect(plan.tiles[0].carriageway).toHaveLength(1);
    for (const polygon of plan.tiles[0].carriageway) expect(polygon.outer.length).toBeGreaterThanOrEqual(3);
  });
});
