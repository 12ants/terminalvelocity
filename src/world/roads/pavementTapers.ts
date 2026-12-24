/**
 * Where a street carries on into one whose pavement is narrower, the pavement draws in to it.
 *
 * A pavement has one width, its street's class's (pavements.ts), and the map changes class at
 * a node: a main street's 8 m became a side street's 5.8 m, and that a lane's 3.2 m, in the
 * wide one's round end, a bulge in the paving's back edge with nothing there to round. The
 * kerbs already close in over such a joint (widthTapers.ts); this is the same rule for the
 * edge behind them. Laid as paving alone, over the narrower street's first metres, so it
 * only ever widens.
 */
import type { LocalPoint } from '@/world/types';
import { PointNodes } from './pointNodes';
import type { SurfaceWay } from './roadSurface';
import { directionFrom, firstMetres } from './widthTapers';

/** How far the back edge draws in per metre along the street: steeper than a kerb's, which a
 * wheel follows. */
const TAPER_GRADE = 1 / 5;
/** Two widths nearer than this are one width. */
const TAPER_MIN = 0.5;
const CARRIES_ON = Math.cos((30 * Math.PI) / 180);
const SAME_NODE = 0.3;
/** No taper is longer than this share of its piece, which may have one at its other end. */
const MAX_SHARE = 0.5;
const WAYS_PER_YIELD = 1_000;

interface Arm {
  way: SurfaceWay;
  atStart: boolean;
  x: number;
  z: number;
}

/** The paving to lay over the narrower pavements of `ways`, the surface's own. */
export function* pavementTapersJob(ways: readonly SurfaceWay[]): Generator<void, SurfaceWay[], void> {
  const nodes = new PointNodes<Arm[]>(SAME_NODE);
  for (let at = 0; at < ways.length; at += 1) {
    if (at % WAYS_PER_YIELD === WAYS_PER_YIELD - 1) yield;
    const way = ways[at];
    if ((way.layer !== 'carriageway' && way.layer !== 'cobble') || way.endHalfWidth !== undefined || !(way.pavement > 0)) continue;
    const last = way.points.length - 1;
    for (const atStart of [true, false]) {
      const on = directionFrom(way.points, atStart ? 0 : last, atStart ? 1 : -1);
      if (on) nodes.ensure(way.points[atStart ? 0 : last], () => []).push({ way, atStart, ...on });
    }
  }
  yield;
  const tapers: SurfaceWay[] = [];
  for (const arms of nodes.values) {
    if (arms.length < 2) continue;
    for (const { way, atStart, x, z } of arms) {
      const own = way.halfWidth + way.pavement;
      let widest = own;
      for (const other of arms) {
        if (other.way !== way && other.way.pavement - way.pavement >= TAPER_MIN && other.x * x + other.z * z <= -CARRIES_ON) {
          widest = Math.max(widest, other.way.halfWidth + other.way.pavement);
        }
      }
      if (widest - own < TAPER_MIN) continue;
      const from: readonly LocalPoint[] = atStart ? way.points : way.points.slice().reverse();
      let length = 0;
      for (let index = 1; index < from.length; index += 1) length += Math.hypot(from[index].x - from[index - 1].x, from[index].z - from[index - 1].z);
      const points = firstMetres(from, Math.min((widest - own) / TAPER_GRADE, length * MAX_SHARE));
      tapers.push({ points, halfWidth: widest, endHalfWidth: own, layer: 'paved', pavement: 0 });
    }
  }
  return tapers;
}
