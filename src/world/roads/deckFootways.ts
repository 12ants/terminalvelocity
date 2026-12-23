/**
 * The footways and cycleways along a deck laid on it, and the paths that lead onto them
 * brought to where they now are.
 *
 * A bridge's sidewalk is mapped as a bridge of its own beside the carriageway's, and its
 * profile is solved on its own: its own lifts, its own ends, its own fairing. It followed
 * the carriageway only where it had already come out near it (deckFairing.ts's
 * followCarriageway): at Slussen it stood about 3 m over the bridge's foot, with a dip and
 * a hump where it began to follow, and along Skanstullsbron up to 12 m under the
 * carriageway it is the pavement of (measured 2026-12-22). Off its level it is a deck of
 * its own too (bridgeDecks.ts's SAME_LEVEL): a second parapet beside the street's, and the
 * street's own sidewalk cut to scraps where the footway came near it.
 *
 * So this runs last, on the finished heights: wherever a path runs along a street that is
 * off the ground, a kerb's width or two from it, it is at the street's height there. In
 * between it keeps its own, eased to the street's at a path's grade, and so does every
 * path that meets it, out through the nodes until what is left to ease is nothing.
 * Carriageways never move for a path.
 */
import { hypot2 } from '@/world/hypot';
import { createSpatialGrid } from '@/world/spatialGrid';
import type { WorldRoad } from '@/world/types';
import { sampleRoadElevation, type RoadCrossing, type RoadElevationProfile, type RoadElevationSample } from './roadElevationProfile';

/** How far from a street's kerb a path's own edge may be and still be its pavement,
 * metres: bridgeDecks.ts's FOOTWAY_BESIDE, which is what makes the two one deck. */
const KERB_REACH = 3;
/** How far a path may lie over the edge of the street as drawn: the map's width for a
 * street is its class's, and a sidewalk's line is often inside it. */
const KERB_OVERLAP = 2.5;
/** Within this angle of the street a path runs along it rather than across it. */
const ALONG = Math.cos((18 * Math.PI) / 180);
/** Once along it, a path stays with the street through a turn of up to this, as far as
 * TURNING metres: at the foot of a bridge the street bends away over the last few metres of
 * its footway, whose end hung half a metre over the junction there. */
const STILL_ALONG = Math.cos((50 * Math.PI) / 180);
const TURNING = 12;
/** Added to the distance of a street a path does not run along, to rank it after any it does. */
const ACROSS = 1_000;
/** Off its grade by this much a street is a deck or a ramp, metres. */
const LIFTED = 0.3;
/** The most a path is moved where nothing but its place says it belongs to the street:
 * further, it is as likely the path under the bridge as the one on it. */
const NEAR_GAP = 1.5;
/** And the most where it runs along the street for less than TOGETHER, or crosses it on
 * another layer: a footbridge brought down to a street for the few metres it passes it had
 * a dip in it. */
const PASSING_GAP = 0.75;
/** The most where both are bridges on one layer, and run on together for TOGETHER metres:
 * two bridges a kerb apart on one layer are one structure. */
const BRIDGE_GAP = 20;
/** And where the path is itself off the ground beside a ramp for that far: propped up, but
 * not to the ramp it was propped up beside. */
const RAMP_GAP = 4;
const TOGETHER = 20;
/** Metres between the samples of a path laid on a street, so it bends where the street's
 * profile does. */
const FOLLOW_STEP = 4;
/** The steepest a path is eased away from a street's height, as a grade (what its own
 * profile is held to, roadElevationProfile.ts's PATH_ELEVATION_MAX_SLOPE), and a flight. */
const PATH_GRADE = 0.12;
const STEPS_GRADE = 0.5;
/** And down to a street that a footbridge only crosses: at a path's steepest it dropped a
 * metre and a half to the kerb and climbed straight back. */
const CROSSING_GRADE = 0.05;
/** Where it starts and stops being laid on the street a path turns onto its own grade over
 * this much either way, metres: at one sample it broke from level to a path's steepest, and
 * where it ran by a dipping street for a few metres the two breaks made a V. */
const ROUNDED = 10;
/** This near its grade a path is on the ground, metres. */
const LANDED = 0.05;
/** A node moved by less than this moves nothing else, metres. */
const SETTLED = 0.03;
/** Two ways within this in height where they share a point are joined there. */
const JOINED_LEVEL = 0.75;
/** Headroom a path that moves keeps under and over a street it crosses, metres. */
const HEADROOM = 4.5;
/** How far past the edges of a street a path over it keeps that, metres. */
const HEADROOM_REACH = 2;
/** Cell of the streets' segment grid, metres. */
const CELL = 16;

export type DeckFootwayRole = 'street' | 'path' | 'steps' | 'other';

export interface DeckFootwayOptions {
  /** How near two ways' points are the one node, metres. */
  snap: number;
  roleOf(roadId: string): DeckFootwayRole;
  /** Every way, the ones with no profile (on the ground, where they stay) too. */
  roads: readonly WorldRoad[];
}

/** A height a path must be at, at one of its samples. */
type Anchors = Map<number, number>;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** `samples` with one at least every FOLLOW_STEP metres. */
export function densified(samples: readonly RoadElevationSample[]): RoadElevationSample[] {
  const out: RoadElevationSample[] = [samples[0]];
  for (let index = 1; index < samples.length; index += 1) {
    const a = samples[index - 1];
    const b = samples[index];
    const steps = Math.ceil((b.distanceAlong - a.distanceAlong) / FOLLOW_STEP);
    for (let step = 1; step < steps; step += 1) {
      const t = step / steps;
      out.push({
        distanceAlong: lerp(a.distanceAlong, b.distanceAlong, t),
        point: { x: lerp(a.point.x, b.point.x, t), z: lerp(a.point.z, b.point.z, t) },
        height: lerp(a.height, b.height, t),
        ...(a.grade !== undefined && b.grade !== undefined ? { grade: lerp(a.grade, b.grade, t) } : {}),
        ...(a.tilt !== undefined || b.tilt !== undefined ? { tilt: lerp(a.tilt ?? 0, b.tilt ?? 0, t) } : {}),
      });
    }
    out.push(b);
  }
  return out;
}

/**
 * `heights` with each anchor at its own and everything between as near where it was as a
 * grade of `slope` away from the anchors allows; a straight line between two anchors too
 * near each other for that. Never under `floors`, but at an anchor.
 */
export function easeToAnchors(
  along: readonly number[],
  heights: readonly number[],
  anchors: ReadonlyMap<number, number>,
  slope: number,
  floors: readonly number[],
  /** The slope up from one anchor in particular. */
  riseAt: (anchor: number) => number = () => slope,
): number[] {
  if (!anchors.size) return heights.slice();
  const order = [...anchors.keys()].sort((a, b) => a - b);
  let next = 0;
  return heights.map((height, index) => {
    while (next < order.length && order[next] < index) next += 1;
    if (order[next] === index) return anchors.get(index)!;
    let low = -Infinity;
    let high = Infinity;
    const before = next > 0 ? order[next - 1] : -1;
    const after = next < order.length ? order[next] : -1;
    for (const at of [before, after]) {
      if (at < 0) continue;
      const run = Math.abs(along[at] - along[index]);
      low = Math.max(low, anchors.get(at)! - slope * run);
      high = Math.min(high, anchors.get(at)! + riseAt(at) * run);
    }
    if (low > high) {
      const span = along[after] - along[before];
      return lerp(anchors.get(before)!, anchors.get(after)!, span > 1e-9 ? (along[index] - along[before]) / span : 0);
    }
    return Math.max(Math.min(high, Math.max(low, height)), Math.min(floors[index], high));
  });
}

/** `heights` as a running mean over ROUNDED either way wherever it is not `held` and an
 * easing is under way (`moved`), never under `floors`; drawn in toward what is held so it
 * still meets it. */
export function roundEasing(
  along: readonly number[],
  heights: readonly number[],
  held: ReadonlySet<number>,
  moved: (index: number) => boolean,
  floors: readonly number[],
): number[] {
  const order = [...held].sort((a, b) => a - b);
  let next = 0;
  return heights.map((height, index) => {
    while (next < order.length && order[next] < index) next += 1;
    if (order[next] === index || !moved(index)) return height;
    // No wider than the nearest held one is far, or the end of the path.
    let reach = Math.min(ROUNDED, along[index] - along[0], along[along.length - 1] - along[index]);
    if (next > 0) reach = Math.min(reach, along[index] - along[order[next - 1]]);
    if (next < order.length) reach = Math.min(reach, along[order[next]] - along[index]);
    if (reach < 1e-6) return height;
    let area = 0;
    let from = index;
    while (from > 0 && along[from - 1] > along[index] - reach) from -= 1;
    const at = (metre: number, start: number) => {
      let s = start;
      while (s < along.length - 2 && along[s + 1] < metre) s += 1;
      const span = along[s + 1] - along[s];
      return lerp(heights[s], heights[s + 1], span > 1e-9 ? Math.max(0, Math.min(1, (metre - along[s]) / span)) : 0);
    };
    for (let step = 0; step <= 8; step += 1) area += at(along[index] - reach + (reach * step) / 4, Math.max(0, from - 1)) * (step === 0 || step === 8 ? 0.5 : 1);
    return Math.max(area / 8, Math.min(floors[index], height));
  });
}

/** Lays the paths of `profiles` along lifted streets at the streets' heights, in place. */
export function* layDeckFootwaysJob(
  profiles: Map<string, RoadElevationProfile>,
  crossings: readonly RoadCrossing[],
  { snap, roleOf, roads }: DeckFootwayOptions,
): Generator<void, void> {
  // The streets off the ground, by segment.
  interface Segment { street: RoadElevationProfile; index: number }
  const segments: Segment[] = [];
  const liftOf = (sample: RoadElevationSample) => Math.abs(sample.height - (sample.grade ?? sample.height));
  for (const [roadId, street] of profiles) {
    if (street.tunnel || street.structure === 'tunnel' || street.samples.length < 2 || roleOf(roadId) !== 'street') continue;
    for (let index = 1; index < street.samples.length; index += 1) {
      if (Math.max(liftOf(street.samples[index - 1]), liftOf(street.samples[index])) > LIFTED) segments.push({ street, index });
    }
  }
  if (!segments.length) return;
  const grid = createSpatialGrid(segments, ({ street, index }) => {
    const a = street.samples[index - 1].point;
    const b = street.samples[index].point;
    const pad = street.width / 2 + KERB_REACH + 2;
    return {
      minX: Math.min(a.x, b.x) - pad, maxX: Math.max(a.x, b.x) + pad,
      minZ: Math.min(a.z, b.z) - pad, maxZ: Math.max(a.z, b.z) + pad,
    };
  }, { cellMeters: CELL });
  yield;

  const probe = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  interface Beside {
    height: number;
    /** Whether the two are one structure by their tags. */
    bridge: boolean;
    /** It only turns away from the street here: laid on it as the end of a run along it. */
    turning: boolean;
    /** It is on the carriageway itself: a crossing. */
    onto: boolean;
    /** They are on one layer. */
    level: boolean;
  }
  /** The height of the street `path` is the pavement of, or crosses, at `sample`, running
   * (dirX, dirZ); a crossing is on the street as far as `past` metres over its kerb. */
  const streetBeside = (path: RoadElevationProfile, sample: RoadElevationSample, dirX: number, dirZ: number, past = 0) => {
    const { x, z } = sample.point;
    probe.minX = probe.maxX = x;
    probe.minZ = probe.maxZ = z;
    let best = Infinity;
    let found: Beside | null = null;
    grid.forEachNear(probe, ({ street, index }) => {
      if (street.layer !== path.layer && (street.structure === 'bridge') === (path.structure === 'bridge')) return;
      const a = street.samples[index - 1];
      const b = street.samples[index];
      const dx = b.point.x - a.point.x;
      const dz = b.point.z - a.point.z;
      const length = hypot2(dx, dz);
      if (length < 1e-6) return;
      const cosine = Math.abs(dx * dirX + dz * dirZ) / length;
      const t = Math.min(1, Math.max(0, ((x - a.point.x) * dx + (z - a.point.z) * dz) / (length * length)));
      const offX = x - (a.point.x + dx * t);
      const offZ = z - (a.point.z + dz * t);
      const distance = hypot2(offX, offZ);
      const apart = distance - street.width / 2 - path.width / 2;
      const onto = distance < street.width / 2 + past;
      const beside = cosine >= STILL_ALONG && apart <= KERB_REACH && apart >= -KERB_OVERLAP;
      if (!(beside || onto)) return;
      // One it runs along before one it only crosses, whichever kerb is the nearer.
      const turning = !(beside && cosine >= ALONG);
      const rank = apart + (turning ? ACROSS : 0);
      if (rank >= best) return;
      // Which kerb it is by: the street's +offset one is to the left of its direction, as
      // the deck sheets have it, and the street may lean.
      const across = (dz * offX - dx * offZ >= 0 ? -1 : 1) * Math.min(1, distance / (street.width / 2));
      best = rank;
      found = {
        height: sampleRoadElevation(street, lerp(a.distanceAlong, b.distanceAlong, t), across),
        bridge: beside && street.structure === 'bridge' && path.structure === 'bridge',
        turning,
        onto,
        level: street.layer === path.layer,
      };
    });
    return found as Beside | null;
  };

  // Each path along a lifted street, and where on it it takes the street's height.
  const anchored = new Map<string, Anchors>();
  /** Those of them where it only crosses the street. */
  const crossed = new Map<string, Set<number>>();
  let work = 0;
  for (const [roadId, path] of profiles) {
    if (path.tunnel || path.structure === 'tunnel' || path.samples.length < 2 || roleOf(roadId) !== 'path') continue;
    if (!path.samples.some((sample) => liftOf(sample) > LIFTED)) continue;
    let box = false;
    for (const { point } of path.samples) {
      probe.minX = probe.maxX = point.x;
      probe.minZ = probe.maxZ = point.z;
      grid.forEachNear(probe, () => { box = true; });
      if (box) break;
    }
    // A long segment can pass a street with neither of its ends near one.
    const samples = densified(path.samples);
    work += samples.length;
    if (work > 2_000) { work = 0; yield; }
    const targetOf = (index: number, past?: number) => {
      const from = samples[Math.max(0, index - 1)].point;
      const to = samples[Math.min(samples.length - 1, index + 1)].point;
      const length = hypot2(to.x - from.x, to.z - from.z);
      return length < 1e-6 ? null : streetBeside(path, samples[index], (to.x - from.x) / length, (to.z - from.z) / length, past);
    };
    const targets = samples.map((sample, index) => (liftOf(sample) <= LIFTED && !box ? null : targetOf(index)));
    const anchors: Anchors = new Map();
    const alongAt = (index: number) => !!targets[index] && !targets[index].turning;
    for (let index = 0; index < samples.length; index += 1) {
      if (!alongAt(index)) continue;
      let end = index;
      while (end + 1 < samples.length && alongAt(end + 1)) end += 1;
      const run = samples[end].distanceAlong - samples[index].distanceAlong;
      const last = end;
      const first = index;
      while (index > 0 && targets[index - 1] && samples[first].distanceAlong - samples[index - 1].distanceAlong <= TURNING) index -= 1;
      while (end + 1 < samples.length && targets[end + 1] && samples[end + 1].distanceAlong - samples[last].distanceAlong <= TURNING) end += 1;
      for (let at = index; at <= end; at += 1) {
        const { height } = targets[at]!;
        const bridge = targets[at < first ? first : at > last ? last : at]!.bridge;
        const most = run < TOGETHER ? PASSING_GAP : bridge ? BRIDGE_GAP : liftOf(samples[at]) > LIFTED ? RAMP_GAP : NEAR_GAP;
        if (Math.abs(height - samples[at].height) <= most) anchors.set(at, height);
      }
      index = last;
    }
    // Across a street's own deck there is no room for a path to be a little over it or
    // under it: left where it was, one stood 0.4 m down in the deck at Skvaltan with its
    // railings across the carriageway. Not where that is off the grade of the street it runs
    // along: the pavement of Gullmarsplan's roundabout passes seven metres over the trunk
    // road, and on its way up to it was within reach of that one's deck.
    const laid = [...anchors];
    const across = new Set<number>();
    targets.forEach((own, index) => {
      if (anchors.has(index)) return;
      // On over the pavement too: one that ended just past the kerb, on the footway it leads
      // to but with no node there, was 0.3 m under it, and so kept out of the bridge's deck:
      // a pale bar over the asphalt at Skvaltan.
      const target = own ?? (targets[index - 1]?.onto || targets[index + 1]?.onto ? targetOf(index, KERB_REACH) : null);
      if (!target?.onto) return;
      if (Math.abs(target.height - samples[index].height) > (target.level ? NEAR_GAP : PASSING_GAP)) return;
      const reached = laid.every(([at, height]) => Math.abs(height - target.height)
        <= PATH_GRADE * Math.abs(samples[at].distanceAlong - samples[index].distanceAlong) + LIFTED);
      if (reached) {
        anchors.set(index, target.height);
        if (path.structure === 'bridge' && samples[index].height > target.height) across.add(index);
      }
    });
    // Straight on over a short way between two such stretches, round a corner or over the
    // seam between two carriageways: its own height was a dip there.
    let held = -1;
    for (let index = 0; index < samples.length; index += 1) {
      if (!anchors.has(index)) continue;
      const span = held < 0 ? Infinity : samples[index].distanceAlong - samples[held].distanceAlong;
      if (span <= TURNING) {
        for (let at = held + 1; at < index; at += 1) {
          anchors.set(at, lerp(anchors.get(held)!, anchors.get(index)!, (samples[at].distanceAlong - samples[held].distanceAlong) / span));
        }
      }
      held = index;
    }
    if (![...anchors].some(([at, height]) => Math.abs(height - samples[at].height) > SETTLED)) continue;
    path.samples = samples;
    anchored.set(roadId, anchors);
    if (across.size) crossed.set(roadId, across);
  }
  if (!anchored.size) return;
  yield;

  // Every point of every way, by the snap, to find what meets a path that moves.
  const cellOf = (value: number) => Math.floor(value / snap);
  const keyOf = (column: number, row: number) => column * 0x4000000 + row;
  const nodes = new Map<number, Array<{ roadId: string; vertex: number; x: number; z: number }>>();
  let filed = 0;
  for (const road of roads) {
    for (let vertex = 0; vertex < road.points.length; vertex += 1) {
      const { x, z } = road.points[vertex];
      const key = keyOf(cellOf(x), cellOf(z));
      const cell = nodes.get(key);
      const entry = { roadId: road.id, vertex, x, z };
      if (cell) cell.push(entry);
      else nodes.set(key, [entry]);
    }
    filed += road.points.length;
    if (filed > 8_000) { filed = 0; yield; }
  }
  const verticesOf = new Map<string, WorldRoad>();
  for (const road of roads) if (profiles.has(road.id)) verticesOf.set(road.id, road);
  /** The sample of a way nearest a point. */
  const sampleAt = (samples: readonly RoadElevationSample[], x: number, z: number) => {
    let best = 0;
    let distance = Infinity;
    for (let index = 0; index < samples.length; index += 1) {
      const apart = hypot2(samples[index].point.x - x, samples[index].point.z - z);
      if (apart < distance) { distance = apart; best = index; }
    }
    return best;
  };
  /** What passes under each way, and how high: a path that comes down keeps clear of it. */
  const under = new Map<string, Array<{ along: number; reach: number; height: number }>>();
  /** And what passes over: one that goes up stays under it. */
  const over = new Map<string, Array<{ along: number; height: number }>>();
  for (const crossing of crossings) {
    const { roadId, otherRoadId, resolution } = crossing;
    if (resolution === 'unresolved' || roleOf(resolution === 'road' ? otherRoadId : roadId) === 'path') continue;
    const [upper, along, lower, lowerAlong] = resolution === 'road'
      ? [roadId, crossing.distanceAlong, otherRoadId, crossing.otherDistanceAlong]
      : [otherRoadId, crossing.otherDistanceAlong, roadId, crossing.distanceAlong];
    const low = profiles.get(lower);
    const high = profiles.get(upper);
    if (!high || !low || roleOf(lower) !== 'street') continue;
    const list = under.get(upper);
    const entry = { along, reach: low.width / 2 + HEADROOM_REACH, height: sampleRoadElevation(low, lowerAlong) };
    if (list) list.push(entry);
    else under.set(upper, [entry]);
  }
  for (const { roadId, otherRoadId, resolution, distanceAlong, otherDistanceAlong } of crossings) {
    if (resolution === 'unresolved') continue;
    const [lower, along, upper, upperAlong] = resolution === 'road'
      ? [otherRoadId, otherDistanceAlong, roadId, distanceAlong]
      : [roadId, distanceAlong, otherRoadId, otherDistanceAlong];
    const high = profiles.get(upper);
    if (!high || !anchored.has(lower) || roleOf(upper) !== 'street') continue;
    const list = over.get(lower);
    const entry = { along, height: sampleRoadElevation(high, upperAlong) };
    if (list) list.push(entry);
    else over.set(lower, [entry]);
  }
  yield;

  // Where the street it runs along goes on closer under another deck than a path may, the
  // path leaves it early enough to pass at the height it always did: Gullmarsplan's stands
  // two metres under the trunk road there.
  for (const [roadId, anchors] of anchored) {
    const { samples } = profiles.get(roadId)!;
    for (const { along, height } of over.get(roadId) ?? []) {
      let at = 0;
      samples.forEach((sample, index) => {
        if (Math.abs(sample.distanceAlong - along) < Math.abs(samples[at].distanceAlong - along)) at = index;
      });
      const own = samples[at].height;
      if (own > height) continue;
      const ceiling = Math.max(own, height - HEADROOM);
      for (const [index, target] of [...anchors]) {
        if (target > ceiling + SETTLED + PATH_GRADE * Math.abs(samples[index].distanceAlong - along)) anchors.delete(index);
      }
    }
  }

  // Laid, and every path that meets one that moved after it, until nothing moves.
  const queue = [...anchored.keys()];
  const queued = new Set(queue);
  /** Each way comes round at most this often: two paths each anchored by the other settle in
   * a pass or two. */
  const visits = new Map<string, number>();
  while (queue.length) {
    const roadId = queue.shift()!;
    queued.delete(roadId);
    const seen = (visits.get(roadId) ?? 0) + 1;
    visits.set(roadId, seen);
    if (seen > 4) continue;
    const path = profiles.get(roadId)!;
    const road = verticesOf.get(roadId);
    if (!road) continue;
    const { samples } = path;
    const anchors: Anchors = new Map(anchored.get(roadId));
    /** Its nodes: the samples other ways meet it at. */
    const meets = new Map<number, Array<{ roadId: string; x: number; z: number }>>();
    for (const point of road.points) {
      const others: Array<{ roadId: string; x: number; z: number }> = [];
      for (let column = -1; column <= 1; column += 1) {
        for (let row = -1; row <= 1; row += 1) {
          for (const other of nodes.get(keyOf(cellOf(point.x) + column, cellOf(point.z) + row)) ?? []) {
            if (other.roadId !== roadId && hypot2(other.x - point.x, other.z - point.z) <= snap) others.push(other);
          }
        }
      }
      if (!others.length) continue;
      const index = sampleAt(samples, point.x, point.z);
      meets.set(index, others);
      if (anchors.has(index)) continue;
      // A street it meets, or anything on the ground, stays where it is and holds it there.
      for (const other of others) {
        const theirs = profiles.get(other.roadId);
        const role = roleOf(other.roadId);
        if (theirs && (role === 'path' || role === 'steps')) continue;
        const height = theirs ? theirs.samples[sampleAt(theirs.samples, other.x, other.z)].height : samples[index].height;
        if (Math.abs(height - samples[index].height) <= JOINED_LEVEL) anchors.set(index, theirs ? height : samples[index].height);
      }
    }
    const along = samples.map((sample) => sample.distanceAlong);
    const floors = samples.map((sample) => {
      let floor = Math.min(sample.grade ?? -Infinity, sample.height);
      for (const { along: at, reach, height } of under.get(roadId) ?? []) {
        if (Math.abs(sample.distanceAlong - at) <= reach) floor = Math.max(floor, Math.min(sample.height, height + HEADROOM));
      }
      return floor;
    });
    const own = samples.map((sample) => sample.height);
    const steps = roleOf(roadId) === 'steps';
    const across = crossed.get(roadId);
    const broken = easeToAnchors(along, own, anchors, steps ? STEPS_GRADE : PATH_GRADE, floors, across && !steps ? (at) => (across.has(at) ? CROSSING_GRADE : PATH_GRADE) : undefined);
    const easing = (index: number) => {
      for (const way of [-1, 1]) {
        for (let at = index; at >= 0 && at < own.length && Math.abs(along[at] - along[index]) <= ROUNDED; at += way) {
          if (Math.abs(broken[at] - own[at]) > SETTLED) return true;
        }
      }
      return false;
    };
    // Where it has landed it stays: rounded there, its foot stood 0.2 m over the lawn.
    const held = new Set(anchors.keys());
    samples.forEach((sample, index) => { if (sample.grade !== undefined && broken[index] - sample.grade < LANDED) held.add(index); });
    const eased = steps ? broken : roundEasing(along, broken, held, easing, floors);
    path.samples = samples.map((sample, index) => (Math.abs(eased[index] - sample.height) > 1e-4 ? { ...sample, height: eased[index] } : sample));
    for (const [index, others] of meets) {
      const moved = eased[index] - samples[index].height;
      if (Math.abs(moved) <= SETTLED) continue;
      for (const other of others) {
        const theirs = profiles.get(other.roadId);
        const role = roleOf(other.roadId);
        if (!theirs || theirs.tunnel || theirs.structure === 'tunnel' || (role !== 'path' && role !== 'steps')) continue;
        const at = sampleAt(theirs.samples, other.x, other.z);
        // It met this where this was; on another level it only passes.
        if (Math.abs(theirs.samples[at].height - samples[index].height) > JOINED_LEVEL) continue;
        const own = anchored.get(other.roadId) ?? new Map<number, number>();
        // One laid on a street of its own there stays on it.
        if (own.has(at)) continue;
        own.set(at, eased[index]);
        anchored.set(other.roadId, own);
        if (!queued.has(other.roadId)) { queued.add(other.roadId); queue.push(other.roadId); }
      }
    }
    work += samples.length;
    if (work > 2_000) { work = 0; yield; }
  }
}
