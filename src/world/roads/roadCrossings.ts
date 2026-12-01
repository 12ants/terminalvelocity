/**
 * Zebra crossings where a footpath crosses a street at grade.
 *
 * A path is drawn first of the ground roads, and the street over it, so where a footway
 * crossed a street the walkway stopped at one kerb and started again at the other with
 * nothing between: every pavement broke at every street it crossed. A crossing joins the
 * two the way a real one does, striped across the carriageway from kerb to kerb.
 *
 * - **Where:** a drawn footpath's centreline crosses a primary, secondary or tertiary
 *   street's, both at grade there, at CROSSING_MIN_ANGLE or squarer. A residential street,
 *   a service road or a slip road is mostly crossed unmarked, and a motorway not at all.
 * - **What:** a plate CROSSING_WIDTH wide, square across the street, from kerb to kerb
 *   less CROSSING_KERB_INSET, laid over the ground as a junction patch is (PatchBuilder).
 *   It is painted in ZEBRA_STRIPE bands (ROAD_LANES.crossing), in the street's own style,
 *   so the asphalt between the stripes is the street's.
 * - **Drawn** after every ground road and every compound junction (roadMeshRenderOrder):
 *   nothing on the ground is drawn over it.
 * - **One per stretch:** footways crossing a street within CROSSING_SPACING of each other
 *   along it (a footway and a cycle track side by side) are one crossing, the first found.
 */
import * as THREE from 'three';

import { crossingIslandFor, medianIslandFor, type CrossingIsland, type CrossingPlace } from './crossingIslands';
import { PatchBuilder, type PatchRimPoint, type PavedFan, type RoadPatchContext } from './roadPatch';
import { getRoadFamily, ROAD_LANES, ZEBRA_GAP, ZEBRA_STRIPE } from './roadStyle';
import { createSpatialGrid } from '@/world/spatialGrid';
import type { WorldRoad } from '@/world/types';

export type RoadCrossingContext = Pick<
  RoadPatchContext,
  'flatAt' | 'drawnOnGround' | 'baseElevation' | 'surfaceAt' | 'groundBreaks' | 'focus'
>;

export interface RoadCrossing {
  id: string;
  /** The street it is painted on, in whose style it is drawn. */
  road: WorldRoad;
  geometry: THREE.BufferGeometry;
  fan: PavedFan;
  /** The refuge island halfway across it (crossingIslands.ts), where the street is wide
   * enough for one. On a divided road, the first of its two crossings holds the one island
   * in the median between them. */
  island: CrossingIsland | null;
  /** Where it lies on its street: the centreline point and the street's direction there. */
  place: CrossingPlace;
}

/** Pairs each crossing of a one-way carriageway with the crossing of the carriageway the
 * other way beside it, nearest first, and gives the pair one island in the median. */
function pairMedianIslands(crossings: RoadCrossing[]): void {
  const open = crossings.filter((crossing) => crossing.road.oneway && !crossing.island);
  const taken = new Set<RoadCrossing>();
  for (const crossing of open) {
    if (taken.has(crossing)) continue;
    let best: { other: RoadCrossing; island: CrossingIsland; apart: number } | null = null;
    for (const other of open) {
      if (other === crossing || taken.has(other) || other.road === crossing.road) continue;
      const island = medianIslandFor(`island:${crossing.id}+${other.id}`, crossing.place, other.place);
      if (!island) continue;
      const apart = Math.hypot(other.place.x - crossing.place.x, other.place.z - crossing.place.z);
      if (!best || apart < best.apart) best = { other, island, apart };
    }
    if (!best) continue;
    crossing.island = best.island;
    taken.add(crossing);
    taken.add(best.other);
  }
}

/** The streets that get them. */
const CROSSING_KINDS = new Set(['primary', 'secondary', 'tertiary']);
/** Squarer than this (60 degrees) or no crossing: a footway running along a street and
 * drifting across it is no crossing. */
const CROSSING_MIN_ANGLE = Math.sin((60 * Math.PI) / 180);
/** A crossing's width along the street. */
export const CROSSING_WIDTH = 3;
/** How far in from each kerb the stripes stop. */
export const CROSSING_KERB_INSET = 0.3;
/** Two crossings nearer than this along one street are one. */
const CROSSING_SPACING = 8;
/** How far either side of the crossing a way must be at grade. */
const PATH_REACH = 2;
/** Grid cells for the street segments, metres. */
const SEGMENT_CELL = 16;
/** Path segments tested between two yields. */
const SEGMENTS_PER_YIELD = 512;

interface Segment {
  road: WorldRoad;
  a: { x: number; z: number };
  b: { x: number; z: number };
  /** Distance along its road to `a`. */
  along: number;
}

function segmentsOf(road: WorldRoad): Segment[] {
  const segments: Segment[] = [];
  let along = 0;
  for (let index = 1; index < road.points.length; index += 1) {
    const a = road.points[index - 1];
    const b = road.points[index];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length > 1e-6) segments.push({ road, a, b, along });
    along += length;
  }
  return segments;
}

/** Plans every crossing within focus, sliced like the junction plan. */
export function* planRoadCrossingsJob(
  drawn: readonly WorldRoad[],
  context: RoadCrossingContext,
): Generator<void, RoadCrossing[]> {
  const focusSq = context.focus.radius ** 2;
  const inFocus = (road: WorldRoad) => road.points.some((point) => (point.x - context.focus.x) ** 2 + (point.z - context.focus.z) ** 2 <= focusSq);
  const streets = drawn.filter((road) => CROSSING_KINDS.has(road.kind) && !road.ramp && context.drawnOnGround(road) && inFocus(road));
  const paths = drawn.filter((road) => getRoadFamily(road.kind) === 'path' && road.structure !== 'bridge' && context.drawnOnGround(road) && inFocus(road));
  if (!streets.length || !paths.length) return [];
  const streetSegments = streets.flatMap(segmentsOf);
  const grid = createSpatialGrid(
    streetSegments,
    ({ a, b }) => ({ minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) }),
    { cellMeters: SEGMENT_CELL },
  );
  yield;

  const crossings: RoadCrossing[] = [];
  /** Per street, the distances along it crossings already stand at. */
  const placed = new Map<WorldRoad, number[]>();
  let work = 0;
  for (const path of paths) {
    for (const crossed of segmentsOf(path)) {
      work += 1;
      if (work >= SEGMENTS_PER_YIELD) {
        work = 0;
        yield;
      }
      const { a: c, b: d } = crossed;
      grid.forEachNear(
        { minX: Math.min(c.x, d.x), maxX: Math.max(c.x, d.x), minZ: Math.min(c.z, d.z), maxZ: Math.max(c.z, d.z) },
        (street) => {
          const { a, b } = street;
          const ex = b.x - a.x;
          const ez = b.z - a.z;
          const fx = d.x - c.x;
          const fz = d.z - c.z;
          const cross = ex * fz - ez * fx;
          const lengthE = Math.hypot(ex, ez);
          const lengthF = Math.hypot(fx, fz);
          if (Math.abs(cross) < CROSSING_MIN_ANGLE * lengthE * lengthF) return;
          const t = ((c.x - a.x) * fz - (c.z - a.z) * fx) / cross;
          const u = ((c.x - a.x) * ez - (c.z - a.z) * ex) / cross;
          if (t < 0 || t > 1 || u < 0 || u > 1) return;
          const alongStreet = street.along + t * lengthE;
          const near = placed.get(street.road);
          if (near?.some((along) => Math.abs(along - alongStreet) < CROSSING_SPACING)) return;
          if (!context.flatAt(street.road, alongStreet, street.road.width)) return;
          if (!context.flatAt(path, crossed.along + u * lengthF, PATH_REACH)) return;
          const crossing = buildCrossing(`crossing:${street.road.id}:${crossings.length}`, street.road, a.x + ex * t, a.z + ez * t, ex / lengthE, ez / lengthE, context);
          if (!crossing) return;
          crossings.push(crossing);
          if (near) near.push(alongStreet);
          else placed.set(street.road, [alongStreet]);
        },
      );
    }
  }
  pairMedianIslands(crossings);
  return crossings;
}

/** The whole plan in one call, for tests and anything outside the sliced build. */
export function planRoadCrossings(drawn: readonly WorldRoad[], context: RoadCrossingContext): RoadCrossing[] {
  const job = planRoadCrossingsJob(drawn, context);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/**
 * The plate at (x, z) on `road`, square across it along (tx, tz). Its along coordinate runs
 * from one kerb to the other, shifted so the stripes stand as far in from each.
 */
function buildCrossing(id: string, road: WorldRoad, x: number, z: number, tx: number, tz: number, context: RoadCrossingContext): RoadCrossing | null {
  const reach = road.width / 2 - CROSSING_KERB_INSET;
  if (!(reach > ZEBRA_STRIPE)) return null;
  const half = CROSSING_WIDTH / 2;
  // Across the street, the normal to its direction.
  const nx = -tz;
  const nz = tx;
  const length = reach * 2;
  const period = ZEBRA_STRIPE + ZEBRA_GAP;
  const stripes = Math.floor((length - ZEBRA_STRIPE) / period);
  const start = -(length - (stripes * period + ZEBRA_STRIPE)) / 2;
  const corner = (side: number, end: number): PatchRimPoint => [
    x + nx * reach * side + tx * half * end,
    z + nz * reach * side + tz * half * end,
    end,
    start + (side + 1) * reach,
  ];
  const rim = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
  const builder = new PatchBuilder(context, context.baseElevation(road), half);
  builder.fan(x, z, rim, true, { across: 0, along: start + reach });
  const geometry = builder.geometry(1, ROAD_LANES.crossing);
  if (!geometry) return null;
  return {
    id, road, geometry,
    fan: { centre: { x, z }, rim: rim.map(([px, pz]) => ({ x: px, z: pz })), closed: true },
    island: crossingIslandFor(`island:${id}`, road, x, z, tx, tz),
    place: { road, x, z, dirX: tx, dirZ: tz },
  };
}
