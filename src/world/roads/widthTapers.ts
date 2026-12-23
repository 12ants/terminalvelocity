/**
 * Where one road carries on into another of a different width, the narrower starts as wide
 * as the wider ends and draws in from there.
 *
 * A way has one width, its class's, and the map changes class at a node: a residential
 * street becomes a service road, a tertiary street a residential one across a junction.
 * Joined as they are (roadSurface.ts), the wider one ends in its round cap, a knuckle in
 * both kerbs where nothing is, and it was the commonest fault in how roads meet: 286 joints
 * in the 47 places surveyed 2026-12-23. The rule is the same for every class and junction:
 *
 *     the kerbs of a road that carries on never step; they close in by TAPER_GRADE.
 *
 * Told by the ways' own ends and directions, never by a place or a class. Only widens: the
 * narrower way's first metres are laid once more, over its own strip, with a width that
 * falls along them (SurfaceWay.endHalfWidth). Nested strips of one width each were tried,
 * and their round ends left a ripple down both kerbs.
 */
import type { LocalPoint, WorldRoad } from '@/world/types';

/** How far a kerb draws in per metre along the road: 1 in 12, 9 m of road for a street of
 * 6 m that becomes one of 4.5 m. */
export const TAPER_GRADE = 1 / 12;
/** Two widths nearer than this are one width. */
const TAPER_MIN = 0.3;
/** Two ways carry on into each other when they turn less than this between them (30
 * degrees). A side street is square to the road it ends on, and flares by its corner. */
const CARRIES_ON = Math.cos((30 * Math.PI) / 180);
/** Two ends this near are one node: the map's shared point, a few centimetres apart after
 * each way was smoothed on its own. */
const SAME_NODE = 0.3;
/** Direction is read this far from the node, metres: past a short first segment's jitter. */
const DIRECTION_REACH = 5;
/** No taper is longer than this share of its way, which may have one at its other end. */
const MAX_SHARE = 0.5;
const ROADS_PER_YIELD = 1_000;

/** Half-width a way starts from at either end, where that is wider than its own. */
export interface WidthTaper {
  start?: number;
  end?: number;
}

/** Unit direction from `points[at]` along the way, `step` a vertex at a time. */
function directionFrom(points: readonly LocalPoint[], at: number, step: 1 | -1): { x: number; z: number } | null {
  const from = points[at];
  let x = 0, z = 0;
  for (let index = at + step; index >= 0 && index < points.length; index += step) {
    x = points[index].x - from.x;
    z = points[index].z - from.z;
    if (Math.hypot(x, z) >= DIRECTION_REACH) break;
  }
  const length = Math.hypot(x, z);
  return length > 1e-6 ? { x: x / length, z: z / length } : null;
}

interface Node {
  point: LocalPoint;
  arms: Array<{ road: WorldRoad; atStart: boolean | null; x: number; z: number }>;
}

/**
 * The tapers of `roads`, by road id: the carriageways that can meet, in any order.
 * `narrows` says which of them may be widened at an end.
 */
export function* widthTapersJob(
  roads: readonly WorldRoad[],
  narrows: (road: WorldRoad) => boolean,
): Generator<void, Map<string, WidthTaper>, void> {
  const tapers = new Map<string, WidthTaper>();
  // Ends filed under every cell their node reaches into, so a vertex asks its own cell only.
  // Keyed by a number, as every grid here is; a world is far inside 2^20 m of its origin.
  const cellKey = (ix: number, iz: number) => (ix + 1_048_576) * 2_097_152 + (iz + 1_048_576);
  const cells = new Map<number, Node[]>();
  const nodes: Node[] = [];
  const nodeAt = (point: LocalPoint) => cells.get(cellKey(Math.floor(point.x), Math.floor(point.z)))
    ?.find((node) => Math.hypot(node.point.x - point.x, node.point.z - point.z) <= SAME_NODE);
  let worked = 0;
  for (const road of roads) {
    if (++worked % ROADS_PER_YIELD === 0) yield;
    if (road.points.length < 2) continue;
    for (const point of [road.points[0], road.points[road.points.length - 1]]) {
      if (nodeAt(point)) continue;
      const node: Node = { point, arms: [] };
      nodes.push(node);
      for (let ix = Math.floor(point.x - SAME_NODE); ix <= Math.floor(point.x + SAME_NODE); ix += 1) {
        for (let iz = Math.floor(point.z - SAME_NODE); iz <= Math.floor(point.z + SAME_NODE); iz += 1) {
          const known = cells.get(cellKey(ix, iz));
          if (known) known.push(node);
          else cells.set(cellKey(ix, iz), [node]);
        }
      }
    }
  }
  for (const road of roads) {
    if (++worked % ROADS_PER_YIELD === 0) yield;
    const last = road.points.length - 1;
    for (let index = 0; index <= last && last > 0; index += 1) {
      const node = nodeAt(road.points[index]);
      if (!node) continue;
      // A road through the node is an arm either way, and carries on into itself.
      const back = index > 0 ? directionFrom(road.points, index, -1) : null;
      const on = index < last ? directionFrom(road.points, index, 1) : null;
      if (back) node.arms.push({ road, atStart: index === last ? false : null, ...back });
      if (on) node.arms.push({ road, atStart: index === 0 ? true : null, ...on });
    }
  }
  yield;
  for (const { arms } of nodes) {
    for (const arm of arms) {
      if (arm.atStart === null || !narrows(arm.road)) continue;
      let widest = 0;
      for (const other of arms) {
        if (other !== arm && other.x * arm.x + other.z * arm.z <= -CARRIES_ON) widest = Math.max(widest, other.road.width);
      }
      if (widest - arm.road.width < TAPER_MIN) continue;
      // Beside a way as wide, going the same way out of the node, it is a slip road leaving
      // the main one, which carries the width on: widened, it would pave their gore.
      if (arms.some((other) => other !== arm && other.road.width > arm.road.width && other.x * arm.x + other.z * arm.z >= CARRIES_ON)) continue;
      const taper = tapers.get(arm.road.id) ?? {};
      if (arm.atStart) taper.start = widest / 2;
      else taper.end = widest / 2;
      tapers.set(arm.road.id, taper);
    }
  }
  return tapers;
}

/** How long the taper from `wide` to `narrow`, both half-widths, is on a way `length` long. */
function taperLength(wide: number, narrow: number, length: number): number {
  return Math.min((wide - narrow) / TAPER_GRADE, length * MAX_SHARE);
}

/** How much wider than its own half-width a tapered way is on each side, `along` it. */
export function taperExtra(taper: WidthTaper | undefined, halfWidth: number, length: number, along: number): number {
  if (!taper) return 0;
  let extra = 0;
  for (const [wide, from] of [[taper.start, along], [taper.end, length - along]] as const) {
    if (wide === undefined || wide <= halfWidth) continue;
    const reach = taperLength(wide, halfWidth, length);
    if (from < reach) extra = Math.max(extra, (wide - halfWidth) * (1 - Math.max(0, from) / reach));
  }
  return extra;
}

/** The first `length` metres of `points`. */
function firstMetres(points: readonly LocalPoint[], length: number): LocalPoint[] {
  const out: LocalPoint[] = [points[0]];
  let left = length;
  for (let index = 1; index < points.length && left > 0; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const span = Math.hypot(b.x - a.x, b.z - a.z);
    const t = span <= left ? 1 : left / span;
    out.push(t === 1 ? b : { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    left -= span;
  }
  return out;
}

/**
 * The taper from half-width `wide` at the start of `points` down to `narrow`, as the stretch
 * of way it is laid on; null where there is no length to draw in over. `length` is the whole
 * way's.
 */
export function taperStretch(points: readonly LocalPoint[], wide: number, narrow: number, length: number): { points: LocalPoint[]; halfWidth: number; endHalfWidth: number } | null {
  const reach = taperLength(wide, narrow, length);
  if (!(reach > 0.1) || points.length < 2) return null;
  return { points: firstMetres(points, reach), halfWidth: wide, endHalfWidth: narrow };
}
