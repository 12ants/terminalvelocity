/**
 * Bridge decks faired: one smooth line from abutment to abutment, and the paths that run
 * along a deck's carriageway lying level with it.
 *
 * A deck's profile is solved sample by sample (its datum between its ends, each crossing's
 * clearance, the slope sweeps), then rounded only where its grade bends sharply and never
 * by more than deckCurves.ts' MAX_LOWER. What survives that is a deck that rises and dips
 * by tens of centimetres along its length: Västerbron's carriageway stood 0.44 m off its
 * own 40 m running mean at its north end. And each way across a deck is solved alone, so
 * the sidewalk and cycleway beside a carriageway came out at their own heights, and the
 * deck sheet (bridgeDecks.ts), which blends the ways beside each other, twisted between
 * them by as much as one in three.
 *
 * Only on bridges: on the ground the profile is the ground's, and fairing it would lift a
 * road off the surface the ground draws beside it.
 */
import type { RoadElevationProfile, RoadElevationSample } from './roadElevationProfile';
import { hypot2 } from '@/world/hypot';

/** Half the length of deck a sample is averaged over, metres: long enough that a hump
 * between two piers is read as a hump rather than as the deck's shape, short enough that a
 * real arch (Västerbron's is about 200 m between its springings) keeps its crest. */
const FAIR_REACH = 30;
/** The most a sample is lowered, metres. Raising is free (a dip filled in costs nothing);
 * lowering is held to this, and to nothing at all inside a span lifted to clear a way under
 * it, where every centimetre is headroom. */
const FAIR_MAX_LOWER = 0.6;
/** A faired deck may be as steep as this even where it was gentler: the profile builder's
 * own limit for a road's ramps (ROAD_ELEVATION_MAX_SLOPE), which no one reads as steep. */
const FAIR_GRADE_ALLOWED = 0.06;
/** How far either side a crossing's clearance carries the deck over it, metres: a deck that
 * clears a run of ways under it arcs over the run, rather than humping over each. */
const CLEARANCE_REACH = 80;
/** The most the line over the clearances lifts a sample over the deck's own faired line,
 * metres: a clearance three metres over the deck either side of it lifted the whole span,
 * and its ends climbed to it at up to 42 in 100. Every clearance still holds where it is
 * (fairDeck's floor). */
const CLEARANCE_MAX_RAISE = 1;
/** A path follows the carriageways beside it only if it is typically (its median sample)
 * within this of their height, metres: further, and they are a deck above or below it,
 * not the one it is on. */
const FOLLOW_MAX_GAP = 1.5;
/** Unless it runs beside one for this share of its lifted samples and is within
 * FOLLOW_END_GAP of it at both ends of that: then the two are one deck, and the path has
 * only sagged between its ends for want of what lifts the carriageway. Västerbron's
 * footways met the street at both abutments and lay up to 7 m under it between, and the
 * deck sheet, which joins them, was a bank sloping up from each parapet. */
const FOLLOW_WHOLE_SHARE = 0.8;
/** How far from it such a path may be at each end, metres. More than FOLLOW_MAX_GAP: the
 * ends come down to paths of their own, off the carriageway's landing by a ramp's worth, and
 * 1.6 m at one of them left Gullmarsplan's footway up to 9.7 m under its bridge. */
const FOLLOW_END_GAP = 3;
/** Half the length of path a follow is faded in and out over, metres. */
const FOLLOW_EASE = 10;
/** Spacing of the samples a faired deck carries, metres: the ribbon, the sheet and physics
 * are all straight between samples, so a curve needs them this close to read as one. */
const FAIR_STEP = 4;
/** Step the average is taken at, metres. */
const AVERAGE_STEP = 1;
/** Lift over grade from which a deck is faired, and fully faired LIFT_RAMP over it, as
 * deckCurves.ts: the abutments, at grade, stay where they meet the ground. */
const LIFT_FROM = 0.3;
const LIFT_RAMP = 0.7;
/** How far beside a carriageway's centreline a path still lies on its deck, past half the
 * carriageway's width, metres: a sidewalk, a verge and a cycleway. */
const BESIDE_REACH = 9;
/** Within this angle of the carriageway, a path runs along it rather than across it. */
const ALONG = Math.cos((30 * Math.PI) / 180);
/** Over this length from where it meets a faired deck, a way's end is eased onto the new
 * height, metres. */
const REATTACH_BLEND = 15;
/** The steepest an end is eased at, as a grade. */
const REATTACH_GRADE = 0.06;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Height along `samples` at `distance`, straight between them and held past the ends. */
export function heightAlongSamples(samples: readonly RoadElevationSample[], distance: number): number {
  let low = 0;
  let high = samples.length - 1;
  if (distance <= samples[0].distanceAlong) return samples[0].height;
  if (distance >= samples[high].distanceAlong) return samples[high].height;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (samples[mid].distanceAlong <= distance) low = mid;
    else high = mid;
  }
  const a = samples[low];
  const b = samples[high];
  const span = b.distanceAlong - a.distanceAlong;
  return span > 1e-9 ? lerp(a.height, b.height, (distance - a.distanceAlong) / span) : a.height;
}

function liftWeight(sample: RoadElevationSample, base: number): number {
  const lift = sample.height - (sample.grade ?? base);
  return Math.min(1, Math.max(0, (lift - LIFT_FROM) / LIFT_RAMP));
}

/** `samples` with one added wherever two are more than FAIR_STEP apart, interpolated. */
function densify(samples: readonly RoadElevationSample[], base: number): RoadElevationSample[] {
  const dense: RoadElevationSample[] = [];
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index];
    if (index > 0) {
      const before = samples[index - 1];
      const span = sample.distanceAlong - before.distanceAlong;
      const pieces = Math.floor(span / FAIR_STEP);
      for (let piece = 1; piece <= pieces; piece += 1) {
        const t = (piece * FAIR_STEP) / span;
        if (span - piece * FAIR_STEP < FAIR_STEP / 4) break;
        dense.push({
          distanceAlong: before.distanceAlong + piece * FAIR_STEP,
          point: { x: lerp(before.point.x, sample.point.x, t), z: lerp(before.point.z, sample.point.z, t) },
          height: lerp(before.height, sample.height, t),
          ...(before.grade !== undefined || sample.grade !== undefined
            ? { grade: lerp(before.grade ?? base, sample.grade ?? base, t) }
            : {}),
          ...(before.tilt !== undefined || sample.tilt !== undefined ? { tilt: lerp(before.tilt ?? 0, sample.tilt ?? 0, t) } : {}),
        });
      }
    }
    dense.push({ ...sample });
  }
  return dense;
}

/**
 * A bridge deck's `samples` faired: each lifted sample moved to a triangular average of
 * the deck within FAIR_REACH, which leaves a straight grade or a long arc where it is and
 * flattens what stands off them. The ends stay at the height they meet the next road at,
 * and so does each point at a distance in `pinned` (where a carriageway meets the deck);
 * the average narrows toward them. Never under the grade, never more than FAIR_MAX_LOWER
 * under where it stood, and never lowered inside a stretch in `kept` (a crossing's
 * clearance). Returns `samples` itself when there is nothing lifted to fair.
 */
export function fairDeck(
  samples: RoadElevationSample[],
  base: number,
  pinned: readonly number[] = [],
  kept: readonly { from: number; to: number }[] = [],
): RoadElevationSample[] {
  if (samples.length < 3 || !samples.some((sample) => liftWeight(sample, base) > 0)) return samples;
  // Never steeper than it was: a ramp is already as steep as the profile's grade limit or
  // its ends allow, and a line laid over it can only move its steepest stretch or sharpen it.
  // Then without the line over the clearances, and then as it was.
  const limit = Math.max(steepest(samples), FAIR_GRADE_ALLOWED) + 0.002;
  const over = fairDeckPass(samples, base, pinned, kept, true);
  if (steepest(over) <= limit) return over;
  const plain = fairDeckPass(samples, base, pinned, kept, false);
  return steepest(plain) <= limit ? plain : samples;
}

/** The steepest grade between two samples a metre or more apart, as a fraction. */
function steepest(samples: readonly RoadElevationSample[]): number {
  let worst = 0;
  let anchor = samples[0];
  for (let index = 1; index < samples.length; index += 1) {
    const sample = samples[index];
    const run = sample.distanceAlong - anchor.distanceAlong;
    if (run < 1) continue;
    worst = Math.max(worst, Math.abs(sample.height - anchor.height) / run);
    anchor = sample;
  }
  return worst;
}

/** Max of `values` over each window [index - behind, index + ahead], by a monotone deque:
 * linear in the length, which a scan per sample over a deck of a dozen crossings was not. */
function windowMax(values: Float64Array, behind: number, ahead: number): Float64Array {
  const out = new Float64Array(values.length);
  const queue = new Int32Array(values.length);
  let head = 0;
  let tail = 0;
  let next = 0;
  for (let index = 0; index < values.length; index += 1) {
    const last = Math.min(values.length - 1, index + ahead);
    while (next <= last) {
      while (tail > head && values[queue[tail - 1]] <= values[next]) tail -= 1;
      queue[tail++] = next;
      next += 1;
    }
    while (queue[head] < index - behind) head += 1;
    out[index] = values[queue[head]];
  }
  return out;
}

/**
 * Triangular averages of `values` on a unit grid, any reach, in constant time each: the
 * weight at offset o is 1 - |o| / (reach + 1), which sums from prefix sums of the values
 * and of the values times their index.
 */
function triangularAverager(values: Float64Array): (index: number, reach: number) => number {
  const count = values.length;
  const sum = new Float64Array(count + 1);
  const moment = new Float64Array(count + 1);
  for (let index = 0; index < count; index += 1) {
    sum[index + 1] = sum[index] + values[index];
    moment[index + 1] = moment[index] + values[index] * index;
  }
  return (index, reach) => {
    const r = Math.floor(reach);
    if (r <= 0) return values[index];
    const from = index - r;
    const to = index + r;
    const total = sum[to + 1] - sum[from];
    // Sum of |j - index| * v_j: ahead (j > index) and behind (j < index).
    const aheadSum = sum[to + 1] - sum[index + 1];
    const aheadMoment = moment[to + 1] - moment[index + 1];
    const behindSum = sum[index] - sum[from];
    const behindMoment = moment[index] - moment[from];
    const distanceWeighted = (aheadMoment - index * aheadSum) + (index * behindSum - behindMoment);
    const weighted = total - distanceWeighted / (r + 1);
    // Sum of the weights: (2r + 1) - r(r + 1) / (r + 1) = r + 1.
    return weighted / (r + 1);
  };
}

function fairDeckPass(
  samples: RoadElevationSample[],
  base: number,
  pinned: readonly number[],
  kept: readonly { from: number; to: number }[],
  overClearances: boolean,
): RoadElevationSample[] {
  const start = samples[0].distanceAlong;
  const end = samples[samples.length - 1].distanceAlong;
  const dense = densify(samples, base);
  // The deck on a metre grid, which the averages and the line over the clearances are
  // taken on: per sample over the profile they cost a deck of a dozen crossings tens of
  // milliseconds.
  const cells = Math.max(1, Math.floor(end - start));
  const step = (end - start) / cells;
  const cellOf = (distance: number) => Math.min(cells, Math.max(0, Math.round((distance - start) / step)));
  // Which cells lie in a crossing's clearance, painted once: tested range by range per
  // cell, a deck over 700 ways cost seconds.
  const inKept = new Uint8Array(cells + 1);
  for (const range of kept) {
    for (let cell = cellOf(range.from); cell <= cellOf(range.to); cell += 1) inKept[cell] = 1;
  }
  const plain = new Float64Array(cells + 1);
  const need = new Float64Array(cells + 1).fill(-Infinity);
  let clearances = 0;
  for (let index = 0; index <= cells; index += 1) {
    plain[index] = heightAlongSamples(samples, start + index * step);
    if (inKept[index]) { need[index] = plain[index]; clearances += 1; }
  }
  const averagePlain = triangularAverager(plain);
  const reachCells = Math.max(1, Math.round(CLEARANCE_REACH / step));
  // The line over the crossings' clearances: each clearance spread over CLEARANCE_REACH
  // either side (the highest within reach), then averaged over no more than that, which is
  // never under any clearance it covers, since every point averaged is within reach of it.
  // Averaged alone, each clearance a way under the deck had lifted stayed a hump it could
  // not lower, with a notch dug beside it; Västerbron crosses a dozen ways.
  const spread = clearances ? windowMax(need, reachCells, reachCells) : null;
  const lineSource = spread ? plain.map((height, index) => Math.max(height, spread[index])) : null;
  const averageLine = lineSource ? triangularAverager(lineSource) : null;
  // Between two clearances within CLEARANCE_REACH either side, never under the lower of them: a deck
  // that clears two ways carries across between them rather than sagging back down.
  const behind = clearances ? windowMax(need, reachCells, 0) : null;
  const ahead = clearances ? windowMax(need, 0, reachCells) : null;

  for (const sample of dense) {
    const weight = liftWeight(sample, base);
    if (weight <= 0) continue;
    const distance = sample.distanceAlong;
    let reach = Math.min(FAIR_REACH, distance - start, end - distance);
    for (const pin of pinned) reach = Math.min(reach, Math.abs(pin - distance));
    if (reach < AVERAGE_STEP) continue;
    const cell = cellOf(distance);
    const original = sample.height;
    let height = lerp(original, averagePlain(cell, reach / step), weight);
    if (overClearances && averageLine) {
      let lineReach = Math.min(CLEARANCE_REACH, distance - start, end - distance);
      for (const pin of pinned) lineReach = Math.min(lineReach, Math.abs(pin - distance));
      if (lineReach >= AVERAGE_STEP) {
        const line = averageLine(cell, lineReach / step);
        // Eased out toward an end or a pin, which hold where they are.
        const raised = lerp(height, line, weight * Math.min(1, lineReach / CLEARANCE_REACH));
        height = Math.max(height, Math.min(raised, height + CLEARANCE_MAX_RAISE));
      }
    }
    // The floor: where it stood inside a crossing's clearance, FAIR_MAX_LOWER under it
    // elsewhere, and never under the grade.
    let floor = inKept[cell] ? original : Math.max(original - FAIR_MAX_LOWER, sample.grade ?? base);
    if (behind && ahead) floor = Math.max(floor, Math.min(original, behind[cell], ahead[cell]));
    sample.height = Math.max(height, floor);
  }
  return dense;
}

/** The height of `deck` at the point on it nearest `x, z`, if that point is within
 * `reach` and `deck` runs within ALONG of the unit direction `dirX, dirZ` there. */
function besideHeight(
  deck: RoadElevationProfile,
  x: number,
  z: number,
  dirX: number,
  dirZ: number,
  reach: number,
): number | null {
  let best = reach;
  let height: number | null = null;
  const samples = deck.samples;
  for (let index = 1; index < samples.length; index += 1) {
    const a = samples[index - 1];
    const b = samples[index];
    const dx = b.point.x - a.point.x;
    const dz = b.point.z - a.point.z;
    const length = hypot2(dx, dz);
    if (length < 1e-6) continue;
    const t = Math.min(1, Math.max(0, ((x - a.point.x) * dx + (z - a.point.z) * dz) / (length * length)));
    const apart = hypot2(x - (a.point.x + dx * t), z - (a.point.z + dz * t));
    if (apart >= best) continue;
    if (Math.abs((dx * dirX + dz * dirZ) / length) < ALONG) continue;
    best = apart;
    height = lerp(a.height, b.height, t);
  }
  return height;
}

/**
 * A path on a bridge laid level with the carriageway it runs beside: each lifted sample
 * taken to the height of the nearest faired carriageway running along it within half its
 * width and BESIDE_REACH, by the sample's own lift weight, so the ends where the path
 * comes down to the ground stay its own. True if anything moved.
 */
export function followCarriageway(
  path: RoadElevationProfile,
  base: number,
  decks: readonly RoadElevationProfile[],
): boolean {
  const samples = path.samples;
  if (samples.length < 2 || decks.length === 0) return false;
  // Where each sample would go, then whether to go at all, decided for the path as a
  // whole: decided sample by sample, a path some way under its carriageway followed it
  // in places and not in others, and stood in steps along the deck.
  const targets: Array<number | null> = samples.map((sample, index) => {
    if (liftWeight(sample, base) <= 0) return null;
    const from = samples[Math.max(0, index - 1)].point;
    const to = samples[Math.min(samples.length - 1, index + 1)].point;
    const length = hypot2(to.x - from.x, to.z - from.z);
    if (length < 1e-6) return null;
    const dirX = (to.x - from.x) / length;
    const dirZ = (to.z - from.z) / length;
    let target: number | null = null;
    let nearest = Infinity;
    for (const deck of decks) {
      if (deck.layer !== path.layer) continue;
      const height = besideHeight(deck, sample.point.x, sample.point.z, dirX, dirZ, deck.width / 2 + BESIDE_REACH);
      if (height === null) continue;
      // The nearest carriageway's, where two run beside one path: the one it is a sidewalk of.
      const gap = Math.abs(height - sample.height);
      if (gap < nearest) { nearest = gap; target = height; }
    }
    return target;
  });
  const gaps = samples.flatMap((sample, index) => {
    const target = targets[index];
    return target === null ? [] : [Math.abs(target - sample.height)];
  }).sort((a, b) => a - b);
  if (!gaps.length) return false;
  const beside = targets.flatMap((target, index) => (target === null ? [] : [index]));
  const lifted = samples.reduce((count, sample) => count + (liftWeight(sample, base) > 0 ? 1 : 0), 0);
  const meets = (index: number) => {
    const target = targets[index];
    return target !== null && Math.abs(target - samples[index].height) <= FOLLOW_END_GAP;
  };
  const sagged = beside.length >= lifted * FOLLOW_WHOLE_SHARE && meets(beside[0]) && meets(beside[beside.length - 1]);
  if (!sagged && gaps[gaps.length >> 1] > FOLLOW_MAX_GAP) return false;
  // How far each sample would move, faded in and out along the path over FOLLOW_EASE: moved
  // sample by sample, a path that ran beside a carriageway for part of its length stood
  // 2 m off itself where it left it (Gullmarsplan).
  const shift = samples.map((sample, index) => {
    const target = targets[index];
    if (target === null) return 0;
    // A sag is only ever lifted out of: a path that far over its carriageway clears something.
    if (Math.abs(target - sample.height) > FOLLOW_MAX_GAP && !(sagged && target > sample.height)) return 0;
    return (target - sample.height) * liftWeight(sample, base);
  });
  let moved = false;
  const eased = samples.map((sample) => {
    let total = 0;
    let weights = 0;
    for (let other = 0; other < samples.length; other += 1) {
      const apart = Math.abs(samples[other].distanceAlong - sample.distanceAlong);
      if (apart >= FOLLOW_EASE) continue;
      const w = 1 - apart / FOLLOW_EASE;
      total += w * shift[other];
      weights += w;
    }
    return weights > 0 ? total / weights : 0;
  });
  for (let index = 0; index < samples.length; index += 1) {
    if (Math.abs(eased[index]) < 1e-6) continue;
    samples[index].height += eased[index] * liftWeight(samples[index], base);
    moved = true;
  }
  return moved;
}

/**
 * `profile`'s end eased onto `height`, over REATTACH_BLEND: where it meets a deck that was
 * faired under it, so the join is still level.
 */
export function reattachEnd(profile: RoadElevationProfile, atStart: boolean, height: number): void {
  const samples = profile.samples;
  const last = samples.length - 1;
  if (last < 0) return;
  const endSample = samples[atStart ? 0 : last];
  const delta = height - endSample.height;
  if (Math.abs(delta) < 1e-4) return;
  const endDistance = endSample.distanceAlong;
  // Long enough that the ease is no steeper than REATTACH_GRADE.
  // But never past the way's other end, which meets something of its own.
  const length = Math.abs(samples[last].distanceAlong - samples[0].distanceAlong);
  const blend = Math.min(Math.max(REATTACH_BLEND, Math.abs(delta) / REATTACH_GRADE), length);
  if (blend < 1e-6) return;
  for (const sample of samples) {
    const fromEnd = Math.abs(sample.distanceAlong - endDistance);
    if (fromEnd >= blend) continue;
    sample.height += delta * (1 - fromEnd / blend);
  }
}

/** One way of a deck that continues end to end into others (a way the map cut at a tile
 * edge, or split where its tags change): its samples, whether they run against the chain,
 * and what fairDeck holds and keeps along it, in its own distances. */
export interface DeckChainPart {
  samples: RoadElevationSample[];
  reversed: boolean;
  pinned: readonly number[];
  kept: readonly { from: number; to: number }[];
}

/**
 * The ways of one deck faired as the one line they are: each way faired alone holds its
 * ends, so where the map cut the deck in two the crest of one half met the other at a
 * kink (Västerbron's carriageway, cut at a tile edge, stood 0.44 m off its line there and
 * fell 13 in 100 out of the cut). Returns each part's samples, in its own direction and
 * distances; the joints between parts are faired through, and only the chain's two ends
 * and each part's pins are held.
 */
export function fairDeckChain(parts: readonly DeckChainPart[], base: number): RoadElevationSample[][] {
  // A part's pins are only where a carriageway on the ground meets it, so a pin at a joint
  // is a junction with the ground there, and holds.
  return reshapeAsOne(parts, (samples, pinned, kept) => fairDeck(samples, base, pinned, kept));
}

/**
 * `parts`, laid end to end, given to `reshape` as the one road they are and cut apart again
 * where they were: each keeps its own direction and distances. `reshape` is also told where
 * along the whole each joint is.
 */
export function reshapeAsOne(
  parts: readonly DeckChainPart[],
  reshape: (
    samples: RoadElevationSample[],
    pinned: number[],
    kept: { from: number; to: number }[],
    joints: number[],
  ) => RoadElevationSample[],
): RoadElevationSample[][] {
  const combined: RoadElevationSample[] = [];
  const pinned: number[] = [];
  const kept: { from: number; to: number }[] = [];
  const ranges: Array<{ from: number; to: number; length: number; reversed: boolean }> = [];
  let offset = 0;
  for (const part of parts) {
    const samples = part.samples;
    const first = samples[0].distanceAlong;
    const length = samples[samples.length - 1].distanceAlong - first;
    const along = (distance: number) => offset + (part.reversed ? length - (distance - first) : distance - first);
    const ordered = part.reversed ? [...samples].reverse() : samples;
    for (const sample of ordered) {
      const distance = along(sample.distanceAlong);
      const last = combined[combined.length - 1];
      // The joint is one point of both parts: kept once.
      if (last && Math.abs(last.distanceAlong - distance) < 1e-6) continue;
      combined.push({ ...sample, distanceAlong: distance });
    }
    for (const pin of part.pinned) pinned.push(along(pin));
    for (const range of part.kept) {
      const a = along(range.from);
      const b = along(range.to);
      kept.push({ from: Math.min(a, b), to: Math.max(a, b) });
    }
    ranges.push({ from: offset, to: offset + length, length, reversed: part.reversed });
    offset += length;
  }
  const faired = reshape(combined, pinned, kept, ranges.slice(1).map((range) => range.from));
  return ranges.map((range, index) => {
    const own = faired.filter((sample) => sample.distanceAlong >= range.from - 1e-6 && sample.distanceAlong <= range.to + 1e-6);
    const first = parts[index].samples[0].distanceAlong;
    const local = own.map((sample) => ({
      ...sample,
      distanceAlong: first + (range.reversed ? range.to - sample.distanceAlong : sample.distanceAlong - range.from),
    }));
    return range.reversed ? local.reverse() : local;
  });
}
