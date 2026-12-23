/**
 * Vertical curves where a road stands off the ground: its grade's bends rounded off.
 *
 * A profile is straight between its samples, and where the slope sweeps, a crossing's
 * clearance or the datum between a bridge's ends changes its grade, it does so at one
 * sample: Västerbron's north carriageway went from level to falling 8 in 100 in one
 * step. On a ribbon that is a crease across the road; in a deck sheet, which blends two
 * carriageways that crease at different points, the surface between them crumpled.
 *
 * Only off the ground: there the road is what is seen, and nothing it lies on has to
 * agree with it. On the ground the profile is the ground's, and rounding it would lift a
 * road off the surface the ground draws beside it.
 */
import type { RoadElevationSample } from './roadElevationProfile';

/** Lift over grade from which a road is rounded, metres; fully rounded LIFT_RAMP over it. */
const LIFT_FROM = 0.3;
const LIFT_RAMP = 0.7;
/** A change of grade at a sample less than this is left alone: the slope sweeps' own steps
 * over gentle ground, invisible, and each one rounded is samples for every mesh to cut. */
const BEND = 0.02;
/** Half the length of road a bend is rounded over, metres. A triangular average this wide
 * rounds a bend of 0.08 into a curve 16 m long, lowering a crest by about 0.1 m. */
export const DECK_CURVE_REACH = 8;
const REACH = DECK_CURVE_REACH;
/** Spacing of the samples added round a bend to carry its curve, metres. */
const CURVE_STEP = 2;
/** The most a crest is lowered, metres: a deck over a crossing was lifted to clear it, and
 * this is well inside the clearance's margin over the tallest vehicle. */
const MAX_LOWER = 0.15;
/** The most a dip in a dug road is raised, metres: the headroom in it, by the same measure. */
const MAX_RAISE = 0.15;
/** Step the average is taken at, metres. */
const AVERAGE_STEP = 0.5;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function heightAlong(samples: readonly RoadElevationSample[], distance: number): number {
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

/** Where along `samples` its grade bends by more than BEND off the ground: what
 * roundDeckBends rounds, and nothing to do without one. */
export function deckBends(samples: readonly RoadElevationSample[], baseElevation: number): number[] {
  const count = samples.length;
  const bends: number[] = [];
  if (count < 3) return bends;
  const liftOf = (sample: RoadElevationSample) => sample.height - (sample.grade ?? baseElevation);
  for (let index = 1; index < count - 1; index += 1) {
    const sample = samples[index];
    if (liftOf(sample) <= LIFT_FROM) continue;
    const before = samples[index - 1];
    const after = samples[index + 1];
    const inRun = sample.distanceAlong - before.distanceAlong;
    const outRun = after.distanceAlong - sample.distanceAlong;
    if (!(inRun > 1e-6) || !(outRun > 1e-6)) continue;
    const bend = (after.height - sample.height) / outRun - (sample.height - before.height) / inRun;
    if (Math.abs(bend) > BEND) bends.push(sample.distanceAlong);
  }
  return bends;
}

/**
 * `samples` with each bend of the grade where the road stands off the ground rounded into
 * a curve, samples added along it to carry it. The ends stay where they are, at the
 * height they meet the next road at, and so does each point along it at a distance in
 * `pinned`: where another way meets it. Never under the road's grade, and never more than
 * MAX_LOWER under where it stood; never lowered at all inside a stretch in `kept`, where
 * it was lifted to clear a way under it and every centimetre of that is headroom. The
 * same samples, untouched, where there is nothing to round.
 */
export function roundDeckBends(
  samples: RoadElevationSample[],
  baseElevation: number,
  pinned: readonly number[] = [],
  kept: readonly { from: number; to: number }[] = [],
): RoadElevationSample[] {
  return roundAt(samples, baseElevation, deckBends(samples, baseElevation), pinned, kept);
}

/**
 * `samples` with the one bend at `joint` rounded the same way: where two ways carry on into
 * each other, each was rounded with its own end held, which leaves the bend between them.
 * In a cutting as well as off the ground, but not beside a stretch in `kept` there: its
 * floor is the headroom under what crosses it, and raised only up to that stretch the dig
 * would drop into it more steeply than it was let.
 */
export function roundJoint(
  samples: RoadElevationSample[],
  baseElevation: number,
  joint: number,
  pinned: readonly number[] = [],
  kept: readonly { from: number; to: number }[] = [],
): RoadElevationSample[] {
  const at = samples.find((sample) => sample.distanceAlong >= joint - 1e-6);
  if (at && at.height < (at.grade ?? baseElevation)
    && kept.some((range) => range.from <= joint + REACH && range.to >= joint - REACH)) return samples;
  return roundAt(samples, baseElevation, [joint], pinned, kept);
}

function roundAt(
  samples: RoadElevationSample[],
  baseElevation: number,
  at: readonly number[],
  pinned: readonly number[],
  kept: readonly { from: number; to: number }[],
): RoadElevationSample[] {
  const count = samples.length;
  // One at a junction stays as it is: nothing either side of it can move far enough to
  // round it.
  const bends = at.filter((bend) => !pinned.some((pin) => Math.abs(pin - bend) < CURVE_STEP));
  if (bends.length === 0) return samples;
  const liftOf = (sample: RoadElevationSample) => sample.height - (sample.grade ?? baseElevation);

  const length = samples[count - 1].distanceAlong - samples[0].distanceAlong;
  const start = samples[0].distanceAlong;
  // The samples to carry the curves: the profile's own, and more round each bend.
  const wanted: number[] = [];
  for (const bend of bends) {
    for (let step = -REACH; step <= REACH; step += CURVE_STEP) {
      const distance = bend + step;
      if (distance > start && distance < start + length) wanted.push(distance);
    }
  }
  wanted.sort((a, b) => a - b);
  const dense: RoadElevationSample[] = [];
  let next = 0;
  const near = (distance: number) => {
    const last = dense[dense.length - 1];
    return !!last && Math.abs(last.distanceAlong - distance) < CURVE_STEP / 4;
  };
  for (let index = 0; index < count; index += 1) {
    const sample = samples[index];
    while (next < wanted.length && wanted[next] < sample.distanceAlong) {
      const distance = wanted[next];
      next += 1;
      if (near(distance) || sample.distanceAlong - distance < CURVE_STEP / 4) continue;
      const before = samples[index - 1];
      const t = (distance - before.distanceAlong) / (sample.distanceAlong - before.distanceAlong);
      dense.push({
        distanceAlong: distance,
        point: { x: lerp(before.point.x, sample.point.x, t), z: lerp(before.point.z, sample.point.z, t) },
        height: lerp(before.height, sample.height, t),
        ...(before.grade !== undefined || sample.grade !== undefined
          ? { grade: lerp(before.grade ?? baseElevation, sample.grade ?? baseElevation, t) }
          : {}),
        ...(before.tilt !== undefined || sample.tilt !== undefined ? { tilt: lerp(before.tilt ?? 0, sample.tilt ?? 0, t) } : {}),
      });
    }
    dense.push({ ...sample });
  }

  // A triangular average over the profile as it stood: exact on a straight grade, so only
  // what lies within REACH of a bend moves, and that is all that is visited.
  let bend = 0;
  for (const sample of dense) {
    const distance = sample.distanceAlong;
    while (bend < bends.length - 1 && bends[bend + 1] <= distance) bend += 1;
    const nearest = Math.min(
      Math.abs(bends[bend] - distance),
      bend + 1 < bends.length ? Math.abs(bends[bend + 1] - distance) : Infinity,
    );
    if (nearest >= REACH) continue;
    const lift = liftOf(sample);
    const weight = Math.min(1, Math.max(0, (Math.abs(lift) - LIFT_FROM) / LIFT_RAMP));
    if (weight <= 0) continue;
    // Narrowed towards an end or a junction along it, which stay put.
    let reach = Math.min(REACH, distance - start, start + length - distance);
    for (const pin of pinned) reach = Math.min(reach, Math.abs(pin - distance));
    if (reach < AVERAGE_STEP) continue;
    let total = 0;
    let weights = 0;
    for (let offset = -reach; offset <= reach + 1e-9; offset += AVERAGE_STEP) {
      const w = 1 - Math.abs(offset) / (reach + AVERAGE_STEP);
      total += w * heightAlong(samples, distance + offset);
      weights += w;
    }
    const rounded = lerp(sample.height, total / weights, weight);
    if (lift < 0) {
      sample.height = Math.min(Math.max(rounded, sample.height - MAX_LOWER), sample.height + MAX_RAISE, sample.grade ?? baseElevation);
      continue;
    }
    const keep = kept.some((range) => distance >= range.from - 1e-6 && distance <= range.to + 1e-6);
    sample.height = keep ? Math.max(rounded, sample.height) : Math.max(rounded, sample.height - MAX_LOWER, sample.grade ?? baseElevation);
  }
  return dense;
}
