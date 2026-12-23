/**
 * The two carriageways of one road level with each other all the way down off a bridge.
 *
 * levelPairedDecks puts a bridge's two decks at one height where both are tagged bridge, and
 * eases each back to its own toward its end. The raised streets that carry them down are
 * tagged ground: each ramps down to where it lands by itself, and from the bridge's end on
 * the two stood 0.3 to 1.5 m apart. The deck sheets blend across that gap, each piece of
 * deck its own way, and every joint between two pieces was a fold across all six lanes
 * (Gröndal, 2026-12-23).
 *
 * So wherever two carriageways of one road run side by side off the ground, the lower is
 * raised to the higher; never lowered, so nothing under either loses headroom. Eased in no
 * faster than RAISE_SLOPE, and not at all where it is on the ground, where a road that is
 * not one of a pair runs through it, or into what passes over it. A road that only ends on
 * it is brought up with it.
 */
import { createSpatialGrid } from '@/world/spatialGrid';
import { hypot2 } from '@/world/hypot';
import type { LocalPoint, WorldRoad } from '@/world/types';
import { sampleRoadElevation, type RoadCrossing, type RoadElevationProfile } from './roadElevationProfile';

/** Off its grade by this much somewhere, a road is a ramp or a deck, metres. */
const LIFTED = 0.3;
/** A sample this near its grade is on the ground, and stays there. */
const LANDED = 0.05;
/** Kerbs this close are one road's two carriageways: SIDE_BY_SIDE_DECK_GAP's 6 m. */
const BESIDE = 6;
/** Directions this close (15 degrees) run side by side. */
const PARALLEL = Math.cos((15 * Math.PI) / 180);
/** Further apart in height than this they are two roads at two levels, metres. */
const MOST = 1.5;
/** Less than this is no step, metres. */
const LEAST = 0.02;
/** The most the raise adds to a road's own grade: two in a hundred is under what is felt as
 * a hump, and raises the worst gap in 75 m. */
const RAISE_SLOPE = 0.02;
/** Steeper than this the raise makes no road that was not. */
const STEEPEST = 0.09;
/** The most a road that only ends on a raised one has added to its grade to reach it. */
const FOLLOW_SLOPE = 0.03;
/** How far past the edges of a road over it a raised one keeps its headroom, metres. */
const OVER_REACH = 6;
/** Heights this near where two ways share a point are one node, metres. */
const NODE_LEVEL = 0.3;
/** Passes over the nodes: what is held at one is felt at the next. */
const PASSES = 20;
/** Lifted samples searched round, and points looked up, between two yields. */
const SAMPLES_PER_YIELD = 600;
const POINTS_PER_YIELD = 12_000;
/** Cells of the coarse map of raised samples, metres: no less than twice the snap. */
const COARSE = 8;

export interface PairedApproachOptions {
  /** How near two ways' points are the one node, metres. */
  snap: number;
  clearance: number;
  isCarriageway(roadId: string): boolean;
  /** Whether two ways side by side are the two carriageways of one road. */
  sameRoad(roadId: string, otherId: string): boolean;
  /** The snapshot's roads: those with no profile lie on the ground, and hold what they meet. */
  roads: Iterable<Pick<WorldRoad, 'id' | 'points'>>;
}

interface Raised {
  profile: RoadElevationProfile;
  /** The most each sample may come up, and what it does come up. */
  cap: number[];
  raise: number[];
}

function boxOf(points: readonly LocalPoint[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const { x, z } of points) {
    box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x);
    box.minZ = Math.min(box.minZ, z); box.maxZ = Math.max(box.maxZ, z);
  }
  return box;
}

/** `cap` climbing and falling no faster than RAISE_SLOPE along the way, and not at all where
 * that would make the road steeper than STEEPEST: never over it anywhere. */
function eased(cap: readonly number[], { samples }: RoadElevationProfile): number[] {
  const out = cap.slice();
  /** How much more the raise may be at `to` than at `from`, its neighbour. */
  const more = (from: number, to: number) => {
    const run = Math.abs(samples[to].distanceAlong - samples[from].distanceAlong);
    if (!(run > 1e-6)) return 0;
    const climb = (samples[to].height - samples[from].height) / run;
    return Math.max(0, Math.min(RAISE_SLOPE, Math.max(STEEPEST, Math.abs(climb)) - climb)) * run;
  };
  for (let at = 1; at < out.length; at += 1) out[at] = Math.min(out[at], out[at - 1] + more(at - 1, at));
  for (let at = out.length - 2; at >= 0; at -= 1) out[at] = Math.min(out[at], out[at + 1] + more(at + 1, at));
  return out;
}

export function* levelPairedApproachesJob(
  profiles: Map<string, RoadElevationProfile>,
  crossings: readonly RoadCrossing[],
  { snap, clearance, isCarriageway, sameRoad, roads }: PairedApproachOptions,
): Generator<void, void> {
  const offGround = (sample: RoadElevationProfile['samples'][number]) => sample.height - (sample.grade ?? sample.height);
  const lifted = [...profiles.values()].filter((profile) => profile.samples.length >= 2 && !profile.tunnel && profile.structure !== 'tunnel'
    && isCarriageway(profile.roadId) && profile.samples.some((sample) => offGround(sample) > LIFTED));
  if (lifted.length < 2) return;
  yield;
  const widest = lifted.reduce((most, { width }) => Math.max(most, width), 0);
  const segments = lifted.flatMap((profile) => profile.samples.slice(1).map((_, index) => ({ profile, index })));
  const grid = createSpatialGrid(segments, ({ profile: { samples }, index }) => ({
    minX: Math.min(samples[index].point.x, samples[index + 1].point.x), maxX: Math.max(samples[index].point.x, samples[index + 1].point.x),
    minZ: Math.min(samples[index].point.z, samples[index + 1].point.z), maxZ: Math.max(samples[index].point.z, samples[index + 1].point.z),
  }), { cellMeters: 16 });
  yield;

  const boxes = new Map(lifted.map((profile) => [profile, boxOf(profile.samples.map(({ point }) => point))]));
  const paired = new Map<string, Raised>();
  let work = 0;
  for (const profile of lifted) {
    const { samples, width, roadId } = profile;
    const reach = widest / 2 + width / 2 + BESIDE;
    // Most ramps have no road of their own kind beside them, and are done with here.
    const box = boxes.get(profile)!;
    const others = new Set(lifted.filter((other) => {
      const theirs = boxes.get(other)!;
      return other !== profile && theirs.minX <= box.maxX + reach && theirs.maxX >= box.minX - reach
        && theirs.minZ <= box.maxZ + reach && theirs.maxZ >= box.minZ - reach && sameRoad(roadId, other.roadId);
    }));
    if (!others.size) continue;
    const cap = samples.map((sample, index) => {
      if (offGround(sample) < LANDED) return 0;
      const a = samples[Math.max(0, index - 1)].point;
      const b = samples[Math.min(samples.length - 1, index + 1)].point;
      const length = hypot2(b.x - a.x, b.z - a.z);
      if (length < 1e-6) return 0;
      const { x, z } = sample.point;
      let gap = 0;
      let nearest = Infinity;
      grid.forEachNear({ minX: x - reach, maxX: x + reach, minZ: z - reach, maxZ: z + reach }, ({ profile: other, index: at }) => {
        if (!others.has(other)) return;
        const c = other.samples[at];
        const d = other.samples[at + 1];
        const dx = d.point.x - c.point.x;
        const dz = d.point.z - c.point.z;
        const span = hypot2(dx, dz);
        if (span < 1e-6 || Math.abs(dx * (b.x - a.x) + dz * (b.z - a.z)) < PARALLEL * span * length) return;
        const t = ((x - c.point.x) * dx + (z - c.point.z) * dz) / (span * span);
        if (t < -1 / span || t > 1 + 1 / span) return;
        const distance = hypot2(c.point.x + dx * t - x, c.point.z + dz * t - z);
        // Beside it, not the way it runs on into.
        if (distance < 2 || distance >= nearest || distance > (width + other.width) / 2 + BESIDE) return;
        nearest = distance;
        gap = c.height + (d.height - c.height) * Math.min(1, Math.max(0, t)) - sample.height;
      });
      return gap > MOST ? 0 : Math.max(0, gap);
    });
    work += samples.length;
    if (work > SAMPLES_PER_YIELD) { work = 0; yield; }
    if (cap.some((by) => by >= LEAST)) paired.set(roadId, { profile, cap, raise: cap });
  }
  if (!paired.size) return;

  // Never into what passes over it.
  for (const { roadId, otherRoadId, distanceAlong, otherDistanceAlong } of crossings) {
    for (const [id, along, over, overAlong] of [[roadId, distanceAlong, otherRoadId, otherDistanceAlong], [otherRoadId, otherDistanceAlong, roadId, distanceAlong]] as const) {
      const one = paired.get(id);
      const deck = profiles.get(over);
      if (!one || !deck || id === over) continue;
      const above = sampleRoadElevation(deck, overAlong);
      one.profile.samples.forEach((sample, index) => {
        if (above <= sample.height + NODE_LEVEL || Math.abs(sample.distanceAlong - along) > deck.width / 2 + OVER_REACH) return;
        one.cap[index] = Math.min(one.cap[index], Math.max(0, above - clearance - sample.height));
      });
    }
  }
  yield;

  // Every place another way shares a point with one to be raised: another raised one, a way
  // that ends there and follows, or one that runs through and holds it where it is.
  const cellOf = (value: number) => Math.floor(value / snap);
  const keyOf = (column: number, row: number) => column * 0x4000000 + row;
  const points = new Map<number, Array<{ one: Raised; index: number }>>();
  for (const one of paired.values()) {
    one.profile.samples.forEach(({ point }, index) => {
      const key = keyOf(cellOf(point.x), cellOf(point.z));
      const cell = points.get(key);
      if (cell) cell.push({ one, index });
      else points.set(key, [{ one, index }]);
    });
  }
  // The snapshot's points are tens of thousands and nearly all of them nowhere near: told so
  // by a coarse map of the raised ones, for a fifth of what the cells take to say it.
  const raisedBox = boxOf([...paired.values()].flatMap(({ profile }) => profile.samples.map(({ point }) => point)));
  const columnOf = (x: number) => Math.floor((x - raisedBox.minX + snap) / COARSE);
  const rowOf = (z: number) => Math.floor((z - raisedBox.minZ + snap) / COARSE);
  const columns = columnOf(raisedBox.maxX + snap) + 1;
  const rows = rowOf(raisedBox.maxZ + snap) + 1;
  const coarse = new Uint8Array(columns * rows);
  for (const { profile } of paired.values()) {
    for (const { point: { x, z } } of profile.samples) {
      for (const dx of [-snap, snap]) for (const dz of [-snap, snap]) coarse[rowOf(z + dz) * columns + columnOf(x + dx)] = 1;
    }
  }
  const none: Array<{ one: Raised; index: number }> = [];
  const at = ({ x, z }: LocalPoint) => {
    const column = columnOf(x);
    const row = rowOf(z);
    if (column < 0 || row < 0 || column >= columns || row >= rows || !coarse[row * columns + column]) return none;
    const found: Array<{ one: Raised; index: number }> = [];
    for (let across = -1; across <= 1; across += 1) for (let down = -1; down <= 1; down += 1) {
      for (const entry of points.get(keyOf(cellOf(x) + across, cellOf(z) + down)) ?? []) {
        const { point } = entry.one.profile.samples[entry.index];
        if (hypot2(point.x - x, point.z - z) <= snap) found.push(entry);
      }
    }
    return found;
  };
  work = 0;
  yield;
  for (const road of roads) {
    if (profiles.has(road.id) || !isCarriageway(road.id)) continue;
    for (const point of road.points) for (const { one, index } of at(point)) one.cap[index] = 0;
    work += road.points.length;
    if (work > POINTS_PER_YIELD) { work = 0; yield; }
  }
  work = 0;
  yield;
  const links: Array<{ one: Raised; index: number; other: Raised; at: number }> = [];
  const followers: Array<{ one: Raised; index: number; profile: RoadElevationProfile; atStart: boolean }> = [];
  for (const profile of profiles.values()) {
    if (!isCarriageway(profile.roadId)) continue;
    const { samples } = profile;
    const last = samples.length - 1;
    const own = paired.get(profile.roadId);
    for (let vertex = 0; vertex <= last; vertex += 1) {
      const { point, height } = samples[vertex];
      for (const { one, index } of at(point)) {
        if (one === own) continue;
        const apart = Math.abs(one.profile.samples[index].height - height);
        if (apart > MOST) continue;
        // One place at two heights already: raising the one would part them further.
        if (apart > NODE_LEVEL) one.cap[index] = 0;
        else if (own) links.push({ one, index, other: own, at: vertex });
        else if (vertex !== 0 && vertex !== last) one.cap[index] = 0;
        else {
          one.cap[index] = Math.min(one.cap[index], FOLLOW_SLOPE * samples[last].distanceAlong);
          const known = followers.find((follower) => follower.profile === profile && follower.atStart === (vertex === 0));
          // Two raised ways run through the node: brought up once, and the two as one.
          if (known) links.push({ one, index, other: known.one, at: known.index });
          else followers.push({ one, index, profile, atStart: vertex === 0 });
        }
      }
    }
    work += samples.length;
    if (work > POINTS_PER_YIELD) { work = 0; yield; }
  }
  for (const one of paired.values()) one.raise = eased(one.cap, one.profile);
  for (let pass = 0; pass < PASSES; pass += 1) {
    let moved = false;
    for (const { one, index, other, at } of links) {
      const both = Math.min(one.raise[index], other.raise[at]);
      for (const [way, sample] of [[one, index], [other, at]] as const) {
        if (way.raise[sample] <= both + 1e-4) continue;
        way.cap[sample] = both;
        way.raise = eased(way.cap, way.profile);
        moved = true;
      }
    }
    if (!moved) break;
  }
  yield;

  for (const { one, index, profile, atStart } of followers) {
    const by = one.raise[index];
    if (by < LEAST) continue;
    const length = profile.samples[profile.samples.length - 1].distanceAlong;
    const over = Math.min(length, by / FOLLOW_SLOPE);
    profile.samples = profile.samples.map((sample) => {
      const share = 1 - (atStart ? sample.distanceAlong : length - sample.distanceAlong) / over;
      return share > 0 ? { ...sample, height: sample.height + by * share } : sample;
    });
  }
  for (const { profile, raise } of paired.values()) {
    if (!raise.some((by) => by >= LEAST)) continue;
    profile.samples = profile.samples.map((sample, index) => (raise[index] > 0 ? { ...sample, height: sample.height + raise[index] } : sample));
  }
}
