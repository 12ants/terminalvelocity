/**
 * Shared "is this point actually clear of every road's paved surface" check, used to
 * reject a lamp or traffic-signal placement that a single road's own offset math
 * missed — typically a second road running close and roughly parallel, a road curving
 * through the offset point, or a multi-way junction with more approaches than the
 * two-axis model accounts for.
 *
 * Every procedural placement in the world runs through here — lamp posts, shelters, post
 * boxes — and each of them offers a candidate every few tens of meters along every road
 * it was given. Answering each of those by walking the whole road network and every
 * building footprint is a product of two large numbers: Nacka's opening snapshot has
 * ~10 800 roads and ~9 800 buildings, and `generateStreetLights` alone offers it tens of
 * thousands of candidates. That was measured at 14 seconds inside a *single* build
 * slice — the one part of the first load that no amount of slicing could break up, and
 * the larger part of the game freezing on "Assembling streets, water and rooftops".
 *
 * So both sets go through a spatial grid (see spatialGrid.ts), built once per array and
 * reused for every later question about it. The answers are identical; only the number of
 * candidates examined changes.
 */
import { pointInRing, pointSegmentDistanceSquared } from '@/world/geo';
import { createRingIndex, type RingIndex } from '@/world/ringIndex';
import { boundsOfPoints, boundsOverlap, memoizedSpatialGrid, type Bounds } from '@/world/spatialGrid';
import type { LocalPoint, WorldArea, WorldBuilding, WorldRoad } from '@/world/types';

function pointSegmentDistance(x: number, z: number, a: LocalPoint, b: LocalPoint): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1,
    ((x - a.x) * dx + (z - a.z) * dz) / lengthSq));
  return Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
}

/**
 * Side of one grid cell for both grids below, in meters. Roughly a city block: a query is
 * a point plus a road's half-width, so a cell this size is visited a handful at a time,
 * while a smoothed road segment (whose points are meters apart, not hundreds) still lands
 * in one or two cells rather than being copied across a row of them.
 */
const CLEARANCE_CELL_METERS = 40;

interface RoadSegment {
  a: LocalPoint;
  b: LocalPoint;
  /** Half the owning road's paved width — how far this segment covers, before the
   * caller's own margin is added. */
  halfWidth: number;
  road: WorldRoad;
}

/**
 * How far a road-clearance query reaches beyond the caller's margin, in meters.
 *
 * A segment covers a point out to its own half-width, so the query box has to be at least
 * the widest half-width in the world — otherwise a wide motorway filed in the next cell
 * over would be missed. `widths` in the MapLibre provider tops out at 18 meters (motorway),
 * so 12 is comfortably clear of it, and a road wider than that would have to be a data
 * error.
 */
export const MAX_ROAD_HALF_WIDTH = 12;

function roadSegments(roads: readonly WorldRoad[]): RoadSegment[] {
  const segments: RoadSegment[] = [];
  for (const road of roads) {
    const halfWidth = road.width / 2;
    const points = road.points;
    for (let index = 0; index < points.length - 1; index += 1) {
      segments.push({ a: points[index], b: points[index + 1], halfWidth, road });
    }
  }
  return segments;
}

const segmentBounds = (segment: RoadSegment) => boundsOfPoints([segment.a, segment.b]);

const roadSegmentGrid = memoizedSpatialGrid<WorldRoad[], RoadSegment>(
  roadSegments,
  segmentBounds,
  { cellMeters: CLEARANCE_CELL_METERS },
);

/**
 * Side of a cell of the grid `isPointOnAnyRoad` asks, in metres. Its query is a point
 * widened by a motorway's half-width, 24 m or more across, and at the block-sized cells
 * above it visited up to four of them, a city block of smoothed segments a vertex every
 * metre or two, to answer for a point. A pavement asks it at every probe, so this was most
 * of what planning one cost. Its answer is "any", which does not depend on the order the
 * segments are visited in; `roadDirectionAt` returns the first it finds and keeps the grid
 * above, so its answers stay what they were.
 */
const POINT_ON_ROAD_CELL_METERS = 12;

const roadSegmentPointGrid = memoizedSpatialGrid<WorldRoad[], RoadSegment>(
  roadSegments,
  segmentBounds,
  { cellMeters: POINT_ON_ROAD_CELL_METERS },
);

const buildingFootprintGrid = memoizedSpatialGrid<WorldBuilding[], WorldBuilding>(
  (buildings) => buildings,
  (building) => boundsOfPoints(building.rings[0] ?? []),
  { cellMeters: CLEARANCE_CELL_METERS },
);

/** True if any part of the road's centreline passes within `reach` of `anchor`. Per
 * segment rather than per vertex, so a long straight way crossing the circle with both
 * ends outside it still counts. */
export function roadReaches(road: WorldRoad, anchor: LocalPoint, reach: number): boolean {
  const reachSq = reach * reach;
  const points = road.points;
  for (let index = 1; index < points.length; index += 1) {
    if (pointSegmentDistanceSquared(anchor.x, anchor.z, points[index - 1], points[index]) <= reachSq) return true;
  }
  return points.length === 1
    && (points[0].x - anchor.x) ** 2 + (points[0].z - anchor.z) ** 2 <= reachSq;
}

/** True if `(x, z)` falls within any road's own paved half-width, plus `margin`. `except`
 * is left out: a bridge pier stands under its own deck by definition. */
export function isPointOnAnyRoad(
  x: number, z: number, roads: WorldRoad[], margin: number, except: WorldRoad | null = null,
): boolean {
  // Reach out by the widest possible half-width plus the margin: any segment that could
  // still cover this point has a bounding box inside that box, so it is filed in one of
  // the cells the box touches.
  const reach = margin + MAX_ROAD_HALF_WIDTH;
  const box = { minX: x - reach, maxX: x + reach, minZ: z - reach, maxZ: z + reach };
  return roadSegmentPointGrid(roads).anyNear(box, (segment) => {
    if (segment.road === except) return false;
    const clearance = segment.halfWidth + margin;
    const { a, b } = segment;
    // Cheap bounding-box reject before the real point-segment distance.
    if (Math.min(a.x, b.x) - x > clearance || x - Math.max(a.x, b.x) > clearance) return false;
    if (Math.min(a.z, b.z) - z > clearance || z - Math.max(a.z, b.z) > clearance) return false;
    return pointSegmentDistance(x, z, a, b) < clearance;
  });
}

/**
 * The direction (a unit vector, either way along it) of the road segment whose strip covers
 * (x, z), widened by `margin`, and its road, or null where none does. Through the same grid as
 * `isPointOnAnyRoad`: the raised pavements ask which way a footway they meet runs.
 */
export function roadDirectionAt(
  x: number, z: number, roads: WorldRoad[], margin: number,
  // The widest half-width among `roads`: a box this much past the margin finds every
  // segment that could cover the point. Footpaths alone are a few metres wide, and asked
  // with a motorway's reach every probe visited the cells of a block around it.
  widest = MAX_ROAD_HALF_WIDTH,
): { x: number; z: number; road: WorldRoad } | null {
  const reach = margin + widest;
  const box = { minX: x - reach, maxX: x + reach, minZ: z - reach, maxZ: z + reach };
  let found: RoadSegment | null = null;
  roadSegmentGrid(roads).anyNear(box, (segment) => {
    const clearance = segment.halfWidth + margin;
    const { a, b } = segment;
    if (Math.min(a.x, b.x) - x > clearance || x - Math.max(a.x, b.x) > clearance) return false;
    if (Math.min(a.z, b.z) - z > clearance || z - Math.max(a.z, b.z) > clearance) return false;
    if (pointSegmentDistance(x, z, a, b) >= clearance) return false;
    found = segment;
    return true;
  });
  if (!found) return null;
  const { a, b, road } = found as RoadSegment;
  const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: (b.x - a.x) / length, z: (b.z - a.z) / length, road };
}

export function isInsideAnyBuilding(x: number, z: number, buildings: WorldBuilding[]): boolean {
  // A footprint containing the point has a bounding box containing it too, so the single
  // cell the point falls in holds every candidate.
  const box = { minX: x, maxX: x, minZ: z, maxZ: z };
  return buildingFootprintGrid(buildings).anyNear(box, (building) => {
    const ring = building.rings[0];
    return Boolean(ring && pointInRing({ x, z }, ring));
  });
}

/**
 * Visits every building whose footprint's bounding box reaches into `box`, through the
 * same grid the clearance checks above use. A building spanning several cells is visited
 * once per cell, so a caller choosing "the nearest" must break ties by something other
 * than visiting order.
 *
 * Shared rather than private so a placement that hangs off a wall (a neon sign) asks the
 * grid the lamps and shelters already built for this exact `buildings` array, instead of
 * bucketing every building in the snapshot a second time on every rebuild.
 */
export function forEachBuildingNear(box: Bounds, buildings: WorldBuilding[], visit: (building: WorldBuilding) => void): void {
  if (!buildings.length) return;
  buildingFootprintGrid(buildings).forEachNear(box, visit);
}

/** Wider cells than the clearance grids: a query here is a single point, and a lake or a
 * channel is far larger than a road segment or a house. */
const WATER_CELL_METERS = 64;

/** A water area with its outer ring's box, for the cheap reject ahead of a ring test, and
 * its rings indexed (ringIndex.ts): the outer one first, then the holes. */
interface FiledArea {
  bounds: Bounds;
  rings: RingIndex[];
}

function insideArea(x: number, z: number, rings: readonly RingIndex[]): boolean {
  if (!rings[0]?.contains(x, z)) return false;
  for (let index = 1; index < rings.length; index += 1) {
    if (rings[index].contains(x, z)) return false;
  }
  return true;
}

const waterGrid = memoizedSpatialGrid<readonly WorldArea[], FiledArea>(
  (water) => water.flatMap((area) => {
    const bounds = boundsOfPoints(area.rings[0] ?? []);
    return bounds ? [{ bounds, rings: area.rings.map(createRingIndex) }] : [];
  }),
  (filed) => filed.bounds,
  { cellMeters: WATER_CELL_METERS },
);

/**
 * True if `(x, z)` lies inside a water area's outer ring and outside every one of its
 * holes — an island mapped as an inner ring is dry land.
 *
 * The road and building tests say nothing about water, and a shore road puts its verge
 * a metre or two from the lake: shelters, post boxes and lamps were planted in it and
 * then stood on the terrain under that point, which is the lake bed. Memoized on the
 * array like the other grids, so every placement stage and the tree scatter share one
 * grid per snapshot rather than each scanning every polygon per probe.
 */
export function isInAnyWater(x: number, z: number, water: readonly WorldArea[]): boolean {
  if (!water.length) return false;
  const box = { minX: x, maxX: x, minZ: z, maxZ: z };
  // A lake or a stretch of sea covers too many cells to be filed and so sits in every
  // query (createSpatialGrid's unfileable items); without the box reject, every pier
  // and every tree placed anywhere ran a full ring test against each of them.
  return waterGrid(water).anyNear(box, ({ bounds, rings }) => boundsOverlap(bounds, box) && insideArea(x, z, rings));
}

/**
 * The one "is this spot off the map's own surfaces" check, shared by every kind of
 * procedurally-placed furniture (lamps, shelters, post boxes, benches) instead of each
 * rolling its own subset of these same tests. Rejects a point that lands on any road's own
 * paved surface or inside any building's footprint (a lamp standing in a building's own
 * outline is the previous placements' one shared blind spot — none of them checked
 * buildings at all). What other furniture already stands there is the occupancy index's
 * question (pavementOccupancy.ts), not this one's.
 */
export function isPavementClear(
  x: number,
  z: number,
  roads: WorldRoad[],
  roadMargin: number,
  buildings: WorldBuilding[] = [],
): boolean {
  if (isPointOnAnyRoad(x, z, roads, roadMargin)) return false;
  return !(buildings.length && isInsideAnyBuilding(x, z, buildings));
}
