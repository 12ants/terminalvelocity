import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSpeedTestRun, prepareSpeedTestRun, readSpeedTestRun, runSpeedTest, SPEED_TEST_LEGS, SPEED_TEST_LEG_SECONDS,
  type SpeedTestStep,
} from '@/game/speedTestRun';
import { readResume } from '@/game/saveGame';

const BACK = { place: { lng: 2.35, lat: 48.85 }, timeOfDay: 20.5, vehicle: 'helicopter' as const };

describe('the automatic speed test', () => {
  beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); sessionStorage.clear(); });
  afterEach(() => { vi.useRealTimers(); });

  /** A game whose places take `buildMs` to stand and whose recordings take two looks. */
  const game = ({ buildMs = 2_000, drives = true } = {}) => {
    let builtAt = 0;
    let seated = false;
    let looks = 0;
    return {
      teleportTo: vi.fn((_lng: number, _lat: number, heading?: number) => {
        if (heading === undefined) builtAt = performance.now() + buildMs;
        return true;
      }),
      isWorldSettled: () => performance.now() >= builtAt,
      isAtWheel: () => seated,
      boardNewVehicle: vi.fn(async () => { seated = drives; return drives; }),
      startAutoDrive: vi.fn(() => true),
      stopAutoDrive: vi.fn(),
      startSpeedTest: vi.fn(() => { looks = 0; }),
      speedTestLeft: () => { looks += 1; return looks > 2 ? null : 20.2; },
      finishSpeedTest: vi.fn(() => 'the numbers'),
    };
  };
  const start = (runtime: ReturnType<typeof game>, routed = true) => {
    const steps: SpeedTestStep[] = [];
    const setHour = vi.fn();
    const controller = new AbortController();
    const run = runSpeedTest({
      runtime, setHour, signal: controller.signal, firstLoadMs: 8_240, onStep: (step) => steps.push(step),
      resolveRoute: async () => (routed
        ? { ok: true, path: [{ x: 0, z: 0 }, { x: 900, z: 0 }], lengthMeters: 900, etaSeconds: 70, signalStops: [] }
        : { ok: false, reason: 'fetch-failed' }),
    });
    return { run, steps, setHour, controller };
  };

  it('drives every stretch at its own hour, in the one car, and reports them together', async () => {
    const runtime = game();
    const { run, steps, setHour } = start(runtime);
    await vi.runAllTimersAsync();
    const report = await run;
    expect(setHour.mock.calls.map(([hour]) => hour)).toEqual(SPEED_TEST_LEGS.map(({ hour }) => hour));
    expect(runtime.boardNewVehicle).toHaveBeenCalledOnce();
    expect(runtime.startAutoDrive).toHaveBeenCalledTimes(SPEED_TEST_LEGS.length);
    // Lined up with the road, which here runs along +x, before it sets off.
    expect(runtime.teleportTo).toHaveBeenLastCalledWith(expect.any(Number), expect.any(Number), Math.PI / 2);
    expect(runtime.startSpeedTest).toHaveBeenCalledWith(SPEED_TEST_LEG_SECONDS);
    expect(report).toMatch(/^Terminal Velocity automatic speed test\nFirst load 8\.2 s/);
    for (const { label } of SPEED_TEST_LEGS) expect(report).toContain(`== ${label} ==\nPlace ready after 2.0 s\nthe numbers`);
    expect(steps[0]).toEqual({ leg: 0, label: 'City by day', left: null });
    expect(steps).toContainEqual({ leg: 2, label: 'City by night', left: 21 });
  });

  it('measures all the same, and says so, where the place, the route or the car will not come', async () => {
    const slow = start(game({ buildMs: 1e9 }));
    await vi.runAllTimersAsync();
    expect(await slow.run).toContain('Place still loading after 120');
    const lost = start(game(), false);
    await vi.runAllTimersAsync();
    expect(await lost.run).toContain('No route was found, so it stood still.\nthe numbers');
    const onFoot = start(game({ drives: false }));
    await vi.runAllTimersAsync();
    expect(await onFoot.run).toContain('The car would not drive');
  });

  it('stops when it is called off', async () => {
    const runtime = game();
    const { run, controller } = start(runtime);
    const ended = expect(run).rejects.toBeDefined();
    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();
    await ended;
    await vi.runAllTimersAsync();
    expect(runtime.startSpeedTest).not.toHaveBeenCalled();
  });

  it('is left for the reload with the way back, and forgotten after it', () => {
    expect(readSpeedTestRun(sessionStorage)).toBeNull();
    expect(prepareSpeedTestRun(sessionStorage, localStorage, BACK)).toBe(true);
    expect(readResume(localStorage)).toEqual({ place: SPEED_TEST_LEGS[0].from, timeOfDay: 12 });
    expect(readSpeedTestRun(sessionStorage)).toEqual({ back: BACK });
    clearSpeedTestRun(sessionStorage);
    expect(readSpeedTestRun(sessionStorage)).toBeNull();
  });

  it('leaves nothing behind when the browser will not store it', () => {
    const refusing = { setItem: () => { throw new Error('full'); } };
    expect(prepareSpeedTestRun(sessionStorage, refusing, BACK)).toBe(false);
    expect(readSpeedTestRun(sessionStorage)).toBeNull();
  });
});
