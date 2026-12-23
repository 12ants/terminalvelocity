/**
 * Signalised junctions: where to put them, what colour each head is showing right now,
 * and the instanced geometry that draws them.
 *
 * Nothing in the source data says "this junction has lights" — OpenMapTiles drops the
 * `highway=traffic_signals` nodes entirely, and even raw OSM only tags a fraction of
 * them. So the junctions are *found* from the road network instead: a place where a
 * major road meets another road is one, which is close enough to the real distribution
 * that a drive across town passes lights roughly where it should.
 *
 * The cycle is pure arithmetic over a shared clock (resolveSignalAspect) rather than per
 * junction state, so nothing has to be ticked, nothing drifts, and a junction that was
 * off screen for a minute shows the right aspect the instant it comes back.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { createSpatialGrid } from '@/world/spatialGrid';
import { withGroundSurfacePull } from '@/world/render/depthBias';
import { getRoadFamily } from './roadStyle';
import type { DrivingSide } from './drivingSide';
import type { LocalPoint, WorldRoad } from '@/world/types';
import { INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';
import { LAMP_HALO_MIN_SCREEN, LAMP_HALO_RENDER_ORDER } from '@/world/props/lampHalos';
import { isPointOnAnyRoad } from './roadClearance';
import type { StopLine } from './roadMarkings';
import { wrapAngle } from '@/world/angle';
import { ISLAND_LAMP_OFFSET } from './crossingIslands';

type SignalAspect = 'red' | 'amber' | 'green';

/** One signal head, controlling one approach into one junction or zebra crossing. */
export interface TrafficSignal {
  /** Stable prop id matching registerWorldProps.ts, assigned when the street layer finalizes signals. */
  id?: string;
  x: number;
  z: number;
  /** Height of the surface the mast stands on — see BusStopPlacement's own `y`. */
  y?: number;
  /** Yaw the head faces: back down its own approach, at the driver waiting on it. */
  yaw: number;
  /** Which of the junction's two opposed phases this approach belongs to. The two
   * groups are exactly half a cycle apart, which is what makes crossing traffic red
   * while this approach is green. */
  group: 0 | 1;
  /** Seconds this junction's cycle is shifted by, so neighbouring junctions don't all
   * change together. Derived from position, so it is stable across rebuilds. */
  offsetSeconds: number;
  /** Junction signal (default) or mid-block zebra crossing signal. */
  kind?: 'junction' | 'crossing';
  /** A crossing's mast on the refuge island halfway across it, which carries a head for
   * each direction of traffic (hasFarSideHead). */
  island?: boolean;
}

/** One pedestrian red/green head on a kerb at a signalised zebra crossing. */
export interface PedestrianSignal {
  id?: string;
  x: number;
  z: number;
  y?: number;
  /** Yaw facing across the carriageway toward waiting walkers on the opposite kerb. */
  yaw: number;
  offsetSeconds: number;
  /** At a signalled junction, the vehicle phase this crossing walks with: the traffic
   * running alongside it, never the traffic it crosses. Absent at a mid-block crossing,
   * which runs its own cycle (resolvePedestrianAspect). */
  junctionGroup?: 0 | 1;
}

export type PedestrianAspect = 'red' | 'green';

export const SIGNAL_GREEN_SECONDS = 12;
export const SIGNAL_AMBER_SECONDS = 3;
/** Both directions red between phases — the gap that makes a junction readable rather
 * than a straight swap from one green to the other. */
const SIGNAL_ALL_RED_SECONDS = 2;
const HALF_CYCLE = SIGNAL_GREEN_SECONDS + SIGNAL_AMBER_SECONDS + SIGNAL_ALL_RED_SECONDS;
export const SIGNAL_CYCLE_SECONDS = HALF_CYCLE * 2;

/** Mid-block zebra crossing cycle, summing to SIGNAL_CYCLE_SECONDS (34 s):
 * vehicles run 18 s green + 3 s amber + 2 s all-red before walkers get 8 s green,
 * followed by a 3 s all-red clearance gap before vehicles start again. */
export const CROSSING_VEHICLE_GREEN_SECONDS = 18;
export const CROSSING_VEHICLE_AMBER_SECONDS = 3;
export const CROSSING_ALL_RED_BEFORE_WALK = 2;
export const CROSSING_WALK_SECONDS = 8;
export const CROSSING_CLEARANCE_SECONDS = 3;

function crossingCyclePhase(offsetSeconds: number, timeSeconds: number): number {
  const shifted = timeSeconds + offsetSeconds;
  return ((shifted % SIGNAL_CYCLE_SECONDS) + SIGNAL_CYCLE_SECONDS) % SIGNAL_CYCLE_SECONDS;
}

/** What a head shows, the aspect it showed before, and how many seconds ago it changed:
 * what the light it casts fades by. As much a function of the clock as the aspect. */
interface AspectTiming<T extends string> {
  aspect: T;
  previous: T;
  age: number;
}

const groupPhase = (offsetSeconds: number, group: 0 | 1, timeSeconds: number) => {
  const shifted = timeSeconds + offsetSeconds - group * HALF_CYCLE;
  return ((shifted % SIGNAL_CYCLE_SECONDS) + SIGNAL_CYCLE_SECONDS) % SIGNAL_CYCLE_SECONDS;
};

/** Green, then amber, then red to the end of the cycle, from a phase in it. */
function vehicleTiming(phase: number, green: number, amber: number): AspectTiming<SignalAspect> {
  if (phase < green) return { aspect: 'green', previous: 'red', age: phase };
  if (phase < green + amber) return { aspect: 'amber', previous: 'green', age: phase - green };
  return { aspect: 'red', previous: 'amber', age: phase - green - amber };
}

function signalAspectTiming(signal: TrafficSignal, timeSeconds: number): AspectTiming<SignalAspect> {
  return signal.kind === 'crossing'
    ? vehicleTiming(crossingCyclePhase(signal.offsetSeconds, timeSeconds), CROSSING_VEHICLE_GREEN_SECONDS, CROSSING_VEHICLE_AMBER_SECONDS)
    : vehicleTiming(groupPhase(signal.offsetSeconds, signal.group, timeSeconds), SIGNAL_GREEN_SECONDS, SIGNAL_AMBER_SECONDS);
}

/**
 * What one head is showing at `timeSeconds`. Total function of the clock: no state, no
 * accumulation, and the same answer on every machine at the same time.
 */
export function resolveSignalAspect(signal: TrafficSignal, timeSeconds: number): SignalAspect {
  return signalAspectTiming(signal, timeSeconds).aspect;
}

/** How long walkers get at a junction, from the start of the green they walk with. Short
 * of the whole green, so the crossing is red again for the rest of it and the amber, and
 * the last walker off the kerb is across before the crossed traffic is let go. */
export const JUNCTION_WALK_SECONDS = 8;

/** What a pedestrian head is showing at `timeSeconds`. Pure clock function. At a
 * mid-block crossing, red whenever vehicles have green or amber plus both all-red gaps; at
 * a junction, green for the first JUNCTION_WALK_SECONDS of the phase it walks with, so
 * never while the traffic it crosses has anything but red. */
export function resolvePedestrianAspect(
  signal: Pick<PedestrianSignal, 'offsetSeconds' | 'junctionGroup'>,
  timeSeconds: number,
): PedestrianAspect {
  return pedestrianAspectTiming(signal, timeSeconds).aspect;
}

const CROSSING_WALK_START = CROSSING_VEHICLE_GREEN_SECONDS + CROSSING_VEHICLE_AMBER_SECONDS + CROSSING_ALL_RED_BEFORE_WALK;

function pedestrianAspectTiming(
  signal: Pick<PedestrianSignal, 'offsetSeconds' | 'junctionGroup'>,
  timeSeconds: number,
): AspectTiming<PedestrianAspect> {
  const [phase, walkStart, walk] = signal.junctionGroup !== undefined
    ? [groupPhase(signal.offsetSeconds, signal.junctionGroup, timeSeconds), 0, JUNCTION_WALK_SECONDS]
    : [crossingCyclePhase(signal.offsetSeconds, timeSeconds), CROSSING_WALK_START, CROSSING_WALK_SECONDS];
  if (phase >= walkStart && phase < walkStart + walk) return { aspect: 'green', previous: 'red', age: phase - walkStart };
  const sinceWalk = phase - walkStart - walk;
  return { aspect: 'red', previous: 'green', age: sinceWalk >= 0 ? sinceWalk : sinceWalk + SIGNAL_CYCLE_SECONDS };
}

/** Grid cell size for the "do these roads meet here" test. A little wider than a large
 * junction so the several vertices a junction is drawn with land in one cell, and far
 * narrower than the spacing between real junctions. */
const JUNCTION_CELL = 14;
/** Spacing of the points a road is tested at. Half a cell, so a road cannot step over a
 * cell without leaving a sample in it. */
const JUNCTION_SAMPLE = JUNCTION_CELL / 2;
/** Junctions closer than this are the same junction seen twice — real signalised
 * crossings in a city centre are rarely closer together than a short block. */
const MIN_JUNCTION_SPACING = 90;
/**
 * What makes a junction big enough to be worth signalling.
 *
 * Two major roads crossing is the clearest case and the one every driver recognises. The
 * second case covers the real T-junction where a main road is joined by a substantial
 * side street: still a major, but crossed by something that is at least a proper
 * two-lane carriageway rather than a service road or a driveway.
 *
 * Signalling every place a major met anything at all — the previous rule — put a full
 * set of four heads on every parking entrance and back lane off a main road, which is
 * both wrong and the single densest piece of street furniture in the world.
 */
const BIG_JUNCTION_CROSS_WIDTH = 9;
/** How far back from the junction centre a head stands. Roughly where a mast sits on a
 * real two-lane approach. */
const ARM_SETBACK = 9;
/** Clearance beyond the approach's own paved edge before planting a mast — the actual
 * side offset is this plus the approach's own half-width, since a fixed offset (the
 * previous approach) sat inside the carriageway on anything wider than an 11m road,
 * which a trunk or motorway approach is. */
const ARM_SIDE_CLEARANCE = 1.6;
/** Two approaches whose axes are within this angle are the same street, not a crossing.
 * 35 degrees: a real junction can be well off square, but not nearly parallel. */
const MIN_AXIS_SEPARATION = 0.61;

/** One road's tangent through a junction cell, the width to clear it by, and whether it
 * is a main road — which is what decides if the junction is big enough to signal. */
interface JunctionAxis {
  yaw: number;
  width: number;
  major: boolean;
}

interface JunctionCell {
  sumX: number;
  sumZ: number;
  count: number;
  /** One entry per distinct road passing through, keyed by road id — a road that
   * wanders through several vertices only votes once. */
  axes: Map<string, JunctionAxis>;
  majors: number;
}

/** Angle between two undirected axes, folded into 0..PI/2 — a street and the same
 * street reversed are one axis, not two. */
function axisSeparation(a: number, b: number): number {
  const delta = Math.abs(a - b) % Math.PI;
  return Math.min(delta, Math.PI - delta);
}

/**
 * Integer cell coordinates are offset by this before forming a key, so the key cannot
 * collide while `|cell| < CELL_KEY_OFFSET` — at JUNCTION_CELL meters a cell, thousands of
 * kilometres either side of the origin. A string key cost an allocation per 7m sample of
 * every road in range, tens of thousands of them per rebuild; and a plain `x * K + z`
 * would collide as soon as `z` went negative.
 */
const CELL_KEY_OFFSET = 1 << 20;
const CELL_KEY_STRIDE = CELL_KEY_OFFSET * 2;

/** Roads voxelised between two yields of the sliced search. */
const ROADS_PER_YIELD = 48;
/** Junction candidates tested between two yields: each tests four heads against the road
 * grid. */
const CANDIDATES_PER_YIELD = 64;

/** Deterministic 0..1 from a junction's own position, for its cycle offset. */
function positionSeed(x: number, z: number): number {
  const hash = Math.imul(Math.round(x * 4) | 0, 374_761_393) ^ Math.imul(Math.round(z * 4) | 0, 668_265_263);
  return ((hash >>> 0) % 10_007) / 10_007;
}

/**
 * Finds signalised junctions in a road network and returns one head per approach.
 *
 * Roads are voxelised onto a coarse grid; a cell holding vertices from two or more
 * distinct roads, at least one of them a major road, is a junction. The cells are then
 * taken busiest-first and thinned by distance, so a big multi-way junction drawn as a
 * cluster of cells yields one set of lights rather than five overlapping sets, and a
 * `limit` cut costs the quietest junctions rather than an arbitrary slice.
 *
 * A generator for the world build, where a district's worth of roads is several frames'
 * slices of sampling; `findTrafficSignals` below runs it to the end in one call.
 */
export function* findTrafficSignalsJob(roads: WorldRoad[], limit: number, side: DrivingSide = 'right'): Generator<void, TrafficSignal[], void> {
  return (yield* findSignalJunctionsJob(roads, limit, side)).signals;
}

/** A signalled junction as the search found it: what its walk signals are laid out from. */
export interface SignalJunction {
  x: number;
  z: number;
  offsetSeconds: number;
  /** The two crossing streets, in vehicle-group order: `axes[g]` runs in phase `g`. */
  axes: readonly [{ yaw: number; width: number }, { yaw: number; width: number }];
}

/** findTrafficSignalsJob with the junctions its heads belong to. */
export function* findSignalJunctionsJob(
  roads: WorldRoad[],
  limit: number,
  side: DrivingSide = 'right',
): Generator<void, { signals: TrafficSignal[]; junctions: SignalJunction[] }, void> {
  const junctions: SignalJunction[] = [];
  if (limit <= 0) return { signals: [], junctions };
  const cells = new Map<number, JunctionCell>();

  for (let roadIndex = 0; roadIndex < roads.length; roadIndex += 1) {
    if (roadIndex > 0 && roadIndex % ROADS_PER_YIELD === 0) yield;
    const road = roads[roadIndex];
    const family = getRoadFamily(road.kind);
    if (family === 'path') continue;
    // A bridge or a tunnel crosses whatever it meets at another level, so a crossing with
    // one is no junction. Sampled like any road, a bridge over a main road put signal masts
    // on the ground under its deck, and the bus, which reads its route's signals from this
    // same search, stopped on the bridge for a red light below it.
    if (road.structure === 'bridge' || road.structure === 'tunnel') continue;
    const points = road.points;
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 1e-6) continue;
      const yaw = Math.atan2(dx, dz);
      // Sampled along the segment, not just at its ends: two ways that cross without
      // sharing a node — a bridge-free crossing in the source data, or any road drawn
      // as a single straight line through a junction — are still a junction on the
      // ground, and a vertex-only scan misses every one of them.
      const steps = Math.ceil(length / JUNCTION_SAMPLE);
      for (let step = 0; step <= steps; step += 1) {
        const t = (step / steps) * length;
        const x = a.x + (dx / length) * t;
        const z = a.z + (dz / length) * t;
        const column = Math.round(x / JUNCTION_CELL);
        const row = Math.round(z / JUNCTION_CELL);
        // Outside the key's range two far-apart cells would share one key (or a NaN
        // coordinate would make one); no junction is out there to find anyway.
        if (!(Math.abs(column) < CELL_KEY_OFFSET && Math.abs(row) < CELL_KEY_OFFSET)) continue;
        const key = (row + CELL_KEY_OFFSET) * CELL_KEY_STRIDE + (column + CELL_KEY_OFFSET);
        let cell = cells.get(key);
        if (!cell) {
          cell = { sumX: 0, sumZ: 0, count: 0, axes: new Map(), majors: 0 };
          cells.set(key, cell);
        }
        cell.sumX += x;
        cell.sumZ += z;
        cell.count += 1;
        if (cell.axes.has(road.id)) continue;
        cell.axes.set(road.id, { yaw, width: road.width, major: family === 'major' });
        if (family === 'major') cell.majors += 1;
      }
    }
  }

  // Busiest first, and "busy" now leads with how many main roads meet here rather than
  // how many roads of any kind do: with a limit on how many junctions get lights, the
  // ones that keep them should be the big crossings, not a cluster of back lanes that
  // happen to converge.
  const candidates = [...cells.values()]
    .filter((cell) => cell.axes.size >= 2 && cell.majors >= 1)
    .sort((a, b) => (b.majors - a.majors) || (b.axes.size - a.axes.size) || (b.count - a.count));
  yield;

  const signals: TrafficSignal[] = [];
  const placed: Array<{ x: number; z: number }> = [];
  const spacingSq = MIN_JUNCTION_SPACING * MIN_JUNCTION_SPACING;

  for (let candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
    if (candidateIndex > 0 && candidateIndex % CANDIDATES_PER_YIELD === 0) yield;
    const cell = candidates[candidateIndex];
    if (signals.length + 4 > limit) break;
    const x = cell.sumX / cell.count;
    const z = cell.sumZ / cell.count;
    if (placed.some((site) => (site.x - x) ** 2 + (site.z - z) ** 2 < spacingSq)) continue;

    // Two crossing axes make the two phases. A cell whose roads all run the same way is
    // a road splitting or a pair of parallel carriageways, not a junction.
    //
    // The main road is always the primary, and the crossing arm has to be substantial in
    // its own right — another major, or at least a full two-lane carriageway. Both are
    // taken widest-first so a junction where a main road meets several side streets is
    // signalled across the biggest of them rather than whichever the data listed first.
    const axes = [...cell.axes.values()].sort((a, b) => b.width - a.width);
    const primary = axes.find((axis) => axis.major);
    if (primary == null) continue;
    const secondary = axes.find((axis) => (
      axis !== primary
      && (axis.major || axis.width >= BIG_JUNCTION_CROSS_WIDTH)
      && axisSeparation(axis.yaw, primary.yaw) >= MIN_AXIS_SEPARATION
    ));
    if (secondary == null) continue;

    const offsetSeconds = positionSeed(x, z) * SIGNAL_CYCLE_SECONDS;
    const heads: TrafficSignal[] = [];
    for (const [group, axis] of [[0, primary], [1, secondary]] as const) {
      // On the near side of the traffic it stops: its right where traffic keeps right.
      // Along (dirZ, -dirX), the traffic's left, they all stood on the far kerb, as
      // left-hand traffic has them, Stockholm's included.
      const sideOffset = (axis.width / 2 + ARM_SIDE_CLEARANCE) * (side === 'right' ? -1 : 1);
      // Both directions of travel along the axis, each with its own head.
      for (const facing of [axis.yaw, axis.yaw + Math.PI]) {
        const dirX = Math.sin(facing);
        const dirZ = Math.cos(facing);
        heads.push({
          // Back from the centre along the approach, and out past its own paved edge.
          x: x - dirX * ARM_SETBACK + dirZ * sideOffset,
          z: z - dirZ * ARM_SETBACK - dirX * sideOffset,
          // Facing back at the traffic it stops, which is the reverse of its approach.
          yaw: Math.atan2(-dirX, -dirZ),
          group,
          offsetSeconds,
        });
      }
    }
    // A multi-way junction or a road curving through the cell can still put a head back
    // on pavement even with a width-aware offset; skip the whole junction rather than
    // draw a partial set — it just reads as one of the many real junctions with no
    // lights, not as broken geometry.
    if (heads.some((head) => isPointOnAnyRoad(head.x, head.z, roads, 0))) continue;

    placed.push({ x, z });
    signals.push(...heads);
    junctions.push({
      x, z, offsetSeconds,
      axes: [{ yaw: primary.yaw, width: primary.width }, { yaw: secondary.yaw, width: secondary.width }],
    });
  }
  return { signals, junctions };
}

/** Clearance from the paved edge of the street crossed to a walk signal's pole. */
const JUNCTION_PED_KERB_CLEARANCE = 0.9;
/** How far out from the edge of the other street a junction's crossing is painted: the
 * crossings sit just outside the box the two streets share. */
const JUNCTION_CROSSING_SETBACK = 2;
/** The pole stands beside the crossing, not in it: this far either side along the street. */
const JUNCTION_PED_ALONG = 1.3;
/** Nearer than this to a vehicle mast and the two would stand in each other. */
const JUNCTION_PED_MAST_CLEARANCE = 1.4;

/**
 * Walk signals for signalled junctions: a head at each end of the crossing over every arm,
 * each facing the walkers on the far kerb, and walking with the street the crossing runs
 * alongside (`junctionGroup`). A crossing whose two ends cannot both stand clear of the
 * roads, the vehicle masts and whatever `canPlace` rules out is left without heads rather
 * than given one: a single head looks across at nothing.
 */
export function* junctionPedestrianSignalsJob(
  junctions: readonly SignalJunction[],
  vehicleHeads: readonly TrafficSignal[],
  roads: WorldRoad[],
  limit: number,
  canPlace?: (x: number, z: number) => boolean,
): Generator<void, PedestrianSignal[], void> {
  const signals: PedestrianSignal[] = [];
  const mastClearSq = JUNCTION_PED_MAST_CLEARANCE * JUNCTION_PED_MAST_CLEARANCE;
  const clear = (px: number, pz: number) => !isPointOnAnyRoad(px, pz, roads, 0)
    && !vehicleHeads.some((head) => (head.x - px) ** 2 + (head.z - pz) ** 2 < mastClearSq)
    && !signals.some((head) => (head.x - px) ** 2 + (head.z - pz) ** 2 < mastClearSq)
    && (!canPlace || canPlace(px, pz));
  for (let junctionIndex = 0; junctionIndex < junctions.length; junctionIndex += 1) {
    if (junctionIndex > 0) yield;
    const junction = junctions[junctionIndex];
    for (const crossed of [0, 1] as const) {
      const axis = junction.axes[crossed];
      const other = junction.axes[1 - crossed];
      const walksWith = (1 - crossed) as 0 | 1;
      const dirX = Math.sin(axis.yaw);
      const dirZ = Math.cos(axis.yaw);
      // Across the street, to its right-hand edge.
      const acrossX = dirZ;
      const acrossZ = -dirX;
      // Out along the crossed street by the other's half-width, measured square to it: an
      // off-square junction puts the other street's edge further out along this one.
      const sin = Math.max(0.5, Math.abs(Math.sin(axis.yaw - other.yaw)));
      const out = other.width / 2 / sin + JUNCTION_CROSSING_SETBACK;
      const lateral = axis.width / 2 + JUNCTION_PED_KERB_CLEARANCE;
      for (const arm of [1, -1]) {
        if (signals.length + 2 > limit) return signals;
        const ends: PedestrianSignal[] = [];
        for (const kerb of [1, -1]) {
          // Beyond the crossing first, else on the junction side of it, else a little
          // further back from the kerb.
          let spot: { x: number; z: number } | null = null;
          for (const [along, extra] of [[JUNCTION_PED_ALONG, 0], [-JUNCTION_PED_ALONG, 0], [JUNCTION_PED_ALONG, 0.5]]) {
            const px = junction.x + dirX * arm * (out + along) + acrossX * kerb * (lateral + extra);
            const pz = junction.z + dirZ * arm * (out + along) + acrossZ * kerb * (lateral + extra);
            if (clear(px, pz)) {
              spot = { x: px, z: pz };
              break;
            }
          }
          if (!spot) break;
          ends.push({
            x: spot.x,
            z: spot.z,
            yaw: Math.atan2(-acrossX * kerb, -acrossZ * kerb),
            offsetSeconds: junction.offsetSeconds,
            junctionGroup: walksWith,
          });
        }
        if (ends.length === 2) signals.push(...ends);
      }
    }
  }
  return signals;
}

/** The junctions' walk signals in one call, for tests. */
export function junctionPedestrianSignals(
  junctions: readonly SignalJunction[],
  vehicleHeads: readonly TrafficSignal[],
  roads: WorldRoad[],
  limit: number,
  canPlace?: (x: number, z: number) => boolean,
): PedestrianSignal[] {
  const job = junctionPedestrianSignalsJob(junctions, vehicleHeads, roads, limit, canPlace);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** The whole search in one call, for the bus corridor and anything else that needs the
 * signals before it can go on. One implementation, so the world build and a route can
 * never disagree about where the lights are. */
export function findTrafficSignals(roads: WorldRoad[], limit: number, side: DrivingSide = 'right'): TrafficSignal[] {
  const job = findTrafficSignalsJob(roads, limit, side);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Where a route crosses a signalised approach, and how far along the route that is. */
export interface RouteSignalStop {
  traveledMeters: number;
  signal: TrafficSignal;
}

/** How close a signal head must sit to a route leg, and how closely that leg's heading
 * must line up with the approach the head controls, to count as "this route passes
 * through this signal". The axis tolerance is comfortably under MIN_AXIS_SEPARATION, so
 * it can never accidentally match the crossing street's head instead of this one's — the
 * two are at least that far apart by construction. */
const ROUTE_SIGNAL_TOLERANCE = 12;
const ROUTE_SIGNAL_AXIS_TOLERANCE = 0.4;

/**
 * Every point along `path` where it passes a signal head facing the direction of
 * travel there, in the order the route reaches them. A head only matches the leg whose
 * heading it actually faces — the opposing head on the same physical approach faces the
 * other way and simply never lines up with any leg of a route travelling this direction,
 * so there is no risk of matching the wrong one of a pair that shares a position.
 */
export function findRouteSignalStops(path: LocalPoint[], signals: TrafficSignal[]): RouteSignalStop[] {
  if (path.length < 2 || !signals.length) return [];
  const stops: RouteSignalStop[] = [];
  const matched = new Set<TrafficSignal>();
  let cumulative = 0;
  for (let index = 1; index < path.length; index += 1) {
    const from = path[index - 1];
    const to = path[index];
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const legLength = Math.hypot(dx, dz);
    if (legLength > 0) {
      const heading = Math.atan2(dx, dz);
      for (const head of signals) {
        if (matched.has(head)) continue;
        // A head faces back at the traffic it stops (see TrafficSignal.yaw), so the
        // approach it controls runs the reverse of where the head itself points.
        const approachHeading = wrapAngle(head.yaw + Math.PI);
        if (Math.abs(wrapAngle(approachHeading - heading)) > ROUTE_SIGNAL_AXIS_TOLERANCE) continue;
        const t = Math.min(1, Math.max(0, ((head.x - from.x) * dx + (head.z - from.z) * dz) / (legLength * legLength)));
        const px = from.x + dx * t;
        const pz = from.z + dz * t;
        const distanceSq = (head.x - px) ** 2 + (head.z - pz) ** 2;
        if (distanceSq > ROUTE_SIGNAL_TOLERANCE ** 2) continue;
        matched.add(head);
        stops.push({ traveledMeters: cumulative + t * legLength, signal: head });
      }
    }
    cumulative += legLength;
  }
  return stops.sort((a, b) => a.traveledMeters - b.traveledMeters);
}

/**
 * The nearest ahead-of-`traveledMeters` stop that isn't currently green, or null if
 * everything ahead is clear. Stops still green are skipped rather than stopping the
 * search, so a green junction followed by a red one correctly blocks on the red one.
 */
export function nextBlockingSignalStop(
  stops: RouteSignalStop[],
  traveledMeters: number,
  timeSeconds: number,
): RouteSignalStop | null {
  for (const stop of stops) {
    if (stop.traveledMeters < traveledMeters - 0.5) continue;
    if (resolveSignalAspect(stop.signal, timeSeconds) === 'green') continue;
    return stop;
  }
  return null;
}

/** A built batch of signals plus the calls that drive them. */
export interface TrafficLightBatch {
  group: THREE.Group;
  /** Repaints only the heads whose aspect actually changed since the last call, so the
   * steady state costs one comparison per head and no GPU traffic at all. */
  update(timeSeconds: number): void;
  /** Brings the lit lenses, their glow and the light they throw up at dusk (0..1). */
  setNight(nightFactor: number): void;
  /** Switches one signal head on or off when knocked over. */
  setLit(index: number, lit: boolean): void;
}

const POLE_HEIGHT = 3.6;
/** The pavement a signal mast takes (pavementOccupancy.ts): the pole, the head's housing
 * hung off it, and a pedestrian at the push button. */
export const SIGNAL_FOOTPRINT = 0.4;
/** How tall a signal mast stands, for a scattered tree's crown to keep clear of. */
export const SIGNAL_TOP = POLE_HEIGHT;
/** Lamp centres, top to bottom; the housing is centred on the middle one, so the top
 * and bottom lenses sit the same distance in from its ends. */
const LAMP_HEIGHTS = [3.62, 3.24, 2.86] as const;
const HOUSING_Y = LAMP_HEIGHTS[1];
const LENS_RADIUS = 0.11;
/** The head hangs this far in front of the pole's axis on two brackets, so the pole is
 * behind its backplate rather than through the middle of its housing. */
const HEAD_FORWARD = 0.2;
const HEAD_SPEC: SignalHeadSpec = { width: 0.36, height: 1.12, depth: 0.24, lampYs: LAMP_HEIGHTS.map((y) => y - HOUSING_Y), lensRadius: LENS_RADIUS, plateMargin: 0.13 };
const ASPECT_ORDER: readonly SignalAspect[] = ['red', 'amber', 'green'];
const LIT_COLORS = [0xff2d1c, 0xffab1f, 0x2bff62] as const;
/** An unlit lens is not black — it is a dark, slightly coloured piece of glass, and
 * painting it black makes a signal head read as having only one lamp. */
const DARK_COLORS = [0x2a0d0a, 0x2a1d08, 0x0a2a14] as const;
/** How far past white the lit lens runs at full night, so tone mapping blows its core out
 * the way a signal seen in the dark is: by day it is a coloured lamp in sunlight, at night
 * the brightest point at the junction. */
const LENS_NIGHT_BOOST = 2.6;
/** The glow round a lit lens at night, metres, held to the lamps' minimum size on screen
 * far off (LAMP_HALO_MIN_SCREEN) so a junction down a long road still shows its colour. */
const SIGNAL_HALO_RADIUS = 0.8;
/** How far the glow is drawn toward the camera from the lens, so the lens's hood does not
 * hide its own core. */
const SIGNAL_HALO_CLEARANCE = 0.25;
/** The light a head throws onto the road in front of it at night: a wash of the colour it
 * is showing, from the foot of the mast out along its facing, down the approach to the
 * stop line and past it, narrow under the head and widening as it goes, as the beam of a
 * lens tilted down at the traffic falls on the road. */
export const SIGNAL_THROW_LENGTH = 10;
const SIGNAL_THROW_WIDTH = 5.4;
/** From the mast to the throw's middle: it starts a little in front of the mast. */
const SIGNAL_THROW_REACH = 0.4 + SIGNAL_THROW_LENGTH / 2;
/** A walk signal's light: a small round pool at the kerb in front of it. */
const PED_POOL_RADIUS = 1.6;
const PED_POOL_REACH = 0.9;
const PED_POOL_INTENSITY = 0.45;
/** The far-side head faces into the junction, not down a lane; its light is the dimmer
 * wash a driver sees spilling across the box, not a second stop-line pool. */
const FAR_SIDE_POOL_SCALE = 0.5;
/** Clear of the ground and the road ribbons (which write no depth, and so do not hide it). */
const SIGNAL_POOL_LIFT = 0.08;
const SIGNAL_POOL_INTENSITY = 0.65;
/** How long the cast light takes to cross from one colour to the next. The lens itself
 * switches at once, as an LED head does; the light it throws on wet asphalt and on its
 * own housing settles over a moment, which is what reads as light rather than paint. */
export const SIGNAL_LIGHT_FADE_SECONDS = 0.35;

/** 0 at the change, 1 once the fade is over, eased. */
function fadeIn(age: number): number {
  const t = Math.min(1, Math.max(0, age / SIGNAL_LIGHT_FADE_SECONDS));
  return t * t * (3 - 2 * t);
}

const SIGNAL_LIT: Record<SignalAspect, THREE.Color> = {
  red: new THREE.Color(LIT_COLORS[0]),
  amber: new THREE.Color(LIT_COLORS[1]),
  green: new THREE.Color(LIT_COLORS[2]),
};

/**
 * The colour of the light a head casts at `timeSeconds`, into `target`: the aspect's,
 * crossed from the one before over SIGNAL_LIGHT_FADE_SECONDS. What the pool on the road and
 * the real light in the nearest heads (lampLightRig.ts) both show, so the two never
 * disagree for a frame.
 */
export function signalLightColor(signal: TrafficSignal, timeSeconds: number, target: THREE.Color): THREE.Color {
  const timing = signalAspectTiming(signal, timeSeconds);
  return target.copy(SIGNAL_LIT[timing.previous]).lerp(SIGNAL_LIT[timing.aspect], fadeIn(timing.age));
}

/** Where a head's light comes from: the middle of its face, a hand's breadth out in front
 * of it so its own housing never shades what it lights. */
export function signalLightPosition(signal: TrafficSignal): { x: number; y: number; z: number } {
  const out = HEAD_FORWARD + HEAD_SPEC.depth / 2 + 0.25;
  return {
    x: signal.x + Math.sin(signal.yaw) * out,
    y: (signal.y ?? 0) + HOUSING_Y,
    z: signal.z + Math.cos(signal.yaw) * out,
  };
}

/** Where on the ground a head's light is aimed: the middle of its throw. */
export function signalLightAim(signal: TrafficSignal): { x: number; y: number; z: number } {
  return {
    x: signal.x + Math.sin(signal.yaw) * SIGNAL_THROW_REACH,
    y: signal.y ?? 0,
    z: signal.z + Math.cos(signal.yaw) * SIGNAL_THROW_REACH,
  };
}

const signalFloat = (value: number) => value.toFixed(4);

const SIGNAL_HALO_VERTEX_SHADER = `
  attribute float aLit;
  uniform float uRadius;
  uniform float uMinScreen;
  varying vec2 vHaloUv;
  varying float vFogDepth;

  #include <common>
  #include <logdepthbuf_pars_vertex>

  void main() {
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float viewDistance = max(-mvPosition.z, 0.001);
    // An unlit lens has no glow: its quad collapses to nothing.
    float radius = max(uRadius, uMinScreen * viewDistance / projectionMatrix[1][1]) * aLit;
    mvPosition.z += ${signalFloat(SIGNAL_HALO_CLEARANCE)};
    mvPosition.xy += position.xy * 2.0 * radius;
    vHaloUv = position.xy * 2.0;
    vFogDepth = -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
  }
`;

const SIGNAL_HALO_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uNight;
  uniform float fogDensity;
  varying vec2 vHaloUv;
  varying float vFogDepth;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  void main() {
    float r2 = dot(vHaloUv, vHaloUv);
    // The lamps' halo shape (lampHalos.ts): a soft skirt under a hot core, to zero at the rim.
    float glow = (exp(-r2 * 5.0) * 0.6 + exp(-r2 * 34.0)) * max(1.0 - r2, 0.0);
    float transmit = exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    gl_FragColor = vec4(uColor * (glow * uNight * transmit), 1.0);

    #include <logdepthbuf_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const SIGNAL_POOL_VERTEX_SHADER = `
  attribute vec3 aPoolColor;
  varying vec2 vPoolUv;
  varying vec3 vPoolColor;
  varying float vFogDepth;

  #include <common>
  #include <logdepthbuf_pars_vertex>

  void main() {
    vPoolUv = position.xy * 2.0;
    vPoolColor = aPoolColor;
    #include <begin_vertex>
    #include <project_vertex>
    vFogDepth = -mvPosition.z;
    #include <logdepthbuf_vertex>
  }
`;

const SIGNAL_POOL_FRAGMENT_SHADER = `
  uniform float uNight;
  uniform float fogDensity;
  varying vec2 vPoolUv;
  varying vec3 vPoolColor;
  varying float vFogDepth;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  uniform float uThrow;

  void main() {
    float pool;
    if (uThrow > 0.5) {
      // Along the throw: y is +1 at the mast's end of the quad, -1 at the far end.
      float along = (1.0 - vPoolUv.y) * 0.5;
      // Narrow under the head, widening to the quad's whole width at its far end.
      float spread = mix(0.32, 1.0, sqrt(along));
      float across = vPoolUv.x / spread;
      pool = exp(-across * across * 2.4) * smoothstep(0.0, 0.1, along) * pow(1.0 - along, 1.5)
        * max(1.0 - vPoolUv.x * vPoolUv.x, 0.0);
    } else {
      float r2 = dot(vPoolUv, vPoolUv);
      pool = exp(-r2 * 3.0) * max(1.0 - r2, 0.0);
    }
    float transmit = exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    gl_FragColor = vec4(vPoolColor * (pool * ${signalFloat(SIGNAL_POOL_INTENSITY)} * uNight * transmit), 1.0);

    #include <logdepthbuf_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Light adds onto what is behind it and hides nothing; drawn after the roads (see
 * LAMP_HALO_RENDER_ORDER), and not there at all by day. */
function signalLightMaterial(vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uNight: { value: 0 }, ...uniforms }]),
    fog: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });
}

function signalLightMesh(geometry: THREE.BufferGeometry, material: THREE.ShaderMaterial, count: number, name: string) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = LAMP_HALO_RENDER_ORDER;
  // Light is not a thing to click on.
  mesh.raycast = () => {};
  mesh.visible = false;
  return mesh;
}

/** The shape of one signal head, measured from its housing's centre, +z toward the
 * traffic it faces. */
interface SignalHeadSpec {
  width: number;
  height: number;
  depth: number;
  /** Lens centres, up from the housing's centre. */
  lampYs: readonly number[];
  lensRadius: number;
  /** How far the backplate reaches past the housing on every side. */
  plateMargin: number;
}

const HEAD_DARK = new THREE.Color(0x1b1e20);
/** The backplate's border: the light frame that makes a head readable against a bright
 * sky or a dark facade, which a black box on a black plate is not. */
const HEAD_BORDER = new THREE.Color(0xd8d4c8);

function painted(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) colors.set([color.r, color.g, color.b], index * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Housing, backplate and its border, a hood over each lens and the two brackets back to
 * the pole, as one geometry painted by vertex colour: one instance and one draw for the
 * whole head, where a part per mesh would be a draw call per part for every batch.
 */
function buildSignalHeadGeometry(spec: SignalHeadSpec, forward: number): THREE.BufferGeometry {
  const { width, height, depth, lampYs, lensRadius, plateMargin } = spec;
  const parts: THREE.BufferGeometry[] = [painted(new THREE.BoxGeometry(width, height, depth), HEAD_DARK)];
  const plate = new THREE.BoxGeometry(width + plateMargin * 2, height + plateMargin * 2, 0.02);
  plate.translate(0, 0, -depth / 2 - 0.01);
  parts.push(painted(plate, HEAD_DARK));
  // Behind the plate and a little larger, so from the front it shows only as a rim.
  const border = new THREE.BoxGeometry(width + plateMargin * 2 + 0.07, height + plateMargin * 2 + 0.07, 0.015);
  border.translate(0, 0, -depth / 2 - 0.0275);
  parts.push(painted(border, HEAD_BORDER));
  // And dark again behind that: the rim is painted on the face the traffic sees, and the
  // back of a plate is plain metal, not a light board seen from behind.
  const back = new THREE.BoxGeometry(width + plateMargin * 2 + 0.07, height + plateMargin * 2 + 0.07, 0.01);
  back.translate(0, 0, -depth / 2 - 0.04);
  parts.push(painted(back, HEAD_DARK));
  const hoodLength = lensRadius * 1.3;
  for (const y of lampYs) {
    // The upper half of an open tube, which is what a real hood is: it keeps the sun off
    // the lens from above and leaves it open to a driver below.
    const hood = new THREE.CylinderGeometry(lensRadius + 0.025, lensRadius + 0.025, hoodLength, 8, 1, true, Math.PI / 2, Math.PI);
    hood.rotateX(Math.PI / 2);
    hood.translate(0, y, depth / 2 + hoodLength / 2);
    parts.push(painted(hood, HEAD_DARK));
  }
  const plateBack = -depth / 2 - 0.045;
  const bracketLength = forward + plateBack;
  if (bracketLength > 0.01) {
    for (const y of [height / 2 - 0.12, -height / 2 + 0.12]) {
      const bracket = new THREE.BoxGeometry(0.06, 0.07, bracketLength);
      bracket.translate(0, y, plateBack - bracketLength / 2);
      parts.push(painted(bracket, HEAD_DARK));
    }
  }
  const merged = mergeGeometries(parts.map((part) => part.toNonIndexed()));
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('signal head parts did not merge');
  return merged;
}

/** How far the lit lens's light reaches over its own hood and housing face, metres, and
 * how bright it is there by day (it is what reads at night). */
const HEAD_GLOW_RADIUS = 0.14;
const HEAD_GLOW_DAY = 0.12;
const HEAD_GLOW_STRENGTH = 1.1;

/**
 * Hoods are open tubes, seen from inside as often as from out. The lit lens lights the
 * inside of its hood and the face round it, from a per-head attribute (`aHeadGlow`: the
 * colour, and which lens, as its height in the head): a few lines in the standard
 * material's emissive term rather than a light, which would be a light per head.
 */
function signalHeadMaterial(geometry: THREE.BufferGeometry, count: number, faceZ: number): {
  material: THREE.MeshStandardMaterial;
  glow: THREE.InstancedBufferAttribute;
  night: THREE.IUniform<number>;
} {
  const glow = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  geometry.setAttribute('aHeadGlow', glow);
  const night: THREE.IUniform<number> = { value: 0 };
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHeadNight = night;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aHeadGlow;\nvarying vec4 vHeadGlow;\nvarying vec3 vHeadLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeadGlow = aHeadGlow;\nvHeadLocal = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uHeadNight;\nvarying vec4 vHeadGlow;\nvarying vec3 vHeadLocal;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 fromLens = vHeadLocal - vec3(0.0, vHeadGlow.w, ${signalFloat(faceZ)});
          // Only what the lens shines on: the housing's face (front-facing, in its plane)
          // and the inside of the hood (the open tube's back faces, out in front of it).
          // Not the housing's sides, nor the hood's outside, which the lens is behind.
          float lit = gl_FrontFacing
            ? step(abs(vHeadLocal.z - ${signalFloat(faceZ)}), 0.006)
            : step(${signalFloat(faceZ)} - 0.006, vHeadLocal.z);
          float lensGlow = lit * exp(-dot(fromLens, fromLens) / ${signalFloat(HEAD_GLOW_RADIUS * HEAD_GLOW_RADIUS)});
          totalEmissiveRadiance += vHeadGlow.rgb * lensGlow * mix(${signalFloat(HEAD_GLOW_DAY)}, 1.0, uHeadNight) * ${signalFloat(HEAD_GLOW_STRENGTH)};
        }`);
  };
  material.customProgramCacheKey = () => 'signal-head-glow';
  return { material, glow, night };
}

/** A flat lens just proud of the housing's face, under its hood: a disc rather than a
 * sphere, a tenth of the triangles and the shape a signal lens is. */
function lensGeometry(radius: number): THREE.BufferGeometry {
  return new THREE.CircleGeometry(radius, 14);
}

/** Collapses an instance to nothing, for a slot a signal has no use for. Kept at the
 * mast's position so the batch's bounds do not reach back to the origin. */
function hideInstance(matrix: THREE.Matrix4, x: number, y: number, z: number): THREE.Matrix4 {
  return matrix.makeScale(0, 0, 0).setPosition(x, y, z);
}

/**
 * Whether a head has a second head on the back of its mast. At a junction the mast stands
 * beyond the crossing from the traffic going the other way along the same street, which
 * is in the same phase: a head facing that way is the far-side signal a driver waiting at
 * the stop line looks across the junction to. A crossing's mast has no such traffic
 * behind it; a back head there would face the wrong carriageway, or none. A mast on a
 * refuge island stands between the two directions, and has a head for each.
 */
const hasFarSideHead = (signal: TrafficSignal) => signal.kind !== 'crossing' || signal.island === true;

/** Heads per signal: the front one, and the far-side one on its back (hidden where the
 * mast has none, as every mesh of a batch holds the same count per item:
 * registerWorldProps.ts). */
const HEADS_PER_SIGNAL = 2;

export function createTrafficLights(signals: TrafficSignal[]): TrafficLightBatch {
  const group = new THREE.Group();
  group.name = 'world:traffic-lights';
  if (!signals.length) return { group, update: () => {}, setNight: () => {}, setLit: () => {} };

  const poleGeometry = new THREE.CylinderGeometry(0.07, 0.1, POLE_HEIGHT, 6);
  poleGeometry.translate(0, POLE_HEIGHT / 2, 0);
  const metal = new THREE.MeshStandardMaterial({ color: 0x23272a, roughness: 0.55, metalness: 0.4 });
  const poles = new THREE.InstancedMesh(poleGeometry, metal, signals.length);
  poles.name = 'world:traffic-lights:poles';
  poles.castShadow = true;
  poles.receiveShadow = true;

  const headCount = signals.length * HEADS_PER_SIGNAL;
  const headGeometry = buildSignalHeadGeometry(HEAD_SPEC, HEAD_FORWARD);
  const headLight = signalHeadMaterial(headGeometry, headCount, HEAD_SPEC.depth / 2);
  const housings = new THREE.InstancedMesh(headGeometry, headLight.material, headCount);
  housings.name = 'world:traffic-lights:housings';
  housings.castShadow = true;
  housings.receiveShadow = true;

  // One mesh per lens position rather than per colour, so a head's three lenses are
  // three fixed instances and switching aspect is a colour write, never a rebuild.
  const lensShape = lensGeometry(LENS_RADIUS);
  const lenses = ASPECT_ORDER.map((aspect) => {
    const mesh = new THREE.InstancedMesh(
      lensShape,
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      headCount,
    );
    mesh.name = `world:traffic-lights:${aspect}`;
    // A lens is a light source, not a shadow caster; and at 11cm it would contribute
    // nothing to the shadow map but cost.
    mesh.castShadow = false;
    return mesh;
  });

  // A glow round each lens position, lit for the heads showing it.
  const halos = ASPECT_ORDER.map((aspect, lamp) => {
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(headCount), 1));
    const lit = new THREE.Color(LIT_COLORS[lamp]).multiplyScalar(LENS_NIGHT_BOOST);
    const material = signalLightMaterial(SIGNAL_HALO_VERTEX_SHADER, SIGNAL_HALO_FRAGMENT_SHADER, {
      uColor: { value: lit },
      uRadius: { value: SIGNAL_HALO_RADIUS },
      uMinScreen: { value: LAMP_HALO_MIN_SCREEN },
    });
    return signalLightMesh(geometry, material, headCount, `world:traffic-lights:${aspect}-glow`);
  });
  // And the colour it is showing, thrown onto the road in front of each head: a unit quad
  // in its own plane, laid flat and sized by its instance, so the shader reads its throw
  // straight off the quad's x/y. One per head, the far-side one's dimmer.
  const poolGeometry = new THREE.PlaneGeometry(1, 1);
  poolGeometry.setAttribute('aPoolColor', new THREE.InstancedBufferAttribute(new Float32Array(headCount * 3), 3));
  const pools = signalLightMesh(
    poolGeometry,
    signalLightMaterial(SIGNAL_POOL_VERTEX_SHADER, withGroundSurfacePull(SIGNAL_POOL_FRAGMENT_SHADER), { uThrow: { value: 1 } }),
    headCount,
    'world:traffic-lights:pools',
  );

  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const poolTurn = new THREE.Quaternion();
  const poolEuler = new THREE.Euler();
  const poolAt = new THREE.Vector3();
  const poolSize = new THREE.Vector3(SIGNAL_THROW_WIDTH, SIGNAL_THROW_LENGTH, 1);
  const farSide = Uint8Array.from(signals, (signal) => (hasFarSideHead(signal) ? 1 : 0));
  // The lens sits on the housing's face, under its hood.
  const lensOut = HEAD_FORWARD + HEAD_SPEC.depth / 2 + 0.004;
  signals.forEach((signal, index) => {
    // Every part is measured up from the surface the mast stands on, not from y=0. A
    // signal at a junction inside a landuse mound used to be planted at the ground plane
    // and stand knee-deep in the bank around it.
    const base = signal.y ?? 0;
    matrix.makeRotationY(signal.yaw);
    matrix.setPosition(signal.x, base, signal.z);
    poles.setMatrixAt(index, matrix);
    for (let face = 0; face < HEADS_PER_SIGNAL; face += 1) {
      const head = index * HEADS_PER_SIGNAL + face;
      if (face > 0 && !farSide[index]) {
        hideInstance(matrix, signal.x, base + HOUSING_Y, signal.z);
        housings.setMatrixAt(head, matrix);
        pools.setMatrixAt(head, matrix);
        for (let lamp = 0; lamp < lenses.length; lamp += 1) {
          lenses[lamp].setMatrixAt(head, matrix);
          halos[lamp].setMatrixAt(head, matrix);
          lenses[lamp].setColorAt(head, color.setHex(DARK_COLORS[lamp]));
        }
        continue;
      }
      const yaw = signal.yaw + face * Math.PI;
      const dirX = Math.sin(yaw);
      const dirZ = Math.cos(yaw);
      matrix.makeRotationY(yaw);
      matrix.setPosition(signal.x + dirX * HEAD_FORWARD, base + HOUSING_Y, signal.z + dirZ * HEAD_FORWARD);
      housings.setMatrixAt(head, matrix);
      LAMP_HEIGHTS.forEach((y, lamp) => {
        matrix.makeRotationY(yaw);
        matrix.setPosition(signal.x + dirX * lensOut, base + y, signal.z + dirZ * lensOut);
        lenses[lamp].setMatrixAt(head, matrix);
        halos[lamp].setMatrixAt(head, matrix);
        lenses[lamp].setColorAt(head, color.setHex(DARK_COLORS[lamp]));
      });
      // The quad's +y, the throw's mast end, laid back toward the head.
      poolTurn.setFromEuler(poolEuler.set(-Math.PI / 2, yaw, 0, 'YXZ'));
      poolAt.set(signal.x + dirX * SIGNAL_THROW_REACH, base + SIGNAL_POOL_LIFT, signal.z + dirZ * SIGNAL_THROW_REACH);
      pools.setMatrixAt(head, matrix.compose(poolAt, poolTurn, poolSize));
    }
  });
  poles.instanceMatrix.needsUpdate = true;
  housings.instanceMatrix.needsUpdate = true;
  for (const mesh of [...lenses, ...halos, pools]) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  const records = signals.map((signal, index) => ({
    id: `runtime:traffic-signal:${index}:${signal.x.toFixed(1)}:${signal.z.toFixed(1)}`,
    category: 'object',
    title: 'Traffic signal',
    source: 'runtime',
    properties: { kind: 'traffic_signals', phase: signal.group === 0 ? 'A' : 'B' },
  } satisfies WorldInspectionRecord));
  poles.userData[INSPECTION_USER_DATA_KEY] = records;
  // Indexed by instance, and the housings hold a front and a far-side head per signal.
  housings.userData[INSPECTION_USER_DATA_KEY] = records.flatMap((record) => Array<WorldInspectionRecord>(HEADS_PER_SIGNAL).fill(record));

  group.add(poles, housings, ...lenses, ...halos, pools);
  const lensMaterials = lenses.map((mesh) => mesh.material as THREE.MeshBasicMaterial);
  const haloLit = halos.map((mesh) => mesh.geometry.getAttribute('aLit') as THREE.InstancedBufferAttribute);
  const poolColors = poolGeometry.getAttribute('aPoolColor') as THREE.InstancedBufferAttribute;
  const litColors = LIT_COLORS.map((hex) => new THREE.Color(hex));
  const from = new THREE.Color();

  // 255 marks "never painted", 254 marks "extinguished" (knocked over).
  const shown = new Uint8Array(signals.length).fill(255);
  // Whether the cast light has finished its fade into the aspect shown.
  const settled = new Uint8Array(signals.length);
  const disabled = new Uint8Array(signals.length);
  const paintDark = (index: number) => {
    for (let face = 0; face < HEADS_PER_SIGNAL; face += 1) {
      const slot = index * HEADS_PER_SIGNAL + face;
      for (let lamp = 0; lamp < lenses.length; lamp += 1) {
        lenses[lamp].setColorAt(slot, color.setHex(DARK_COLORS[lamp]));
        haloLit[lamp].setX(slot, 0);
      }
      poolColors.setXYZ(slot, 0, 0, 0);
      headLight.glow.setXYZW(slot, 0, 0, 0, 0);
    }
  };
  const flush = () => {
    for (const mesh of lenses) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    for (const attribute of haloLit) attribute.needsUpdate = true;
    poolColors.needsUpdate = true;
    headLight.glow.needsUpdate = true;
  };
  return {
    group,
    update(timeSeconds: number) {
      let touched = false;
      for (let index = 0; index < signals.length; index += 1) {
        if (disabled[index]) {
          if (shown[index] !== 254) {
            shown[index] = 254;
            touched = true;
            paintDark(index);
          }
          continue;
        }
        const timing = signalAspectTiming(signals[index], timeSeconds);
        const aspect = ASPECT_ORDER.indexOf(timing.aspect);
        const changed = shown[index] !== aspect;
        if (!changed && settled[index]) continue;
        touched = true;
        // A hidden far-side slot stays dark: the halo is sized in the shader from the
        // instance's position alone, so a lit one would draw at the mast with no head.
        const heads = farSide[index] ? HEADS_PER_SIGNAL : 1;
        // A head first painted mid-aspect (a rebuild, a batch coming into range) shows the
        // light it has been showing, not a fade it never made.
        const fade = shown[index] === 255 ? 1 : fadeIn(timing.age);
        shown[index] = aspect;
        settled[index] = fade >= 1 ? 1 : 0;
        from.copy(litColors[ASPECT_ORDER.indexOf(timing.previous)]).lerp(litColors[aspect], fade);
        for (let face = 0; face < heads; face += 1) {
          const slot = index * HEADS_PER_SIGNAL + face;
          if (changed) {
            for (let lamp = 0; lamp < lenses.length; lamp += 1) {
              lenses[lamp].setColorAt(slot, color.setHex(lamp === aspect ? LIT_COLORS[lamp] : DARK_COLORS[lamp]));
              haloLit[lamp].setX(slot, lamp === aspect ? 1 : 0);
            }
          }
          const scale = face === 0 ? 1 : FAR_SIDE_POOL_SCALE;
          poolColors.setXYZ(slot, from.r * scale, from.g * scale, from.b * scale);
          headLight.glow.setXYZW(slot, from.r, from.g, from.b, LAMP_HEIGHTS[aspect] - HOUSING_Y);
        }
      }
      if (touched) flush();
    },
    setNight(nightFactor: number) {
      const night = Math.min(1, Math.max(0, nightFactor));
      const boost = 1 + (LENS_NIGHT_BOOST - 1) * night;
      for (const material of lensMaterials) material.color.setRGB(boost, boost, boost);
      headLight.night.value = night;
      for (const mesh of [...halos, pools]) {
        (mesh.material as THREE.ShaderMaterial).uniforms.uNight.value = night;
        // Nothing to add by day, so nothing drawn.
        mesh.visible = night > 0.02;
      }
    },
    setLit(index: number, isLit: boolean) {
      if (index < 0 || index >= signals.length) return;
      const off = isLit ? 0 : 1;
      if (disabled[index] === off) return;
      disabled[index] = off;
      if (off) {
        shown[index] = 254;
        paintDark(index);
        flush();
      } else {
        shown[index] = 255;
      }
    },
  };
}

/** A zebra crossing candidate for mid-block traffic signal placement. Matches
 * RoadCrossing.place plus whether a refuge island was placed on it. */
export interface CrossingSignalSite {
  id?: string;
  road: WorldRoad;
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  hasIsland?: boolean;
  /** The refuge island itself (crossingIslands.ts): its middle, on the street's centreline,
   * and the direction it was laid along, which its lamp's end is measured by. */
  island?: { x: number; z: number; dirX: number; dirZ: number };
}

export interface CrossingSignalOptions {
  /** Pre-planned crossings from planRoadCrossingsJob (threeWorld.ts). When omitted
   * (busCorridor.ts), crossings are inferred directly from `roads`. */
  crossings?: readonly CrossingSignalSite[];
  /** Optional extra clearance predicate (buildings, water, pavement) used in the world build. */
  canPlace?: (x: number, z: number) => boolean;
}

export interface CrossingSignalResult {
  vehicleSignals: TrafficSignal[];
  pedestrianSignals: PedestrianSignal[];
  stopLines: StopLine[];
}

const CROSSING_STREET_KINDS = new Set(['primary', 'secondary', 'tertiary']);
const CROSSING_MIN_SIN = Math.sin((60 * Math.PI) / 180);
const CROSSING_DEDUP_METERS = 8;
/** Minimum distance from an existing junction signal head so mid-block crossing signals
 * never double-plant poles at a signalised intersection. */
const CROSSING_JUNCTION_EXCLUSION = 36;
/** Minimum distance between two distinct signalised zebra crossings. */
const MIN_CROSSING_SIGNAL_SPACING = 60;
/** How far upstream of the zebra centre a vehicle signal pole stands (1.5 m half-zebra + 1.5 m). */
const CROSSING_SIGNAL_SETBACK = 3.0;
/** How far upstream of the zebra centre the painted stop bar lies. */
const CROSSING_STOP_LINE_SETBACK = 2.6;
/** Lateral clearance outside the kerb for crossing poles. */
const CROSSING_VEHICLE_CLEARANCE = 1.2;
const CROSSING_PEDESTRIAN_CLEARANCE = 1.0;
const CROSSING_MEDIAN_MAX = 12;
const CROSSING_OPPOSED_DOT = -0.7;
const CROSSING_TERTIARY_MIN_WIDTH = 8;
const CROSSING_SEGMENTS_PER_YIELD = 512;

function crossingWarrantsSignals(site: CrossingSignalSite): boolean {
  if (site.road.kind === 'primary' || site.road.kind === 'secondary') return true;
  return site.road.kind === 'tertiary' && (site.hasIsland === true || site.road.width >= CROSSING_TERTIARY_MIN_WIDTH);
}

interface CrossingSegment {
  road: WorldRoad;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  along: number;
}

function crossingSegmentsOf(road: WorldRoad): CrossingSegment[] {
  const segments: CrossingSegment[] = [];
  let along = 0;
  for (let i = 1; i < road.points.length; i += 1) {
    const a = road.points[i - 1];
    const b = road.points[i];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len > 1e-6) segments.push({ road, ax: a.x, az: a.z, bx: b.x, bz: b.z, along });
    along += len;
  }
  return segments;
}

/** Pure road-only fallback matching planRoadCrossingsJob's geometric criteria, used by
 * busCorridor.ts so the bus stops at the same zebra crossing lights the world builds. */
function* discoverCrossingSitesJob(roads: readonly WorldRoad[]): Generator<void, CrossingSignalSite[], void> {
  const streets = roads.filter((road) => (
    CROSSING_STREET_KINDS.has(road.kind)
    && !road.ramp
    && road.structure !== 'bridge'
    && road.structure !== 'tunnel'
    && (road.layer ?? 0) === 0
  ));
  const paths = roads.filter((road) => (
    getRoadFamily(road.kind) === 'path'
    && road.structure !== 'bridge'
    && road.structure !== 'tunnel'
    && (road.layer ?? 0) === 0
  ));
  if (!streets.length || !paths.length) return [];
  const streetSegments = streets.flatMap(crossingSegmentsOf);
  const grid = createSpatialGrid(
    streetSegments,
    (seg) => ({
      minX: Math.min(seg.ax, seg.bx), maxX: Math.max(seg.ax, seg.bx),
      minZ: Math.min(seg.az, seg.bz), maxZ: Math.max(seg.az, seg.bz),
    }),
    { cellMeters: 16 },
  );
  yield;

  const sites: CrossingSignalSite[] = [];
  const placed = new Map<WorldRoad, number[]>();
  let work = 0;
  for (const path of paths) {
    for (const seg of crossingSegmentsOf(path)) {
      work += 1;
      if (work >= CROSSING_SEGMENTS_PER_YIELD) {
        work = 0;
        yield;
      }
      const fx = seg.bx - seg.ax;
      const fz = seg.bz - seg.az;
      const lenF = Math.hypot(fx, fz);
      grid.forEachNear(
        { minX: Math.min(seg.ax, seg.bx), maxX: Math.max(seg.ax, seg.bx), minZ: Math.min(seg.az, seg.bz), maxZ: Math.max(seg.az, seg.bz) },
        (street) => {
          const ex = street.bx - street.ax;
          const ez = street.bz - street.az;
          const cross = ex * fz - ez * fx;
          const lenE = Math.hypot(ex, ez);
          if (Math.abs(cross) < CROSSING_MIN_SIN * lenE * lenF) return;
          const t = ((seg.ax - street.ax) * fz - (seg.az - street.az) * fx) / cross;
          const u = ((seg.ax - street.ax) * ez - (seg.az - street.az) * ex) / cross;
          if (t < 0 || t > 1 || u < 0 || u > 1) return;
          const alongStreet = street.along + t * lenE;
          const near = placed.get(street.road);
          if (near?.some((a) => Math.abs(a - alongStreet) < CROSSING_DEDUP_METERS)) return;
          sites.push({
            road: street.road,
            x: street.ax + ex * t,
            z: street.az + ez * t,
            dirX: ex / lenE,
            dirZ: ez / lenE,
          });
          if (near) near.push(alongStreet);
          else placed.set(street.road, [alongStreet]);
        },
      );
    }
  }
  return sites;
}

/** Pairs opposite one-way crossing sites on a divided road so both carriageways share
 * one signal cycle and spacing group. */
function groupCrossingSites(sites: readonly CrossingSignalSite[]): CrossingSignalSite[][] {
  const groups: CrossingSignalSite[][] = [];
  const taken = new Set<number>();
  for (let i = 0; i < sites.length; i += 1) {
    if (taken.has(i)) continue;
    const a = sites[i];
    taken.add(i);
    if (!a.road.oneway) {
      groups.push([a]);
      continue;
    }
    let bestIndex = -1;
    let bestApart = Infinity;
    for (let j = i + 1; j < sites.length; j += 1) {
      if (taken.has(j)) continue;
      const b = sites[j];
      if (!b.road.oneway || b.road === a.road) continue;
      if (a.dirX * b.dirX + a.dirZ * b.dirZ > CROSSING_OPPOSED_DOT) continue;
      const apart = Math.hypot(b.x - a.x, b.z - a.z);
      const maxApart = (a.road.width + b.road.width) / 2 + CROSSING_MEDIAN_MAX;
      if (apart < 2 || apart > maxApart || apart >= bestApart) continue;
      bestApart = apart;
      bestIndex = j;
    }
    if (bestIndex >= 0) {
      taken.add(bestIndex);
      groups.push([a, sites[bestIndex]]);
    } else {
      groups.push([a]);
    }
  }
  return groups;
}

/**
 * Finds signalised mid-block zebra crossings and emits vehicle heads, pedestrian heads,
 * and painted stop lines. Sliced for the world build; `findCrossingSignals` runs eagerly.
 */
export function* findCrossingSignalsJob(
  roads: WorldRoad[],
  junctionSignals: readonly TrafficSignal[],
  limit: number,
  side: DrivingSide = 'right',
  options: CrossingSignalOptions = {},
): Generator<void, CrossingSignalResult, void> {
  const empty: CrossingSignalResult = { vehicleSignals: [], pedestrianSignals: [], stopLines: [] };
  if (limit <= 0) return empty;
  const rawSites = options.crossings
    ? options.crossings.filter(crossingWarrantsSignals)
    : (yield* discoverCrossingSitesJob(roads)).filter(crossingWarrantsSignals);
  if (!rawSites.length) return empty;

  const groups = groupCrossingSites(rawSites);
  const junctionExclSq = CROSSING_JUNCTION_EXCLUSION * CROSSING_JUNCTION_EXCLUSION;
  const spacingSq = MIN_CROSSING_SIGNAL_SPACING * MIN_CROSSING_SIGNAL_SPACING;
  const placedSites: Array<{ x: number; z: number }> = [];
  const vehicleSignals: TrafficSignal[] = [];
  const pedestrianSignals: PedestrianSignal[] = [];
  const stopLines: StopLine[] = [];
  const sideSign = side === 'right' ? 1 : -1;

  const tryPlacePole = (
    baseX: number,
    baseZ: number,
    outX: number,
    outZ: number,
  ): { x: number; z: number } | null => {
    for (const nudge of [0, 0.4, 0.8]) {
      const px = baseX + outX * nudge;
      const pz = baseZ + outZ * nudge;
      if (isPointOnAnyRoad(px, pz, roads, 0)) continue;
      if (options.canPlace && !options.canPlace(px, pz)) continue;
      return { x: px, z: pz };
    }
    return null;
  };

  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    if (groupIndex > 0 && groupIndex % CANDIDATES_PER_YIELD === 0) yield;
    const group = groups[groupIndex];
    let cx = 0;
    let cz = 0;
    for (const site of group) {
      cx += site.x;
      cz += site.z;
    }
    cx /= group.length;
    cz /= group.length;

    if (junctionSignals.some((head) => (head.x - cx) ** 2 + (head.z - cz) ** 2 < junctionExclSq)) continue;
    if (placedSites.some((site) => (site.x - cx) ** 2 + (site.z - cz) ** 2 < spacingSq)) continue;

    const offsetSeconds = positionSeed(cx, cz) * SIGNAL_CYCLE_SECONDS;
    const groupVehicles: TrafficSignal[] = [];
    const groupPeds: PedestrianSignal[] = [];
    const groupStops: StopLine[] = [];

    for (const site of group) {
      const { road, dirX, dirZ } = site;
      const directions = road.oneway === 1 ? [1] : road.oneway === -1 ? [-1] : [1, -1];
      const halfWidth = road.width / 2;
      for (const sign of directions) {
        const tx = dirX * sign;
        const tz = dirZ * sign;
        // Right normal to travel direction (tx, tz) in Three.js Y-up coordinates.
        const rx = -tz;
        const rz = tx;
        const lateral = halfWidth + CROSSING_VEHICLE_CLEARANCE;
        const spot = tryPlacePole(
          site.x - tx * CROSSING_SIGNAL_SETBACK + rx * lateral * sideSign,
          site.z - tz * CROSSING_SIGNAL_SETBACK + rz * lateral * sideSign,
          rx * sideSign,
          rz * sideSign,
        );
        if (!spot) continue;
        groupVehicles.push({
          x: spot.x,
          z: spot.z,
          yaw: Math.atan2(-tx, -tz),
          group: 0,
          offsetSeconds,
          kind: 'crossing',
        });
        const kerbInset = Math.max(0.35, halfWidth - 0.35);
        const acrossStart = road.oneway ? -kerbInset : (side === 'right' ? 0.15 : -kerbInset);
        const acrossEnd = road.oneway ? kerbInset : (side === 'right' ? kerbInset : -0.15);
        groupStops.push({
          x: site.x - tx * CROSSING_STOP_LINE_SETBACK,
          z: site.z - tz * CROSSING_STOP_LINE_SETBACK,
          dirX: tx,
          dirZ: tz,
          acrossStart,
          acrossEnd,
        });
      }

      // Pedestrian red/green heads on each kerb beside the zebra edge (offset along the
      // street so the pole stands clear of the crossing footpath itself).
      const rx = -dirZ;
      const rz = dirX;
      const pedLateral = halfWidth + CROSSING_PEDESTRIAN_CLEARANCE;
      const PED_ALONG_OFFSET = 1.9;
      for (const kerbSide of [-1, 1] as const) {
        const spot = tryPlacePole(
          site.x + dirX * PED_ALONG_OFFSET * kerbSide + rx * pedLateral * kerbSide,
          site.z + dirZ * PED_ALONG_OFFSET * kerbSide + rz * pedLateral * kerbSide,
          rx * kerbSide,
          rz * kerbSide,
        ) ?? tryPlacePole(
          site.x - dirX * PED_ALONG_OFFSET * kerbSide + rx * pedLateral * kerbSide,
          site.z - dirZ * PED_ALONG_OFFSET * kerbSide + rz * pedLateral * kerbSide,
          rx * kerbSide,
          rz * kerbSide,
        );
        if (!spot) continue;
        groupPeds.push({
          x: spot.x,
          z: spot.z,
          yaw: Math.atan2(-rx * kerbSide, -rz * kerbSide),
          offsetSeconds,
        });
      }
    }

    // A mast on the refuge island between the two halves of the crossing, at the end of it
    // the island's lamp does not take: on the centreline, so in the carriageway, which no
    // other pole may stand in and the road test above would refuse.
    const island = group.find((site) => site.island)?.island;
    if (island && groupVehicles.length) {
      groupVehicles.push({
        x: island.x - island.dirX * ISLAND_LAMP_OFFSET,
        z: island.z - island.dirZ * ISLAND_LAMP_OFFSET,
        // Facing the traffic that reaches this end of the island first; the far-side head
        // on its back faces the other way's.
        yaw: Math.atan2(-island.dirX, -island.dirZ),
        group: 0,
        offsetSeconds,
        kind: 'crossing',
        island: true,
      });
    }

    if (!groupVehicles.length) continue;
    if (vehicleSignals.length + groupVehicles.length > limit) break;
    placedSites.push({ x: cx, z: cz });
    vehicleSignals.push(...groupVehicles);
    pedestrianSignals.push(...groupPeds);
    stopLines.push(...groupStops);
  }

  return { vehicleSignals, pedestrianSignals, stopLines };
}

/** Eager wrapper around findCrossingSignalsJob for busCorridor.ts and unit tests. */
export function findCrossingSignals(
  roads: WorldRoad[],
  junctionSignals: readonly TrafficSignal[],
  limit: number,
  side: DrivingSide = 'right',
  options: CrossingSignalOptions = {},
): CrossingSignalResult {
  const job = findCrossingSignalsJob(roads, junctionSignals, limit, side, options);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

const PED_POLE_HEIGHT = 2.6;
export const PEDESTRIAN_SIGNAL_TOP = PED_POLE_HEIGHT;
const PED_LAMP_HEIGHTS = [2.33, 1.97] as const;
const PED_HOUSING_Y = (PED_LAMP_HEIGHTS[0] + PED_LAMP_HEIGHTS[1]) / 2;
const PED_LENS_RADIUS = 0.13;
const PED_HEAD_FORWARD = 0.14;
const PED_HEAD_SPEC: SignalHeadSpec = {
  width: 0.32, height: 0.72, depth: 0.2, lampYs: PED_LAMP_HEIGHTS.map((y) => y - PED_HOUSING_Y), lensRadius: PED_LENS_RADIUS, plateMargin: 0.03,
};
const PED_ASPECT_ORDER: readonly PedestrianAspect[] = ['red', 'green'];
const PED_LIT_COLORS = [0xff2d1c, 0x2bff62] as const;
const PED_DARK_COLORS = [0x2a0d0a, 0x0a2a14] as const;
const PED_HALO_RADIUS = 0.55;

export interface PedestrianSignalBatch {
  group: THREE.Group;
  update(timeSeconds: number): void;
  setNight(nightFactor: number): void;
  setLit(index: number, lit: boolean): void;
}

const FIGURE_SIZE = 32;
/** Unlit lens glass round the figure, as a fraction of the lens colour: dim enough that
 * the lit figure reads, not so dark that the lens reads as a hole. */
const FIGURE_GROUND = 0.28;
const figureTextures = new Map<PedestrianAspect, THREE.DataTexture>();

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

/**
 * The standing figure (red) or the walking one (green), drawn into the lens as a
 * brightness mask the lens colour multiplies: a figure on a walk signal is what tells it
 * from a vehicle head at a glance. Rasterised from strokes in code rather than a canvas,
 * which a worker or a test has none of, and shared by every batch for the page's life.
 */
function pedestrianFigure(aspect: PedestrianAspect): THREE.DataTexture {
  const cached = figureTextures.get(aspect);
  if (cached) return cached;
  // Strokes on a 32-pixel lens, y up (a DataTexture's first row is its bottom).
  const strokes: Array<[number, number, number, number]> = aspect === 'green'
    ? [[16, 21, 14.5, 13], [14.5, 13, 10, 5], [14.5, 13, 19.5, 5.5], [16, 19.5, 11, 15], [16, 19.5, 21, 16.5]]
    : [[16, 21, 16, 12], [15, 12, 14.5, 4], [17, 12, 17.5, 4], [15, 20, 13.5, 12.5], [17, 20, 18.5, 12.5]];
  const head = aspect === 'green' ? [16.5, 25] : [16, 25];
  const data = new Uint8Array(FIGURE_SIZE * FIGURE_SIZE * 4);
  for (let y = 0; y < FIGURE_SIZE; y += 1) {
    for (let x = 0; x < FIGURE_SIZE; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      let ink = Math.hypot(px - head[0], py - head[1]) - 2.6;
      for (const [ax, ay, bx, by] of strokes) ink = Math.min(ink, distanceToSegment(px, py, ax, ay, bx, by) - 1.3);
      // A pixel's worth of soft edge, so the figure does not shimmer at a distance.
      const cover = Math.min(1, Math.max(0, 0.5 - ink));
      const value = Math.round((FIGURE_GROUND + (1 - FIGURE_GROUND) * cover) * 255);
      data.set([value, value, value, 255], (y * FIGURE_SIZE + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, FIGURE_SIZE, FIGURE_SIZE, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  figureTextures.set(aspect, texture);
  return texture;
}

/** Instanced 2-aspect red/green pedestrian signal heads, at signalised zebra crossings
 * and at both ends of each crossing of a signalled junction. */
export function createPedestrianSignals(signals: readonly PedestrianSignal[]): PedestrianSignalBatch {
  const group = new THREE.Group();
  group.name = 'world:pedestrian-signals';
  if (!signals.length) return { group, update: () => {}, setNight: () => {}, setLit: () => {} };

  const poleGeometry = new THREE.CylinderGeometry(0.055, 0.08, PED_POLE_HEIGHT, 6);
  poleGeometry.translate(0, PED_POLE_HEIGHT / 2, 0);
  const metal = new THREE.MeshStandardMaterial({ color: 0x23272a, roughness: 0.55, metalness: 0.4 });
  const poles = new THREE.InstancedMesh(poleGeometry, metal, signals.length);
  poles.name = 'world:pedestrian-signals:poles';
  poles.castShadow = true;
  poles.receiveShadow = true;

  const headGeometry = buildSignalHeadGeometry(PED_HEAD_SPEC, PED_HEAD_FORWARD);
  const headLight = signalHeadMaterial(headGeometry, signals.length, PED_HEAD_SPEC.depth / 2);
  const housings = new THREE.InstancedMesh(headGeometry, headLight.material, signals.length);
  housings.name = 'world:pedestrian-signals:housings';
  housings.castShadow = true;
  housings.receiveShadow = true;

  const lensShape = lensGeometry(PED_LENS_RADIUS);
  const lenses = PED_ASPECT_ORDER.map((aspect) => {
    const mesh = new THREE.InstancedMesh(
      lensShape,
      new THREE.MeshBasicMaterial({ color: 0xffffff, map: pedestrianFigure(aspect) }),
      signals.length,
    );
    mesh.name = `world:pedestrian-signals:${aspect}`;
    mesh.castShadow = false;
    return mesh;
  });

  const halos = PED_ASPECT_ORDER.map((aspect, lamp) => {
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(signals.length), 1));
    const lit = new THREE.Color(PED_LIT_COLORS[lamp]).multiplyScalar(LENS_NIGHT_BOOST);
    const material = signalLightMaterial(SIGNAL_HALO_VERTEX_SHADER, SIGNAL_HALO_FRAGMENT_SHADER, {
      uColor: { value: lit },
      uRadius: { value: PED_HALO_RADIUS },
      uMinScreen: { value: LAMP_HALO_MIN_SCREEN },
    });
    return signalLightMesh(geometry, material, signals.length, `world:pedestrian-signals:${aspect}-glow`);
  });
  // The figure's colour on the kerb in front of it: a small round pool, not a throw.
  const poolGeometry = new THREE.PlaneGeometry(1, 1);
  poolGeometry.setAttribute('aPoolColor', new THREE.InstancedBufferAttribute(new Float32Array(signals.length * 3), 3));
  const pools = signalLightMesh(
    poolGeometry,
    signalLightMaterial(SIGNAL_POOL_VERTEX_SHADER, withGroundSurfacePull(SIGNAL_POOL_FRAGMENT_SHADER), { uThrow: { value: 0 } }),
    signals.length,
    'world:pedestrian-signals:pools',
  );

  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const poolTurn = new THREE.Quaternion();
  const poolEuler = new THREE.Euler();
  const poolAt = new THREE.Vector3();
  const poolSize = new THREE.Vector3(PED_POOL_RADIUS * 2, PED_POOL_RADIUS * 2, 1);
  signals.forEach((signal, index) => {
    const base = signal.y ?? 0;
    matrix.makeRotationY(signal.yaw);
    matrix.setPosition(signal.x, base, signal.z);
    poles.setMatrixAt(index, matrix);
    const dirX = Math.sin(signal.yaw);
    const dirZ = Math.cos(signal.yaw);
    matrix.setPosition(signal.x + dirX * PED_HEAD_FORWARD, base + PED_HOUSING_Y, signal.z + dirZ * PED_HEAD_FORWARD);
    housings.setMatrixAt(index, matrix);
    const lensOut = PED_HEAD_FORWARD + PED_HEAD_SPEC.depth / 2 + 0.004;
    const outX = dirX * lensOut;
    const outZ = dirZ * lensOut;
    PED_LAMP_HEIGHTS.forEach((y, lamp) => {
      matrix.makeRotationY(signal.yaw);
      matrix.setPosition(signal.x + outX, base + y, signal.z + outZ);
      lenses[lamp].setMatrixAt(index, matrix);
      halos[lamp].setMatrixAt(index, matrix);
      lenses[lamp].setColorAt(index, color.setHex(PED_DARK_COLORS[lamp]));
    });
    poolTurn.setFromEuler(poolEuler.set(-Math.PI / 2, signal.yaw, 0, 'YXZ'));
    poolAt.set(signal.x + dirX * PED_POOL_REACH, base + SIGNAL_POOL_LIFT, signal.z + dirZ * PED_POOL_REACH);
    pools.setMatrixAt(index, matrix.compose(poolAt, poolTurn, poolSize));
  });
  poles.instanceMatrix.needsUpdate = true;
  housings.instanceMatrix.needsUpdate = true;
  for (const mesh of [...lenses, ...halos, pools]) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  const records = signals.map((signal, index) => ({
    id: `runtime:pedestrian-signal:${index}:${signal.x.toFixed(1)}:${signal.z.toFixed(1)}`,
    category: 'object',
    title: 'Pedestrian signal',
    source: 'runtime',
    properties: { kind: 'pedestrian_signals' },
  } satisfies WorldInspectionRecord));
  poles.userData[INSPECTION_USER_DATA_KEY] = records;
  housings.userData[INSPECTION_USER_DATA_KEY] = records;

  group.add(poles, housings, ...lenses, ...halos, pools);
  const lensMaterials = lenses.map((mesh) => mesh.material as THREE.MeshBasicMaterial);
  const haloLit = halos.map((mesh) => mesh.geometry.getAttribute('aLit') as THREE.InstancedBufferAttribute);
  const poolColors = poolGeometry.getAttribute('aPoolColor') as THREE.InstancedBufferAttribute;
  const litColors = PED_LIT_COLORS.map((hex) => new THREE.Color(hex));
  const from = new THREE.Color();
  const shown = new Uint8Array(signals.length).fill(255);
  const settled = new Uint8Array(signals.length);
  const disabled = new Uint8Array(signals.length);
  const paintDark = (index: number) => {
    for (let lamp = 0; lamp < lenses.length; lamp += 1) {
      lenses[lamp].setColorAt(index, color.setHex(PED_DARK_COLORS[lamp]));
      haloLit[lamp].setX(index, 0);
    }
    poolColors.setXYZ(index, 0, 0, 0);
    headLight.glow.setXYZW(index, 0, 0, 0, 0);
  };
  const flush = () => {
    for (const mesh of lenses) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    for (const attribute of haloLit) attribute.needsUpdate = true;
    poolColors.needsUpdate = true;
    headLight.glow.needsUpdate = true;
  };
  return {
    group,
    update(timeSeconds: number) {
      let touched = false;
      for (let index = 0; index < signals.length; index += 1) {
        if (disabled[index]) {
          if (shown[index] !== 254) {
            shown[index] = 254;
            touched = true;
            paintDark(index);
          }
          continue;
        }
        // As the vehicle heads: the figure switches at once, the light it casts fades.
        const timing = pedestrianAspectTiming(signals[index], timeSeconds);
        const aspect = PED_ASPECT_ORDER.indexOf(timing.aspect);
        const changed = shown[index] !== aspect;
        if (!changed && settled[index]) continue;
        touched = true;
        const fade = shown[index] === 255 ? 1 : fadeIn(timing.age);
        shown[index] = aspect;
        settled[index] = fade >= 1 ? 1 : 0;
        if (changed) {
          for (let lamp = 0; lamp < lenses.length; lamp += 1) {
            lenses[lamp].setColorAt(index, color.setHex(lamp === aspect ? PED_LIT_COLORS[lamp] : PED_DARK_COLORS[lamp]));
            haloLit[lamp].setX(index, lamp === aspect ? 1 : 0);
          }
        }
        from.copy(litColors[PED_ASPECT_ORDER.indexOf(timing.previous)]).lerp(litColors[aspect], fade);
        poolColors.setXYZ(index, from.r * PED_POOL_INTENSITY, from.g * PED_POOL_INTENSITY, from.b * PED_POOL_INTENSITY);
        headLight.glow.setXYZW(index, from.r, from.g, from.b, PED_LAMP_HEIGHTS[aspect] - PED_HOUSING_Y);
      }
      if (touched) flush();
    },
    setNight(nightFactor: number) {
      const night = Math.min(1, Math.max(0, nightFactor));
      const boost = 1 + (LENS_NIGHT_BOOST - 1) * night;
      for (const material of lensMaterials) material.color.setRGB(boost, boost, boost);
      headLight.night.value = night;
      for (const mesh of [...halos, pools]) {
        (mesh.material as THREE.ShaderMaterial).uniforms.uNight.value = night;
        mesh.visible = night > 0.02;
      }
    },
    setLit(index: number, isLit: boolean) {
      if (index < 0 || index >= signals.length) return;
      const off = isLit ? 0 : 1;
      if (disabled[index] === off) return;
      disabled[index] = off;
      if (off) {
        shown[index] = 254;
        paintDark(index);
        flush();
      } else {
        shown[index] = 255;
      }
    },
  };
}
