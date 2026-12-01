/**
 * Where trains stop, and how a train moves along its run: the stations by the line, and a
 * timeline that brakes into each, waits there and pulls away.
 *
 * A timeline maps `u`, the seconds since the train's front passed its run's anchor
 * (trainNetwork.ts), to where its front is along the run. Every train on a run follows the
 * same timeline a headway apart, so where any of them is stays a function of the clock alone
 * (trainTimetable.ts) and no two ever meet. Its zero is at the anchor, so a rebuild that
 * grows a run past a far stop leaves the trains near the anchor where they were.
 *
 * Pure: no THREE, no world state.
 */
import type { LocalPoint, WorldLabel } from '@/world/types';
import type { TrainRun } from './trainNetwork';
import type { TrainSpec } from './trainTimetable';

/** Metres a second, each second, speeding up and braking: a commuter train's comfortable
 * service rate. */
export const TRAIN_ACCELERATION = 0.7;
/** Seconds a train stands at a station. */
export const STATION_DWELL = 20;
/** A station point this far from a line is that line's: a mapped station is often its
 * building, a platform's width and a forecourt off the track. */
const STATION_REACH = 80;
/** Two stations closer than this along a line are one stop: the same station mapped as a
 * building and as an entrance, or as a station and a halt. */
const STOP_MERGE = 150;

export interface RailwayStation {
  name: string;
  point: LocalPoint;
}

/** The map's railway stations, from its points of interest (the provider keeps OpenMapTiles'
 * `poi` class as a label's detail). */
export function railwayStations(labels: readonly WorldLabel[]): RailwayStation[] {
  return labels
    .filter((label) => label.category === 'POI' && label.detail === 'railway')
    .map((label) => ({ name: label.text, point: label.point }));
}

export interface TrainStop {
  name: string;
  /** Where the train's front comes to rest, along the run: its middle at the station. */
  front: number;
}

/** The stops on a run, in order along it: each station within reach of it, where a train
 * `length` long stands with its middle by the station. */
export function stopsOnRun(run: TrainRun, stations: readonly RailwayStation[], length: number): TrainStop[] {
  const found: Array<{ name: string; along: number }> = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of run.points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
  }
  for (const station of stations) {
    // Most stations are nowhere near most runs: kept off the walk along every segment.
    const { x, z } = station.point;
    if (x < minX - STATION_REACH || x > maxX + STATION_REACH || z < minZ - STATION_REACH || z > maxZ + STATION_REACH) continue;
    let best = Infinity;
    let along = 0;
    for (let index = 1; index < run.points.length; index += 1) {
      const a = run.points[index - 1];
      const b = run.points[index];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 1e-12 ? Math.min(1, Math.max(0, ((station.point.x - a.x) * dx + (station.point.z - a.z) * dz) / lengthSq)) : 0;
      const distance = Math.hypot(a.x + dx * t - station.point.x, a.z + dz * t - station.point.z);
      if (distance < best) {
        best = distance;
        along = run.distances[index - 1] + t * Math.sqrt(lengthSq);
      }
    }
    if (best <= STATION_REACH) found.push({ name: station.name, along });
  }
  found.sort((a, b) => a.along - b.along);
  const stops: TrainStop[] = [];
  let last = -Infinity;
  for (const station of found) {
    if (station.along - last < STOP_MERGE) continue;
    last = station.along;
    stops.push({ name: station.name, front: station.along + length / 2 });
  }
  return stops;
}

export interface TrainTimeline {
  /** Where the front is along the run, `u` seconds after it passed the anchor. */
  frontAt(u: number): number;
  /** When the front reaches `along` (arrives, at a stop), in the same seconds. */
  timeAt(along: number): number;
  /** The stop a train stands at `u` seconds after passing the anchor, or null if moving. */
  atStop(u: number): TrainStop | null;
  /** Its stops, in order along the run. */
  stops: readonly TrainStop[];
}

type Phase =
  | { kind: 'cruise'; u0: number; u1: number; s0: number; speed: number }
  | { kind: 'accel'; u0: number; u1: number; s0: number }
  | { kind: 'brake'; u0: number; u1: number; s1: number }
  | { kind: 'dwell'; u0: number; u1: number; s0: number; stop: TrainStop };

/** A train's timeline over a run's stops (in order along it). */
export function buildTrainTimeline(run: TrainRun, stops: readonly TrainStop[], spec: TrainSpec): TrainTimeline {
  const speed = spec.speed;
  const a = TRAIN_ACCELERATION;
  if (!stops.length) {
    const anchor = run.anchor.along;
    return {
      frontAt: (u) => anchor + speed * u,
      timeAt: (along) => (along - anchor) / speed,
      atStop: () => null,
      stops: [],
    };
  }

  // Built from the arrival at the first stop, time 0, then moved to the anchor's.
  const phases: Phase[] = [];
  let u = 0;
  for (let index = 0; index < stops.length; index += 1) {
    const stop = stops[index];
    phases.push({ kind: 'dwell', u0: u, u1: u + STATION_DWELL, s0: stop.front, stop });
    u += STATION_DWELL;
    const next = stops[index + 1];
    if (!next) break;
    const gap = next.front - stop.front;
    // Up to speed, along at it, and down again; between stops too close for that, up and
    // straight back down again at the peak the gap allows.
    const peak = Math.min(speed, Math.sqrt(a * gap));
    const rampTime = peak / a;
    const rampLength = (peak * peak) / (2 * a);
    phases.push({ kind: 'accel', u0: u, u1: u + rampTime, s0: stop.front });
    u += rampTime;
    const cruise = gap - 2 * rampLength;
    if (cruise > 1e-9) {
      phases.push({ kind: 'cruise', u0: u, u1: u + cruise / peak, s0: stop.front + rampLength, speed: peak });
      u += cruise / peak;
    }
    phases.push({ kind: 'brake', u0: u, u1: u + rampTime, s1: next.front });
    u += rampTime;
  }
  const first = stops[0].front;
  const last = stops[stops.length - 1].front;
  const fullRamp = speed / a;
  const fullRampLength = (speed * speed) / (2 * a);
  const leaveAt = u;

  /** In the timeline's own seconds, from the arrival at the first stop. */
  const frontAtBase = (time: number): number => {
    if (time < 0) {
      // Coming in at speed, braking for the first stop over its last stretch.
      const before = -time;
      return before <= fullRamp ? first - 0.5 * a * before * before : first - fullRampLength - speed * (before - fullRamp);
    }
    if (time >= leaveAt) {
      // Pulling away from the last stop, then on at speed.
      const after = time - leaveAt;
      return after <= fullRamp ? last + 0.5 * a * after * after : last + fullRampLength + speed * (after - fullRamp);
    }
    const phase = phaseAt(phases, time);
    const into = time - phase.u0;
    switch (phase.kind) {
      case 'dwell': return phase.s0;
      case 'accel': return phase.s0 + 0.5 * a * into * into;
      case 'cruise': return phase.s0 + phase.speed * into;
      case 'brake': {
        const left = phase.u1 - time;
        return phase.s1 - 0.5 * a * left * left;
      }
    }
  };

  const timeAtBase = (along: number): number => {
    if (along <= first) {
      const short = first - along;
      return short <= fullRampLength ? -Math.sqrt((2 * short) / a) : -(fullRamp + (short - fullRampLength) / speed);
    }
    if (along >= last) {
      const past = along - last;
      return leaveAt + (past <= fullRampLength ? Math.sqrt((2 * past) / a) : fullRamp + (past - fullRampLength) / speed);
    }
    for (const phase of phases) {
      switch (phase.kind) {
        case 'dwell':
          if (Math.abs(along - phase.s0) < 1e-9) return phase.u0;
          break;
        case 'accel': {
          const end = phase.s0 + 0.5 * a * (phase.u1 - phase.u0) ** 2;
          if (along >= phase.s0 && along <= end) return phase.u0 + Math.sqrt((2 * (along - phase.s0)) / a);
          break;
        }
        case 'cruise': {
          const end = phase.s0 + phase.speed * (phase.u1 - phase.u0);
          if (along >= phase.s0 && along <= end) return phase.u0 + (along - phase.s0) / phase.speed;
          break;
        }
        case 'brake': {
          const start = phase.s1 - 0.5 * a * (phase.u1 - phase.u0) ** 2;
          if (along >= start && along <= phase.s1) return phase.u1 - Math.sqrt((2 * (phase.s1 - along)) / a);
          break;
        }
      }
    }
    return leaveAt;
  };

  const zero = timeAtBase(run.anchor.along);
  return {
    frontAt: (time) => frontAtBase(time + zero),
    timeAt: (along) => timeAtBase(along) - zero,
    atStop: (time) => {
      const base = time + zero;
      if (base < 0 || base >= leaveAt) return null;
      const phase = phaseAt(phases, base);
      return phase.kind === 'dwell' ? phase.stop : null;
    },
    stops,
  };
}

function phaseAt(phases: readonly Phase[], time: number): Phase {
  let lo = 0;
  let hi = phases.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (phases[mid].u0 <= time) lo = mid;
    else hi = mid - 1;
  }
  return phases[lo];
}
