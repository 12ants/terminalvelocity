/**
 * Traffic lights: what colour each lens is showing right now, and the light it throws. Where
 * they stand is crossingSignals.ts's, and what they look like trafficLightMeshes.ts's.
 *
 * The cycle is pure arithmetic over a shared clock (resolveSignalAspect) rather than per
 * junction state, so nothing has to be ticked, nothing drifts, and a junction that was
 * off screen for a minute shows the right aspect the instant it comes back.
 */
import * as THREE from 'three';

import type { LocalPoint } from '@/world/types';
import type { LampLightSource } from '@/world/props/lampLightMap';
import type { StopLine } from './roadMarkings';
import { wrapAngle } from '@/world/angle';

export type SignalAspect = 'red' | 'amber' | 'green';

/** One mast on a crossing's refuge island: a head for each direction of traffic, and under
 * them a walk signal for the walkers waiting at either kerb. */
export interface TrafficSignal {
  /** Stable prop id matching registerWorldProps.ts, assigned when the street layer finalizes signals. */
  id?: string;
  x: number;
  z: number;
  /** Height of the surface the mast stands on — see BusStopPlacement's own `y`. */
  y?: number;
  /** Yaw of the front head, along the street; the other faces back the other way. */
  yaw: number;
  /** At a junction, which of its two opposed phases this street runs in: exactly half a
   * cycle apart, which is what makes crossing traffic red while this street is green.
   * Absent at a crossing on its own, which runs its own cycle. */
  group?: 0 | 1;
  /** Seconds this junction's cycle is shifted by, so neighbouring junctions don't all
   * change together. Derived from position, so it is stable across rebuilds. */
  offsetSeconds: number;
  /** The lines traffic waits at for it, one for each approach it controls. */
  stops: readonly StopLine[];
}

export type WalkAspect = 'red' | 'green';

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
export interface AspectTiming<T extends string> {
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

export function signalAspectTiming(signal: TrafficSignal, timeSeconds: number): AspectTiming<SignalAspect> {
  return signal.group === undefined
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

/** What a mast's walk signals are showing at `timeSeconds`. Pure clock function. At a
 * mid-block crossing, red whenever vehicles have green or amber plus both all-red gaps; at
 * a junction, green for the first JUNCTION_WALK_SECONDS of the phase of the traffic running
 * alongside, so never while the traffic it crosses, the mast's own, has anything but red. */
export function resolveWalkAspect(signal: Pick<TrafficSignal, 'offsetSeconds' | 'group'>, timeSeconds: number): WalkAspect {
  return walkAspectTiming(signal, timeSeconds).aspect;
}

const CROSSING_WALK_START = CROSSING_VEHICLE_GREEN_SECONDS + CROSSING_VEHICLE_AMBER_SECONDS + CROSSING_ALL_RED_BEFORE_WALK;

export function walkAspectTiming(
  signal: Pick<TrafficSignal, 'offsetSeconds' | 'group'>,
  timeSeconds: number,
): AspectTiming<WalkAspect> {
  const [phase, walkStart, walk] = signal.group !== undefined
    ? [groupPhase(signal.offsetSeconds, (1 - signal.group) as 0 | 1, timeSeconds), 0, JUNCTION_WALK_SECONDS]
    : [crossingCyclePhase(signal.offsetSeconds, timeSeconds), CROSSING_WALK_START, CROSSING_WALK_SECONDS];
  if (phase >= walkStart && phase < walkStart + walk) return { aspect: 'green', previous: 'red', age: phase - walkStart };
  const sinceWalk = phase - walkStart - walk;
  return { aspect: 'red', previous: 'green', age: sinceWalk >= 0 ? sinceWalk : sinceWalk + SIGNAL_CYCLE_SECONDS };
}

/** A stop line on a route, how far along it, and the light traffic waits for there. */
export interface RouteSignalStop {
  traveledMeters: number;
  signal: TrafficSignal;
}

/** How close to a stop line a route leg must run, and how closely their headings must agree,
 * for the route to be the traffic that waits at it. The route follows the street's own
 * centreline or its own lane of it, so a few metres is only for that and its smoothing. */
const ROUTE_STOP_TOLERANCE = 5;
const ROUTE_STOP_AXIS_TOLERANCE = 0.4;

/** Two stop lines of one junction this close together along a route are the same wait. */
const SAME_STOP_METRES = 4;

/** Every stop line `path` comes up to, in the order it reaches them. A line only takes the
 * leg heading its own way: the other direction's lies on the crossing's far side. */
export function findRouteSignalStops(path: LocalPoint[], signals: readonly TrafficSignal[]): RouteSignalStop[] {
  if (path.length < 2 || !signals.length) return [];
  // The leg nearest each line, not the first in reach: a bus's route has a point every
  // metre, and the first of those stopped it a tolerance short.
  const nearest = new Map<StopLine, RouteSignalStop & { distance: number; askew: number }>();
  let cumulative = 0;
  for (let index = 1; index < path.length; index += 1) {
    const from = path[index - 1];
    const to = path[index];
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const legLength = Math.hypot(dx, dz);
    if (legLength > 0) {
      const heading = Math.atan2(dx, dz);
      for (const signal of signals) {
        for (const line of signal.stops) {
          const askew = Math.abs(wrapAngle(Math.atan2(line.dirX, line.dirZ) - heading));
          if (askew > ROUTE_STOP_AXIS_TOLERANCE) continue;
          const t = Math.min(1, Math.max(0, ((line.x - from.x) * dx + (line.z - from.z) * dz) / (legLength * legLength)));
          const distance = Math.hypot(line.x - from.x - dx * t, line.z - from.z - dz * t);
          if (distance > ROUTE_STOP_TOLERANCE || distance >= (nearest.get(line)?.distance ?? Infinity)) continue;
          nearest.set(line, { traveledMeters: cumulative + t * legLength, signal, distance, askew });
        }
      }
    }
    cumulative += legLength;
  }
  // Where two streets meet at a slant, the crossing one's line can pass for the route's own.
  // The two are never green together, and a route that waited for both stood there for good:
  // of such a pair, only the one square to the route counts.
  const stops: Array<RouteSignalStop & { askew: number }> = [];
  for (const stop of [...nearest.values()].sort((a, b) => a.traveledMeters - b.traveledMeters)) {
    const last = stops[stops.length - 1];
    const conflicting = last && stop.traveledMeters - last.traveledMeters < SAME_STOP_METRES
      && last.signal.offsetSeconds === stop.signal.offsetSeconds && last.signal.group !== stop.signal.group;
    if (!conflicting) stops.push(stop);
    else if (stop.askew < last.askew) stops[stops.length - 1] = stop;
  }
  return stops.map(({ traveledMeters, signal }) => ({ traveledMeters, signal }));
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

/** The colours a lens is lit in. */
export const SIGNAL_LIT_HEX: Record<SignalAspect, number> = { red: 0xff2d1c, amber: 0xffab1f, green: 0x2bff62 };
const SIGNAL_LIT: Record<SignalAspect, THREE.Color> = {
  red: new THREE.Color(SIGNAL_LIT_HEX.red),
  amber: new THREE.Color(SIGNAL_LIT_HEX.amber),
  green: new THREE.Color(SIGNAL_LIT_HEX.green),
};

/** The pavement a signal mast takes (pavementOccupancy.ts): the pole, the heads' housings
 * hung off it, and a walker at the push button. */
export const SIGNAL_FOOTPRINT = 0.45;
/** How tall a signal mast stands, for a scattered tree's crown to keep clear of. */
export const SIGNAL_TOP = 4.2;
/** The middle of a vehicle head, up from the mast's foot: its amber lens. */
export const SIGNAL_HEAD_HEIGHT = 3.45;
/** The face of a vehicle head, out from the pole's axis. */
export const SIGNAL_FACE_OUT = 0.42;

/** How long the cast light takes to cross from one colour to the next. The lens itself
 * switches at once, as an LED head does; the light it throws on wet asphalt and on its
 * own housing settles over a moment, which is what reads as light rather than paint. */
export const SIGNAL_LIGHT_FADE_SECONDS = 0.35;

/** 0 at the change, 1 once the fade is over, eased. */
export function fadeIn(age: number): number {
  const t = Math.min(1, Math.max(0, age / SIGNAL_LIGHT_FADE_SECONDS));
  return t * t * (3 - 2 * t);
}

/**
 * The colour of the light a head casts at `timeSeconds`, into `target`: the aspect's,
 * crossed from the one before over SIGNAL_LIGHT_FADE_SECONDS: what the real light in the
 * nearest heads (lampLightRig.ts) shows.
 */
export function signalLightColor(signal: TrafficSignal, timeSeconds: number, target: THREE.Color): THREE.Color {
  const timing = signalAspectTiming(signal, timeSeconds);
  return target.copy(SIGNAL_LIT[timing.previous]).lerp(SIGNAL_LIT[timing.aspect], fadeIn(timing.age));
}

/** How far a traffic light throws its colour along the street, either way. */
export const SIGNAL_SPILL_RADIUS = 11;
/** The pool in front of each vehicle head: a lens throws its light out over the lane it
 * faces and nothing to its sides, so there is one each way along the street, meeting at the
 * mast, rather than one all round it. */
const HEAD_POOL = { out: 4.4, along: SIGNAL_SPILL_RADIUS - 4.4, across: 5, intensity: 1.1 } as const;
/** And in front of each walk signal, across the street: smaller, lower and dimmer, over the
 * stripes the walkers it speaks to are about to walk. */
const WALK_POOL = { out: 2.6, along: 4, across: 3.2, intensity: 0.5 } as const;

/** The id a mast's walk signals' light goes by in the lamp light map, beside the mast's own. */
export const walkSpillId = (id: string) => `${id}:walk`;

interface SpillColor { r: number; g: number; b: number }
const spillColor = (aspect: SignalAspect, intensity: number): SpillColor => {
  const { r, g, b } = SIGNAL_LIT[aspect];
  return { r: r * intensity, g: g * intensity, b: b * intensity };
};

/** The light a mast's vehicle heads and its walk signals cast at `timeSeconds`, in the units
 * of the lamp light map (lampLightMap.ts). Without the fade: the map changes once a change. */
export function trafficSignalSpill(signal: TrafficSignal, timeSeconds: number): { heads: SpillColor; walk: SpillColor } {
  return {
    heads: spillColor(resolveSignalAspect(signal, timeSeconds), HEAD_POOL.intensity),
    walk: spillColor(resolveWalkAspect(signal, timeSeconds), WALK_POOL.intensity),
  };
}

/** A pool in front of each lit face of each traffic light, in the colour it shows at
 * `timeSeconds`; the binding's `recolor` changes them when the light does. */
export function trafficSignalSpillSources(signals: readonly TrafficSignal[], timeSeconds: number): LampLightSource[] {
  return signals.flatMap((signal) => {
    const { heads, walk } = trafficSignalSpill(signal, timeSeconds);
    const pool = (face: number, { out, along, across }: typeof HEAD_POOL | typeof WALK_POOL, id: string | undefined, color: SpillColor): LampLightSource => {
      const x = Math.sin(signal.yaw + (face * Math.PI) / 2);
      const z = Math.cos(signal.yaw + (face * Math.PI) / 2);
      return {
        ...(id ? { id } : {}),
        x: signal.x + x * out,
        z: signal.z + z * out,
        y: signal.y ?? 0,
        radius: along,
        oval: { x, z, across },
        ...color,
      };
    };
    const walkId = signal.id && walkSpillId(signal.id);
    return [
      pool(0, HEAD_POOL, signal.id, heads), pool(2, HEAD_POOL, signal.id, heads),
      pool(1, WALK_POOL, walkId, walk), pool(3, WALK_POOL, walkId, walk),
    ];
  });
}

/** Where on the road a head's light is aimed, out from the mast (lampLightRig.ts). */
const SIGNAL_LIGHT_REACH = 5;

/** Where the light of a mast's front head (`side` 1) or the one on its back (-1) comes from:
 * the middle of its face, a hand's breadth out in front of it so its own housing never
 * shades what it lights. */
export function signalLightPosition(signal: TrafficSignal, side: number): { x: number; y: number; z: number } {
  const out = (SIGNAL_FACE_OUT + 0.25) * side;
  return {
    x: signal.x + Math.sin(signal.yaw) * out,
    y: (signal.y ?? 0) + SIGNAL_HEAD_HEIGHT,
    z: signal.z + Math.cos(signal.yaw) * out,
  };
}

/** Where on the ground that light is aimed: out over the lane it faces. */
export function signalLightAim(signal: TrafficSignal, side: number): { x: number; y: number; z: number } {
  return {
    x: signal.x + Math.sin(signal.yaw) * SIGNAL_LIGHT_REACH * side,
    y: signal.y ?? 0,
    z: signal.z + Math.cos(signal.yaw) * SIGNAL_LIGHT_REACH * side,
  };
}
