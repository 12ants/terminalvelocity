/**
 * Paths that stop just short of a street, carried on to it.
 *
 * The map often ends a footpath where its surveyor stopped walking, or at the edge of an
 * unmapped pavement: a few metres short of the street the path obviously leads to. Drawn as
 * mapped, the path dissolved into the grass a step from the kerb, and the raised pavement
 * ran past it as if it were not there. Here a path's loose end, heading toward a street or a
 * footway beside one, is carried on to it: into the street a little past its kerb (the street
 * draws over the path, and the pavement over both), or a little way into the footway it
 * meets.
 *
 * - **A loose end** is a path's first or last point that no other way's end shares and no
 *   other way's strip covers: one that already meets something is left as mapped.
 * - **Heading toward** means the straight line on from the path's last segment reaches the
 *   street within LINK_REACH, crossing it at LINK_MIN_ANGLE or squarer: a path running
 *   alongside a street and stopping is not aimed at it.
 * - **Clear**: nothing on the way there is a building or water (`isOpen`).
 *
 * Pure, and sliced like the rest of the build; the roads it returns are new objects for the
 * paths it changed and the same objects for everything else.
 */
import { createSpatialGrid, type SpatialGrid } from '@/world/spatialGrid';
import type { LocalPoint, WorldRoad } from '@/world/types';
import { getRoadFamily, PIER_KIND } from './roadStyle';

/** Furthest a path's end is carried on: a pavement's width and a verge, not a field. */
export const LINK_REACH = 6;
/** Squarer than this (35 degrees) to the street it meets, or it is not aimed at it. */
const LINK_MIN_ANGLE = Math.sin((35 * Math.PI) / 180);
/** How far past a street's kerb the carried-on end lands: far enough that the path's own
 * dissolving tip lies under the street, not on the pavement. */
const STREET_OVERLAP = 0.6;
/** How far into a footway it meets the end lands. */
const PATH_OVERLAP = 0.3;
/** Steps the line is walked in. */
const STEP = 0.25;
/** Ends this close to another way's end meet it. */
const END_SNAP = 0.5;
/** Ends checked between two yields. */
const ENDS_PER_YIELD = 80;
/** Roads filed between two yields. */
const ROADS_PER_YIELD = 400;

interface Segment {
  a: LocalPoint;
  b: LocalPoint;
  half: number;
  road: WorldRoad;
}

const isPath = (road: WorldRoad) => getRoadFamily(road.kind) === 'path';
const atGrade = (road: WorldRoad) => road.structure !== 'bridge' && road.structure !== 'tunnel' && (road.layer ?? 0) === 0;

function distanceToSegment(x: number, z: number, a: LocalPoint, b: LocalPoint): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq)) : 0;
  return Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
}

/** A flat integer per END_SNAP cell, not a string: one per way end, thousands a snapshot. */
const endKey = (point: LocalPoint) => Math.round(point.x / END_SNAP) * 4_194_304 + Math.round(point.z / END_SNAP);

/**
 * `roads` with every path's loose end that heads into a street, or a footway, within
 * LINK_REACH carried on to it.
 */
export function* linkPathEndsJob(
  roads: readonly WorldRoad[],
  isOpen: (x: number, z: number) => boolean,
): Generator<void, WorldRoad[], void> {
  const segments: Segment[] = [];
  const ends = new Map<number, number>();
  for (let roadIndex = 0; roadIndex < roads.length; roadIndex += 1) {
    if (roadIndex % ROADS_PER_YIELD === ROADS_PER_YIELD - 1) yield;
    const road = roads[roadIndex];
    if (road.points.length < 2 || road.kind === PIER_KIND || !atGrade(road)) continue;
    for (let index = 1; index < road.points.length; index += 1) {
      segments.push({ a: road.points[index - 1], b: road.points[index], half: road.width / 2, road });
    }
    for (const point of [road.points[0], road.points[road.points.length - 1]]) {
      const key = endKey(point);
      ends.set(key, (ends.get(key) ?? 0) + 1);
    }
  }
  yield;
  if (!segments.length) return roads.slice();
  const grid: SpatialGrid<Segment> = createSpatialGrid(segments, (segment) => ({
    minX: Math.min(segment.a.x, segment.b.x) - segment.half,
    maxX: Math.max(segment.a.x, segment.b.x) + segment.half,
    minZ: Math.min(segment.a.z, segment.b.z) - segment.half,
    maxZ: Math.max(segment.a.z, segment.b.z) + segment.half,
  }), { cellMeters: 16 });
  yield;

  /** The way whose strip covers (x, z), other than `own`, with the segment it lies on. */
  const strip = (x: number, z: number, own: WorldRoad): Segment | null => {
    let found: Segment | null = null;
    grid.anyNear({ minX: x, maxX: x, minZ: z, maxZ: z }, (segment) => {
      if (segment.road === own || distanceToSegment(x, z, segment.a, segment.b) > segment.half) return false;
      // A street over a path: the street is what the end is aimed at.
      if (!found || (isPath(found.road) && !isPath(segment.road))) found = segment;
      return !isPath(segment.road);
    });
    return found;
  };

  const out = roads.slice();
  let checked = 0;
  for (let roadIndex = 0; roadIndex < out.length; roadIndex += 1) {
    const road = out[roadIndex];
    if (!isPath(road) || road.points.length < 2 || !atGrade(road)) continue;
    let points: LocalPoint[] | null = null;
    for (const atStart of [true, false]) {
      checked += 1;
      if (checked % ENDS_PER_YIELD === 0) yield;
      const source: readonly LocalPoint[] = points ?? road.points;
      const end: LocalPoint = atStart ? source[0] : source[source.length - 1];
      const before: LocalPoint = atStart ? source[1] : source[source.length - 2];
      if ((ends.get(endKey(end)) ?? 0) > 1) continue;
      if (strip(end.x, end.z, road)) continue;
      const length = Math.hypot(end.x - before.x, end.z - before.z);
      if (length < 0.1) continue;
      const dx = (end.x - before.x) / length;
      const dz = (end.z - before.z) / length;
      let reached: LocalPoint | null = null;
      for (let along = STEP; along <= LINK_REACH + 1e-6; along += STEP) {
        const x: number = end.x + dx * along;
        const z: number = end.z + dz * along;
        const hit: Segment | null = strip(x, z, road);
        if (hit) {
          const sx = hit.b.x - hit.a.x;
          const sz = hit.b.z - hit.a.z;
          const cross = Math.abs(dx * sz - dz * sx) / (Math.hypot(sx, sz) || 1);
          if (cross < LINK_MIN_ANGLE) break;
          const overlap = isPath(hit.road) ? PATH_OVERLAP : STREET_OVERLAP;
          reached = { x: x + dx * overlap, z: z + dz * overlap };
          break;
        }
        if (!isOpen(x, z)) break;
      }
      if (!reached) continue;
      points = atStart ? [reached, ...source] : [...source, reached];
    }
    if (points) out[roadIndex] = { ...road, points };
  }
  return out;
}
