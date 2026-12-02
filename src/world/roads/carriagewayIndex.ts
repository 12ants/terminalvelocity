/**
 * The paved carriageways beside a snapshot's buildings, filed so a small shape can ask
 * whether it stands in the road.
 *
 * A doorstep is placed off its wall knowing the other buildings and the water, and
 * nothing about the street. In an old town's narrow street the stoop ran out onto the
 * asphalt, and since nothing collides with a stoop, the bus drove through its steps.
 * Measured on real snapshots, 1 in 366 doorsteps around Nacka, 14 in 527 in Gamla stan
 * and 28 in 743 on Södermalm stood on a carriageway, and in about half of the old-town
 * ones the drawn road reached the wall itself.
 *
 * Not roadClearance's grid. That one files every way in the array it is given, footways
 * included: around 90 000 segments for Nacka's snapshot, about 120ms to file in one
 * unbroken block. A doorstep only ever stands against a building, so this files only
 * the carriageway segments within reach of one, 1 000 to 3 000 of them, in a couple of
 * milliseconds after a walk over the roads that yields as it goes.
 */
import { pointInRing, pointSegmentDistanceSquared, segmentsCross } from '@/world/geo';
import { createSpatialGrid, type Bounds } from '@/world/spatialGrid';
import type { LocalPoint, WorldBuilding, WorldRoad } from '@/world/types';
import { MAX_ROAD_HALF_WIDTH } from './roadClearance';
import { isBusDrivableKind } from './roadStyle';

export interface CarriagewayIndex {
  /** True if any part of `polygon` comes within a carriageway's half-width, plus
   * `margin`, of its centreline. `polygon` must lie within CARRIAGEWAY_QUERY_REACH of
   * a building the index was built with: segments further from every building are
   * not filed. */
  reaches(polygon: LocalPoint[], margin?: number): boolean;
}

/** How far past a footprint a query shape may reach and still be answered: the deepest
 * stoop (three risers, 1.35m) with room to spare. */
export const CARRIAGEWAY_QUERY_REACH = 5;

/** A road the bus drives, at street level. A footway is the pavement a step belongs on,
 * a bridge passes over the street and a tunnel under it. */
function isGroundCarriageway(road: WorldRoad): boolean {
  return road.structure !== 'bridge' && road.structure !== 'tunnel' && isBusDrivableKind(road.kind);
}

interface Segment {
  a: LocalPoint;
  b: LocalPoint;
  halfWidth: number;
  bounds: Bounds;
}

/** Side of a cell, both for marking where the buildings are and for the grid itself.
 * A query is a stoop and the widest road's half-width around it, about 26m across. */
const CELL_METERS = 40;
const BUILDINGS_PER_SLICE = 1_000;
const ROADS_PER_SLICE = 1_000;
const cellOf = (value: number) => Math.floor(value / CELL_METERS);

const EMPTY: CarriagewayIndex = { reaches: () => false };

/**
 * Which cells lie within reach of a building: one flag per cell over the buildings' own
 * extent, keyed `row * columns + column` (see spatialGrid.ts). Asked once per road
 * segment in the snapshot, tens of thousands of times, so it is a flat array rather
 * than a set. A cell outside the extent is near no building, and is answered as such
 * before a key is built: one column past the edge would otherwise read the next row.
 */
interface NearCells {
  minCellX: number;
  minCellZ: number;
  columns: number;
  rows: number;
  flags: Uint8Array;
}

function touchesNearCell(near: NearCells, loX: number, hiX: number, loZ: number, hiZ: number): boolean {
  const fromX = Math.max(loX - near.minCellX, 0);
  const toX = Math.min(hiX - near.minCellX, near.columns - 1);
  const fromZ = Math.max(loZ - near.minCellZ, 0);
  const toZ = Math.min(hiZ - near.minCellZ, near.rows - 1);
  for (let row = fromZ; row <= toZ; row += 1) {
    for (let column = fromX; column <= toX; column += 1) {
      if (near.flags[row * near.columns + column]) return true;
    }
  }
  return false;
}

export function* buildCarriagewayIndexJob(
  roads: readonly WorldRoad[],
  buildings: readonly WorldBuilding[],
): Generator<void, CarriagewayIndex, void> {
  if (!roads.length || !buildings.length) return EMPTY;

  // A segment can reach a query shape only if its box comes within the widest
  // half-width of that shape, and the shape is within the query reach of a footprint.
  const pad = MAX_ROAD_HALF_WIDTH + CARRIAGEWAY_QUERY_REACH;
  const boxes = new Float64Array(buildings.length * 4).fill(NaN);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let index = 0; index < buildings.length; index += 1) {
    const ring = buildings[index].rings[0];
    if (ring?.length) {
      let loX = Infinity;
      let hiX = -Infinity;
      let loZ = Infinity;
      let hiZ = -Infinity;
      for (const point of ring) {
        if (point.x < loX) loX = point.x;
        if (point.x > hiX) hiX = point.x;
        if (point.z < loZ) loZ = point.z;
        if (point.z > hiZ) hiZ = point.z;
      }
      if (Number.isFinite(loX + hiX + loZ + hiZ)) {
        boxes[index * 4] = loX - pad;
        boxes[index * 4 + 1] = hiX + pad;
        boxes[index * 4 + 2] = loZ - pad;
        boxes[index * 4 + 3] = hiZ + pad;
        minX = Math.min(minX, loX - pad);
        maxX = Math.max(maxX, hiX + pad);
        minZ = Math.min(minZ, loZ - pad);
        maxZ = Math.max(maxZ, hiZ + pad);
      }
    }
    if ((index + 1) % BUILDINGS_PER_SLICE === 0) yield;
  }
  if (!Number.isFinite(minX)) return EMPTY;
  const minCellX = cellOf(minX);
  const minCellZ = cellOf(minZ);
  const columns = cellOf(maxX) - minCellX + 1;
  const rows = cellOf(maxZ) - minCellZ + 1;
  const near: NearCells = { minCellX, minCellZ, columns, rows, flags: new Uint8Array(columns * rows) };
  for (let index = 0; index < buildings.length; index += 1) {
    const offset = index * 4;
    if (Number.isNaN(boxes[offset])) continue;
    for (let cellZ = cellOf(boxes[offset + 2]); cellZ <= cellOf(boxes[offset + 3]); cellZ += 1) {
      for (let cellX = cellOf(boxes[offset]); cellX <= cellOf(boxes[offset + 1]); cellX += 1) {
        near.flags[(cellZ - minCellZ) * columns + (cellX - minCellX)] = 1;
      }
    }
  }
  yield;

  const kept: Segment[] = [];
  for (let index = 0; index < roads.length; index += 1) {
    const road = roads[index];
    const points = road.points;
    if (points.length > 1 && isGroundCarriageway(road)) {
      const halfWidth = road.width / 2;
      let previousCellX = cellOf(points[0].x);
      let previousCellZ = cellOf(points[0].z);
      for (let point = 1; point < points.length; point += 1) {
        const a = points[point - 1];
        const b = points[point];
        const cellX = cellOf(b.x);
        const cellZ = cellOf(b.z);
        if (touchesNearCell(
          near,
          Math.min(previousCellX, cellX),
          Math.max(previousCellX, cellX),
          Math.min(previousCellZ, cellZ),
          Math.max(previousCellZ, cellZ),
        )) {
          kept.push({
            a,
            b,
            halfWidth,
            bounds: {
              minX: Math.min(a.x, b.x),
              maxX: Math.max(a.x, b.x),
              minZ: Math.min(a.z, b.z),
              maxZ: Math.max(a.z, b.z),
            },
          });
        }
        previousCellX = cellX;
        previousCellZ = cellZ;
      }
    }
    if ((index + 1) % ROADS_PER_SLICE === 0) yield;
  }
  if (!kept.length) return EMPTY;
  yield;

  const grid = createSpatialGrid(kept, (segment) => segment.bounds, { cellMeters: CELL_METERS });
  return {
    reaches(polygon, margin = 0) {
      let loX = Infinity;
      let hiX = -Infinity;
      let loZ = Infinity;
      let hiZ = -Infinity;
      for (const point of polygon) {
        if (point.x < loX) loX = point.x;
        if (point.x > hiX) hiX = point.x;
        if (point.z < loZ) loZ = point.z;
        if (point.z > hiZ) hiZ = point.z;
      }
      if (!Number.isFinite(loX + hiX + loZ + hiZ)) return false;
      const reach = MAX_ROAD_HALF_WIDTH + margin;
      const query = { minX: loX - reach, maxX: hiX + reach, minZ: loZ - reach, maxZ: hiZ + reach };
      return grid.anyNear(query, (segment) => {
        const clearance = segment.halfWidth + margin;
        const box = segment.bounds;
        if (box.minX - hiX > clearance || loX - box.maxX > clearance) return false;
        if (box.minZ - hiZ > clearance || loZ - box.maxZ > clearance) return false;
        return segmentPolygonDistanceSquared(segment.a, segment.b, polygon) < clearance * clearance;
      });
    },
  };
}

/** The index without slicing, for callers outside a build job (tests, tools). */
export function buildCarriagewayIndex(
  roads: readonly WorldRoad[],
  buildings: readonly WorldBuilding[],
): CarriagewayIndex {
  const job = buildCarriagewayIndexJob(roads, buildings);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Squared distance between segment `a`-`b` and a convex or concave polygon: zero when
 * the segment crosses it or starts inside it. */
function segmentPolygonDistanceSquared(a: LocalPoint, b: LocalPoint, polygon: LocalPoint[]): number {
  if (pointInRing(a, polygon)) return 0;
  let best = Infinity;
  for (let index = 0; index < polygon.length; index += 1) {
    const p = polygon[index];
    const q = polygon[(index + 1) % polygon.length];
    if (segmentsCross(a, b, p, q)) return 0;
    best = Math.min(
      best,
      pointSegmentDistanceSquared(a.x, a.z, p, q),
      pointSegmentDistanceSquared(b.x, b.z, p, q),
      pointSegmentDistanceSquared(p.x, p.z, a, b),
      pointSegmentDistanceSquared(q.x, q.z, a, b),
    );
  }
  return best;
}
