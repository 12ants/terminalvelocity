/**
 * Roads that merge or part, level with each other for as long as they touch.
 *
 * A slip road shares a node with the road it leaves and lies over its edge for thirty to
 * eighty metres after, while the two centrelines draw apart. Each has a profile of its own
 * from the node on, and by the nose they were 0.3 to 2 m apart at some fifty merges round
 * central Stockholm (measured 2026-12-23): a step or a bank along the lane a driver
 * changes to. Fairing and pairing do not see it, since neither end is off: only the
 * middle is.
 *
 * So the lesser of the two is put at the greater's height from the node to where the deck
 * sheets no longer close the gap between them, and eased back to its own beyond that. What
 * holds it is left alone: the junctions it goes on to, the headroom over and under it, the
 * ground.
 */
import { hypot2 } from '@/world/hypot';
import type { LocalPoint } from '@/world/types';
import { densified } from './deckFootways';
import { sampleRoadElevation, type RoadCrossing, type RoadElevationProfile, type RoadElevationSample } from './roadElevationProfile';

/** The kerbs further apart than this, metres, are two roads: twice roadSurface.ts's
 * CLOSE_RADIUS, the widest gap the outline of a surface closes. */
const PARTED = 5;
/** Two ways leaving a node within this of each other's direction merge there (32 degrees);
 * wider, it is a turning. */
const MERGING = Math.cos((32 * Math.PI) / 180);
/** How far along a way its direction at a node is taken, metres. */
const HEADING = 8;
/** Heights this near at the node they share are one node, metres. */
const NODE_LEVEL = 0.75;
/** Further apart than this the two are on their way to different levels, metres: one goes
 * down to a tunnel or up over the other. Eased toward it for as far as that went, it was a
 * bank between the two where there had been a wall; so such a pair is level only while the
 * one lies over the other's edge, to where their kerbs are OVERLAP apart. */
const MOST = 2.5;
const OVERLAP = 0.5;
/** Less than this apart they are left, metres. */
const LEAST = 0.03;
/** The main road beside the node may be this far off its own height there, metres. */
const ASIDE = 0.1;
/** Off its grade by this much a way is a ramp or a deck, metres. On the ground the ground
 * itself makes them level. */
const LIFTED = 0.3;
/** The steepest an eased road is made, and the most and least the easing adds to its own
 * grade. */
const EASED_SLOPE = 0.08;
const EASE_MOST = 0.04;
const EASE_LEAST = 0.01;
/** How far on from the node the lesser road is followed for room to ease, metres. */
const FOLLOW = 400;
/** A road moved may stand no further off its own mean over HUMP_REACH metres either way than
 * it did, or than this, metres: what the eye reads as a hump. Two roads kept apart by what
 * is over or under them were otherwise traded a step at the kerb for a hump in the lane. */
const HUMP = 0.35;
const HUMP_REACH = 20;
/** The easing is rounded over this much either way, metres: the road was level with the other
 * to one sample and falling at its steepest from the next. */
const ROUNDED = 10;
/** How far past the edges of a road over or under it the headroom is kept, metres. */
const HEADROOM_REACH = 2;

export interface MergeLevelOptions {
  /** How near two ways' ends are the one node, metres. */
  snap: number;
  clearance: number;
  isCarriageway(roadId: string): boolean;
}

/** A way walked from one of its ends. */
interface Leg {
  roadId: string;
  forward: boolean;
}

interface End extends Leg {
  point: LocalPoint;
  height: number;
}

/** A sample of a chain of legs: whose it is, and how far from the chain's start. */
interface Step {
  roadId: string;
  index: number;
  along: number;
  sample: RoadElevationSample;
}

/** The most `heights`, at distances `along`, stand off their mean over HUMP_REACH either way. */
function humpOf(along: readonly number[], heights: readonly number[]): number {
  const last = along.length - 1;
  let at = 0;
  const line: number[] = [];
  for (let metre = 0; metre <= along[last]; metre += 1) {
    while (at < last - 1 && along[at + 1] < metre) at += 1;
    const span = along[at + 1] - along[at];
    line.push(heights[at] + (heights[at + 1] - heights[at]) * (span > 1e-9 ? Math.min(1, (metre - along[at]) / span) : 0));
  }
  let worst = 0;
  let sum = 0;
  for (let metre = 0; metre < line.length; metre += 1) {
    sum += line[metre];
    if (metre > 2 * HUMP_REACH) sum -= line[metre - 2 * HUMP_REACH - 1];
    if (metre >= 2 * HUMP_REACH) worst = Math.max(worst, Math.abs(line[metre - HUMP_REACH] - sum / (2 * HUMP_REACH + 1)));
  }
  return worst;
}

/** Road ends looked round for a merge between yields. */
const ENDS_PER_YIELD = 250;

export function* levelMergingRoadsJob(
  profiles: Map<string, RoadElevationProfile>,
  crossings: readonly RoadCrossing[],
  { snap, clearance, isCarriageway }: MergeLevelOptions,
): Generator<void, void> {
  const cellOf = (value: number) => Math.floor(value / snap);
  const keyOf = (column: number, row: number) => column * 0x4000000 + row;
  const ends = new Map<number, End[]>();
  /** Every point of every carriageway, to tell a node a third road runs through. */
  const points = new Map<number, Array<{ roadId: string; point: LocalPoint; height: number }>>();
  const file = <T>(cells: Map<number, T[]>, point: LocalPoint, entry: T) => {
    const key = keyOf(cellOf(point.x), cellOf(point.z));
    const cell = cells.get(key);
    if (cell) cell.push(entry);
    else cells.set(key, [entry]);
  };
  const around = <T extends { point: LocalPoint }>(cells: Map<number, T[]>, { x, z }: LocalPoint): T[] => {
    const found: T[] = [];
    for (let column = -1; column <= 1; column += 1) {
      for (let row = -1; row <= 1; row += 1) {
        for (const entry of cells.get(keyOf(cellOf(x) + column, cellOf(z) + row)) ?? []) {
          if (hypot2(entry.point.x - x, entry.point.z - z) <= snap) found.push(entry);
        }
      }
    }
    return found;
  };
  let work = 0;
  for (const [roadId, { samples }] of profiles) {
    if (samples.length < 2 || !isCarriageway(roadId)) continue;
    const last = samples.length - 1;
    file(ends, samples[0].point, { roadId, forward: true, point: samples[0].point, height: samples[0].height });
    file(ends, samples[last].point, { roadId, forward: false, point: samples[last].point, height: samples[last].height });
    for (const { point, height } of samples) file(points, point, { roadId, point, height });
    work += samples.length;
    if (work > 8_000) { work = 0; yield; }
  }

  /** What else is at a point on its own level: a road passing under a deck can have a point of
   * its own right below one of the deck's. */
  const joined = (point: LocalPoint, height: number) => around(points, point).filter((entry) => Math.abs(entry.height - height) <= NODE_LEVEL);

  const buried = (roadId: string) => {
    const profile = profiles.get(roadId)!;
    return !!profile.tunnel || profile.structure === 'tunnel';
  };
  /** The way a leg sets out from its node, as a unit vector. */
  const headingOf = ({ roadId, forward }: Leg): [number, number] | null => {
    const { samples } = profiles.get(roadId)!;
    const from = samples[forward ? 0 : samples.length - 1].point;
    for (let step = 1; step < samples.length; step += 1) {
      const { point } = samples[forward ? step : samples.length - 1 - step];
      const length = hypot2(point.x - from.x, point.z - from.z);
      if (length >= HEADING || (step === samples.length - 1 && length > 1e-6)) return [(point.x - from.x) / length, (point.z - from.z) / length];
    }
    return null;
  };
  const farEnd = ({ roadId, forward }: Leg) => {
    const { samples } = profiles.get(roadId)!;
    return samples[forward ? samples.length - 1 : 0];
  };
  /** What takes `leg` straight on past its far end; null where nothing does, and, `alone`,
   * where any other road is at that node. */
  const onward = (leg: Leg, alone: boolean): Leg | null => {
    const { point, height } = farEnd(leg);
    const others = around(ends, point).filter((end) => end.roadId !== leg.roadId && Math.abs(end.height - height) <= NODE_LEVEL);
    if (alone && new Set(joined(point, height).map((entry) => entry.roadId)).size !== 2) return null;
    const back = headingOf({ roadId: leg.roadId, forward: !leg.forward });
    let best: Leg | null = null;
    let straightest = MERGING;
    for (const other of others) {
      const heading = headingOf(other);
      if (!back || !heading) continue;
      const cosine = -(back[0] * heading[0] + back[1] * heading[1]);
      if (cosine > straightest) { straightest = cosine; best = { roadId: other.roadId, forward: other.forward }; }
    }
    return best && buried(best.roadId) ? null : best;
  };
  const chainFrom = (start: Leg, alone: boolean): Leg[] => {
    const legs = [start];
    let length = profiles.get(start.roadId)!.samples.at(-1)!.distanceAlong;
    while (length < FOLLOW) {
      const next = onward(legs[legs.length - 1], alone);
      if (!next || legs.some((leg) => leg.roadId === next.roadId)) break;
      legs.push(next);
      length += profiles.get(next.roadId)!.samples.at(-1)!.distanceAlong;
    }
    return legs;
  };

  // Each merge, the widest roads' first: what a ramp takes from a motorway, the ramp that
  // leaves it takes from the ramp.
  const merges: Array<{ main: Leg; slip: Leg; width: number }> = [];
  let asked = 0;
  for (const cell of ends.values()) {
    asked += cell.length;
    if (asked > ENDS_PER_YIELD) { asked = 0; yield; }
    for (const end of cell) {
      if (buried(end.roadId)) continue;
      const mine = profiles.get(end.roadId)!;
      for (const other of around(ends, end.point)) {
        if (other.roadId === end.roadId || buried(other.roadId) || Math.abs(other.height - end.height) > NODE_LEVEL) continue;
        const theirs = profiles.get(other.roadId)!;
        const lesser = theirs.width - mine.width
          || theirs.samples.at(-1)!.distanceAlong - mine.samples.at(-1)!.distanceAlong
          || (other.roadId < end.roadId ? -1 : 1);
        if (lesser > 0) continue;
        const a = headingOf(end);
        const b = headingOf(other);
        if (!a || !b || a[0] * b[0] + a[1] * b[1] < MERGING) continue;
        merges.push({ main: { roadId: end.roadId, forward: end.forward }, slip: { roadId: other.roadId, forward: other.forward }, width: mine.width });
      }
    }
  }
  if (!merges.length) return;
  merges.sort((a, b) => b.width - a.width || (a.main.roadId + a.slip.roadId < b.main.roadId + b.slip.roadId ? -1 : 1));
  yield;

  const crossingsOf = new Map<string, Array<{ along: number; other: string; otherAlong: number }>>();
  for (const { roadId, otherRoadId, distanceAlong, otherDistanceAlong } of crossings) {
    if (roadId === otherRoadId) continue;
    for (const [id, along, other, otherAlong] of [[roadId, distanceAlong, otherRoadId, otherDistanceAlong], [otherRoadId, otherDistanceAlong, roadId, distanceAlong]] as const) {
      const list = crossingsOf.get(id);
      if (list) list.push({ along, other, otherAlong });
      else crossingsOf.set(id, [{ along, other, otherAlong }]);
    }
  }
  /** Where a way has been put level with another already, as distances along it. */
  const level = new Map<string, Array<[number, number]>>();

  for (const { main, slip } of merges) {
    const mains = chainFrom(main, false);
    const slips = chainFrom(slip, true);
    if (mains.some((leg) => slips.some((other) => other.roadId === leg.roadId))) continue;
    // The slip road's samples in order from the node, and the height beside each while the
    // two still touch.
    const steps: Step[] = [];
    let start = 0;
    for (const { roadId, forward } of slips) {
      const samples = densified(profiles.get(roadId)!.samples);
      const length = samples[samples.length - 1].distanceAlong;
      for (let step = 0; step < samples.length; step += 1) {
        const index = forward ? step : samples.length - 1 - step;
        steps.push({ roadId, index, sample: samples[index], along: start + (forward ? samples[index].distanceAlong : length - samples[index].distanceAlong) });
      }
      start += length;
      work += samples.length;
    }
    /** The stretch of each main road's way the two touch along. */
    const along = new Map<string, [number, number]>();
    /** Between the two roads' kerbs at the last place asked about, metres: under 0, they
     * overlap. */
    let kerbs = 0;
    const besideAt = ({ roadId, sample }: Step): number | null => {
      const { x, z } = sample.point;
      let distance = Infinity;
      let height: number | null = null;
      let on: { roadId: string; at: number } | null = null;
      for (const leg of mains) {
        const street = profiles.get(leg.roadId)!;
        const reach = (street.width + profiles.get(roadId)!.width) / 2 + PARTED;
        for (let index = 1; index < street.samples.length; index += 1) {
          const a = street.samples[index - 1];
          const b = street.samples[index];
          const dx = b.point.x - a.point.x;
          const dz = b.point.z - a.point.z;
          const span = dx * dx + dz * dz;
          if (span < 1e-9) continue;
          const t = Math.max(0, Math.min(1, ((x - a.point.x) * dx + (z - a.point.z) * dz) / span));
          const offX = x - a.point.x - dx * t;
          const offZ = z - a.point.z - dz * t;
          const off = hypot2(offX, offZ);
          if (off > reach || off >= distance) continue;
          distance = off;
          kerbs = off - (reach - PARTED);
          const across = (dz * offX - dx * offZ >= 0 ? -1 : 1) * Math.min(1, off / (street.width / 2));
          const at = a.distanceAlong + (b.distanceAlong - a.distanceAlong) * t;
          height = sampleRoadElevation(street, at, across);
          on = { roadId: leg.roadId, at };
        }
        work += street.samples.length;
      }
      if (on) {
        const { roadId: id, at } = on as { roadId: string; at: number };
        const known = along.get(id);
        along.set(id, known ? [Math.min(known[0], at), Math.max(known[1], at)] : [at, at]);
      }
      return height;
    };
    const wanted: number[] = [];
    let lifted = false;
    let split = false;
    let overlapping = 0;
    for (const step of steps) {
      const height = besideAt(step);
      if (height === null) break;
      if (Math.abs(height - step.sample.height) > MOST) { split = true; break; }
      wanted.push(height - step.sample.height);
      if (kerbs < OVERLAP) overlapping = wanted.length;
      if (Math.abs(step.sample.height - (step.sample.grade ?? step.sample.height)) > LIFTED) lifted = true;
    }
    if (work > 40_000) { work = 0; yield; }
    if (split) wanted.length = overlapping;
    // At the node the nearest of the main road can be another part of one that loops back over
    // it: moved to that, the slip road left whatever else is there half a metre to a metre off.
    const node = profiles.get(main.roadId)!.samples.at(main.forward ? 0 : -1)!;
    if (!lifted || wanted.length < 2 || Math.abs(wanted[0] - (node.height - steps[0].sample.height)) > ASIDE) continue;
    // The main road stays there too: moved after for a merge of its own, it left this one.
    const keep = (roadId: string, stretch: [number, number]) => {
      const list = level.get(roadId);
      if (list) list.push(stretch);
      else level.set(roadId, [stretch]);
    };
    for (const [roadId, stretch] of along) keep(roadId, stretch);
    if (!wanted.some((raise) => Math.abs(raise) > LEAST)) continue;

    // How far each may move: not at all where the chain ends, where it is level with another
    // road already, or into the headroom of what passes over or under.
    const low = steps.map(({ sample }) => Math.min(0, (sample.grade ?? -Infinity) - sample.height));
    const high = steps.map(() => Infinity);
    low[steps.length - 1] = high[steps.length - 1] = 0;
    const own = new Set(slips.map((leg) => leg.roadId));
    const theirs = new Set([...own, ...mains.map((leg) => leg.roadId)]);
    steps.forEach(({ roadId, sample }, at) => {
      // A road that joins part way is met where it is.
      if (at > 0 && joined(sample.point, sample.height).some((entry) => !(at < wanted.length ? theirs : own).has(entry.roadId))) low[at] = high[at] = 0;
      if (level.get(roadId)?.some(([from, to]) => sample.distanceAlong >= from && sample.distanceAlong <= to)) low[at] = high[at] = 0;
      for (const { along, other, otherAlong } of crossingsOf.get(roadId) ?? []) {
        const deck = profiles.get(other);
        if (!deck || Math.abs(sample.distanceAlong - along) > deck.width / 2 + HEADROOM_REACH) continue;
        const gap = sampleRoadElevation(deck, otherAlong) - sample.height;
        if (gap > 1) high[at] = Math.min(high[at], Math.max(0, gap - clearance));
        else if (gap < -1) low[at] = Math.max(low[at], Math.min(0, gap + clearance));
      }
    });
    /** The most the move may change over each step: what its own grade leaves. */
    const give = steps.map((step, at) => {
      if (at === 0) return 0;
      const run = step.along - steps[at - 1].along;
      if (run < 1e-6) return 0;
      const grade = Math.abs(step.sample.height - steps[at - 1].sample.height) / run;
      return run * Math.max(EASE_LEAST, Math.min(EASE_MOST, EASED_SLOPE - grade));
    });
    /** `limit` with each no more than its neighbours' and what is given between. */
    const spread = (limit: number[]) => {
      for (let at = 1; at < limit.length; at += 1) limit[at] = Math.min(limit[at], limit[at - 1] + give[at]);
      for (let at = limit.length - 2; at >= 0; at -= 1) limit[at] = Math.min(limit[at], limit[at + 1] + give[at + 1]);
      return limit;
    };
    const most = spread(high);
    const least = spread(low.map((value) => -value)).map((value) => -value);
    const distances = steps.map((step) => step.along);
    const heights = steps.map(({ sample }) => sample.height);
    // To the nose; or, where that makes a hump, three quarters as far, and so on: the overlap
    // nearest the node is the part that is driven across.
    let move: number[] | null = null;
    const humped = Math.max(HUMP, humpOf(distances, heights));
    for (let reach = wanted.length; reach > 1 && !move; reach = Math.floor(reach * 0.75)) {
      const tried = steps.map((_, at) => (at < reach ? Math.max(least[at], Math.min(most[at], wanted[at])) : 0));
      for (let at = reach; at < tried.length; at += 1) {
        const left = Math.sign(tried[at - 1]) * Math.max(0, Math.abs(tried[at - 1]) - give[at]);
        tried[at] = Math.max(least[at], Math.min(most[at], left));
      }
      const nose = distances[reach - 1];
      const rounded = tried.map((value, at) => {
        if (distances[at] < nose - ROUNDED) return value;
        let sum = 0;
        let count = 0;
        // Never across the node, which stays where the two meet.
        const over = Math.min(ROUNDED, distances[at]);
        for (const way of [-1, 1]) {
          for (let near = way < 0 ? at : at + 1; near >= 0 && near < tried.length && Math.abs(distances[near] - distances[at]) <= over; near += way) {
            sum += tried[near];
            count += 1;
          }
        }
        return Math.max(least[at], Math.min(most[at], sum / count));
      });
      if (humpOf(distances, heights.map((height, at) => height + rounded[at])) <= humped) move = rounded;
    }
    if (!move || move.every((value) => Math.abs(value) <= LEAST)) continue;
    const moved = move;

    let from = 0;
    for (const { roadId } of slips) {
      let to = from;
      while (to < steps.length && steps[to].roadId === roadId) to += 1;
      const mine = steps.slice(from, to);
      if (mine.some((_, at) => Math.abs(moved[from + at]) > 1e-4)) {
        const samples: RoadElevationSample[] = [];
        mine.forEach(({ index, sample }, at) => { samples[index] = { ...sample, height: sample.height + moved[from + at] }; });
        profiles.get(roadId)!.samples = samples;
      }
      const touching = mine.slice(0, Math.max(0, wanted.length - from)).map(({ sample }) => sample.distanceAlong);
      if (touching.length) keep(roadId, [Math.min(...touching), Math.max(...touching)]);
      from = to;
    }
  }
}
