import { describe, expect, it } from 'vitest';
import {
  ALIGHT_KERB_END, alightSeconds, alightSpeed, alightStepDown, alightWalkProgress, planAlightRoute,
  sampleAlightPath, sampleAlightRoute,
} from '@/game/vehicles/alightPath';
import { advanceBusLifecycle, createBusLifecycle, type BusLifecycleState } from '@/game/vehicles/busLifecycle';
import { BUS_DIMENSIONS } from '@/game/vehicles/busGeometry';
import { CHARACTER } from '@/game/gameplayConfig';

/** The body's radius, which has to fit through the doorway either side of the walk. */
const CHARACTER_RADIUS = CHARACTER.radius;

describe('sampleAlightPath', () => {
  it('starts at the passenger seat and ends outside the kerb-side door', () => {
    expect(sampleAlightPath(0)).toEqual({ x: 0.88, z: -4.35 });
    expect(sampleAlightPath(1)).toEqual(ALIGHT_KERB_END);
  });

  it('starts wherever the rider stood without snapping back to the seat', () => {
    const riderPosition = { x: -0.4, z: 1.25 };
    expect(sampleAlightPath(0, riderPosition)).toEqual(riderPosition);
    const firstStep = sampleAlightPath(0.001, riderPosition);
    expect(Math.hypot(firstStep.x - riderPosition.x, firstStep.z - riderPosition.z)).toBeLessThan(0.001);
    expect(sampleAlightPath(1, riderPosition)).toEqual(ALIGHT_KERB_END);
  });

  it('clamps progress and moves continuously', () => {
    expect(sampleAlightPath(-1)).toEqual(sampleAlightPath(0));
    expect(sampleAlightPath(2)).toEqual(sampleAlightPath(1));
    const before = sampleAlightPath(0.499);
    const after = sampleAlightPath(0.501);
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeLessThan(0.05);
  });
});

/** The whole walk from `start`, in `steps` even slices of progress. */
function walk(start: { x: number; z: number }, startHeading = 0, steps = 200) {
  const route = planAlightRoute(start, startHeading);
  return { route, poses: Array.from({ length: steps + 1 }, (_, index) => sampleAlightRoute(route, index / steps)) };
}

const DOOR_BACK = BUS_DIMENSIONS.doorBackZ;
const DOOR_FRONT = BUS_DIMENSIONS.doorFrontZ;

describe('planAlightRoute', () => {
  it('heads straight for the door from either side of it, never away from it first', () => {
    // Ahead of the door (toward the front) and behind it: z only ever closes on the door.
    for (const start of [{ x: 0.3, z: 3.2 }, { x: -0.2, z: -0.9 }, { x: 0.4, z: -4.6 }]) {
      const { poses } = walk(start);
      const doorZ = (DOOR_BACK + DOOR_FRONT) / 2;
      const sign = Math.sign(start.z - doorZ);
      // Up to the door: outside it the walk turns along the pavement, which is another matter.
      for (let index = 1; index < poses.length && poses[index].x > -1.26; index += 1) {
        const closing = sign * (poses[index - 1].z - poses[index].z);
        expect(closing, `step ${index} from z=${start.z}`).toBeGreaterThanOrEqual(-1e-9);
      }
    }
  });

  it('goes out through the doorway, not through the bodywork either side of it', () => {
    for (const start of [{ x: 0.5, z: 3.5 }, { x: -0.5, z: -1.4 }, { x: 0, z: -5 }]) {
      const { poses } = walk(start, 0, 2000);
      // Where the walk crosses the door line, it is inside the door's length with room for
      // the body either side.
      const crossing = poses.find((pose) => pose.x <= -1.26)!;
      expect(crossing.z).toBeGreaterThan(DOOR_BACK + CHARACTER_RADIUS);
      expect(crossing.z).toBeLessThan(DOOR_FRONT - CHARACTER_RADIUS);
    }
  });

  it('keeps walking through the corners instead of stopping at them', () => {
    const { poses } = walk({ x: 0.4, z: 3 });
    // Away from the very start and end, every slice moves the rider on.
    for (let index = 20; index < poses.length - 20; index += 1) {
      const step = Math.hypot(poses[index].x - poses[index - 1].x, poses[index].z - poses[index - 1].z);
      expect(step, `slice ${index}`).toBeGreaterThan(0.004);
    }
  });

  it('faces the way the rider is walking: out through the door, then along the pavement', () => {
    const { poses } = walk({ x: 0.3, z: 2.5 }, 0, 400);
    for (let index = 100; index < poses.length - 5; index += 1) {
      const dx = poses[index + 1].x - poses[index].x;
      const dz = poses[index + 1].z - poses[index].z;
      const length = Math.hypot(dx, dz);
      if (length < 1e-6) continue;
      const facing = Math.sin(poses[index].heading) * dx / length + Math.cos(poses[index].heading) * dz / length;
      expect(facing, `slice ${index}`).toBeGreaterThan(0.9);
    }
    // Through the door line facing out of it, toward -x...
    const crossing = poses.find((pose) => pose.x <= -1.26)!;
    expect(Math.sin(crossing.heading)).toBeLessThan(-0.9);
    // ...and set down facing the front of the bus, so the camera behind is out on the kerb.
    const last = poses[poses.length - 1];
    expect(Math.cos(last.heading)).toBeCloseTo(1, 2);
  });

  it('turns from the facing the rider had, the short way round', () => {
    // Facing the back of the bus (pi) with the door behind them: no spin through the front.
    const { poses } = walk({ x: 0, z: -0.8 }, Math.PI, 400);
    expect(poses[0].heading).toBeCloseTo(Math.PI, 6);
    let turned = 0;
    for (let index = 1; index < poses.length; index += 1) {
      turned += Math.abs(Math.atan2(
        Math.sin(poses[index].heading - poses[index - 1].heading),
        Math.cos(poses[index].heading - poses[index - 1].heading),
      ));
    }
    // From facing the back, a quarter turn to the door and a quarter more along the
    // pavement, a little over for the corners; never the extra half turn the long way
    // round the first one would add.
    expect(turned).toBeLessThan(Math.PI * 1.25);
  });

  it('takes as long as its length needs, within bounds', () => {
    const far = planAlightRoute({ x: 0.3, z: 3.5 });
    const near = planAlightRoute({ x: 0, z: -2.2 });
    expect(far.length).toBeGreaterThan(near.length);
    expect(alightSeconds(far)).toBeGreaterThan(alightSeconds(near));
    expect(alightSeconds(near)).toBeGreaterThanOrEqual(1.2);
    expect(alightSeconds(far)).toBeLessThanOrEqual(5);
  });

  it('starts and stops the legs with the body', () => {
    const route = planAlightRoute({ x: 0.3, z: 2 });
    expect(alightSpeed(route, 0)).toBe(0);
    expect(alightSpeed(route, 1)).toBe(0);
    expect(alightSpeed(route, 0.5)).toBeGreaterThan(1.5);
    expect(alightSpeed(route, 0.5)).toBeLessThan(4.5);
  });

  it('steps down only through the door', () => {
    expect(alightStepDown({ x: 0, z: 2 })).toBe(0);
    expect(alightStepDown({ x: -0.9, z: -2.2 })).toBe(0);
    expect(alightStepDown({ x: -1.7, z: -2.2 })).toBeGreaterThan(0);
    expect(alightStepDown(ALIGHT_KERB_END)).toBe(1);
  });
});

describe('alightWalkProgress', () => {
  it('places nothing outside the walk', () => {
    expect(alightWalkProgress('driving', { phase: 'braking', alightProgress: 0 })).toBeNull();
    expect(alightWalkProgress('waiting', { phase: 'waiting', alightProgress: 1 })).toBeNull();
    expect(alightWalkProgress('waiting', { phase: 'departing', alightProgress: 1 })).toBeNull();
  });

  it('follows the walk while it runs', () => {
    expect(alightWalkProgress('door-opening', { phase: 'alighting', alightProgress: 0 })).toBe(0);
    expect(alightWalkProgress('alighting', { phase: 'alighting', alightProgress: 0.4 })).toBe(0.4);
  });

  it('places the tick the walk finishes in at the kerb end', () => {
    expect(alightWalkProgress('alighting', { phase: 'waiting', alightProgress: 1 })).toBe(1);
  });

  it('leaves the player outside the bus on the tick the lifecycle hands them to foot', () => {
    // Drive the real lifecycle tick by tick, the way the runtime does, and take the pose
    // of the tick whose phase turns `waiting` — the one the runtime sets foot mode in.
    const dt = 1 / 60;
    let state: BusLifecycleState = { ...createBusLifecycle(), phase: 'door-opening' };
    const rider = { x: 0.16, z: -4.35 };
    let handedOver: { x: number; z: number } | null = null;
    for (let tick = 0; tick < 600 && !handedOver; tick += 1) {
      const previous = state.phase;
      state = advanceBusLifecycle(state, {
        dt, speed: 0, doorOpenFraction: 1, stopReached: true, requestedStop: false, busOffscreen: false,
      });
      const progress = alightWalkProgress(previous, state);
      if (state.phase === 'waiting' && previous !== 'waiting') {
        handedOver = progress === null ? rider : sampleAlightPath(progress, rider);
      }
    }
    expect(handedOver).toEqual(ALIGHT_KERB_END);
    // Outside the body's footprint on the kerb side (+x is the bus's left; the door is at -x).
    expect(handedOver!.x).toBeLessThan(-BUS_DIMENSIONS.width / 2);
  });
});
