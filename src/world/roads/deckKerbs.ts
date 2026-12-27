/**
 * Where a street climbs onto a deck with a sidewalk of its own, the street's kerbs close in
 * to meet the deck's.
 *
 * On the ground the pavement lies outside the road's width; on a deck there is nothing
 * outside it, so the sidewalk is taken off the carriageway (bridgeDecks.ts's
 * DECK_SIDEWALK). Laid end to end the two kerbs were 1.6 m apart, and the deck's began as a
 * stub of stone standing out in the road, at the foot of nearly every ramp of the 40 places
 * surveyed 2026-12-24. The rule, whatever the road and the bridge:
 *
 *     a kerb that carries on over a joint never steps; it closes in by TAPER_GRADE.
 *
 * Laid as a wedge along the kerb (the `narrow` layer): taken out of the carriageway, so the
 * pavement beside it grows into it and the gutter follows. Read off the sidewalk the deck
 * was really given, side by side, so the side facing the other half of a dual carriageway,
 * or a footbridge of its own, keeps its kerb where it was. It stops short of a side street
 * on its own side, whose mouth it would otherwise pave.
 */
import type { LocalPoint } from '@/world/types';
import { DECK_SIDEWALK, type DeckSheet } from './bridgeDecks';
import { PointNodes } from './pointNodes';
import { CLOSE_RADIUS, pointInPolygons, type SurfaceWay } from './roadSurface';
import type { SurfaceWays } from './surfaceWays';
import { TAPER_GRADE } from './widthTapers';

type Landing = SurfaceWays['landings'][number];

/** Two points this near are one node of the map, a few centimetres apart after each way was
 * smoothed on its own. */
const SAME_NODE = 0.3;
/** Two streets out of a node this near in direction (the sine between them) are one. */
const SAME_WAY = 0.02;
/** Two ways carry on into each other when they turn less than this between them, as in
 * widthTapers.ts. */
const CARRIES_ON = Math.cos((30 * Math.PI) / 180);
/** Where past the joint the deck is asked for its sidewalk, metres: its end is rounded or cut
 * a little off the line, and a bend there leaves a wedge. */
const DECK_PROBES = [1, 2.5, 4];
/** The least a wedge closes in over, metres: a corner cut at 45 degrees, where a side street
 * leaves so near the joint that there is no room for more. Until 2026-12-27 there was none
 * under 4 m, and the deck's pavement ended square in front of the corner it led to, with the
 * street's own pavement a step to the side of it. */
const MIN_LENGTH = DECK_SIDEWALK;
/** What a wedge has room for up to a side street's own rounded corner, where it is short. */
const SHORT = 4;
/** A kerb this near the deck's is the same kerb. */
const MIN_STEP = 0.15;
/** Metres between two points of the wedge: a kerb round a bend follows the bend. */
const STEP = 3;
/** Cell the vertices near a joint are sorted out by, metres: more than any wedge is long. */
const CELL = 64;
const WAYS_PER_YIELD = 400;

/** One piece of a street's surface through a node: which vertex of it lies there. */
interface Pass {
  way: SurfaceWay;
  index: number;
  /** The way it is a piece of, where the node was set into a copy of it (`passAlong`). */
  of?: SurfaceWay;
}

const isStreet = (way: SurfaceWay) => (way.layer === 'carriageway' || way.layer === 'cobble') && way.endHalfWidth === undefined;

function towards(from: LocalPoint, to: LocalPoint): { x: number; z: number } {
  const length = Math.hypot(to.x - from.x, to.z - from.z) || 1;
  return { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
}

/** One street out of a node: the piece it is in, which way along it, and its direction. */
interface Arm {
  way: SurfaceWay;
  of: SurfaceWay;
  index: number;
  step: 1 | -1;
  on: { x: number; z: number };
}

/**
 * The street that runs through `joint` between two of its vertices, with one set into it there,
 * or null. The ground's street often runs on under the deck's foot, and thinned out it has no
 * vertex on the line the deck lands on: a third of the joints in the places surveyed had no
 * street back from them, and the deck's pavement stood square in the road (2026-12-27).
 */
function passAlong(way: SurfaceWay, joint: LocalPoint): Pass | null {
  for (let index = 1; index < way.points.length; index += 1) {
    const a = way.points[index - 1];
    const b = way.points[index];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    if (lengthSq < 1e-6) continue;
    const t = ((joint.x - a.x) * dx + (joint.z - a.z) * dz) / lengthSq;
    if (t <= 0 || t >= 1 || Math.hypot(a.x + dx * t - joint.x, a.z + dz * t - joint.z) > SAME_NODE) continue;
    return { way: { ...way, points: [...way.points.slice(0, index), joint, ...way.points.slice(index)] }, index, of: way };
  }
  return null;
}

function armsAt(node: LocalPoint, passes: PointNodes<Pass[]>): Arm[] {
  return (passes.at(node) ?? []).flatMap(({ way, index, of = way }) => ([1, -1] as const).flatMap((step) => {
    const next = way.points[index + step];
    return next ? [{ way, of, index, step, on: towards(way.points[index], next) }] : [];
  }));
}

/**
 * The street back from a joint as its kerb on `side` sees it: its centreline from there, up
 * to `reach` metres of it, how wide it is and the ways it is made of. Through a node where
 * it only carries on; up to the mouth of the first street that comes in on that side, and to
 * where its pavement stops. A street on the other side is no matter to this kerb, and where
 * the street forks this kerb goes with the outer of the two: until 2026-12-25 either stopped
 * both kerbs, and a deck two carriageways ran onto together kept its square stubs.
 */
function streetBack(landing: Landing, side: 1 | -1, passes: PointNodes<Pass[]>, reach: number): { points: LocalPoint[]; length: number; halfWidth: number; ways: Set<SurfaceWay> } | null {
  const points: LocalPoint[] = [landing.points[0]];
  const ways = new Set<SurfaceWay>();
  let heading = towards(landing.points[1], landing.points[0]);
  let length = 0;
  let halfWidth = 0;
  while (length < reach) {
    const node = points[points.length - 1];
    /** How far out to this kerb's side a street leaves: besideLine's own side. */
    const out = ({ on }: Arm) => (heading.x * on.z - heading.z * on.x) * side;
    const ahead = ({ on }: Arm) => heading.x * on.x + heading.z * on.z;
    let next: Arm | null = null;
    /** The widest street that joins here, half of it: its mouth is no place for a kerb. */
    let joining = 0;
    for (const arm of armsAt(node, passes)) {
      if (ahead(arm) >= CARRIES_ON) {
        // Two pieces of one street can lie on each other here, one of them unpaved.
        const further = next ? out(arm) - out(next) : 1;
        if (further > SAME_WAY || (further > -SAME_WAY && arm.way.pavement > next!.way.pavement)) next = arm;
      } else if (ahead(arm) > -CARRIES_ON && out(arm) > 0) joining = Math.max(joining, arm.way.halfWidth);
    }
    if (joining) {
      const room = length - joining - 2 * CLOSE_RADIUS;
      // A slanting mouth's corner is further back than a square one's: only where there is
      // room to spare is that allowed for.
      length = Math.max(MIN_LENGTH, Math.min(room < SHORT ? room + CLOSE_RADIUS : room, length));
      break;
    }
    if (!next || !(next.way.pavement > 0) || (halfWidth && Math.abs(next.way.halfWidth - halfWidth) > MIN_STEP)) break;
    const { way, of, index, step } = next;
    halfWidth ||= way.halfWidth;
    ways.add(of);
    const to = way.points[index + step];
    length += Math.hypot(to.x - node.x, to.z - node.z);
    heading = towards(node, to);
    points.push(to);
  }
  return halfWidth ? { points, length: Math.min(length, reach), halfWidth, ways } : null;
}

/** The line `offsetAt` metres to the side of `points`, over its first `length` metres. */
function besideLine(points: readonly LocalPoint[], length: number, side: 1 | -1, offsetAt: (along: number) => number): LocalPoint[] {
  const out: LocalPoint[] = [];
  let along = 0;
  for (let index = 1; index < points.length && along < length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const span = Math.hypot(b.x - a.x, b.z - a.z);
    if (span < 1e-6) continue;
    const used = Math.min(span, length - along);
    const pieces = Math.max(1, Math.ceil(used / STEP));
    for (let piece = out.length ? 1 : 0; piece <= pieces; piece += 1) {
      const t = (used * piece) / pieces;
      // Mitred at a bend: square to the direction the two segments share there.
      const after = piece === pieces && used === span && index + 1 < points.length ? towards(b, points[index + 1]) : null;
      const here = towards(a, b);
      const dx = here.x + (after?.x ?? here.x);
      const dz = here.z + (after?.z ?? here.z);
      const norm = Math.hypot(dx, dz) || 1;
      const offset = offsetAt(along + t) * side;
      out.push({ x: a.x + here.x * t - (dz / norm) * offset, z: a.z + here.z * t + (dx / norm) * offset });
    }
    along += used;
  }
  return out;
}

/**
 * The wedges that close the ground's kerbs in to the decks', for the surface to be planned
 * with (roadSurface.ts). `ways` are the ways it is planned from.
 */
export function* deckKerbsJob(landings: readonly Landing[], sheets: readonly DeckSheet[], ways: readonly SurfaceWay[]): Generator<void, SurfaceWay[], void> {
  const wedges: SurfaceWay[] = [];
  const paved = sheets.filter((sheet) => sheet.paved.length > 0);
  if (landings.length === 0 || paved.length === 0) return wedges;
  const boxes = paved.map((sheet) => {
    const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (const { outer } of sheet.paved) {
      for (const { x, z } of outer) {
        box.minX = Math.min(box.minX, x);
        box.maxX = Math.max(box.maxX, x);
        box.minZ = Math.min(box.minZ, z);
        box.maxZ = Math.max(box.maxZ, z);
      }
    }
    return box;
  });
  const onDeckSidewalk = (x: number, z: number) => boxes.some((box, index) => x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ
    && pointInPolygons(paved[index].paved, x, z));

  /** Each joint, with the sides of it whose deck has a sidewalk. */
  const joints: Array<{ landing: Landing; sides: Array<1 | -1> }> = [];
  for (const landing of landings) {
    const [joint, next] = landing.points;
    const on = towards(joint, next);
    // Seen going back down the street, which is how its wedge is laid.
    const sides = ([1, -1] as const).filter((side) => DECK_PROBES.some((probe) => {
      const across = (landing.halfWidth - DECK_SIDEWALK / 2) * side;
      return onDeckSidewalk(joint.x + on.x * probe + on.z * across, joint.z + on.z * probe - on.x * across);
    }));
    if (sides.length) joints.push({ landing, sides });
  }
  yield;
  if (joints.length === 0) return wedges;

  // Only the vertices near a joint are filed: a snapshot has tens of thousands.
  const cellOf = (x: number, z: number) => (Math.floor(x / CELL) + 1_048_576) * 2_097_152 + Math.floor(z / CELL) + 1_048_576;
  const near = new Set<number>();
  for (const { landing: { points: [joint] } } of joints) {
    for (let dx = -1; dx <= 1; dx += 1) for (let dz = -1; dz <= 1; dz += 1) near.add(cellOf(joint.x + dx * CELL, joint.z + dz * CELL));
  }
  const passes = new PointNodes<Pass[]>(SAME_NODE);
  const beside: Beside[] = [];
  for (let at = 0; at < ways.length; at += 1) {
    if (at % WAYS_PER_YIELD === WAYS_PER_YIELD - 1) yield;
    const way = ways[at];
    if (!isStreet(way)) continue;
    let filed = false;
    way.points.forEach((point, index) => {
      if (!near.has(cellOf(point.x, point.z))) return;
      passes.ensure(point, () => []).push({ way, index });
      filed = true;
    });
    if (filed) beside.push(besideWay(way));
  }
  yield;
  for (const { landing: { points: [joint, next] } } of joints) {
    const back = towards(next, joint);
    if (armsAt(joint, passes).some(({ on }) => back.x * on.x + back.z * on.z >= CARRIES_ON)) continue;
    for (const { way, minX, maxX, minZ, maxZ } of beside) {
      if (joint.x < minX || joint.x > maxX || joint.z < minZ || joint.z > maxZ) continue;
      const pass = passAlong(way, joint);
      if (pass) passes.ensure(joint, () => []).push(pass);
    }
  }
  yield;

  for (const { landing, sides } of joints) {
    const deckKerb = landing.halfWidth - DECK_SIDEWALK;
    for (const side of sides) {
      // Every kerb point is asked of every street near any joint: over a city's bridges the
      // whole loop, in one go, was the longest pause of a drive (2026-12-27).
      yield;
      // Long enough for the widest street there is; cut to what this one needs below.
      const back = streetBack(landing, side, passes, (DECK_SIDEWALK + landing.halfWidth) / TAPER_GRADE);
      if (!back) continue;
      // Beside the taper that widens a narrower street to the deck (widthTapers.ts), if there
      // is one: the wedge covers from the deck's kerb out to whichever is wider.
      const wide = Math.max(back.halfWidth, landing.halfWidth);
      const step = Math.max(Math.abs(back.halfWidth - deckKerb), wide - back.halfWidth);
      // Up to where another carriageway lies along this one, or so near that the surface
      // closes the gap: there is no kerb between them.
      let length = Math.min(step / TAPER_GRADE, back.length);
      for (const by of GAP_PROBES) {
        let along = 0;
        const kerb = besideLine(back.points, length, side, () => back.halfWidth + by);
        for (let index = 0; index < kerb.length && along < length; index += 1) {
          if (index) along += Math.hypot(kerb[index].x - kerb[index - 1].x, kerb[index].z - kerb[index - 1].z);
          if (beside.some((other) => liesOver(other, kerb[index]) && !back.ways.has(other.way))) {
            // Over the kerb itself it is a street that crosses: short of its rounded corner too.
            length = Math.min(length, by ? along : along - 2 * CLOSE_RADIUS);
          }
        }
      }
      if (step < MIN_STEP || length < MIN_LENGTH) continue;
      const kerbAt = (along: number) => deckKerb + (back.halfWidth - deckKerb) * Math.min(1, along / length);
      const outerAt = (along: number) => wide + (back.halfWidth - wide) * Math.min(1, along / length) + EDGE;
      const line = besideLine(back.points, length, side, (along) => (kerbAt(along) + outerAt(along)) / 2);
      if (line.length < 2) continue;
      wedges.push({
        points: line,
        halfWidth: (outerAt(0) - kerbAt(0)) / 2,
        endHalfWidth: (outerAt(length) - kerbAt(length)) / 2,
        layer: 'narrow',
        pavement: 0,
      });
    }
  }
  return wedges;
}

/** How far another carriageway comes in over the kerb before it is one with this one, metres:
 * the street's own next piece round a bend comes a little way in as well. */
const OVERLAP = 0.4;

/** How far out from the kerb another carriageway is looked for: as far as the surface closes a
 * gap between two (twice CLOSE_RADIUS). */
const GAP_PROBES = [0, CLOSE_RADIUS, 2 * CLOSE_RADIUS];

/** How far past the carriageway's own edge a wedge reaches, so no sliver of asphalt is left
 * along it. */
const EDGE = 0.05;

/** A street near a joint, and the box its carriageway lies in. */
interface Beside {
  way: SurfaceWay;
  minX: number; maxX: number; minZ: number; maxZ: number;
}

function besideWay(way: SurfaceWay): Beside {
  const box: Beside = { way, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const { x, z } of way.points) {
    box.minX = Math.min(box.minX, x - way.halfWidth);
    box.maxX = Math.max(box.maxX, x + way.halfWidth);
    box.minZ = Math.min(box.minZ, z - way.halfWidth);
    box.maxZ = Math.max(box.maxZ, z + way.halfWidth);
  }
  return box;
}

/** Whether the street comes in over this point of a kerb. The box first: nearly every street
 * asked about is at another joint. */
function liesOver({ way, minX, maxX, minZ, maxZ }: Beside, point: LocalPoint): boolean {
  return point.x >= minX && point.x <= maxX && point.z >= minZ && point.z <= maxZ
    && distanceTo(way.points, point) < way.halfWidth - OVERLAP;
}

function distanceTo(points: readonly LocalPoint[], { x, z }: LocalPoint): number {
  let nearest = Infinity;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const dx = points[index].x - a.x;
    const dz = points[index].z - a.z;
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq > 1e-12 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq)) : 0;
    nearest = Math.min(nearest, Math.hypot(a.x + dx * t - x, a.z + dz * t - z));
  }
  return nearest;
}
