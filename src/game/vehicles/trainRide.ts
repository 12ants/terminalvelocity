/**
 * Riding a train: which car can be boarded, where a rider steps off, and how the ridden train
 * is carried across a rebuild of the runs.
 *
 * A train is boarded and left only while it stands at a station. The rider is carried with
 * it, and the camera follows it (terminalVelocityRuntime's 'train' mode).
 *
 * The world rebuilds round a moving player, and the runs are joined again from the new
 * rails, each keyed to the way nearest the world origin. Ridden away from there, a run's
 * anchor can change, and every train on it would be timetabled afresh, the ridden one with
 * the rest. So the ridden train is found on the new runs where it was, and that run's
 * trains are held back by however many seconds it takes for one of them to be it, in the
 * same state: moving at the same point of its timeline, or the same seconds into its wait.
 *
 * Pure: no THREE, no world state.
 */
import type { LocalPoint } from '@/world/types';
import { pointAt, type TrainRun } from './trainNetwork';
import type { TrainTimeline } from './trainSchedule';
import { timelineOf, trainPhase, trainSince, trainSpec, type TrainCarPlacement } from './trainTimetable';

/** How far from a car's side a walker can board it: a couple of strides out, not only
 * with a shoulder against the car. */
export const BOARD_REACH = 4;
/** How far from a car's side a rider steps off. */
const ALIGHT_CLEARANCE = 1.2;
/** The ridden train is looked for this close to where it was, on a run of its kind going
 * its way. */
const CARRY_REACH = 2;

export interface TrainRideId {
  runId: string;
  train: number;
}

/** The car a walker at (x, z) can board: the nearest of a train standing at a station, within
 * BOARD_REACH of its side. */
export function findBoardableCar(cars: readonly TrainCarPlacement[], x: number, z: number): TrainCarPlacement | null {
  let best: TrainCarPlacement | null = null;
  let bestDistance = Infinity;
  for (const car of cars) {
    if (!car.atStop) continue;
    const spec = trainSpec(car.kind);
    // In the car's own frame: along its length, and across it.
    const dx = x - car.x;
    const dz = z - car.z;
    const along = dx * Math.sin(car.yaw) + dz * Math.cos(car.yaw);
    const across = Math.abs(dx * Math.cos(car.yaw) - dz * Math.sin(car.yaw));
    if (Math.abs(along) > spec.carLength / 2 || across > spec.width / 2 + BOARD_REACH) continue;
    const distance = Math.hypot(along, across);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = car;
    }
  }
  return best;
}

/** Where a rider steps off `car`: beside it, on the side of `toward` (the station) if given,
 * facing away from the train. */
export function alightSpot(car: TrainCarPlacement, toward: LocalPoint | null): { x: number; z: number; heading: number } {
  const spec = trainSpec(car.kind);
  // Facing along the car, its left: the runtime's forward is (sin h, cos h), its right
  // (-cos h, sin h).
  const left = { x: Math.cos(car.yaw), z: -Math.sin(car.yaw) };
  const side = toward && (toward.x - car.x) * left.x + (toward.z - car.z) * left.z < 0 ? -1 : 1;
  const out = spec.width / 2 + ALIGHT_CLEARANCE;
  return {
    x: car.x + left.x * side * out,
    z: car.z + left.z * side * out,
    heading: Math.atan2(left.x * side, left.z * side),
  };
}

interface Timetabled {
  runs: readonly TrainRun[];
  timelines: ReadonlyMap<TrainRun, TrainTimeline>;
  shifts: ReadonlyMap<TrainRun, number>;
}

/**
 * The ridden train on `next`'s runs: which run it is now on, the shift that run's trains need
 * for its train 0 to be the ridden one at clock `t`, and the ride's new id. Null when no run
 * of its kind goes its way where it is: it has left the built track.
 */
export function carryRide(
  ride: TrainRideId,
  previous: Timetabled,
  next: Omit<Timetabled, 'shifts'>,
  t: number,
): { run: TrainRun; shift: number; ride: TrainRideId } | null {
  const oldRun = previous.runs.find((run) => run.id === ride.runId);
  if (!oldRun) return null;
  const oldTimeline = timelineOf(oldRun, previous.timelines);
  const since = trainSince(oldRun, ride.train, t, previous.shifts.get(oldRun) ?? 0);
  const front = oldTimeline.frontAt(since);
  const { point, direction } = pointAt(oldRun, front);

  let found: { run: TrainRun; along: number; distance: number } | null = null;
  for (const run of next.runs) {
    if (run.kind !== oldRun.kind) continue;
    const near = nearestAlong(run, point);
    if (near.distance > CARRY_REACH || (found && near.distance >= found.distance)) continue;
    const there = pointAt(run, near.along).direction;
    if (there.x * direction.x + there.z * direction.z < 0.9) continue;
    found = { run, along: near.along, distance: near.distance };
  }
  if (!found) return null;

  const timeline = timelineOf(found.run, next.timelines);
  const sinceNow = carriedSince(since, oldTimeline, timeline, found.along);
  // Train 0 of the run: t - phase - shift = sinceNow.
  const shift = t - trainPhase(found.run, trainSpec(found.run.kind)) - sinceNow;
  return { run: found.run, shift, ride: { runId: found.run.id, train: 0 } };
}

/**
 * Where on the new timeline a train is that was `since` seconds along the old one: as long
 * since it arrived at the last station it passed, else as long before it reaches the next,
 * else where it is. Read by where it is, a train just pulled out of a station was a few
 * centimetres short of where the new run puts that station, braked back into it and waited
 * there again.
 */
function carriedSince(since: number, before: TrainTimeline, after: TrainTimeline, along: number): number {
  const arrivals = before.stops.map((stop) => ({ stop, at: before.timeAt(stop.front) }));
  const matching = (name: string) => after.stops
    .filter((candidate) => candidate.name === name)
    .reduce<TrainTimeline['stops'][number] | null>((best, candidate) => (
      !best || Math.abs(candidate.front - along) < Math.abs(best.front - along) ? candidate : best), null);
  const last = [...arrivals].reverse().find((arrival) => arrival.at <= since);
  const lastThere = last && matching(last.stop.name);
  if (last && lastThere) return after.timeAt(lastThere.front) + (since - last.at);
  const next = arrivals.find((arrival) => arrival.at > since);
  const nextThere = next && matching(next.stop.name);
  if (next && nextThere) return after.timeAt(nextThere.front) - (next.at - since);
  return after.timeAt(along);
}

function nearestAlong(run: TrainRun, point: LocalPoint): { along: number; distance: number } {
  let distance = Infinity;
  let along = 0;
  for (let index = 1; index < run.points.length; index += 1) {
    const a = run.points[index - 1];
    const b = run.points[index];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq > 1e-12 ? Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq)) : 0;
    const gap = Math.hypot(a.x + dx * t - point.x, a.z + dz * t - point.z);
    if (gap < distance) {
      distance = gap;
      along = run.distances[index - 1] + t * Math.sqrt(lengthSq);
    }
  }
  return { along, distance };
}
