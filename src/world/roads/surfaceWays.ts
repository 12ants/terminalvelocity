/**
 * Which roads lie on the ground, to be joined into the road surface (roadSurface.ts), and
 * which stand on heights of their own and are drawn as ribbons on them.
 *
 * A road the grade separation lifted or dug has an elevation profile, and physics stands
 * on that profile. Where it leaves its grade it is a deck, a ramp or a cut, and the one
 * thing it must not be is a patch of asphalt on the ground under itself: a bridge would
 * lay a road on the water it crosses. So a profiled road gives the surface only the
 * stretches where it is at grade, each run on one sample into the climb, where the ribbon
 * above takes over. A tagged bridge or tunnel gives it nothing.
 *
 * A carriageway is also cut where it enters and leaves built-up ground, since only the
 * stretch among buildings has a pavement (PAVEMENT_MIN_DENSITY).
 *
 * Where a carriageway leaves the ground, its sidewalk must stop: the surface ends there
 * like a dead end, and a dead end's sidewalk goes round it, across the road that carries
 * on up the ramp. So each end of a lifted stretch that is down at the ground gets a cut
 * (the `ramp` layer): its first metres, as wide as the road, which the sidewalk is laid
 * round. The round end is left either side of it, so a pavement wider than the deck's own
 * sidewalk (bridgeDecks.ts) draws in beside the ramp. Until 2026-12-24 the cut took a
 * pavement's width either side as well, and it stopped square, on bare ground.
 */
import { MAJOR_PAVEMENT_WIDTH, takesDeckSidewalk } from './pavements';
import type { RoadElevationProfile, RoadElevationSample } from './roadElevationProfile';
import { PointNodes } from './pointNodes';
import { getRoadFamily, PAVED_FOOTWAY_KIND, PIER_KIND, roadSurfaceOverride } from './roadStyle';
import { CLOSE_RADIUS, type SurfaceLayer, type SurfaceWay } from './roadSurface';
import { firstMetres, taperStretch, type WidthTaper } from './widthTapers';
import type { LocalPoint, WorldRoad } from '@/world/types';

/** Within this of its own grade a profiled road is on the ground: clear of the few
 * millimetres a class step and a drape leave, under anything that reads as a rise. */
export const GRADE_TOLERANCE = 0.05;

/** An unpaved stretch shorter than this between two paved ones keeps its pavement: the
 * density grid is 80m cells, and its contour crossing a street would otherwise end a
 * pavement for a few metres in the middle of a block. */
const PAVEMENT_BRIDGE = 30;
/** A paved stretch shorter than this is a stub between two verges, not a pavement. */
const PAVEMENT_MIN_RUN = 8;
/** Nor is one shorter than this many times its own width, where it reaches neither end of its
 * road: a ramp that touches the ground for 9 m at Gullmarsplan had a slab 8 m deep beside it,
 * and nothing leading to it. */
const PAVEMENT_MIN_SHARE = 1.5;
/** An end of a lifted stretch within this of the ground is where a street leaves it. One
 * higher is a deck joining a deck; a cut there would take out the sidewalk under it. */
const END_AT_GROUND = 1;
/** How far beyond its own kerb a cut reaches: past the widest sidewalk round the end of
 * the street it leaves, whatever that street's class. */
const CUT_REACH = MAJOR_PAVEMENT_WIDTH + 0.5;

export interface SurfaceWayContext {
  profileOf(road: WorldRoad): RoadElevationProfile | undefined;
  /** A road's own surface height over flat ground (roadSurfaceElevation). */
  baseElevation(road: WorldRoad): number;
  /** How far a sidewalk reaches beyond each kerb of this carriageway at this point of it,
   * metres; 0 where it has a verge instead. */
  pavementAt(road: WorldRoad, point: LocalPoint): number;
  /** The ends a road draws in from a wider one it carries on from, by road id. */
  tapers?: ReadonlyMap<string, WidthTaper>;
}

export interface SurfaceWays {
  /** The ways the surface is joined from, and the cuts its sidewalks are laid round. */
  ways: SurfaceWay[];
  /** The roads drawn as ribbons on their own heights: piers, bridges, tunnels, and any
   * road its profile takes off the ground. In the order they were given. */
  ribbons: WorldRoad[];
  /** The stretches of the ribbons that are off the ground, each from the line where the
   * surface's sidewalk is cut: what a deck's own sidewalk runs along (bridgeDecks.ts).
   * `raised` is a stretch that stands over its grade somewhere, not one only dug. */
  lifted: Array<{ road: WorldRoad; points: LocalPoint[]; raised: boolean }>;
  /** Where a street on the ground runs on into a raised stretch: the stretch's points from
   * that joint on, half its road's width and the road. */
  landings: Array<{ points: LocalPoint[]; halfWidth: number; road?: WorldRoad }>;
}

function surfaceLayerOf(road: WorldRoad): SurfaceLayer {
  const family = getRoadFamily(road.kind);
  const override = roadSurfaceOverride(road.surface);
  if (override === 'cobble' && family !== 'major') return 'cobble';
  if (override === 'unpaved' && family !== 'major') return 'gravel';
  if (family !== 'path') return 'carriageway';
  return road.kind === PAVED_FOOTWAY_KIND ? 'paved' : 'gravel';
}

/** Whether a road is the ground's own surface at a sample of its profile, and not a deck. */
function liesOnGround({ height, grade, over }: RoadElevationSample, base: number): boolean {
  return !over && Math.abs(height - (grade ?? base)) <= GRADE_TOLERANCE;
}

/** Whether a stretch open at an end of its way ends there at the ground, as a bridge's does at
 * its abutment. */
const endsAtGround = ({ height, grade }: RoadElevationSample, base: number) => Math.abs(height - (grade ?? base)) <= END_AT_GROUND;

/** The stretches between the runs at grade, each from the last sample at grade to the next,
 * with whether each end is down at a run: as far as the deck is drawn (offGradeSpans), so
 * that its sidewalk begins with it. Begun where the ground's surface stops, one sample into
 * the climb, the metres of deck between lay over the pavement beside the road with none of
 * its own. A road that starts or ends off the ground has a stretch to that end, open there. */
function liftedStretches(profile: RoadElevationProfile, base: number): Array<{ points: LocalPoint[]; fromGround: boolean; toGround: boolean; raised: boolean; low: [number, number] }> {
  const { samples } = profile;
  const atGrade = samples.map((sample) => liesOnGround(sample, base));
  const stretches: Array<{ points: LocalPoint[]; fromGround: boolean; toGround: boolean; raised: boolean; low: [number, number] }> = [];
  let index = 0;
  while (index < samples.length) {
    if (atGrade[index]) { index += 1; continue; }
    let end = index;
    while (end + 1 < samples.length && !atGrade[end + 1]) end += 1;
    const stretch = samples.slice(Math.max(0, index - 1), end + 2);
    stretches.push({
      points: stretch.map((sample) => sample.point),
      fromGround: index > 0 || (profile.level === true && endsAtGround(samples[0], base)),
      toGround: end < samples.length - 1 || (profile.level === true && endsAtGround(samples[samples.length - 1], base)),
      raised: stretch.some((sample) => sample.over || sample.height - (sample.grade ?? base) > GRADE_TOLERANCE),
      low: [lowReach(stretch, base), lowReach(stretch.slice().reverse(), base)],
    });
    index = end + 1;
  }
  return stretches;
}

/**
 * The runs of a profiled road's samples that a deck is drawn over, as inclusive sample
 * index ranges: each stretch off its grade, and the segment either side of it that climbs
 * out of the run at grade. The run at grade is the ground surface's (gradeRuns); drawn as
 * deck as well, a ramp laid a slab a few centimetres over the ground's own carriageway the
 * length of its approach, and the two showed through each other in patches, the slab's
 * concrete walls standing out of the road along its edges. The climbing segment is both:
 * the surface ends one sample into the climb, at the ground, and the deck rises over it.
 */
export function offGradeSpans(profile: RoadElevationProfile, base: number): Array<[number, number]> {
  const { samples } = profile;
  const atGrade = samples.map((sample) => liesOnGround(sample, base));
  const spans: Array<[number, number]> = [];
  let index = 0;
  while (index < samples.length) {
    if (atGrade[index]) { index += 1; continue; }
    let end = index;
    while (end + 1 < samples.length && !atGrade[end + 1]) end += 1;
    spans.push([Math.max(0, index - 1), Math.min(samples.length - 1, end + 1)]);
    index = end + 1;
  }
  return spans;
}

/** Metres over which a level bridge's slab thins out into the ground it ends on. */
const SEAT_LAP = 1;

/** How much of its full thickness a level bridge's slab has along it: none at an end that lies
 * on the ground. Its end wall is drawn nearer than it is, as decks are, and showed through the
 * asphalt laid over it as a line of concrete across the street. */
export function deckSeat(profile: RoadElevationProfile, base: number): (along: number) => number {
  const { samples } = profile;
  const down = (index: number) => Math.abs(samples[index].height - (samples[index].grade ?? base)) <= GRADE_TOLERANCE;
  const ends = offGradeSpans(profile, base).flatMap((span) => span.filter(down).map((index) => samples[index].distanceAlong));
  return (along) => ends.reduce((share, end) => Math.min(share, Math.abs(along - end) / SEAT_LAP), 1);
}

function lengthOf(points: readonly LocalPoint[]): number {
  let length = 0;
  for (let index = 1; index < points.length; index += 1) length += Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z);
  return length;
}

/** Past the round end of the widest sidewalk, and the closing beyond it; and that end is a
 * point further on where the surface runs one sample into the climb. */
const cutLength = ([from, next]: readonly LocalPoint[], halfWidth: number, low: number) =>
  Math.max(low, halfWidth + CUT_REACH + 2 * CLOSE_RADIUS + Math.hypot(next.x - from.x, next.z - from.z));

/** The cut at the start of `points`, a road `halfWidth` either side of it: the road itself
 * where it is a ramp, and the pavement goes on beside it and draws in; that and the widest
 * pavement either side where it is a hole in a wall. At least `low` metres of it. */
function cutAt(points: readonly LocalPoint[], halfWidth: number, layer: 'cut' | 'ramp', low = 0): SurfaceWay | null {
  if (points.length < 2) return null;
  const along = firstMetres(points, cutLength(points, halfWidth, low));
  if (along.length < 2) return null;
  return { points: along, halfWidth: layer === 'cut' ? halfWidth + CUT_REACH : halfWidth, layer, pavement: 0 };
}

/** A way off the ground, from one of its ends: what a cut that runs out of its own way goes
 * on along. */
interface OffGround { road: WorldRoad; points: readonly LocalPoint[]; halfWidth: number; low: number }

/** A way that turns off more than this at a joint is another road, not the same one going on. */
const GOES_ON = Math.cos(Math.PI / 3);
/** Joints a cut is followed over: a ramp is mapped in pieces of a few metres where lanes come
 * and go, never in more of them than this within a cut's length. */
const CUT_JOINTS = 4;

/**
 * The cuts of ways that are shorter than their cut, carried on along whatever goes on from
 * them. A ramp was mapped in two pieces at Slussen, the first ten metres long: its cut ended
 * with it, and past that the street's pavement went on round under the next, whose deck was
 * still 0.2 m up, and stood out through its edges as teeth of paving in the lanes.
 */
function cutsCarriedOn(short: ReadonlyArray<OffGround & { left: number }>, offGround: readonly OffGround[]): SurfaceWay[] {
  const starts = new PointNodes<OffGround[]>(SAME_END);
  if (short.length) for (const way of offGround) starts.ensure(way.points[0], () => []).push(way);
  const cuts: SurfaceWay[] = [];
  for (const first of short) {
    let ends = [first];
    for (let joint = 0; joint < CUT_JOINTS && ends.length; joint += 1) {
      ends = ends.flatMap(({ road, points, low, left }) => {
        const end = points[points.length - 1];
        const before = points[points.length - 2];
        const reach = Math.hypot(end.x - before.x, end.z - before.z) || 1;
        // Low to its end, so the next is low from its start.
        const wasLow = low >= lengthOf(points) - 0.01;
        return (starts.at(end) ?? []).flatMap((next) => {
          const [from, to] = next.points;
          const length = Math.hypot(to.x - from.x, to.z - from.z) || 1;
          if (next.road === road || ((end.x - before.x) * (to.x - from.x) + (end.z - before.z) * (to.z - from.z)) / (reach * length) < GOES_ON) return [];
          const wanted = Math.max(left, wasLow ? next.low : 0);
          const along = firstMetres(next.points, wanted);
          if (along.length >= 2) cuts.push({ points: along, halfWidth: next.halfWidth, layer: 'ramp', pavement: 0 });
          const more = wanted - lengthOf(next.points);
          return more > 0 || next.low >= lengthOf(next.points) - 0.01 ? [{ ...next, left: Math.max(0, more) }] : [];
        });
      });
    }
  }
  return cuts;
}

/** Two ends this near are one place: the map's shared node, a few centimetres apart after
 * each way was smoothed on its own. */
const SAME_END = 0.3;

const nearBox = (box: { minX: number; maxX: number; minZ: number; maxZ: number }, { x, z }: LocalPoint, within: number) =>
  x >= box.minX - within && x <= box.maxX + within && z >= box.minZ - within && z <= box.maxZ + within;

/**
 * Where a street on the ground runs into a way that is not drawn (a building passage, a
 * road on a lower layer: surfaceVisibility.ts), the first metres of that way as a `mouth`:
 * the street ends square on the line it enters it, not in a round end out over it, and its
 * sidewalk likewise (a `cut` as wide as the one where a street leaves the ground). Only
 * where the street's end is its own (no other drawn street meets it there or comes within
 * the mouth's reach), since the mouth takes out whatever carriageway is in it.
 */
export function passageMouths(visible: readonly WorldRoad[], hidden: readonly WorldRoad[]): SurfaceWay[] {
  const carriageway = (road: WorldRoad) => getRoadFamily(road.kind) !== 'path' && road.kind !== PIER_KIND && road.points.length >= 2;
  const ends = hidden.filter(carriageway).flatMap((road) => [
    { point: road.points[0], into: road.points },
    { point: road.points[road.points.length - 1], into: road.points.slice().reverse() },
  ]);
  if (ends.length === 0) return [];
  // Filed by the metre they lie in, so a street's end asks the few round it, not all of them.
  // Keyed by a number, as every grid here is: a street end asks nine cells, and a string key
  // each was tens of thousands of strings a build. A world is far inside 2^20 m of its origin.
  const cellKey = (ix: number, iz: number) => (ix + 1_048_576) * 2_097_152 + (iz + 1_048_576);
  const filed = new Map<number, typeof ends>();
  for (const end of ends) {
    const key = cellKey(Math.floor(end.point.x), Math.floor(end.point.z));
    const known = filed.get(key);
    if (known) known.push(end);
    else filed.set(key, [end]);
  }
  const endAt = (point: LocalPoint) => {
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        for (const candidate of filed.get(cellKey(Math.floor(point.x) + dx, Math.floor(point.z) + dz)) ?? []) {
          if (Math.hypot(candidate.point.x - point.x, candidate.point.z - point.z) <= SAME_END) return candidate;
        }
      }
    }
    return null;
  };
  const streets = visible.filter((road) => carriageway(road) && (road.structure ?? 'ground') !== 'bridge' && road.structure !== 'tunnel' && (road.layer ?? 0) >= 0);
  // Each street's box, so a mouth measures only the streets that come near it: every end
  // against every segment of the world was 20 ms in one step.
  const boxes = streets.map(({ points }) => {
    const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (const { x, z } of points) {
      box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x);
      box.minZ = Math.min(box.minZ, z); box.maxZ = Math.max(box.maxZ, z);
    }
    return box;
  });
  const mouths: SurfaceWay[] = [];
  for (const road of streets) {
    for (const [point, next] of [[road.points[0], road.points[1]], [road.points[road.points.length - 1], road.points[road.points.length - 2]]]) {
      const end = endAt(point);
      if (!end) continue;
      // Out of the street's end, not back along it: a hidden way doubling back is no mouth.
      const ahead = end.into[1];
      if ((ahead.x - point.x) * (point.x - next.x) + (ahead.z - point.z) * (point.z - next.z) <= 0) continue;
      const half = road.width / 2;
      const reach = half + CLOSE_RADIUS;
      const crowded = streets.some((other, at) => other !== road && nearBox(boxes[at], point, reach + other.width / 2 + 1) && other.points.some((p, index) => {
        if (index === 0) return Math.hypot(p.x - point.x, p.z - point.z) <= reach + other.width / 2 + 1;
        const a = other.points[index - 1];
        const dx = p.x - a.x, dz = p.z - a.z;
        const lengthSq = dx * dx + dz * dz;
        const t = lengthSq > 1e-12 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq)) : 0;
        return Math.hypot(point.x - a.x - dx * t, point.z - a.z - dz * t) <= reach + other.width / 2 + 1;
      }));
      if (crowded) continue;
      const along = firstMetres(end.into, reach);
      if (along.length >= 2) mouths.push({ points: along, halfWidth: reach, layer: 'mouth', pavement: 0 });
      // And the sidewalk round the end, wider than the carriageway's: cut square too.
      const cut = cutAt(end.into, half, 'cut');
      if (cut) mouths.push(cut);
    }
  }
  return mouths;
}

/** A deck this near the ground, metres, has the ground's paving cut away under it: a kerb
 * stands 15 cm over the ground, and the deck comes down from its middle to its sides. The next
 * street's pavement stood up through a long low ramp in splinters at Liljeholmsbron. */
const LOW_DECK = 0.5;

/** How far along `samples`, a stretch off the ground, it stays that low. */
function lowReach(samples: readonly RoadElevationProfile['samples'][number][], base: number): number {
  let reach = 0;
  for (let index = 1; index < samples.length; index += 1) {
    const { height, grade, point } = samples[index];
    reach += Math.hypot(point.x - samples[index - 1].point.x, point.z - samples[index - 1].point.z);
    if (height - (grade ?? base) > LOW_DECK) break;
  }
  return reach;
}

/** The runs of consecutive points at grade, each one point into the climb either side. */
function gradeRuns(profile: RoadElevationProfile, base: number): LocalPoint[][] {
  const { samples } = profile;
  const atGrade = samples.map((sample) => liesOnGround(sample, base));
  const runs: LocalPoint[][] = [];
  let index = 0;
  while (index < samples.length) {
    if (!atGrade[index]) { index += 1; continue; }
    let end = index;
    while (end + 1 < samples.length && atGrade[end + 1]) end += 1;
    const from = Math.max(0, index - 1);
    const to = Math.min(samples.length - 1, end + 1);
    if (to > from) runs.push(samples.slice(from, to + 1).map((sample) => sample.point));
    index = end + 1;
  }
  return runs;
}

/** `points` cut where the pavement starts and stops, each piece with its width. */
function pavedPieces(points: readonly LocalPoint[], widthAt: (point: LocalPoint) => number): Array<{ points: LocalPoint[]; pavement: number }> {
  const widths = points.map(widthAt);
  const segments = points.length - 1;
  // A segment is paved when both its ends are.
  const paved: boolean[] = [];
  const lengths: number[] = [];
  for (let index = 0; index < segments; index += 1) {
    paved.push(widths[index] > 0 && widths[index + 1] > 0);
    lengths.push(Math.hypot(points[index + 1].x - points[index].x, points[index + 1].z - points[index].z));
  }
  const smooth = (value: boolean, shorterThan: number) => {
    let index = 0;
    while (index < segments) {
      if (paved[index] !== value) { index += 1; continue; }
      let end = index;
      let length = lengths[index];
      while (end + 1 < segments && paved[end + 1] === value) { end += 1; length += lengths[end]; }
      // Only a run with the other kind on both sides of it: a road's own end is not a gap.
      if (length < shorterThan && index > 0 && end < segments - 1) {
        for (let at = index; at <= end; at += 1) paved[at] = !value;
      }
      index = end + 1;
    }
  };
  smooth(false, PAVEMENT_BRIDGE);
  smooth(true, PAVEMENT_MIN_RUN);
  const pieces: Array<{ points: LocalPoint[]; pavement: number }> = [];
  let start = 0;
  for (let index = 1; index <= segments; index += 1) {
    if (index < segments && paved[index] === paved[start]) continue;
    let pavement = 0;
    if (paved[start]) for (let at = start; at <= index; at += 1) pavement = Math.max(pavement, widths[at]);
    pieces.push({ points: points.slice(start, index + 1), pavement });
    start = index;
  }
  return pieces;
}

export function surfaceWaysFor(roads: readonly WorldRoad[], context: SurfaceWayContext): SurfaceWays {
  const job = surfaceWaysForJob(roads, context);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Roads sorted between two yields of `surfaceWaysForJob`: each carriageway's pavement is
 * asked for every point of it, and a snapshot's five thousand roads at once took 10ms. */
const ROADS_PER_YIELD = 400;

/** `surfaceWaysFor` in slices. */
export function* surfaceWaysForJob(roads: readonly WorldRoad[], context: SurfaceWayContext): Generator<void, SurfaceWays, void> {
  const ways: SurfaceWay[] = [];
  const ribbons: WorldRoad[] = [];
  const lifted: SurfaceWays['lifted'] = [];
  const landings: SurfaceWays['landings'] = [];
  const offGround: OffGround[] = [];
  const short: Array<OffGround & { left: number }> = [];
  /** Cuts at the ends of a lifted stretch that are down at the ground. */
  const cut = (road: WorldRoad, points: readonly LocalPoint[], halfWidth: number, fromGround: boolean, toGround: boolean, raised: boolean, low: readonly [number, number] = [0, 0]) => {
    if (points.length < 2) return;
    const start = fromGround ? cutAt(points, halfWidth, 'ramp', raised ? low[0] : 0) : null;
    const end = toGround ? cutAt(points.slice().reverse(), halfWidth, 'ramp', raised ? low[1] : 0) : null;
    if (start) ways.push(start);
    if (end) ways.push(end);
    if (raised) {
      const total = lengthOf(points);
      const back = points.slice().reverse();
      offGround.push({ road, points, halfWidth, low: low[0] }, { road, points: back, halfWidth, low: low[1] });
      const left = [[start, points, low[0]], [end, back, low[1]]] as const;
      for (const [own, from, reach] of left) {
        const more = own ? cutLength(from, halfWidth, reach) - total : -1;
        if (more > 0 || (own && reach >= total - 0.01)) short.push({ road, points: from, halfWidth, low: reach, left: Math.max(0, more) });
      }
    }
    if (!raised) return;
    if (start) landings.push({ points: points.slice(), halfWidth, road });
    if (end) landings.push({ points: points.slice().reverse(), halfWidth, road });
  };
  let sorted = 0;
  for (const road of roads) {
    sorted += 1;
    if (sorted % ROADS_PER_YIELD === 0) yield;
    if (road.points.length < 2 || !(road.width > 0)) continue;
    const woodPath = roadSurfaceOverride(road.surface) === 'wood' && getRoadFamily(road.kind) === 'path';
    if (road.kind === PIER_KIND || woodPath || (road.structure === 'bridge' && !context.profileOf(road)?.level) || road.structure === 'tunnel') {
      ribbons.push(road);
      const ribbonLayer = surfaceLayerOf(road);
      if (road.kind !== PIER_KIND && !woodPath && (ribbonLayer === 'carriageway' || ribbonLayer === 'cobble')) {
        // A bridge's end at its abutment, a tunnel's at its portal: where a street meets it.
        const profile = context.profileOf(road);
        const samples = profile && profile.samples.length >= 2 ? profile.samples : null;
        const base = context.baseElevation(road);
        const liftAt = (index: number) => (samples ? Math.abs(samples[index].height - (samples[index].grade ?? base)) : 0);
        const points = samples ? samples.map((sample) => sample.point) : road.points.slice();
        lifted.push({ road, points, raised: road.structure === 'bridge' });
        cut(road, points, road.width / 2, liftAt(0) <= END_AT_GROUND, liftAt(points.length - 1) <= END_AT_GROUND, road.structure === 'bridge',
          samples ? [lowReach(samples, base), lowReach(samples.slice().reverse(), base)] : [0, 0]);
      }
      continue;
    }
    const layer = surfaceLayerOf(road);
    const isCarriageway = layer === 'carriageway' || (layer === 'cobble' && getRoadFamily(road.kind) !== 'path');
    const halfWidth = road.width / 2;
    let runs: Array<readonly LocalPoint[]> = [road.points];
    const profile = context.profileOf(road);
    if (profile && profile.samples.length >= 2) {
      const base = context.baseElevation(road);
      const leaves = profile.samples.some((sample) => !liesOnGround(sample, base));
      if (leaves) {
        ribbons.push(road);
        runs = gradeRuns(profile, base);
        if (isCarriageway) {
          for (const stretch of liftedStretches(profile, base)) {
            lifted.push({ road, points: stretch.points, raised: stretch.raised });
            cut(road, stretch.points, halfWidth, stretch.fromGround, stretch.toGround, stretch.raised, stretch.low);
          }
        }
      }
    }
    const [firstPoint, lastPoint] = profile && ribbons[ribbons.length - 1] === road
      ? [profile.samples[0].point, profile.samples[profile.samples.length - 1].point] : [road.points[0], road.points[road.points.length - 1]];
    for (const points of runs) {
      if (!isCarriageway) {
        ways.push({ points, halfWidth, layer, pavement: 0 });
        continue;
      }
      const pieces = pavedPieces(points, (point) => context.pavementAt(road, point));
      for (const piece of pieces) {
        const inside = piece.points[0] !== firstPoint && piece.points[piece.points.length - 1] !== lastPoint;
        if (inside && lengthOf(piece.points) < PAVEMENT_MIN_SHARE * piece.pavement) piece.pavement = 0;
        ways.push({ points: piece.points, halfWidth, layer, pavement: piece.pavement, ...(takesDeckSidewalk(road) ? null : { unwalked: true }) });
      }
      const taper = context.tapers?.get(road.id);
      if (!taper) continue;
      // Only where the run at grade has the way's own end in it: past that, a ribbon does.
      for (const [wide, end, piece] of [
        [taper.start, road.points[0], pieces[0]],
        [taper.end, road.points[road.points.length - 1], pieces[pieces.length - 1]],
      ] as const) {
        if (wide === undefined || !piece) continue;
        const from = end === road.points[0] ? piece.points : piece.points.slice().reverse();
        if (Math.hypot(from[0].x - end.x, from[0].z - end.z) > SAME_END) continue;
        const stretch = taperStretch(from, wide, halfWidth, lengthOf(road.points));
        if (stretch) ways.push({ ...stretch, layer, pavement: piece.pavement });
      }
    }
  }
  ways.push(...cutsCarriedOn(short, offGround));
  return { ways, ribbons, lifted, landings };
}
