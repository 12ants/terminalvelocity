/**
 * The walk up to a vehicle's door before getting in: the shortest way from where the
 * player stands to the door, round the vehicle's body rather than through it.
 *
 * E used to put the player in the seat from wherever they stood within reach, on the far
 * side of the car or behind it, so the body simply vanished. Now it walks to the door
 * first, and a door on the far side means walking round the bonnet or the boot, whichever
 * is shorter.
 *
 * The planning is a visibility graph over one obstacle: the vehicle's footprint, a box in
 * its own frame grown by the walker's clearance. The nodes are the start, the door and
 * the box's four corners; an edge is any straight line that does not pass through the
 * box; the route is the shortest path over those edges, which round a single convex box
 * is the true shortest path. Six nodes, so it is planned once when E is pressed.
 *
 * Pure, in the vehicle's local frame: x across (+x is the vehicle's left, the driver's
 * door side in this world), z along (+z forward), the box centred on the origin.
 */
import type { LocalPoint } from '@/world/types';

export interface BoxFootprint {
  halfWidth: number;
  halfLength: number;
}

/** How far outside the box the corner nodes sit beyond the clearance, so a leg running
 * along a side of the grown box is not read as cutting into it. */
const CORNER_SLACK = 0.05;

/**
 * Whether the segment a→b passes through the open box |x| < halfX, |z| < halfZ: a
 * Liang-Barsky clip, which finds the stretch of the segment inside each pair of slabs.
 * Touching the boundary does not count; that is what lets a route run along a side.
 */
export function segmentCrossesBox(a: LocalPoint, b: LocalPoint, halfX: number, halfZ: number): boolean {
  let enter = 0;
  let leave = 1;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const slabs: Array<[number, number]> = [
    [-dx, a.x + halfX],
    [dx, halfX - a.x],
    [-dz, a.z + halfZ],
    [dz, halfZ - a.z],
  ];
  for (const [p, q] of slabs) {
    if (p === 0) {
      if (q <= 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) enter = Math.max(enter, t);
    else leave = Math.min(leave, t);
    if (enter >= leave) return false;
  }
  return leave - enter > 1e-6;
}

function insideBox(point: LocalPoint, halfX: number, halfZ: number): boolean {
  return Math.abs(point.x) < halfX && Math.abs(point.z) < halfZ;
}

/**
 * The waypoints from `from` to `to` round the footprint grown by `clearance`, not
 * including `from` and ending at `to`. Straight to `to` when nothing is in the way, and
 * also when either end is already inside the grown box: a player pressed against the
 * bodywork, or a door placed inside it, has nothing to walk round.
 */
export function planAroundBox(
  from: LocalPoint,
  to: LocalPoint,
  box: BoxFootprint,
  clearance: number,
): LocalPoint[] {
  const halfX = box.halfWidth + clearance;
  const halfZ = box.halfLength + clearance;
  if (insideBox(from, halfX, halfZ) || insideBox(to, halfX, halfZ) || !segmentCrossesBox(from, to, halfX, halfZ)) {
    return [to];
  }
  const cornerX = halfX + CORNER_SLACK;
  const cornerZ = halfZ + CORNER_SLACK;
  const nodes: LocalPoint[] = [
    from,
    to,
    { x: cornerX, z: cornerZ },
    { x: -cornerX, z: cornerZ },
    { x: -cornerX, z: -cornerZ },
    { x: cornerX, z: -cornerZ },
  ];
  // Dijkstra over six nodes: a plain scan for the nearest unsettled one is all it needs.
  const distanceTo = nodes.map(() => Number.POSITIVE_INFINITY);
  const previous = nodes.map(() => -1);
  const settled = nodes.map(() => false);
  distanceTo[0] = 0;
  for (let round = 0; round < nodes.length; round += 1) {
    let current = -1;
    for (let index = 0; index < nodes.length; index += 1) {
      if (!settled[index] && (current < 0 || distanceTo[index] < distanceTo[current])) current = index;
    }
    if (current < 0 || !Number.isFinite(distanceTo[current])) break;
    settled[current] = true;
    if (current === 1) break;
    for (let next = 0; next < nodes.length; next += 1) {
      if (settled[next] || segmentCrossesBox(nodes[current], nodes[next], halfX, halfZ)) continue;
      const via = distanceTo[current] + Math.hypot(nodes[next].x - nodes[current].x, nodes[next].z - nodes[current].z);
      if (via < distanceTo[next]) {
        distanceTo[next] = via;
        previous[next] = current;
      }
    }
  }
  if (previous[1] < 0) return [to];
  const route: LocalPoint[] = [];
  for (let node = 1; node > 0; node = previous[node]) route.unshift(nodes[node]);
  return route;
}

/** A walk in progress along planned waypoints, toward the last one. */
export interface ApproachWalk {
  /** Waypoints in the vehicle's frame, so the route moves with a vehicle that rolls. */
  waypoints: LocalPoint[];
  /** The waypoint being walked toward. */
  index: number;
  /** Seconds since the walk began; past APPROACH_GIVE_UP_SECONDS it gives up walking. */
  elapsed: number;
}

/** How near a waypoint counts as reached, in metres: under a stride, over the jitter the
 * collision slide leaves. The last one, the door, is held to the tighter of the two. */
const APPROACH_WAYPOINT_REACH = 0.45;
const APPROACH_DOOR_REACH = 0.3;
/**
 * How long a walk to the door may take before the player is simply put in, in seconds.
 * The route only knows about the vehicle; a lamp post or a kerb the walker snags on would
 * otherwise leave them pacing into it, and the reach the walk starts inside is a few
 * metres, which takes under two seconds to cover.
 */
export const APPROACH_GIVE_UP_SECONDS = 3.5;

export function beginApproach(waypoints: LocalPoint[]): ApproachWalk {
  return { waypoints, index: 0, elapsed: 0 };
}

/**
 * Advances the walk past every waypoint already reached from `here` (vehicle-local) and
 * says what to do: walk toward `target`, or arrive. Arrives at the door, or once the walk
 * has run out of time.
 */
export function stepApproach(
  walk: ApproachWalk,
  here: LocalPoint,
  dt: number,
): { arrived: true } | { arrived: false; target: LocalPoint } {
  walk.elapsed += Math.max(0, dt);
  const last = walk.waypoints.length - 1;
  while (walk.index <= last) {
    const point = walk.waypoints[walk.index];
    const reach = walk.index === last ? APPROACH_DOOR_REACH : APPROACH_WAYPOINT_REACH;
    if (Math.hypot(point.x - here.x, point.z - here.z) > reach) break;
    walk.index += 1;
  }
  if (walk.index > last || walk.elapsed >= APPROACH_GIVE_UP_SECONDS) return { arrived: true };
  return { arrived: false, target: walk.waypoints[walk.index] };
}
