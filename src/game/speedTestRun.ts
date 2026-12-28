/**
 * The automatic speed test: the game drives itself over the same few stretches every time
 * and records each, so that two reports, from two days or two builds, can be compared. The
 * speed test in the menu (performance/speedTest.ts) measures whatever the player happens to do.
 *
 * It runs in a page of its own. Starting it leaves the first stretch as the place to resume
 * at (saveGame.ts) and reloads: whatever the player was riding, had parked or had streamed in
 * is then not measured, and nothing of the run has to be undone after it. The way back is a
 * second resume, kept in the session until the run is over.
 */
import { TRAFFIC_MODELS } from '@/game/vehicles/trafficVehicles';
import { localToLngLat } from '@/world/geo';
import type { LngLat, LocalPoint } from '@/world/types';
import type { WeatherChoice } from '@/world/render/weather';
import type { BusRouteResult } from '@/game/vehicles/busCorridor';
import type { TerminalVelocityRuntime } from './terminalVelocityRuntime';
import type { UserSettings } from './userSettings';
import { normalizeResume, writeResume, type Resume } from './saveGame';
import { WORLD_ORIGIN } from './worldOrigin';

/** In the session and not for good: a run the phone gave up on is not taken up next week. */
export const SPEED_TEST_RUN_STORAGE_KEY = 'terminalvelocity.speed-test-run.v1';

export interface SpeedTestLeg {
  label: string;
  from: LngLat;
  to: LngLat;
  hour: number;
}

/** Changing one makes every earlier report of it incomparable: add another instead. */
export const SPEED_TEST_LEGS: readonly SpeedTestLeg[] = [
  { label: 'City by day', from: { lng: 18.0590, lat: 59.3345 }, to: { lng: 18.0790, lat: 59.3345 }, hour: 12 },
  // The opening ride's road, through the trees.
  { label: 'Woods by day', from: { lng: 18.141016, lat: 59.322766 }, to: { lng: 18.116762, lat: 59.325716 }, hour: 12 },
  // Where the first report from a phone was made (2026-12-23), and as dark.
  { label: 'City by night', from: { lng: 18.0343, lat: 59.3153 }, to: { lng: 18.0560, lat: 59.3140 }, hour: 23 },
];
export const SPEED_TEST_LEG_SECONDS = 45;
/** One car, always the same, or two reports would differ by what was driven. The sedan it was
 * until 2026-12-28 is gone; reports from before then were made in that. */
const SPEED_TEST_CAR = TRAFFIC_MODELS.findIndex((model) => model.file === 'car_90s_saloon.glb');

/** What the run holds still, over the player's own settings. Never saved. */
export const SPEED_TEST_SETTINGS = {
  weather: 'fair' satisfies WeatherChoice,
  autoTimeOfDay: false,
  cameraMode: 'chase',
  enemies: false,
} as const satisfies Partial<UserSettings>;

const POLL_MS = 500;
/** Longest waited for a place to be built, and to be at the wheel in it. A phone that needs
 * longer is measured anyway, and the report says so. */
const SETTLE_LIMIT_MS = 120_000;
const WHEEL_LIMIT_MS = 30_000;
/** Between the place being ready and the recording, for what comes in just after. */
const BREATHER_MS = 3_000;

/** Leaves the run for the reload that follows, and the way back after it: null is the title
 * screen, for a run a link started (startLink.ts), which left no game. False, with nothing left behind, when the
 * browser stores nothing. */
export function prepareSpeedTestRun(
  session: Pick<Storage, 'setItem' | 'removeItem'>, local: Pick<Storage, 'setItem'>, back: Resume | null,
): boolean {
  try {
    session.setItem(SPEED_TEST_RUN_STORAGE_KEY, JSON.stringify(back));
  } catch {
    return false;
  }
  if (writeResume(local, { place: SPEED_TEST_LEGS[0].from, timeOfDay: SPEED_TEST_LEGS[0].hour })) return true;
  clearSpeedTestRun(session);
  return false;
}

export interface SpeedTestRun {
  /** Where the player is to be put back after it; null is the title screen. */
  back: Resume | null;
}

/** The run this page was loaded for; null when it was loaded for none. Only read, for the reason readResume is. */
export function readSpeedTestRun(session: Pick<Storage, 'getItem'>): SpeedTestRun | null {
  try {
    const raw = session.getItem(SPEED_TEST_RUN_STORAGE_KEY);
    if (!raw) return null;
    const stored: unknown = JSON.parse(raw);
    const back = normalizeResume(stored);
    return back || stored === null ? { back } : null;
  } catch {
    return null;
  }
}

export function clearSpeedTestRun(session: Pick<Storage, 'removeItem'>): void {
  try {
    session.removeItem(SPEED_TEST_RUN_STORAGE_KEY);
  } catch {
    // Nothing was stored either, then.
  }
}

export interface SpeedTestStep {
  leg: number;
  label: string;
  /** Seconds still to record; null while the place is loading, 0 while its picture is timed. */
  left: number | null;
}

type RunRuntime = Pick<TerminalVelocityRuntime,
  'teleportTo' | 'isWorldSettled' | 'isAtWheel' | 'boardNewVehicle' | 'startAutoDrive' | 'stopAutoDrive'
  | 'startSpeedTest' | 'speedTestLeft' | 'finishSpeedTest'>;

export interface SpeedTestRunOptions {
  runtime: RunRuntime;
  resolveRoute: (from: LngLat, to: LngLat, signal: AbortSignal) => Promise<BusRouteResult>;
  setHour: (hour: number) => void;
  onStep: (step: SpeedTestStep) => void;
  /** Milliseconds the page's own first load took, if it was measured. */
  firstLoadMs: number | null;
  signal: AbortSignal;
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) {
    reject(signal.reason);
    return;
  }
  const stop = () => {
    window.clearTimeout(timer);
    reject(signal.reason);
  };
  const timer = window.setTimeout(() => {
    signal.removeEventListener('abort', stop);
    resolve();
  }, ms);
  signal.addEventListener('abort', stop, { once: true });
});

/** Runs every stretch and gives the whole report. Rejects only when it is called off. */
export async function runSpeedTest({
  runtime, resolveRoute, setHour, onStep, firstLoadMs, signal,
}: SpeedTestRunOptions): Promise<string> {
  const until = async (ready: () => boolean, limitMs: number): Promise<boolean> => {
    const deadline = performance.now() + limitMs;
    while (!ready()) {
      if (performance.now() > deadline) return false;
      await sleep(POLL_MS, signal);
    }
    return true;
  };

  /** On the road and along it. Parked as the player happened to face, the car set off into the
   * nearest wall and was measured standing there. */
  const lineUp = ([start, next]: readonly LocalPoint[]): boolean => {
    const { lng, lat } = localToLngLat(WORLD_ORIGIN, start);
    return runtime.teleportTo(lng, lat, Math.atan2(next.x - start.x, next.z - start.z));
  };

  const sections: string[] = [];
  for (const [leg, { label, from, to, hour }] of SPEED_TEST_LEGS.entries()) {
    const notes: string[] = [];
    onStep({ leg, label, left: null });
    setHour(hour);
    const route = await resolveRoute(from, to, signal).catch(() => null);
    signal.throwIfAborted();
    const start = route?.ok ? localToLngLat(WORLD_ORIGIN, route.path[0]) : from;
    const asked = performance.now();
    if (!runtime.teleportTo(start.lng, start.lat)) notes.push('Could not be moved there.');
    const settled = await until(runtime.isWorldSettled, SETTLE_LIMIT_MS);
    const took = `${((performance.now() - asked) / 1000).toFixed(1)} s`;
    notes.push(settled ? `Place ready after ${took}` : `Place still loading after ${took}`);

    // The first stretch is arrived at on foot; the car comes along to the others.
    if (!runtime.isAtWheel()) await runtime.boardNewVehicle('traffic', SPEED_TEST_CAR).catch(() => false);
    const atWheel = await until(runtime.isAtWheel, WHEEL_LIMIT_MS);
    // Not told of the traffic lights: when one is red differs from run to run.
    if (!route?.ok) notes.push('No route was found, so it stood still.');
    else if (!atWheel || !lineUp(route.path) || !runtime.startAutoDrive(route.path)) notes.push('The car would not drive, so it stood still.');
    await sleep(BREATHER_MS, signal);

    runtime.startSpeedTest(SPEED_TEST_LEG_SECONDS);
    let report: string | null = null;
    while (report === null) {
      await sleep(POLL_MS, signal);
      const left = runtime.speedTestLeft();
      if (left === null) report = runtime.finishSpeedTest();
      else onStep({ leg, label, left: Math.ceil(left) });
    }
    runtime.stopAutoDrive();
    sections.push([`== ${label} ==`, ...notes, report].join('\n'));
  }
  return [
    'Terminal Velocity automatic speed test',
    ...(firstLoadMs === null ? [] : [`First load ${(firstLoadMs / 1000).toFixed(1)} s`]),
    '',
    sections.join('\n\n'),
  ].join('\n');
}
