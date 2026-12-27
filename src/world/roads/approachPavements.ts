/**
 * A bridge's pavement goes on over the ground until it joins another one.
 *
 * A street has a pavement where houses stand along it (pavements.ts) and a bridge from end to
 * end if any of it does (walkableDecks.ts), so out of town a bridge's own came down its ramp
 * and stopped where the ramp did, in the grass: a walk to nowhere (leonel, 2026-12-27: "if a
 * bridge has a sidewalk it needs to connect somewhere"). The rule: from where a walked deck
 * lands there is a pavement along the streets by the shortest way to one that has one already.
 * At the first corner on the way it does the same along each street out of it: the bridge has
 * a pavement on either side, and the one turns left there and the other right.
 * With none in reach, along the street that carries on to the first that joins or crosses it,
 * whose corner it ends at.
 */
import type { LocalPoint } from '@/world/types';
import { NARROW_PAVEMENT_WIDTH } from './pavements';
import { PointNodes } from './pointNodes';
import type { SurfaceWay } from './roadSurface';
import type { SurfaceWays } from './surfaceWays';

type Landing = SurfaceWays['landings'][number];

const SAME_NODE = 0.3;
/** Two ways carry on into each other when they turn less than this between them, as in widthTapers.ts. */
const CARRIES_ON = Math.cos((30 * Math.PI) / 180);
/** With no pavement and no street for this far, metres, the road is a country road, and the
 * pavement ends on it. */
const REACH = 250;
const WAYS_PER_YIELD = 400;

const isStreet = (way: SurfaceWay) => way.layer === 'carriageway' || way.layer === 'cobble';

function towards(from: LocalPoint, to: LocalPoint): { x: number; z: number } {
  const length = Math.hypot(to.x - from.x, to.z - from.z) || 1;
  return { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
}

interface Pass {
  way: SurfaceWay;
  index: number;
}

/** Where `point` lies along `way`, as a vertex or a share of the way past one; null off it. */
function placeOn({ points }: SurfaceWay, point: LocalPoint): number | null {
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const dx = points[index + 1].x - a.x;
    const dz = points[index + 1].z - a.z;
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq > 1e-9 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq)) : 0;
    if (Math.hypot(a.x + dx * t - point.x, a.z + dz * t - point.z) <= SAME_NODE) return index + t;
  }
  return null;
}

/** One segment of a way on the route to a pavement, by its two vertices. */
interface Leg {
  way: SurfaceWay;
  from: number;
  to: number;
}

/** The shortest way along the streets from `start`, at `point`, to one with a pavement, not by
 * way of the node `without`: its segments, none where it has one there already; null where none
 * is within REACH. */
function shortestToPavement(
  start: readonly Pass[], point: LocalPoint, at: (point: LocalPoint) => readonly Pass[], without?: readonly Pass[],
): Leg[] | null {
  interface Step { passes: readonly Pass[]; point: LocalPoint; length: number; leg: Leg | null; before: Step | null }
  const open: Step[] = [{ passes: start, point, length: 0, leg: null, before: null }];
  const done = new Set<readonly Pass[]>(without ? [without] : []);
  while (open.length) {
    let nearest = 0;
    for (let index = 1; index < open.length; index += 1) if (open[index].length < open[nearest].length) nearest = index;
    const [here] = open.splice(nearest, 1);
    if (done.has(here.passes)) continue;
    done.add(here.passes);
    if (here.passes.some(({ way }) => way.pavement > 0)) {
      const legs: Leg[] = [];
      for (let step: Step | null = here; step; step = step.before) if (step.leg) legs.unshift(step.leg);
      return legs;
    }
    for (const { way, index } of here.passes) {
      for (const to of [Math.floor(index) + 1, Math.ceil(index) - 1]) {
        const next = way.points[to];
        if (!next) continue;
        const length = here.length + Math.hypot(next.x - here.point.x, next.z - here.point.z);
        if (length > REACH) continue;
        const from = to > index ? Math.floor(index) : Math.ceil(index);
        open.push({ passes: at(next), point: next, length, leg: { way, from: Math.min(from, to), to: Math.max(from, to) }, before: here });
      }
    }
  }
  return null;
}

/**
 * `ways` with pavements carried on from `landings`, those of decks that have one. The ways that
 * get none are the same objects, and the whole array is where nothing is missing.
 */
export function* approachPavementsJob(landings: readonly Landing[], ways: SurfaceWay[]): Generator<void, SurfaceWay[], void> {
  if (landings.length === 0) return ways;
  // Only the streets in reach of a landing are filed: a snapshot has thousands.
  const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const { points: [{ x, z }] } of landings) {
    box.minX = Math.min(box.minX, x - REACH);
    box.maxX = Math.max(box.maxX, x + REACH);
    box.minZ = Math.min(box.minZ, z - REACH);
    box.maxZ = Math.max(box.maxZ, z + REACH);
  }
  const passes = new PointNodes<Pass[]>(SAME_NODE);
  const streets: SurfaceWay[] = [];
  for (let at = 0; at < ways.length; at += 1) {
    if (at % WAYS_PER_YIELD === WAYS_PER_YIELD - 1) yield;
    const way = ways[at];
    if (!isStreet(way) || way.endHalfWidth !== undefined || (way.unwalked && !(way.pavement > 0))) continue;
    if (!way.points.some(({ x, z }) => x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ)) continue;
    streets.push(way);
    way.points.forEach((point, index) => passes.ensure(point, () => []).push({ way, index }));
  }
  yield;

  /** The stretches to pave of each way, by vertex. */
  const paved = new Map<SurfaceWay, Array<[number, number]>>();
  const pave = (way: SurfaceWay, from: number, to: number) => {
    const known = paved.get(way);
    if (known) known.push([from, to]);
    else paved.set(way, [[from, to]]);
  };
  const joint = (point: LocalPoint): Pass[] => passes.at(point)
    ?? streets.flatMap((way) => { const index = placeOn(way, point); return index === null ? [] : [{ way, index }]; });
  for (const { points } of landings) {
    const route = shortestToPavement(joint(points[0]), points[0], (point) => passes.at(point) ?? []);
    yield;
    if (route) {
      for (const { way, from, to } of route) pave(way, from, to);
      let corner = points[0];
      let from = towards(points[1], points[0]);
      for (let leg = 0; leg <= route.length; leg += 1) {
        const here = leg ? passes.at(corner) ?? [] : joint(corner);
        const next = route[leg];
        const arms = here.flatMap(({ way, index }) => [Math.floor(index) + 1, Math.ceil(index) - 1].flatMap((to) => {
          const point = way.points[to];
          if (!point) return [];
          const on = towards(corner, point);
          if (on.x * from.x + on.z * from.z <= -CARRIES_ON) return [];
          return [{ way, to, point, low: to > index ? Math.floor(index) : to, high: to > index ? to : Math.ceil(index) }];
        }));
        if (arms.length >= 2) {
          for (const { way, to, point, low, high } of arms) {
            if (way.pavement > 0 || (next && next.way === way && next.from === low && next.to === high)) continue;
            const on = shortestToPavement(passes.at(point) ?? [{ way, index: to }], point, (place) => passes.at(place) ?? [], here);
            if (!on) continue;
            pave(way, low, high);
            for (const { way: along, from: a, to: b } of on) pave(along, a, b);
          }
          break;
        }
        if (!next) break;
        const [a, b] = [next.way.points[next.from], next.way.points[next.to]];
        const to = Math.hypot(a.x - corner.x, a.z - corner.z) > Math.hypot(b.x - corner.x, b.z - corner.z) ? a : b;
        from = towards(corner, to);
        corner = to;
      }
      yield;
      continue;
    }
    let node = points[0];
    let heading = towards(points[1], points[0]);
    let left = REACH;
    walk: while (left > 0) {
      let next: { way: SurfaceWay; from: number; step: 1 | -1; ahead: number } | null = null;
      const here = node === points[0] ? joint(node) : passes.at(node) ?? [];
      for (const { way, index } of here) {
        for (const step of [1, -1] as const) {
          const to = way.points[step > 0 ? Math.floor(index) + 1 : Math.ceil(index) - 1];
          if (!to) continue;
          const on = towards(node, to);
          const ahead = heading.x * on.x + heading.z * on.z;
          // The one with a pavement, where two pieces of the street lie on each other here.
          if (ahead >= CARRIES_ON && (!next || way.pavement > next.way.pavement || (way.pavement === next.way.pavement && ahead > next.ahead))) next = { way, from: index, step, ahead };
        }
      }
      if (!next || next.way.pavement > 0) break;
      const { way, from, step } = next;
      let at = step > 0 ? Math.floor(from) + 1 : Math.ceil(from) - 1;
      let joined: boolean;
      for (;;) {
        const to = way.points[at];
        left -= Math.hypot(to.x - node.x, to.z - node.z);
        heading = towards(node, to);
        node = to;
        joined = (passes.at(to) ?? []).some((other) => other.way !== way && [1, -1].some((side) => {
          const beyond = other.way.points[other.index + side];
          return beyond && Math.abs(heading.x * towards(to, beyond).x + heading.z * towards(to, beyond).z) < CARRIES_ON;
        }));
        if (joined || left <= 0 || !way.points[at + step]) break;
        at += step;
      }
      const stretch: [number, number] = step > 0 ? [Math.floor(from), at] : [at, Math.ceil(from)];
      if (paved.get(way)?.some(([a, b]) => a <= stretch[0] && b >= stretch[1])) break walk;
      pave(way, ...stretch);
      if (joined) break;
    }
    yield;
  }
  if (paved.size === 0) return ways;

  const ends: LocalPoint[] = [];
  const out = ways.flatMap((way) => {
    const stretches = paved.get(way);
    if (!stretches) return [way];
    const pieces: SurfaceWay[] = [];
    const isPaved = (segment: number) => stretches.some(([a, b]) => segment >= a && segment < b);
    let start = 0;
    for (let index = 1; index < way.points.length; index += 1) {
      if (index < way.points.length - 1 && isPaved(index) === isPaved(start)) continue;
      const piece = { ...way, points: way.points.slice(start, index + 1), pavement: isPaved(start) ? NARROW_PAVEMENT_WIDTH : 0 };
      if (piece.pavement) ends.push(piece.points[0], piece.points[piece.points.length - 1]);
      pieces.push(piece);
      start = index;
    }
    return pieces;
  });
  // The wedge that widens a street over a joint has the pavement of the street it lies on.
  return out.map((way) => (way.endHalfWidth !== undefined && isStreet(way) && way.pavement === 0
    && ends.some(({ x, z }) => Math.hypot(way.points[0].x - x, way.points[0].z - z) <= SAME_NODE)
    ? { ...way, pavement: NARROW_PAVEMENT_WIDTH } : way));
}
