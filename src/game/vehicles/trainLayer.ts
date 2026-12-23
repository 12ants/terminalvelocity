/**
 * The trains in the scene: the runs built from the world's rails (trainNetwork.ts), placed
 * from the clock each frame (trainTimetable.ts) and drawn (trainModel.ts). The runtime calls
 * `update` once a frame with the same clock it hands the world (setAnimationTime).
 */
import type * as THREE from 'three';
import { sampleRoadElevation, type RoadElevationProfile } from '@/world/roads/roadElevationProfile';
import type { TunnelFootprints } from '@/world/roads/tunnelGround';
import type { WorldLabel, WorldRailway } from '@/world/types';
import { buildTrainRunsJob, runPointAt, type TrainRun, type TrainRunPiece } from './trainNetwork';
import { createTrainFleet } from './trainModel';
import { buildTrainTimeline, railwayStations, stopsOnRun, type RailwayStation, type TrainTimeline } from './trainSchedule';
import { carryRide, findBoardableCar, type TrainRideId } from './trainRide';
import { placeTrainCars, trainLength, trainSpec, type TrainCarPlacement, type TrainTrack } from './trainTimetable';

/** What the trains read from the world: its built rails and the heights it laid them at. */
export interface TrainWorld {
  getRailways(): readonly WorldRailway[];
  getRoadElevationProfiles(): Map<string, RoadElevationProfile>;
  getTunnelFootprints(): TunnelFootprints | null;
}

export interface TrainLayer {
  group: THREE.Group;
  update(t: number, world: TrainWorld, groundAt: (x: number, z: number) => number, near: { x: number; z: number; radius: number }): void;
  /** The map's labels, from which the stations are taken: given again when the map loads. */
  setLabels(labels: readonly WorldLabel[]): void;
  /** The cars shown since the last update. */
  placements(): readonly TrainCarPlacement[];
  /** The cars within `radius` of (x, z) at clock `t`, on the last update's track: what the
   * physics carries a body on each tick (trainBodies.ts). */
  placeNear(t: number, x: number, z: number, radius: number): TrainCarPlacement[];
  /** The car a walker at (x, z) can board, of the trains shown: see findBoardableCar. */
  boardable(x: number, z: number): TrainCarPlacement | null;
  /** Rides a train, or stops riding with null. */
  ride(id: TrainRideId | null): void;
  ridden(): TrainRideId | null;
  /** The ridden train's cars at the last update, front first; none once it has left the
   * built track. */
  riddenCars(): TrainCarPlacement[];
  /** The station nearest `point` within a platform's reach, for which side to step off. */
  stationNear(point: { x: number; z: number }): RailwayStation | null;
  /** The runs the trains are on, built again only when the world lays new rails. */
  runs(): readonly TrainRun[];
  /** Every car on the runs at the last update's time, near the player or not: for the dev
   * bridge, which checks the trains run whether or not one is in sight. */
  everywhere(): TrainCarPlacement[];
  dispose(): void;
}

/** Milliseconds a frame spends joining a new build's rails into runs (buildTrainRunsJob) and
 * timetabling them: at least one slice a frame, then on while this lasts. */
const RUNS_BUDGET_MS = 1.5;
/** Metres of track remembered as under the hill or not before starting over. */
const HILLS_KEPT = 20_000;
/** Metres between two looks at whether a piece of line is under the hill. */
const PIECE_STEP = 2;
/** Metres and seconds from the last update within which its cars answer for whether any is
 * near: further than a train goes in the time. */
const NEAR_MARGIN = 30;
const NEAR_SECONDS = 0.5;
/** A station this near a car is the one it stands at, for the side a rider steps off. */
const STATION_SIDE_REACH = 200;
/** Runs given their stops and timelines between two yields: a long central run checked
 * against every station near it took a few milliseconds, and eight of them together 4.6. */
const TIMELINES_PER_SLICE = 2;

interface Timetabled {
  runs: TrainRun[];
  timelines: Map<TrainRun, TrainTimeline>;
}

/** The runs on `rails`, each with its stations' timeline. */
function* timetableJob(rails: readonly WorldRailway[], stations: readonly RailwayStation[]): Generator<void, Timetabled, void> {
  const runs = yield* buildTrainRunsJob(rails);
  const timelines = new Map<TrainRun, TrainTimeline>();
  for (let index = 0; index < runs.length; index += 1) {
    if (index > 0 && index % TIMELINES_PER_SLICE === 0) yield;
    const run = runs[index];
    const spec = trainSpec(run.kind);
    timelines.set(run, buildTrainTimeline(run, stopsOnRun(run, stations, trainLength(spec)), spec));
  }
  return { runs, timelines };
}

export function createTrainLayer({ budgetMs = RUNS_BUDGET_MS }: { budgetMs?: number } = {}): TrainLayer {
  const fleet = createTrainFleet();
  let builtFrom: readonly WorldRailway[] | null = null;
  let runs: TrainRun[] = [];
  let timelines = new Map<TrainRun, TrainTimeline>();
  let labelsFrom: readonly WorldLabel[] | null = null;
  let stations: RailwayStation[] = [];
  /** The runs for the latest rails, being built: the trains stay on the old ones meanwhile. */
  let building: Generator<void, Timetabled, void> | null = null;
  /** Seconds a run's trains are held back by: the ridden one's, carried across a rebuild. */
  let shifts = new Map<TrainRun, number>();
  let riding: TrainRideId | null = null;
  let ridden: TrainCarPlacement[] = [];
  /** The ridden train wherever it is, a tunnel's inside included: the ride goes on through
   * it, out of sight, and the rider is not set down at the mouth. */
  const placeRidden = (): TrainCarPlacement[] => {
    const ridingRun = riding && lastTrack ? runs.find((run) => run.id === riding!.runId) : undefined;
    if (!ridingRun || !lastTrack) return [];
    const unhidden = { ...lastTrack, hidden: () => false, buried: undefined };
    return placeTrainCars([ridingRun], lastTime, unhidden, { timelines, shifts }).filter((car) => car.train === riding!.train);
  };
  /** By piece of line: nothing of it out from under the hill. */
  let buriedPieces = new WeakMap<TrainRunPiece, boolean>();
  let hillsFrom: TunnelFootprints | null = null;
  const hills = new Map<number, boolean>();
  /** Whether a tunnel's track at (x, z) is past its mouth, to the metre. Remembered: every car
   * of every train under the city asked it several times a frame, of the same few metres. */
  const underHill = (footprints: TunnelFootprints | null, x: number, z: number): boolean => {
    if (footprints !== hillsFrom || hills.size > HILLS_KEPT) {
      hills.clear();
      if (footprints !== hillsFrom) buriedPieces = new WeakMap();
      hillsFrom = footprints;
    }
    const column = Math.round(x);
    const row = Math.round(z);
    const key = column * 0x1000000 + row;
    let under = hills.get(key);
    if (under === undefined) {
      under = footprints?.at(column, row)?.kind !== 'cutting';
      hills.set(key, under);
    }
    return under;
  };
  /** Walked along once a piece, and one piece an update: a long tunnel is a thousand looks. */
  let mayWalkPiece = false;
  const pieceBuried = (footprints: TunnelFootprints | null, run: TrainRun, piece: TrainRunPiece): boolean => {
    if (piece.structure !== 'tunnel') return false;
    if (footprints !== hillsFrom) underHill(footprints, 0, 0);
    let buried = buriedPieces.get(piece);
    if (buried === undefined) {
      if (!mayWalkPiece) return false;
      mayWalkPiece = false;
      buried = true;
      for (let into = 0; buried && into < piece.length + PIECE_STEP; into += PIECE_STEP) {
        const { x, z } = runPointAt(run, piece.start + Math.min(into, piece.length));
        buried = underHill(footprints, x, z);
      }
      buriedPieces.set(piece, buried);
    }
    return buried;
  };
  let shown: TrainCarPlacement[] = [];
  let lastTime = 0;
  let lastNear: { x: number; z: number; radius: number } | null = null;
  let lastTrack: TrainTrack | null = null;
  return {
    group: fleet.group,
    update(t, world, groundAt, near) {
      const railways = world.getRailways();
      // The world hands over a new list only when it commits a build.
      if (railways !== builtFrom) {
        builtFrom = railways;
        building = timetableJob(railways, stations);
      }
      if (building) {
        const started = performance.now();
        do {
          const step = building.next();
          if (step.done) {
            const next = step.value;
            // The ridden train goes on where it was; every other run is timetabled afresh.
            const carried = riding ? carryRide(riding, { runs, timelines, shifts }, next, t) : null;
            shifts = carried ? new Map([[carried.run, carried.shift]]) : new Map();
            if (riding) riding = carried?.ride ?? null;
            ({ runs, timelines } = next);
            building = null;
          }
        } while (building && performance.now() - started < budgetMs);
      }
      const profiles = world.getRoadElevationProfiles();
      const footprints = world.getTunnelFootprints();
      const track: TrainTrack = {
        baseAt: (railId, railAlong, x, z) => {
          const profile = profiles.get(railId);
          return profile ? sampleRoadElevation(profile, railAlong) : groundAt(x, z);
        },
        // As the track itself is skipped (threeWorld's railContext): past a rail tunnel's
        // mouth the line is under the hill.
        hidden: (_railId, structure, x, z) => structure === 'tunnel' && underHill(footprints, x, z),
        buried: (run, piece) => pieceBuried(footprints, run, piece),
      };
      mayWalkPiece = true;
      lastTime = t;
      lastTrack = track;
      lastNear = near ?? null;
      shown = placeTrainCars(runs, t, track, { near, timelines, shifts });
      ridden = placeRidden();
      fleet.update(shown);
    },
    placements: () => shown,
    boardable: (x, z) => findBoardableCar(shown, x, z),
    placeNear(t, x, z, radius) {
      if (!lastTrack) return [];
      // Asked at every physics tick, and usually there is no train by: the frame's own
      // placements say so, if they reach this far.
      const answered = lastNear !== null && Math.abs(t - lastTime) < NEAR_SECONDS
        && Math.hypot(x - lastNear.x, z - lastNear.z) + radius + NEAR_MARGIN < lastNear.radius;
      if (answered && !shown.some((car) => Math.hypot(car.x - x, car.z - z) < radius + NEAR_MARGIN)) return [];
      return placeTrainCars(runs, t, lastTrack, { near: { x, z, radius }, timelines, shifts });
    },
    ride(id) {
      riding = id;
      ridden = placeRidden();
    },
    ridden: () => riding,
    riddenCars: () => (riding ? ridden : []),
    stationNear(point) {
      let best: RailwayStation | null = null;
      let bestDistance = STATION_SIDE_REACH;
      for (const station of stations) {
        const distance = Math.hypot(station.point.x - point.x, station.point.z - point.z);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = station;
        }
      }
      return best;
    },
    runs: () => runs,
    everywhere: () => (lastTrack ? placeTrainCars(runs, lastTime, lastTrack, { timelines, shifts }) : []),
    setLabels(labels) {
      if (labels === labelsFrom) return;
      labelsFrom = labels;
      stations = railwayStations(labels);
      // Timetabled again over the same rails: a new map can move a stop.
      if (builtFrom) building = timetableJob(builtFrom, stations);
    },
    dispose: () => fleet.dispose(),
  };
}
