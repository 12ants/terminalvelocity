/**
 * The map's flights of steps (OSM `highway=steps`), drawn as steps on a hill and stood on.
 *
 * A steps way was a path like any other: a strip of gravel or paving draped on the ground,
 * so the stairs up Södermalm's cliffs and through every hillside park were ramps. Where the
 * snapshot has real elevation, each one is laid along its way as treads STAIR_GOING deep:
 * a riser of exactly STAIR_RISER where the ground under a tread rises past the one before
 * it, a landing where it does not, so a flight reads as steps with landings between, never
 * as a run of uneven lips. Each tread's top is over the highest ground under it, so none
 * is buried, and its foot is sunk into the slope. The path's own strip stays under it.
 *
 * The ground is Mapterhorn's eight-metre grid, which smooths away the short, steep banks
 * real steps climb: measured on the shipped tiles, the steepest flight rose 0.24 m a metre
 * and a third rose under 0.05. So most flights are a few risers and long landings, and a
 * level one is a single landing, a stone walk a few centimetres proud of the ground.
 * Without elevation the ground is flat and the steps stay the path they were, so the flat
 * world is what it was.
 *
 * Nothing collides with a tread; an on-foot body stands on it through `StairFooting`, as
 * it does on a doorstep (threeWorld's doorstepSurfaceAt).
 */
import * as THREE from 'three';

import { ROAD_BASE_ELEVATION } from '@/world/roads/roadElevationProfile';
import { KERB_HEIGHT } from '@/world/roads/sidewalks';
import { createSpatialGrid, type SpatialGrid } from '@/world/spatialGrid';
import type { LocalPoint, WorldRoad } from '@/world/types';

/** The rise of a step a flight is laid for, metres: the stoops' (doorstep.ts). */
export const STAIR_RISER = 0.16;
/** The going of a step: the depth of a tread that has a riser at its front. */
export const STAIR_GOING = 0.3;
/** How far a tread stands over the highest ground under it, and how far its foot is sunk
 * under the lowest: no gap below, and above clear of the pavement a street's steps are laid
 * through, which came up between them in a row of blades down every hill of San Francisco. */
export const TREAD_LIFT = ROAD_BASE_ELEVATION + KERB_HEIGHT + 0.03;
const TREAD_SINK = 0.3;
/** A way shorter than this is a single step the path's own drape already shows. */
const MIN_FLIGHT = 1;
/** Flights laid between two yields. */
const FLIGHTS_PER_YIELD = 8;

export interface StairTread {
  /** The middle of the tread, in plan. */
  x: number;
  z: number;
  /** Unit direction up or down the flight, along the way. */
  alongX: number;
  alongZ: number;
  /** Across the way, and along it. */
  width: number;
  depth: number;
  /** World heights of the tread's top and of its sunk foot. */
  top: number;
  bottom: number;
}

/** A way the map tags as steps, on the ground: a flight on a bridge or in a tunnel is the
 * deck's or the bore's. */
export function isGroundFlight(road: WorldRoad): boolean {
  return road.steps === true && road.points.length >= 2 && road.width > 0
    && road.structure !== 'bridge' && road.structure !== 'tunnel' && (road.layer ?? 0) === 0;
}

/** The point and the unit direction `distance` metres along `points`. */
function pointAlong(points: readonly LocalPoint[], lengths: readonly number[], distance: number): { x: number; z: number; dx: number; dz: number } {
  let index = 1;
  while (index < lengths.length - 1 && lengths[index] < distance) index += 1;
  const a = points[index - 1];
  const b = points[index];
  const span = lengths[index] - lengths[index - 1];
  const t = span > 0 ? Math.max(0, Math.min(1, (distance - lengths[index - 1]) / span)) : 0;
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    dx: span > 0 ? (b.x - a.x) / span : 1,
    dz: span > 0 ? (b.z - a.z) / span : 0,
  };
}

/** Which segment of `points` a distance along them falls in. */
function segmentAt(lengths: readonly number[], distance: number): number {
  let index = 1;
  while (index < lengths.length - 1 && lengths[index] < distance) index += 1;
  return index;
}

/**
 * The treads of a flight along `points`, `width` across, on the ground `groundAt` gives:
 * a riser of STAIR_RISER wherever the ground under the next STAIR_GOING rises past the
 * tread before, as many as it takes, and one down wherever it falls a riser below; a
 * landing, the one tread run on, where it does neither. Landings are not run round a bend
 * of the way, so a tread is never a chord across one. Empty for a way too short to be a
 * flight.
 */
export function stairTreads(
  points: readonly LocalPoint[],
  width: number,
  groundAt: (x: number, z: number) => number,
): StairTread[] {
  const lengths = [0];
  for (let index = 1; index < points.length; index += 1) {
    lengths.push(lengths[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z));
  }
  const length = lengths[lengths.length - 1];
  if (!(length >= MIN_FLIGHT)) return [];
  /** The ground at the middle of the way and at both its sides, `distance` along it: a hill
   * runs across a flight as well as up it, and buried its high side. */
  const heightsAt = (distance: number) => {
    const { x, z, dx, dz } = pointAlong(points, lengths, distance);
    return [-0.5, 0, 0.5].map((side) => groundAt(x - dz * width * side, z + dx * width * side));
  };
  const count = Math.max(1, Math.round(length / STAIR_GOING));
  const going = length / count;
  // Units of one going each, then run together where they are one landing.
  const spans: Array<{ from: number; to: number; top: number; low: number; segment: number; whole: boolean }> = [];
  let top = Number.NaN;
  for (let index = 0; index < count; index += 1) {
    const from = index * going;
    const heights = [...heightsAt(from), ...heightsAt(from + going / 2), ...heightsAt(from + going)];
    const need = Math.max(...heights) + TREAD_LIFT;
    if (Number.isNaN(top)) top = need;
    else if (need > top) top += STAIR_RISER * Math.ceil((need - top) / STAIR_RISER - 1e-9);
    else if (need < top - STAIR_RISER) top -= STAIR_RISER * Math.floor((top - need) / STAIR_RISER + 1e-9);
    const low = Math.min(...heights);
    const segment = segmentAt(lengths, from + going / 2);
    // On one segment of the way end to end: a unit across a bend stands alone.
    const whole = segmentAt(lengths, from) === segment && segmentAt(lengths, from + going) === segment;
    const last = spans[spans.length - 1];
    if (last && last.whole && whole && last.top === top && last.segment === segment) {
      last.to = from + going;
      last.low = Math.min(last.low, low);
    } else {
      spans.push({ from, to: from + going, top, low, segment, whole });
    }
  }
  return spans.map((span) => {
    const start = pointAlong(points, lengths, span.from);
    const end = pointAlong(points, lengths, span.to);
    const spanX = end.x - start.x;
    const spanZ = end.z - start.z;
    const chord = Math.hypot(spanX, spanZ);
    return {
      x: (start.x + end.x) / 2,
      z: (start.z + end.z) / 2,
      alongX: chord > 0 ? spanX / chord : start.dx,
      alongZ: chord > 0 ? spanZ / chord : start.dz,
      width,
      depth: chord > 0 ? chord : span.to - span.from,
      top: span.top,
      bottom: span.low - TREAD_SINK,
    };
  });
}

/** The treads of every flight in `roads`, in slices. */
export function* stairTreadsJob(
  roads: readonly WorldRoad[],
  groundAt: (x: number, z: number) => number,
): Generator<void, StairTread[], void> {
  const treads: StairTread[] = [];
  let laid = 0;
  for (const road of roads) {
    if (!isGroundFlight(road)) continue;
    treads.push(...stairTreads(road.points, road.width, groundAt));
    laid += 1;
    if (laid % FLIGHTS_PER_YIELD === 0) yield;
  }
  return treads;
}

/** The treads drawn, as something to stand on. */
export interface StairFooting {
  /** World height of the highest tread over (x, z), or null off every flight. */
  topAt(x: number, z: number): number | null;
}

/** A flight is a few metres across and asked about at one point at a time. */
const FOOTING_CELL = 16;

export function stairFooting(treads: readonly StairTread[]): StairFooting | null {
  if (!treads.length) return null;
  const grid: SpatialGrid<StairTread> = createSpatialGrid(treads, (tread) => {
    const reach = Math.hypot(tread.width, tread.depth) / 2;
    return { minX: tread.x - reach, maxX: tread.x + reach, minZ: tread.z - reach, maxZ: tread.z + reach };
  }, { cellMeters: FOOTING_CELL });
  // Asked every physics tick by each on-foot body, so the query allocates nothing.
  const probe = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  let probeX = 0;
  let probeZ = 0;
  let highest: number | null = null;
  const visit = (tread: StairTread) => {
    const dx = probeX - tread.x;
    const dz = probeZ - tread.z;
    const along = dx * tread.alongX + dz * tread.alongZ;
    const across = dx * -tread.alongZ + dz * tread.alongX;
    if (Math.abs(along) > tread.depth / 2 || Math.abs(across) > tread.width / 2) return;
    if (highest === null || tread.top > highest) highest = tread.top;
  };
  return {
    topAt(x, z) {
      probe.minX = probe.maxX = probeX = x;
      probe.minZ = probe.maxZ = probeZ = z;
      highest = null;
      grid.forEachNear(probe, visit);
      return highest;
    },
  };
}

/** The stone of a flight: a granite step's grey, a shade under the pavement's. */
const STAIR_STONE = '#8C8A85';

/**
 * The treads as one instanced draw of boxes, each from its sunk foot to its top. Its
 * material is its own, and is disposed with the build that drew it.
 */
export function createStairMesh(treads: readonly StairTread[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: STAIR_STONE, roughness: 0.9 }),
    treads.length,
  );
  mesh.name = 'world:stairs';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const matrix = new THREE.Matrix4();
  const across = new THREE.Vector3();
  const up = new THREE.Vector3();
  const along = new THREE.Vector3();
  treads.forEach((tread, index) => {
    const height = tread.top - tread.bottom;
    // Across, up, along: right-handed, so no tread is drawn turned inside out.
    across.set(tread.alongZ, 0, -tread.alongX).multiplyScalar(tread.width);
    up.set(0, height, 0);
    along.set(tread.alongX, 0, tread.alongZ).multiplyScalar(tread.depth);
    matrix.makeBasis(across, up, along);
    matrix.setPosition(tread.x, tread.bottom + height / 2, tread.z);
    mesh.setMatrixAt(index, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

