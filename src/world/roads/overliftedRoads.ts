/**
 * Roads standing far higher than anything asks of them, let down.
 *
 * A deck's lift is worked out over its datum, and a crossing's clearance is handed on along
 * the road at the road grade over the ground (roadElevationProfile.ts). Where the ground
 * climbs under a deck, the deck climbs with it, lift and all: at Gullmarsplan the trunk road
 * clears what is under it at 47.6 m, stood at 54 there, and landed on a hill at 37 m twenty
 * metres up, at up to 44 in 100. The street that carries it on was propped up to meet it, over
 * a road it is mapped as passing under.
 *
 * Tried where the lift is made, taking it in the world threw other decks about by as much
 * (docs/todo/elevation.md). This comes after, on the finished heights, and only ever lowers:
 * each such road to the least height that still clears what is under it, lands on the ground,
 * climbs no more than the road grade away from each of those, and meets every road it joins
 * where that one is. So whatever it cannot improve it leaves as it was.
 *
 * A footway on a bridge is not looked at, and holds nothing up. It is laid level with the
 * carriageway beside it after this (deckFairing.ts's followCarriageway); let down for itself,
 * with nothing under it to clear, it hung up to 17 m under the bridge it is the side of.
 */
import { hypot2 } from '@/world/hypot';
import type { LocalPoint } from '@/world/types';
import type { RoadCrossing, RoadElevationProfile } from './roadElevationProfile';

/** A road is looked at if it stands this far over its grade somewhere, metres. */
const OVERLIFT = 6;
/** What a road may stand over the least it needs before it is let down, metres: the rest of
 * the build shapes a deck by less than this. */
const SPARE = 1;
/** Or this share of what the least stands over the ground, where that is less: a road with
 * nothing under it lies on the ground, not a metre over it for as far as it was let down. */
const SPARE_SHARE = 0.5;
/** A road on the ground that joins one let down where it stands this far over its grade,
 * metres, was lifted to meet it, */
const CARRIED = 0.3;
/** and comes down with it if it stands this far over it anywhere: lower, it is a ramp's foot,
 * and let down by itself it left the carriageway beside it. */
const HELD_UP = 3;
/** Kept over a crossing's clearance besides, for the rest of what rounding takes off. */
const CREST_ROOM = 0.4;
/** How far past the edges of a road under a deck the deck keeps its clearance, metres. */
const UNDER_REACH = 4;
/** Two ways meeting at a point within this of each other's height are joined there. */
const JOIN_LEVEL = 0.75;
/** Half the length of road the lowering is averaged over, metres, to round its ends. */
const ROUND_REACH = 15;
/** Let down by this much all round, metres, a road is laid on the new line outright. */
const WELL_INSIDE = 2;

interface Way {
  profile: RoadElevationProfile;
  along: number[];
  height: number[];
  /** The least it may stand at, as worked out so far. */
  least: number[];
}

/** Points looked up in the cells round them between yields; four times that only filed. */
const POINTS_PER_YIELD = 1_500;

/**
 * Lowers the overlifted ways of `profiles` in place. `snap` is how near two ways' points are
 * the one node, `slope` the road grade, and `clearance` what a deck keeps over a road;
 * `isCarriageway` tells a road from a footway.
 */
export function* lowerOverliftedRoadsJob(
  profiles: Map<string, RoadElevationProfile>,
  crossings: readonly RoadCrossing[],
  limits: { snap: number; slope: number; clearance: number },
  isCarriageway: (roadId: string) => boolean = () => true,
): Generator<void, void> {
  const { snap, slope, clearance } = limits;
  const ways = new Map<string, Way>();
  const follows = (roadId: string, profile: RoadElevationProfile) => profile.structure === 'bridge' && !isCarriageway(roadId);
  const add = (roadId: string, profile: RoadElevationProfile) => {
    ways.set(roadId, {
      profile,
      along: profile.samples.map((sample) => sample.distanceAlong),
      height: profile.samples.map((sample) => sample.height),
      least: profile.samples.map((sample) => (profile.structure === 'bridge' ? -Infinity : Math.min(sample.height, sample.grade ?? sample.height))),
    });
  };
  const stands = (profile: RoadElevationProfile, over: number) => profile.samples.some((sample) => sample.grade !== undefined && sample.height - sample.grade > over);
  const lets = (roadId: string, profile: RoadElevationProfile) => !profile.tunnel && profile.structure !== 'tunnel' && profile.samples.length >= 2 && !follows(roadId, profile);
  for (const [roadId, profile] of profiles) {
    if (lets(roadId, profile) && stands(profile, OVERLIFT)) add(roadId, profile);
  }
  if (!ways.size) return;
  yield;

  // The nodes: every point of an overlifted way, with whatever else has a point there at its
  // height. Every way's points are filed by the snap, and looked up in the cells around.
  const cellOf = (value: number) => Math.floor(value / snap);
  const cells = new Map<number, Array<{ roadId: string; index: number; point: LocalPoint; height: number }>>();
  const keyOf = (column: number, row: number) => column * 0x4000000 + row;
  let filed = 0;
  for (const [roadId, profile] of profiles) {
    if (follows(roadId, profile)) continue;
    filed += profile.samples.length;
    if (filed > POINTS_PER_YIELD * 4) {
      filed = 0;
      yield;
    }
    profile.samples.forEach(({ point, height }, index) => {
      const key = keyOf(cellOf(point.x), cellOf(point.z));
      const cell = cells.get(key);
      if (cell) cell.push({ roadId, index, point, height });
      else cells.set(key, [{ roadId, index, point, height }]);
    });
  }
  yield;
  const meeting = (roadId: string, index: number) => {
    const { point, height } = profiles.get(roadId)!.samples[index];
    const found: Array<{ roadId: string; index: number }> = [];
    for (let column = -1; column <= 1; column += 1) {
      for (let row = -1; row <= 1; row += 1) {
        for (const other of cells.get(keyOf(cellOf(point.x) + column, cellOf(point.z) + row)) ?? []) {
          if (other.roadId === roadId || Math.abs(other.height - height) > JOIN_LEVEL) continue;
          if (hypot2(other.point.x - point.x, other.point.z - point.z) <= snap) found.push(other);
        }
      }
    }
    return found;
  };
  // And whatever was lifted to meet one of them, and to meet that: Nynäsvägen stood 3.6 m over
  // the ground for 200 m south of Gullmarsplan, held up by a bridge that had come down.
  let carried = 0;
  for (const roadId of ways.keys()) {
    const { samples } = profiles.get(roadId)!;
    carried += samples.length;
    if (carried > POINTS_PER_YIELD) {
      carried = 0;
      yield;
    }
    samples.forEach((sample, index) => {
      if (sample.height - (sample.grade ?? sample.height) < CARRIED) return;
      for (const other of meeting(roadId, index)) {
        const profile = profiles.get(other.roadId)!;
        if (ways.has(other.roadId) || profile.structure !== 'ground' || !lets(other.roadId, profile) || !stands(profile, HELD_UP)) continue;
        add(other.roadId, profile);
      }
    });
  }
  yield;
  const meetings = new Map<string, Map<number, Array<{ roadId: string; index: number }>>>();
  let looked = 0;
  for (const [roadId, way] of ways) {
    looked += way.height.length;
    if (looked > POINTS_PER_YIELD) {
      looked = 0;
      yield;
    }
    const own = new Map<number, Array<{ roadId: string; index: number }>>();
    way.height.forEach((height, index) => {
      const others = meeting(roadId, index);
      if (!others.length) return;
      own.set(index, others);
      // One that is not being looked at stays where it is, and holds this where they meet.
      if (others.some((other) => !ways.has(other.roadId))) way.least[index] = height;
    });
    meetings.set(roadId, own);
  }
  yield;

  // What passes under each: its clearance over that, there and either side.
  for (const crossing of crossings) {
    if (crossing.resolution === 'unresolved') continue;
    const up = crossing.resolution === 'road';
    const way = ways.get(up ? crossing.roadId : crossing.otherRoadId);
    const under = profiles.get(up ? crossing.otherRoadId : crossing.roadId);
    if (!way) continue;
    const at = up ? crossing.distanceAlong : crossing.otherDistanceAlong;
    const reach = (under?.width ?? 8) / 2 + UNDER_REACH;
    let floor: number;
    if (under) floor = heightAlong(under, up ? crossing.otherDistanceAlong : crossing.distanceAlong);
    else {
      // A road with no profile lies on the ground.
      const nearest = way.along.reduce((best, distance, index) => (Math.abs(distance - at) < Math.abs(way.along[best] - at) ? index : best), 0);
      floor = way.profile.samples[nearest].grade ?? way.height[nearest];
    }
    way.along.forEach((distance, index) => {
      if (Math.abs(distance - at) <= reach) way.least[index] = Math.max(way.least[index], Math.min(way.height[index], floor + clearance + CREST_ROOM));
    });
  }

  // A bridge spans straight between what it has to clear and its ends: the ground where it
  // lands on a street, and where it is where it runs on into another deck.
  for (const [roadId, way] of ways) {
    if (way.profile.structure !== 'bridge') continue;
    const last = way.height.length - 1;
    for (const end of [0, last]) {
      const others = meetings.get(roadId)!.get(end) ?? [];
      const lands = others.some((other) => profiles.get(other.roadId)!.structure === 'ground');
      way.least[end] = Math.max(way.least[end], lands ? Math.min(way.height[end], way.profile.samples[end].grade ?? way.height[end]) : way.height[end]);
    }
    spanOver(way);
  }
  yield;

  // No steeper than the road grade away from any of it, along each way and through the nodes.
  const queue = [...ways.keys()];
  const queued = new Set(queue);
  let work = 0;
  while (queue.length) {
    const roadId = queue.shift()!;
    queued.delete(roadId);
    const { along, least } = ways.get(roadId)!;
    for (let index = 1; index < least.length; index += 1) least[index] = Math.max(least[index], least[index - 1] - slope * (along[index] - along[index - 1]));
    for (let index = least.length - 2; index >= 0; index -= 1) least[index] = Math.max(least[index], least[index + 1] - slope * (along[index + 1] - along[index]));
    for (const [index, others] of meetings.get(roadId)!) {
      for (const other of others) {
        const theirs = ways.get(other.roadId);
        if (!theirs || theirs.least[other.index] >= least[index] - 1e-4) continue;
        theirs.least[other.index] = least[index];
        if (!queued.has(other.roadId)) { queued.add(other.roadId); queue.push(other.roadId); }
      }
    }
    work += least.length;
    if (work > 20_000) {
      work = 0;
      yield;
    }
  }

  for (const [roadId, { profile, along, height, least }] of ways) {
    const drop = height.map((value, index) => {
      const spare = Math.min(SPARE, SPARE_SHARE * (least[index] - (profile.samples[index].grade ?? -Infinity)));
      return Math.max(0, value - least[index] - spare);
    });
    if (!drop.some((value) => value > 1e-3)) continue;
    const joined = [...meetings.get(roadId)!.keys()];
    const lowered = height.map((value, index) => value - drop[index]);
    profile.samples = profile.samples.map((sample, index) => {
      // How far it comes down is averaged, not where it comes down to: that way it fades out
      // where the lowering does, and SPARE is over what it takes off a clearance beside it.
      // Over as much road as there is to the nearest place it is joined, where the others
      // come down by exactly this.
      let reach = Math.min(ROUND_REACH, along[index] - along[0], along[along.length - 1] - along[index]);
      for (const at of joined) reach = Math.min(reach, Math.abs(along[at] - along[index]));
      const by = averaged(along, drop, index, reach);
      if (by <= 1e-3) return sample;
      // Well inside the lowering nothing is left of the line it stood on, and it is laid on
      // the new one: coming down by an average, it kept every lump of the hill it had been
      // carried over, 1 m in 4 at Gullmarsplan.
      const inside = Math.min(1, leastWithin(along, drop, along[index] - reach, along[index] + reach) / WELL_INSIDE);
      const onLine = averaged(along, lowered, index, reach);
      const height = sample.height - by;
      // Never under the least: over a brow an average cuts into what the road has to clear.
      return { ...sample, height: Math.max(Math.min(sample.height, least[index]), height + (onLine - height) * inside) };
    });
  }
}

/** The least of `values` at the samples from `from` to `to` along. */
function leastWithin(along: readonly number[], values: readonly number[], from: number, to: number): number {
  let least = Infinity;
  for (let at = 0; at < along.length; at += 1) if (along[at] >= from - 1e-6 && along[at] <= to + 1e-6) least = Math.min(least, values[at]);
  return least;
}

/** The height of `profile` at `distance` along it. */
function heightAlong({ samples }: RoadElevationProfile, distance: number): number {
  for (let index = 1; index < samples.length; index += 1) {
    const a = samples[index - 1];
    const b = samples[index];
    if (distance > b.distanceAlong && index < samples.length - 1) continue;
    const run = b.distanceAlong - a.distanceAlong;
    const t = run > 1e-9 ? Math.min(1, Math.max(0, (distance - a.distanceAlong) / run)) : 0;
    return a.height + (b.height - a.height) * t;
  }
  return samples[0].height;
}

/** Raises `least` to the straight spans over the highest of it: its upper hull along the way. */
function spanOver({ along, least }: Way): void {
  const hull: number[] = [];
  for (let index = 0; index < least.length; index += 1) {
    if (least[index] === -Infinity) continue;
    while (hull.length > 1) {
      const a = hull[hull.length - 2];
      const b = hull[hull.length - 1];
      if ((least[b] - least[a]) * (along[index] - along[a]) > (least[index] - least[a]) * (along[b] - along[a])) break;
      hull.pop();
    }
    hull.push(index);
  }
  for (let at = 1; at < hull.length; at += 1) {
    const a = hull[at - 1];
    const b = hull[at];
    for (let index = a + 1; index < b; index += 1) {
      least[index] = least[a] + ((least[b] - least[a]) * (along[index] - along[a])) / (along[b] - along[a]);
    }
  }
}

/** `values` averaged over `reach` either side of sample `index`, by length. */
function averaged(along: readonly number[], values: readonly number[], index: number, reach: number): number {
  if (reach < 1) return values[index];
  const from = along[index] - reach;
  const to = along[index] + reach;
  let sum = 0;
  let length = 0;
  for (let at = 1; at < along.length; at += 1) {
    const start = Math.max(from, along[at - 1]);
    const end = Math.min(to, along[at]);
    if (end <= start) continue;
    const run = along[at] - along[at - 1];
    const middle = ((start + end) / 2 - along[at - 1]) / run;
    sum += (values[at - 1] + (values[at] - values[at - 1]) * middle) * (end - start);
    length += end - start;
  }
  return length > 0 ? sum / length : values[index];
}
