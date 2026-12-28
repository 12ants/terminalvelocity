/**
 * A plain car for the tests that need something to drive: a chassis on four struts, and
 * keyboard-like controls for it. It was the game's first car until 2026-12-28, and is kept
 * for the raycast vehicle, the tire tracks and the wheel spray to be tested with; the cars in
 * the game are gtaVehicles.ts's, whose shapes come out of a GLB.
 */
import * as THREE from 'three';
import { createBody } from '@/physics/rigidBody';
import { createRaycastVehicle, type RaycastVehicle, type WheelSpec } from '@/physics/vehicle';
import { box, CATEGORY_ALL, CATEGORY_CAR, collider } from '@/physics/types';

export const CAR_WHEEL_RADIUS = 0.42;
/** Half-track and half-wheelbase: where the four struts are bolted to the body. */
const CAR_HALF_TRACK = 1.08;
const CAR_HALF_WHEELBASE = 1.35;

/** Kerb weight, kg. */
export const CAR_MASS = 1250;
/**
 * Height of the centre of mass above the road, in metres, and the offset between the
 * chassis *body* (which is placed at the centre of mass, because that is what a rigid
 * body rotates about) and the car *group* (whose origin sits on the road, because that is
 * where every other part of this game places it).
 */
export const CAR_COM_HEIGHT = 0.6;

/** Strut length at full extension, and how far it may travel either side of that. */
const SUSPENSION_REST = 0.39;
const SUSPENSION_TRAVEL = 0.14;
/** Where the strut is bolted on, measured from the centre of mass. */
const CONNECTION_HEIGHT = 0.12;
/** Spring rate: one corner carries a quarter of the car, and should sit ~9cm down. */
const SPRING_RATE = (CAR_MASS * 9.81 / 4) / 0.09;
/** Damping. Critical for a quarter-car here is about 2*sqrt(k*m) ≈ 6900 N·s/m; both
 * numbers sit under it, rebound harder than compression, as a real damper is valved. */
const DAMPING_COMPRESSION = 3400;
const DAMPING_REBOUND = 5200;
/** Ceiling on any one strut, so a wheel dropped into a hole cannot launch the car. */
const MAX_SUSPENSION_FORCE = 26_000;

export const CAR_MAX_STEER = 0.55;
const ENGINE_FORCE = 11_000;
const REVERSE_FORCE = 4_400;
const BRAKE_FORCE = 22_000;
/** Drag from lifting off: enough to slow the car noticeably without it feeling towed. */
const ENGINE_BRAKING = 900;
const TOP_SPEED = 26;
const REVERSE_TOP_SPEED = 8;
/** What the boost key is worth. Kept as a multiple of the ordinary figures so the car
 * still behaves like a car when it is used, just a far more powerful one. */
const BOOST_ENGINE_MULTIPLIER = 5;
const BOOST_TOP_SPEED = 150;
/** Quadratic drag coefficient, N per (m/s)^2: 0.5 * Cd * A * rho for a small hatchback. */
const DRAG_COEFFICIENT = 0.42;

function wheelSpec(x: number, z: number, front: boolean): WheelSpec {
  return {
    connection: new THREE.Vector3(x, CONNECTION_HEIGHT, z),
    radius: CAR_WHEEL_RADIUS,
    suspensionRest: SUSPENSION_REST,
    stiffness: SPRING_RATE,
    dampingCompression: DAMPING_COMPRESSION,
    dampingRebound: DAMPING_REBOUND,
    maxTravel: SUSPENSION_TRAVEL,
    maxForce: MAX_SUSPENSION_FORCE,
    steered: front,
    // All four driven. Rear drive is more fun with a wheel and considerably worse with
    // four keys, where there is no way to catch a slide you did not ask for.
    driven: true,
    handbraked: !front,
    // Weight transfers forward under braking, so the fronts can use more of the effort.
    brakeShare: front ? 0.32 : 0.18,
    // A touch more grip at the front than the rear, which makes the car understeer at
    // the limit rather than spin: the forgiving failure mode.
    grip: front ? 1.7 : 1.55,
    rollInfluence: 0.25,
  };
}

/**
 * The chassis body and its vehicle. The colliders are the body shell and the cabin, which
 * is what actually strikes things — the wheels are rays, not shapes, and never collide.
 */
export function createCarVehicle(): RaycastVehicle {
  const chassis = createBody({
    id: 'vehicle:car',
    mass: CAR_MASS,
    colliders: [
      collider(box(1.05, 0.34, 2.12), new THREE.Vector3(0, 0.25, 0)),
      collider(box(0.88, 0.32, 0.95), new THREE.Vector3(0, 0.85, -0.25)),
    ],
    friction: 0.4,
    restitution: 0.15,
    // Air drag is applied explicitly (see applyCarControls); the linear damping here is
    // only what keeps a stationary car from creeping on solver noise.
    linearDamping: 0.05,
    angularDamping: 1.2,
    // The player's car must respond on the tick the key is pressed, however long it has
    // been parked.
    neverSleep: true,
    userData: { kind: 'car', category: CATEGORY_CAR, mask: CATEGORY_ALL },
  });
  return createRaycastVehicle({
    chassis,
    wheels: [
      wheelSpec(-CAR_HALF_TRACK, CAR_HALF_WHEELBASE, true),
      wheelSpec(CAR_HALF_TRACK, CAR_HALF_WHEELBASE, true),
      wheelSpec(-CAR_HALF_TRACK, -CAR_HALF_WHEELBASE, false),
      wheelSpec(CAR_HALF_TRACK, -CAR_HALF_WHEELBASE, false),
    ],
    steerRate: 3.4,
  });
}

interface CarControls {
  /** -1..1; positive is forward. */
  forward: number;
  /** -1..1; positive turns left, matching this world's +y-is-counterclockwise yaw. */
  turn: number;
  /** Space or the touch handbrake button: locks the rear axle. */
  brake: boolean;
  boost: boolean;
}

/**
 * Translates one tick of input into engine, brake, handbrake and steering demands, and
 * applies the aerodynamic drag that gives the car a top speed.
 */
export function applyCarControls(vehicle: RaycastVehicle, input: CarControls, dt: number): void {
  const speed = vehicle.forwardSpeed();
  const absSpeed = Math.abs(speed);

  // Lock falls away with speed. With a keyboard every input is full lock.
  const steerLimit = CAR_MAX_STEER * (0.34 + 0.66 / (1 + absSpeed / 15));
  vehicle.setSteering(input.turn * steerLimit);

  const opposing = (input.forward < 0 && speed > 0.5) || (input.forward > 0 && speed < -0.5);
  const throttle = input.brake || opposing ? 0 : input.forward;
  const boost = input.boost ? BOOST_ENGINE_MULTIPLIER : 1;
  const topSpeed = input.boost ? BOOST_TOP_SPEED : TOP_SPEED;
  let engine = 0;
  if (throttle > 0) {
    engine = throttle * ENGINE_FORCE * boost * Math.max(0, 1 - Math.max(0, speed) / topSpeed);
  } else if (throttle < 0) {
    engine = throttle * REVERSE_FORCE * Math.max(0, 1 - Math.max(0, -speed) / REVERSE_TOP_SPEED);
  }
  vehicle.setEngineForce(engine);
  vehicle.setBrake(opposing ? BRAKE_FORCE : throttle === 0 && !input.brake ? ENGINE_BRAKING : 0);
  vehicle.setHandbrake(input.brake);

  // Drag rises with the square of speed, which is what keeps the top speed finite and
  // makes the last few km/h take far longer to find than the first.
  const chassis = vehicle.chassis;
  const velocity = chassis.linearVelocity;
  const magnitude = velocity.length();
  if (magnitude > 0.01) {
    const drag = DRAG_COEFFICIENT * magnitude * magnitude;
    velocity.addScaledVector(velocity, -(drag * dt) / (magnitude * CAR_MASS));
  }
}
