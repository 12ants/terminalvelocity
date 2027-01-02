import { describe, expect, it, vi } from 'vitest';
import { createAutoDriveRerouter, MAX_REROUTES, type RouteResolver } from '@/game/vehicles/autoDriveReroute';
import type { BusRouteResult } from '@/game/vehicles/busCorridor';
import {
  autoDriveDestination, createAutoDrive, rerouteAutoDrive, stepAutoDrive,
} from '@/game/vehicles/autoDrive';

const here = { lng: 18.1, lat: 59.3 };
const there = { lng: 18.2, lat: 59.31 };
const route: BusRouteResult = {
  ok: true, path: [{ x: 0, z: 0 }, { x: 0, z: 100 }], lengthMeters: 100, etaSeconds: 10, signalStops: [],
};

/** A planner that answers when told to, and the requests it has had. */
function deferredPlanner() {
  const calls: Array<{ signal: AbortSignal; answer: (result: BusRouteResult) => void; fail: () => void }> = [];
  const resolve = vi.fn<RouteResolver>((_start, _destination, signal) => new Promise((done, failed) => {
    calls.push({ signal, answer: done, fail: () => failed(new Error('offline')) });
  }));
  return { resolve, calls };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('auto drive rerouter', () => {
  it('asks once while an answer is outstanding, and hands that answer on', async () => {
    const planner = deferredPlanner();
    const rerouter = createAutoDriveRerouter(planner.resolve);
    const onAnswer = vi.fn();
    expect(rerouter.request(here, 0.5, there, onAnswer)).toBe('asking');
    expect(rerouter.request(here, 0.5, there, onAnswer)).toBe('already-asking');
    expect(rerouter.pending).toBe(true);
    expect(planner.calls).toHaveLength(1);
    expect(planner.resolve).toHaveBeenCalledWith(here, there, expect.any(AbortSignal), 0.5);
    planner.calls[0].answer(route);
    await settle();
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(route);
    expect(rerouter.pending).toBe(false);
  });

  it('reports a planner that throws as a failed fetch', async () => {
    const planner = deferredPlanner();
    const rerouter = createAutoDriveRerouter(planner.resolve);
    const onAnswer = vi.fn();
    rerouter.request(here, 0.5, there, onAnswer);
    planner.calls[0].fail();
    await settle();
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ ok: false, reason: 'fetch-failed' });
  });

  it('drops the answer to a drive that has ended, and aborts its request', async () => {
    const planner = deferredPlanner();
    const rerouter = createAutoDriveRerouter(planner.resolve);
    const onAnswer = vi.fn();
    rerouter.request(here, 0.5, there, onAnswer);
    rerouter.reset();
    expect(planner.calls[0].signal.aborted).toBe(true);
    planner.calls[0].answer(route);
    await settle();
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('gives one drive a few tries, and a new drive its own', async () => {
    const rerouter = createAutoDriveRerouter(async () => route);
    for (let attempt = 0; attempt < MAX_REROUTES; attempt += 1) {
      expect(rerouter.request(here, 0.5, there, () => {})).toBe('asking');
      await settle();
    }
    expect(rerouter.request(here, 0.5, there, () => {})).toBe('out-of-tries');
    rerouter.reset();
    expect(rerouter.request(here, 0.5, there, () => {})).toBe('asking');
  });
});

describe('rerouteAutoDrive', () => {
  it('drives the new route from its start, at the old pace, to the same kind of end', () => {
    const lost = createAutoDrive('ground', [{ x: 0, z: 0 }, { x: 0, z: 300 }], { y: 2 }, { cruise: 9 });
    // Thrown well off it: lost, and stopped.
    const off = stepAutoDrive(lost, { x: 80, y: 2, z: 50, heading: 0, speed: 0, vy: 0 }, 0);
    expect(off.lost).toBe(true);
    expect(off.controls.brake).toBe(true);

    const back = rerouteAutoDrive(lost, [{ x: 80, z: 50 }, { x: 0, z: 120 }, { x: 0, z: 300 }]);
    expect(back.kind).toBe('ground');
    expect(back.cruise).toBe(9);
    expect(back.startY).toBe(2);
    expect(back.lost).toBe(false);
    expect(back.traveled).toBe(0);
    expect(autoDriveDestination(back)).toEqual(autoDriveDestination(lost));
    const going = stepAutoDrive(back, { x: 80, y: 2, z: 50, heading: -0.85, speed: 0, vy: 0 }, 0);
    expect(going.lost).toBe(false);
    expect(going.controls.brake).toBe(false);
    expect(going.controls.forward).toBeGreaterThan(0);
  });
});
