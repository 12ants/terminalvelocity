/**
 * Where every train is: a pure function of the game clock and the runs of track
 * (trainNetwork.ts), as everything else that moves in this world is a function of one clock
 * (ThreeWorld.setAnimationTime). A dropped frame, a rebuild or asking twice changes nothing
 * about where a train is.
 *
 * A train passes its run's anchor (its point nearest the world origin) once a headway, at a
 * phase keyed to the way there, and moves along the run on its timeline (trainSchedule.ts):
 * straight through, or braking into each station and pulling away. A rebuild that grows or
 * trims a run at its far ends leaves the trains already in sight where they were.
 *
 * Each car stands on two bogies, each on the rail head under it: the line's base (its
 * profile where grade separation lifted or dug it, else the ground) and the track over it
 * (railHeadLift). The car's yaw and pitch come from the two.
 */
import { railHeadLift } from '@/world/rails/railGeometry';
import type { RoadStructure } from '@/world/types';
import { hashOf, runPieceAt, runPointAt, type TrainRun, type TrainRunPiece } from './trainNetwork';
import { buildTrainTimeline, type TrainTimeline } from './trainSchedule';

export interface TrainSpec {
  /** Metres a second. */
  speed: number;
  /** Seconds between two trains on one track. Short of SL's own, so that a player by a line
   * sees trains on it. */
  headway: number;
  cars: number;
  carLength: number;
  /** Between two cars. */
  gap: number;
  width: number;
  height: number;
}

/** By the kind of line. Sized like what runs on it: a pendeltåg set on the main lines, the
 * tunnelbana's sets, Saltsjöbanan's and Lidingöbanan's units, Roslagsbanan's narrow-gauge
 * sets, and the city's trams. */
const SPECS: Record<string, TrainSpec> = {
  rail: { speed: 22, headway: 240, cars: 5, carLength: 21, gap: 0.8, width: 3.3, height: 4.1 },
  subway: { speed: 18, headway: 180, cars: 6, carLength: 17, gap: 0.8, width: 2.9, height: 3.7 },
  light_rail: { speed: 14, headway: 200, cars: 2, carLength: 20, gap: 0.8, width: 2.65, height: 3.6 },
  narrow_gauge: { speed: 16, headway: 220, cars: 3, carLength: 18, gap: 0.8, width: 2.9, height: 3.7 },
  tram: { speed: 9, headway: 240, cars: 3, carLength: 10, gap: 0.3, width: 2.65, height: 3.6 },
};

export function trainSpec(kind: string): TrainSpec {
  return SPECS[kind] ?? SPECS.rail;
}

/** Front to back of a whole train. */
export function trainLength(spec: TrainSpec): number {
  return spec.cars * spec.carLength + (spec.cars - 1) * spec.gap;
}

/** Bogie pivots this far in from each end of a car, as a fraction of its length. */
const BOGIE_INSET = 0.15;

/** What a train is placed on: the track's heights, and where none of it is drawn. */
export interface TrainTrack {
  /** The line's base at a point on it (its profile, else the ground), in the world's own
   * heights: `railAlong` is how far along the way's own points. */
  baseAt(railId: string, railAlong: number, x: number, z: number): number;
  /** Nothing of the line is drawn here: inside a rail tunnel past its mouth. */
  hidden(railId: string, structure: RoadStructure | undefined, x: number, z: number): boolean;
  /** Nothing of the whole piece is: asked first, of the one or two pieces a train is on, before
   * any of its cars are placed. False while it is not known. */
  buried?(run: TrainRun, piece: TrainRunPiece): boolean;
}

export interface TrainCarPlacement {
  runId: string;
  kind: string;
  /** Which train on its run, counted from the anchor, and which car of it, the front 0. */
  train: number;
  car: number;
  /** The middle of the car at its rail heads. */
  x: number;
  y: number;
  z: number;
  /** atan2(dx, dz) of the way the car faces, and its climb, in radians. */
  yaw: number;
  pitch: number;
  /** The station its train stands at, or null while it moves. */
  atStop: string | null;
}

export interface PlaceTrainOptions {
  /** Only the cars within its radius of its point: what is drawn, past which the fog has
   * them. */
  near?: { x: number; z: number; radius: number };
  /** A run with a timeline here (trainSchedule.ts) stops at its stations; one without runs
   * straight through. */
  timelines?: ReadonlyMap<TrainRun, TrainTimeline>;
  /** Seconds a run's trains are held back by: what carries a ridden train across a rebuild
   * (trainRide.ts's carryRide). */
  shifts?: ReadonlyMap<TrainRun, number>;
}

/** trainPhase's share of a headway: a hash of an id, asked of every run in reach several
 * times a frame. */
const phaseShareOf = new WeakMap<TrainRun, number>();

/** The seconds past the clock at which a run's train 0 passes its anchor, one each headway,
 * keyed to the anchor way's id. */
export function trainPhase(run: TrainRun, spec: TrainSpec): number {
  let share = phaseShareOf.get(run);
  if (share === undefined) {
    share = (hashOf(run.anchor.railId) % 10_000) / 10_000;
    phaseShareOf.set(run, share);
  }
  return share * spec.headway;
}

/** The timeline a run's trains follow, `options` given. */
export function timelineOf(run: TrainRun, timelines?: ReadonlyMap<TrainRun, TrainTimeline>): TrainTimeline {
  return timelines?.get(run) ?? buildTrainTimeline(run, [], trainSpec(run.kind));
}

/** Seconds since train `train` of `run` passed the anchor, at clock `t`. */
export function trainSince(run: TrainRun, train: number, t: number, shift = 0): number {
  const spec = trainSpec(run.kind);
  return t - trainPhase(run, spec) - shift - train * spec.headway;
}

interface RunBounds { minX: number; maxX: number; minZ: number; maxZ: number }
const boundsOf = new WeakMap<TrainRun, RunBounds>();

/** Whether no car of a run can be near enough: a car stands between two points of its run,
 * so never outside its box. Asked before anything is placed, since most of the runs of a
 * whole snapshot are beyond the fog and were timetabled every frame to be thrown away. */
function runOutOfReach(run: TrainRun, spec: TrainSpec, near: { x: number; z: number; radius: number }): boolean {
  let bounds = boundsOf.get(run);
  if (!bounds) {
    bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (const { x, z } of run.points) {
      bounds.minX = Math.min(bounds.minX, x);
      bounds.maxX = Math.max(bounds.maxX, x);
      bounds.minZ = Math.min(bounds.minZ, z);
      bounds.maxZ = Math.max(bounds.maxZ, z);
    }
    boundsOf.set(run, bounds);
  }
  const dx = Math.max(bounds.minX - near.x, 0, near.x - bounds.maxX);
  const dz = Math.max(bounds.minZ - near.z, 0, near.z - bounds.maxZ);
  return Math.hypot(dx, dz) > near.radius + spec.carLength;
}

/** Every car on `runs` at clock `t`, in seconds. */
export function placeTrainCars(
  runs: readonly TrainRun[],
  t: number,
  track: TrainTrack,
  { near, timelines, shifts }: PlaceTrainOptions = {},
): TrainCarPlacement[] {
  const placed: TrainCarPlacement[] = [];
  for (const run of runs) {
    const spec = trainSpec(run.kind);
    if (near && runOutOfReach(run, spec, near)) continue;
    const timeline = timelineOf(run, timelines);
    const length = trainLength(spec);
    const phase = trainPhase(run, spec) + (shifts?.get(run) ?? 0);
    // Trains whose fronts are between the run's start and its end plus a train.
    const earliest = timeline.timeAt(0);
    const latest = timeline.timeAt(run.length + length);
    const first = Math.ceil((t - phase - latest) / spec.headway);
    const last = Math.floor((t - phase - earliest) / spec.headway);
    for (let train = first; train <= last; train += 1) {
      const since = t - phase - train * spec.headway;
      const front = timeline.frontAt(since);
      if (near) {
        // The same for a whole train: none of it is further from its front than it is long.
        const { x, z } = runPointAt(run, front);
        if (Math.hypot(x - near.x, z - near.z) > near.radius + length + spec.carLength) continue;
      }
      if (track.buried && trainBuried(run, front - length, front, track)) continue;
      const atStop = timeline.atStop(since)?.name ?? null;
      for (let car = 0; car < spec.cars; car += 1) {
        const carFront = front - car * (spec.carLength + spec.gap);
        const carRear = carFront - spec.carLength;
        if (carFront > run.length || carRear < 0) continue;
        const placement = placeCar(run, spec, track, carFront - spec.carLength * BOGIE_INSET, carRear + spec.carLength * BOGIE_INSET, near);
        // Field by field: spreading the placement was the largest part of placing every train,
        // several times a frame.
        if (placement) {
          const { x, y, z, yaw, pitch } = placement;
          placed.push({ runId: run.id, kind: run.kind, train, car, x, y, z, yaw, pitch, atStop });
        }
      }
    }
  }
  return placed;
}

/** Whether every piece a train from `rear` to `front` is on is buried. */
function trainBuried(run: TrainRun, rear: number, front: number, track: TrainTrack): boolean {
  for (const piece of run.pieces) {
    if (piece.start + piece.length < rear) continue;
    if (piece.start > front) break;
    if (!track.buried!(run, piece)) return false;
  }
  return true;
}

function placeCar(
  run: TrainRun,
  spec: TrainSpec,
  track: TrainTrack,
  frontAlong: number,
  rearAlong: number,
  near: { x: number; z: number; radius: number } | undefined,
): Omit<TrainCarPlacement, 'runId' | 'kind' | 'train' | 'car' | 'atStop'> | null {
  const front = runPointAt(run, frontAlong);
  const rear = runPointAt(run, rearAlong);
  const x = (front.x + rear.x) / 2;
  const z = (front.z + rear.z) / 2;
  if (near && Math.hypot(x - near.x, z - near.z) > near.radius + spec.carLength) return null;
  const frontOn = runPieceAt(run, frontAlong);
  const rearOn = runPieceAt(run, rearAlong);
  if (track.hidden(frontOn.piece.railId, frontOn.piece.structure, front.x, front.z)
    && track.hidden(rearOn.piece.railId, rearOn.piece.structure, rear.x, rear.z)) return null;
  const lift = railHeadLift(run.kind);
  const frontY = track.baseAt(frontOn.piece.railId, frontOn.railAlong, front.x, front.z) + lift;
  const rearY = track.baseAt(rearOn.piece.railId, rearOn.railAlong, rear.x, rear.z) + lift;
  const span = Math.hypot(front.x - rear.x, front.z - rear.z);
  return {
    x,
    y: (frontY + rearY) / 2,
    z,
    yaw: Math.atan2(front.x - rear.x, front.z - rear.z),
    pitch: Math.atan2(frontY - rearY, span || 1),
  };
}
