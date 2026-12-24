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

import { crossingIslandFor, refugesOf, type CrossingIsland, type CrossingPlace, type Refuge } from './crossingIslands';
import { PatchBuilder, type PatchRimPoint, type PavedFan, type RoadPatchContext } from './roadPatch';
import { getRoadFamily, ROAD_LANES, ZEBRA_GAP, ZEBRA_STRIPE } from './roadStyle';
import type { SurfaceWay } from './roadSurface';
import { createSpatialGrid } from '@/world/spatialGrid';
import { CROSSED_ON_FOOT } from '@/world/worldGeneration';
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
   * enough for one. A divided road's stands in the median, between its two crossings
   * (refugesOf). */
  island: CrossingIsland | null;
  /** Where it lies on its street: the centreline point and the street's direction there. */
  place: CrossingPlace;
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

/**
 * Where `paths` cross `streets`, sliced: the centreline point and the street's direction
 * there, one per CROSSING_SPACING of a street. `flatAt` says whether a way is at grade that
 * far along it.
 */
function* crossingPlacesJob(
  streets: readonly WorldRoad[],
  paths: readonly WorldRoad[],
  flatAt: (road: WorldRoad, along: number, reach: number) => boolean,
): Generator<void, CrossingPlace[], void> {
  const places: CrossingPlace[] = [];
  if (!streets.length || !paths.length) return places;
  const streetSegments = streets.flatMap(segmentsOf);
  const grid = createSpatialGrid(
    streetSegments,
    ({ a, b }) => ({ minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) }),
    { cellMeters: SEGMENT_CELL },
  );
  yield;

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
          if (!flatAt(street.road, alongStreet, street.road.width)) return;
          if (!flatAt(path, crossed.along + u * lengthF, PATH_REACH)) return;
          places.push({ road: street.road, x: a.x + ex * t, z: a.z + ez * t, dirX: ex / lengthE, dirZ: ez / lengthE });
          if (near) near.push(alongStreet);
          else placed.set(street.road, [alongStreet]);
        },
      );
    }
  }
  return places;
}

/** How far past the street's own edge a crossing's walking line runs: over the kerb line
 * wherever a rounded corner has set it back, short of the next street's. */
const WALK_LINE_OVERRUN = 2.5;

/** The line walked over a crossing, for the kerbs at its ends to come down to the road along
 * (kerbDrops.ts): the whole width of the stripes, whatever path leads to them. */
export function crossingWalkLine({ road, x, z, dirX, dirZ }: CrossingPlace): SurfaceWay {
  const reach = road.width / 2 + WALK_LINE_OVERRUN;
  return {
    points: [{ x: x - dirZ * reach, z: z + dirX * reach }, { x: x + dirZ * reach, z: z - dirX * reach }],
    halfWidth: CROSSING_WIDTH / 2,
    layer: 'walk',
    pavement: 0,
  };
}

const islandAt = (id: string, { road, x, z, dirX, dirZ }: CrossingPlace) => crossingIslandFor(`island:${id}`, road, x, z, dirX, dirZ);
const wideEnough = (road: WorldRoad) => road.width / 2 - CROSSING_KERB_INSET > ZEBRA_STRIPE;

/**
 * Plans every crossing within focus, sliced like the junction plan. `hiddenWalks` are the
 * footways the world settings leave undrawn (worldGeneration.ts): people still cross the
 * street where they do.
 */
export function* planRoadCrossingsJob(
  drawn: readonly WorldRoad[],
  context: RoadCrossingContext,
  hiddenWalks: readonly WorldRoad[] = [],
): Generator<void, RoadCrossing[]> {
  const focusSq = context.focus.radius ** 2;
  const inFocus = (road: WorldRoad) => road.points.some((point) => (point.x - context.focus.x) ** 2 + (point.z - context.focus.z) ** 2 <= focusSq);
  const streets = drawn.filter((road) => CROSSING_KINDS.has(road.kind) && !road.ramp && wideEnough(road) && context.drawnOnGround(road) && inFocus(road));
  if (!streets.length) return [];
  const paths = drawn
    .filter((road) => getRoadFamily(road.kind) === 'path' && road.structure !== 'bridge' && context.drawnOnGround(road) && inFocus(road))
    .concat(hiddenWalks.filter((road) => isAtGrade(road) && inFocus(road)));
  const found = (yield* crossingPlacesJob(streets, paths, context.flatAt)).map((place, index) => {
    const id = `crossing:${place.road.id}:${index}`;
    return { id, place, island: islandAt(id, place) };
  });
  // A divided road's two crossings each stop short of the island between them. The map's
  // widths often overlap its carriageways there, and the two sets of stripes lay across each
  // other between the island's halves.
  const medians = new Map<CrossingPlace, CrossingIsland>();
  for (const { island, places } of refugesOf(found)) {
    if (places.length > 1) for (const place of places) medians.set(place, island);
  }
  yield;
  const crossings: RoadCrossing[] = [];
  for (const { id, place, island } of found) {
    const crossing = buildCrossing(id, place, island, medians.get(place) ?? null, context);
    if (crossing) crossings.push(crossing);
  }
  return crossings;
}

/** With no elevation profile to ask: neither a bridge nor a tunnel, nor on another layer. */
const isAtGrade = (road: WorldRoad) => road.structure !== 'bridge' && road.structure !== 'tunnel' && (road.layer ?? 0) === 0;

/**
 * The refuge islands of a road network alone, by the rules planRoadCrossingsJob lays
 * crossings by but without the ground it lays them on: for the bus, whose route runs on well
 * past what the world has built (busCorridor.ts).
 */
export function refugesOn(roads: readonly WorldRoad[]): Refuge[] {
  const job = crossingPlacesJob(
    roads.filter((road) => CROSSING_KINDS.has(road.kind) && !road.ramp && wideEnough(road) && isAtGrade(road)),
    roads.filter((road) => CROSSED_ON_FOOT.has(road.kind) && isAtGrade(road)),
    () => true,
  );
  let step = job.next();
  while (!step.done) step = job.next();
  return refugesOf(step.value.map((place, index) => ({ id: `${index}`, place, island: islandAt(`${index}`, place) })));
}

/** The whole plan in one call, for tests and anything outside the sliced build. */
export function planRoadCrossings(
  drawn: readonly WorldRoad[], context: RoadCrossingContext, hiddenWalks: readonly WorldRoad[] = [],
): RoadCrossing[] {
  const job = planRoadCrossingsJob(drawn, context, hiddenWalks);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/**
 * The plate at (x, z) on `road`, square across it along (tx, tz). Its along coordinate runs
 * from one kerb to the other, shifted so the stripes stand as far in from each.
 */
function buildCrossing(
  id: string, place: CrossingPlace, island: CrossingIsland | null, median: CrossingIsland | null, context: RoadCrossingContext,
): RoadCrossing | null {
  const { road, x, z, dirX: tx, dirZ: tz } = place;
  const half = CROSSING_WIDTH / 2;
  // Across the street, the normal to its direction.
  const nx = -tz;
  const nz = tx;
  let left = road.width / 2 - CROSSING_KERB_INSET;
  let right = left;
  if (median) {
    const across = (median.x - x) * nx + (median.z - z) * nz;
    const reach = Math.max(ZEBRA_STRIPE, Math.abs(across) - median.width / 2);
    if (across > 0) right = Math.min(right, reach);
    else left = Math.min(left, reach);
  }
  const length = left + right;
  const period = ZEBRA_STRIPE + ZEBRA_GAP;
  const stripes = Math.floor((length - ZEBRA_STRIPE) / period);
  const start = -(length - (stripes * period + ZEBRA_STRIPE)) / 2;
  const corner = (across: number, end: number): PatchRimPoint => [
    x + nx * across + tx * half * end,
    z + nz * across + tz * half * end,
    end,
    start + left + across,
  ];
  const rim = [corner(-left, -1), corner(right, -1), corner(right, 1), corner(-left, 1)];
  const builder = new PatchBuilder(context, context.baseElevation(road), half);
  builder.fan(x, z, rim, true, { across: 0, along: start + left });
  const geometry = builder.geometry(1, ROAD_LANES.crossing);
  if (!geometry) return null;
  return {
    id, road, geometry,
    fan: { centre: { x, z }, rim: rim.map(([px, pz]) => ({ x: px, z: pz })), closed: true },
    island,
    place,
  };
}
