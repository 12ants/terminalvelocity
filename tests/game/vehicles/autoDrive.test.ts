import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  autoDriveHorseInput,
  createAutoDrive,
  hasAutoDriveOverride,
  stepAutoDrive,
  straightRoute,
  type AutopilotPose,
} from '@/game/vehicles/autoDrive';
import type { PlayerInputState } from '@/game/player/playerInput';
import { resolveSignalAspect, type RouteSignalStop, type TrafficSignal } from '@/world/roads/trafficLights';
import { bodyHeading, createFlightState, stepAirplane, stepHelicopter, type GtaVehicleControls } from '@/game/vehicles/gtaFlight';
import { createBody, type RigidBody } from '@/physics/rigidBody';
import { box, CATEGORY_BUILDINGS, CATEGORY_CAR, CATEGORY_PROPS, collider } from '@/physics/types';
import { createPhysicsWorld } from '@/physics/world';
import { senseClearance, senseForAutoDrive } from '@/game/vehicles/autoDriveSensor';
import type { LocalPoint } from '@/world/types';

const DT = 1 / 60;
const GRAVITY = 9.81;

/** A car as a bicycle model: speed follows the throttle, heading the steering. Enough to
 * close the loop on the controller's signs and its stopping. */
function driveCar(path: LocalPoint[], seconds: number, start = { x: path[0].x, z: path[0].z, heading: 0 }) {
  const state = createAutoDrive('ground', path, { y: 0 });
  const pose = { x: start.x, y: 0, z: start.z, heading: start.heading, speed: 0, vy: 0 };
  let lastControls: GtaVehicleControls | null = null;
  let maxOff = 0;
  for (let step = 0; step < seconds / DT; step += 1) {
    const result = stepAutoDrive(state, pose, step * DT);
    lastControls = result.controls;
    const c = result.controls;
    const accel = c.brake ? -6 : c.forward * 3;
    pose.speed = Math.max(0, pose.speed + accel * DT);
    pose.heading += c.turn * Math.min(pose.speed, 10) * 0.2 * DT;
    pose.x += Math.sin(pose.heading) * pose.speed * DT;
    pose.z += Math.cos(pose.heading) * pose.speed * DT;
    // Distance from the polyline.
    let best = Infinity;
    for (let i = 1; i < path.length; i += 1) {
      const a = path[i - 1]; const b = path[i];
      const len2 = (b.x - a.x) ** 2 + (b.z - a.z) ** 2;
      const t = Math.min(1, Math.max(0, ((pose.x - a.x) * (b.x - a.x) + (pose.z - a.z) * (b.z - a.z)) / len2));
      best = Math.min(best, Math.hypot(pose.x - (a.x + (b.x - a.x) * t), pose.z - (a.z + (b.z - a.z) * t)));
    }
    maxOff = Math.max(maxOff, best);
    if (result.arrived) break;
  }
  return { state, pose, lastControls, maxOff };
}

describe('ground auto drive', () => {
  it('drives a straight route and stops at its end', () => {
    const path = [{ x: 0, z: 0 }, { x: 0, z: 300 }];
    const { state, pose, maxOff } = driveCar(path, 90);
    expect(state.arrived).toBe(true);
    expect(pose.z).toBeGreaterThan(290);
    expect(pose.z).toBeLessThan(303);
    expect(pose.speed).toBeLessThan(1);
    expect(maxOff).toBeLessThan(1);
  });

  it('turns the way the route does, on both hands', () => {
    for (const side of [1, -1]) {
      const path = [{ x: 0, z: 0 }, { x: 0, z: 80 }, { x: 80 * side * -1, z: 80 }, { x: 160 * side * -1, z: 80 }];
      const { state, maxOff } = driveCar(path, 90);
      expect(state.lost).toBe(false);
      expect(maxOff).toBeLessThan(6);
      expect(state.traveled).toBeGreaterThan(state.profile.length - 5);
    }
  });

  it('starts from rest pointed across the route and finds its way onto it', () => {
    const path = [{ x: 0, z: 0 }, { x: 0, z: 400 }];
    const { state } = driveCar(path, 60, { x: 0, z: 0, heading: 1.2 });
    expect(state.lost).toBe(false);
    expect(state.traveled).toBeGreaterThan(50);
  });

  it('gives up when it is nowhere near the route', () => {
    const state = createAutoDrive('ground', [{ x: 0, z: 0 }, { x: 0, z: 100 }], { y: 0 });
    const result = stepAutoDrive(state, { x: 500, y: 0, z: 50, heading: 0, speed: 5, vy: 0 }, 0);
    expect(result.lost).toBe(true);
    expect(result.controls.brake).toBe(true);
  });

  it('is already there on a route of one point', () => {
    const state = createAutoDrive('ground', [{ x: 0, z: 0 }], { y: 0 });
    expect(stepAutoDrive(state, { x: 0, y: 0, z: 0, heading: 0, speed: 0, vy: 0 }, 0).arrived).toBe(true);
  });
});

function aircraft(): RigidBody {
  return createBody({ id: 'aircraft', colliders: [collider(box(0.5, 0.5, 0.5))], mass: 1000 });
}

function integrate(body: RigidBody): void {
  const w = body.angularVelocity;
  const angle = w.length() * DT;
  if (angle > 0) {
    body.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(w.clone().normalize(), angle)).normalize();
  }
  body.position.addScaledVector(body.linearVelocity, DT);
}

const poseOf = (body: RigidBody): AutopilotPose => {
  const heading = bodyHeading(body);
  const forward = body.linearVelocity.x * Math.sin(heading) + body.linearVelocity.z * Math.cos(heading);
  return { x: body.position.x, y: body.position.y, z: body.position.z, heading, speed: forward, vy: body.linearVelocity.y };
};

describe('helicopter auto drive', () => {
  it('climbs, flies to the destination and holds over it', () => {
    const body = aircraft();
    body.position.set(0, 10, 0);
    const flight = createFlightState();
    const goal = { x: 300, z: 200 };
    const state = createAutoDrive('helicopter', straightRoute({ x: 0, z: 0 }, goal), { y: 10 });
    for (let step = 0; step < 120 / DT && !state.arrived; step += 1) {
      const { controls } = stepAutoDrive(state, poseOf(body), step * DT);
      body.linearVelocity.y -= GRAVITY * DT;
      stepHelicopter(body, controls, flight, true, GRAVITY, DT);
      integrate(body);
    }
    expect(state.arrived).toBe(true);
    expect(Math.hypot(body.position.x - goal.x, body.position.z - goal.z)).toBeLessThan(60);
    expect(body.position.y).toBeGreaterThan(10 + 15);
  });
});

describe('airplane auto drive', () => {
  it('holds its altitude and turns onto the destination in the air', () => {
    const body = aircraft();
    body.position.set(0, 200, 0);
    body.linearVelocity.set(0, 0, 70);
    const flight = createFlightState();
    flight.enginePower = 1;
    flight.throttle = 1;
    const goal = { x: 5000, z: 5000 };
    const state = createAutoDrive('airplane', straightRoute({ x: 0, z: 0 }, goal), { y: 200 }, { altitude: 0 });
    state.airborne = true;
    let low = Infinity;
    let high = -Infinity;
    for (let step = 0; step < 60 / DT; step += 1) {
      const { controls } = stepAutoDrive(state, poseOf(body), step * DT);
      body.linearVelocity.y -= GRAVITY * DT;
      stepAirplane(body, null, controls, flight, true, DT);
      integrate(body);
      if (step * DT > 20) { low = Math.min(low, body.position.y); high = Math.max(high, body.position.y); }
    }
    const heading = Math.atan2(goal.x - body.position.x, goal.z - body.position.z);
    expect(Math.abs(Math.atan2(Math.sin(heading - bodyHeading(body)), Math.cos(heading - bodyHeading(body))))).toBeLessThan(0.35);
    expect(low).toBeGreaterThan(200 - 60);
    expect(high).toBeLessThan(200 + 60);
  });
});

describe('auto drive helpers and signals', () => {
  it('brakes when approaching a red traffic signal', () => {
    const signal: TrafficSignal = { x: 0, z: 100, yaw: Math.PI, group: 0, offsetSeconds: 0, stops: [] };
    // Find a clock time when the signal is red.
    let redTime = 0;
    while (resolveSignalAspect(signal, redTime) === 'green') redTime += 1;
    const state = createAutoDrive('ground', [{ x: 0, z: 0 }, { x: 0, z: 300 }], { y: 0 }, {
      signalStops: [{ traveledMeters: 100, signal }],
    });
    const approaching = stepAutoDrive(state, { x: 0, y: 0, z: 90, heading: 0, speed: 12, vy: 0 }, redTime);
    expect(approaching.controls.brake).toBe(true);
  });

  it('treats driving/flying inputs as manual override but leaves look free', () => {
    const idle: PlayerInputState = {
      forward: 0, turn: 0, boost: false, brake: false, lookX: 1, lookY: -0.5, vertical: 0, jump: false, crouch: false, attack: false,
    };
    expect(hasAutoDriveOverride(idle)).toBe(false);
    expect(hasAutoDriveOverride({ ...idle, forward: 1 })).toBe(true);
    expect(hasAutoDriveOverride({ ...idle, turn: -1 })).toBe(true);
    expect(hasAutoDriveOverride({ ...idle, brake: true })).toBe(true);
    expect(hasAutoDriveOverride({ ...idle, jump: true })).toBe(true);
    expect(hasAutoDriveOverride({ ...idle, vertical: -1 })).toBe(true);
  });

  it('maps autopilot throttle and braking into horse gaits', () => {
    expect(autoDriveHorseInput({ forward: 0, turn: 0.2, boost: false, brake: true, climb: 0 })).toEqual({ gait: 'stand', turn: 0.2 });
    expect(autoDriveHorseInput({ forward: 0.2, turn: 0, boost: false, brake: false, climb: 0 }).gait).toBe('walk');
    expect(autoDriveHorseInput({ forward: 0.5, turn: 0, boost: false, brake: false, climb: 0 }).gait).toBe('trot');
    expect(autoDriveHorseInput({ forward: 0.9, turn: -0.3, boost: false, brake: false, climb: 0 })).toEqual({ gait: 'canter', turn: -0.3 });
  });
});


describe('ground auto drive and obstacles', () => {
  const NOSE = 2.6;
  /** The same bicycle model, with a car standing at `obstacleZ` until `leavesAt` seconds. */
  function driveBehind(obstacleZ: number, leavesAt: number, seconds: number) {
    const path = [{ x: 0, z: 0 }, { x: 0, z: 400 }];
    const state = createAutoDrive('ground', path, { y: 0 });
    const pose: AutopilotPose = { x: 0, y: 0, z: 0, heading: 0, speed: 0, vy: 0 };
    let minGap = Infinity;
    for (let step = 0; step < seconds / DT; step += 1) {
      const time = step * DT;
      const ahead = time < leavesAt ? obstacleZ - (pose.z + NOSE) : Infinity;
      pose.clearance = ahead < 50 ? ahead : null;
      const c = stepAutoDrive(state, pose, time).controls;
      pose.speed = Math.max(0, pose.speed + (c.brake ? -6 : c.forward * 3) * DT);
      pose.z += pose.speed * DT;
      if (time < leavesAt) minGap = Math.min(minGap, obstacleZ - (pose.z + NOSE));
    }
    return { pose, minGap };
  }

  it('stops short of a car standing in its lane, with room to spare', () => {
    const { pose, minGap } = driveBehind(150, 1e9, 60);
    expect(minGap).toBeGreaterThan(1.5);
    expect(pose.z).toBeLessThan(150 - NOSE);
    expect(pose.speed).toBeLessThan(0.5);
  });

  it('goes on once the road clears', () => {
    const { pose } = driveBehind(150, 25, 120);
    expect(pose.z).toBeGreaterThan(390);
  });

  it('is not slowed by a clear road, nor by an obstacle beyond the end of its route', () => {
    const path = [{ x: 0, z: 0 }, { x: 0, z: 300 }];
    const state = createAutoDrive('ground', path, { y: 0 });
    const pose: AutopilotPose = { x: 0, y: 0, z: 100, heading: 0, speed: 12, vy: 0 };
    state.traveled = 100;
    const clear = stepAutoDrive(state, { ...pose, clearance: null }, 0).controls;
    expect(clear.brake).toBe(false);
    expect(clear.forward).toBeGreaterThan(0);
    const blocked = stepAutoDrive(state, { ...pose, clearance: 3 }, 0).controls;
    expect(blocked.brake).toBe(true);
  });

  it('leaves aircraft to fly over what a road vehicle stops for', () => {
    const state = createAutoDrive('helicopter', straightRoute({ x: 0, z: 0 }, { x: 0, z: 400 }), { y: 0 });
    const pose: AutopilotPose = { x: 0, y: 30, z: 10, heading: 0, speed: 10, vy: 0 };
    const free = stepAutoDrive(state, pose, 0).controls;
    const near = stepAutoDrive(state, { ...pose, clearance: 1 }, 0).controls;
    expect(near).toEqual(free);
  });
});

describe('senseClearance', () => {
  function worldWith(category: number, z: number, x = 0) {
    const world = createPhysicsWorld();
    const body = createBody({
      id: 'thing', type: 'static', colliders: [collider(box(1, 1, 1))],
      position: new THREE.Vector3(x, 0.5, z), userData: { category },
    });
    world.addBody(body);
    return world;
  }
  const at = { x: 0, y: 0.5, z: 0, heading: 0, noseOffset: 2.6, halfWidth: 0.9 };

  it('reads the gap from the nose to a car ahead', () => {
    const gap = senseClearance(worldWith(CATEGORY_CAR, 20), at, 40, null);
    // The box's near face is 1 m short of its centre; the rays start 2.6 m out.
    expect(gap).toBeCloseTo(20 - 1 - 2.6, 1);
  });

  it('sees a car standing across the lane at either edge of the width', () => {
    expect(senseClearance(worldWith(CATEGORY_CAR, 20, 1.5), at, 40, null)).not.toBeNull();
    expect(senseClearance(worldWith(CATEGORY_CAR, 20, -1.5), at, 40, null)).not.toBeNull();
  });

  it('ignores one in the next lane, beyond its range, behind it, or a building on the bend', () => {
    expect(senseClearance(worldWith(CATEGORY_CAR, 20, 6), at, 40, null)).toBeNull();
    expect(senseClearance(worldWith(CATEGORY_CAR, 60), at, 40, null)).toBeNull();
    expect(senseClearance(worldWith(CATEGORY_CAR, -20), at, 40, null)).toBeNull();
    expect(senseClearance(worldWith(CATEGORY_BUILDINGS, 20), at, 40, null)).toBeNull();
  });
});

describe('ground auto drive going round', () => {
  const CAR = { halfWidth: 0.9, halfLength: 2.3 };
  type Block = { x: number; z: number; halfX: number; halfZ: number; category: number };
  const parked: Block = { x: 0, z: 120, halfX: 1, halfZ: 2.3, category: CATEGORY_CAR };

  /** The bicycle model again, now sensing a real physics world of boxes. Reports how close
   * its outline came to each car-category block, and whether it ever went round. */
  function drive(blocks: Block[], seconds: number, signalStops: RouteSignalStop[] = []) {
    const world = createPhysicsWorld();
    for (const [index, block] of blocks.entries()) {
      world.addBody(createBody({
        id: `block-${index}`, type: 'static', colliders: [collider(box(block.halfX, 1.5, block.halfZ))],
        position: new THREE.Vector3(block.x, 1.5, block.z), userData: { category: block.category },
      }));
    }
    const path = [{ x: 0, z: 0 }, { x: 0, z: 300 }];
    const state = createAutoDrive('ground', path, { y: 0 }, { signalStops });
    const pose: AutopilotPose = { x: 0, y: 0, z: 0, heading: 0, speed: 0, vy: 0 };
    let minClearance = Infinity;
    let passed: 1 | -1 | null = null;
    for (let step = 0; step < seconds / DT; step += 1) {
      Object.assign(pose, senseForAutoDrive(world, state, {
        x: pose.x, y: 0.5, z: pose.z, heading: pose.heading, noseOffset: CAR.halfLength + 0.3, halfWidth: CAR.halfWidth,
      }, pose.speed, null));
      const result = stepAutoDrive(state, pose, step * DT);
      if (state.pass) passed = state.pass.side;
      const c = result.controls;
      pose.speed = Math.max(0, pose.speed + (c.brake ? -6 : c.forward * 3) * DT);
      pose.heading += c.turn * Math.min(pose.speed, 10) * 0.25 * DT;
      pose.x += Math.sin(pose.heading) * pose.speed * DT;
      pose.z += Math.cos(pose.heading) * pose.speed * DT;
      for (const block of blocks) {
        if (block.category !== CATEGORY_CAR) continue;
        // Axis-aligned gap between the two outlines; the heading stays small enough here.
        const gapX = Math.abs(pose.x - block.x) - CAR.halfWidth - block.halfX;
        const gapZ = Math.abs(pose.z - block.z) - CAR.halfLength - block.halfZ;
        minClearance = Math.min(minClearance, Math.max(gapX, gapZ));
      }
      if (result.arrived || result.lost) break;
    }
    return { state, pose, minClearance, passed };
  }

  it('pulls out round a car parked in its lane, on the left, and comes back in', () => {
    const { state, pose, minClearance, passed } = drive([parked], 120);
    expect(passed).toBe(1);
    expect(minClearance).toBeGreaterThan(0.3);
    expect(state.lost).toBe(false);
    expect(state.traveled).toBeGreaterThan(state.profile.length - 5);
    expect(Math.abs(pose.x)).toBeLessThan(1);
    expect(state.pass).toBeNull();
  });

  it('goes round a stopped bus, wider and five times as long, and only comes back in past it', () => {
    const bus: Block = { x: 0, z: 200, halfX: 1.3, halfZ: 6, category: CATEGORY_CAR };
    const { state, minClearance, passed } = drive([bus], 120);
    expect(passed).toBe(1);
    expect(minClearance).toBeGreaterThan(0.3);
    expect(state.traveled).toBeGreaterThan(state.profile.length - 5);
  });

  it('goes round on the right when a wall stands where the left lane would be', () => {
    const wall: Block = { x: 3.4, z: 140, halfX: 0.4, halfZ: 28, category: CATEGORY_BUILDINGS };
    const { state, minClearance, passed } = drive([parked, wall], 120);
    expect(passed).toBe(-1);
    expect(minClearance).toBeGreaterThan(0.3);
    expect(state.traveled).toBeGreaterThan(state.profile.length - 5);
  });

  it('queues behind a car waiting at a red light rather than going round it', () => {
    // A light that stays red through the seconds it arrives and would decide to pass.
    const signal: TrafficSignal = { x: 0, z: 130, yaw: Math.PI, group: 0, offsetSeconds: 0, stops: [] };
    const redThrough = () => {
      for (let t = 6; t <= 20; t += 0.25) if (resolveSignalAspect(signal, t) === 'green') return false;
      return true;
    };
    while (!redThrough()) signal.offsetSeconds += 0.5;
    const { passed, minClearance } = drive([parked], 20, [{ traveledMeters: 130, signal }]);
    expect(passed).toBeNull();
    expect(minClearance).toBeGreaterThan(1.5);
  });

  it('waits behind it when neither side has room', () => {
    const left: Block = { x: 3.4, z: 140, halfX: 0.4, halfZ: 28, category: CATEGORY_BUILDINGS };
    const right: Block = { x: -3.2, z: 124, halfX: 0.3, halfZ: 0.3, category: CATEGORY_PROPS };
    const { pose, minClearance, passed } = drive([parked, left, right], 40);
    expect(passed).toBeNull();
    expect(minClearance).toBeGreaterThan(1.5);
    expect(pose.speed).toBeLessThan(0.5);
  });

  it('only reads the side lines once it has been held up', () => {
    const state = createAutoDrive('ground', [{ x: 0, z: 0 }, { x: 0, z: 300 }], { y: 0 });
    const world = createPhysicsWorld();
    const read = senseForAutoDrive(world, state, {
      x: 0, y: 0.5, z: 0, heading: 0, noseOffset: 2.6, halfWidth: 0.9,
    }, 10, null);
    expect(read).toEqual({ clearance: null });
  });
});

describe('ground auto drive in tight places', () => {
  /** The bicycle model with reverse, and a wall across z = `wall` for x under `gapAt`. */
  function drivePast(wall: number, gapAt: number, seconds: number, reverses = true) {
    const path = Array.from({ length: 101 }, (_, index) => ({ x: 0, z: index }));
    const state = createAutoDrive('ground', path, { y: 0 }, { reverses });
    const pose = { x: gapAt - 0.4, y: 0, z: 0, heading: 0, speed: 0, vy: 0 };
    for (let step = 0; step < seconds / DT; step += 1) {
      const { controls: c, lost } = stepAutoDrive(state, pose, step * DT);
      if (lost) break;
      pose.speed = c.brake ? 0 : Math.max(-4, Math.min(12, pose.speed + c.forward * 3 * DT));
      pose.heading += c.turn * pose.speed * 0.2 * DT;
      const z = pose.z + Math.cos(pose.heading) * pose.speed * DT;
      pose.x += Math.sin(pose.heading) * pose.speed * DT;
      if (z > wall && pose.z <= wall && pose.x < gapAt) pose.speed = 0;
      else pose.z = z;
    }
    return { state, pose };
  }

  it('backs off a corner it has driven into, and gets round it', () => {
    const { state, pose } = drivePast(3, -2, 60);
    expect(state.lost).toBe(false);
    expect(pose.z).toBeGreaterThan(90);
  });

  it('is lost, and asks for another way, when backing off does not help', () => {
    const { state, pose } = drivePast(3, 1e3, 60);
    expect(pose.z).toBeLessThanOrEqual(3);
    expect(state.lost).toBe(true);
    // A horse does not back, but does not push at a wall for good either.
    expect(drivePast(3, 1e3, 60, false).state.lost).toBe(true);
  });

  it('does not take the way back beside it for the way out', () => {
    const path = [{ x: 0, z: 0 }, { x: 0, z: 60 }, { x: 3, z: 60 }, { x: 3, z: 0 }];
    const state = createAutoDrive('ground', path, { y: 0 });
    // Nearer the way back than the way out, heading out.
    stepAutoDrive(state, { x: 2, y: 0, z: 50, heading: 0, speed: 8, vy: 0 }, 0);
    state.traveled = 45;
    stepAutoDrive(state, { x: 2, y: 0, z: 50, heading: 0, speed: 8, vy: 0 }, DT);
    expect(state.traveled).toBeCloseTo(50, 5);
  });
});
