/**
 * Speed made visible: a field-of-view kick that grows with speed, a dolly that holds the
 * subject's size on screen while the kick stretches the street around it, and a faint
 * shake once the car is on boost.
 *
 * Without it nothing in the camera read speed at all: the rigs are constants, so 26 m/s
 * and a 150 m/s boost framed exactly like standing still. Pure, like cameraRig: the
 * frame loop supplies the speed and the clock and applies what comes back.
 */
import * as THREE from 'three';

import type { CameraPlacement } from './cameraRig';
import type { CameraMode } from './cameraModes';

/**
 * What is moving, for what "fast" means to it. A curve tuned for a car never leaves zero
 * for a pedestrian, and one tuned for a pedestrian is pinned at full from the moment a
 * car pulls away.
 */
export type SpeedFeelBody = 'vehicle' | 'bus' | 'foot';

interface SpeedCurve {
  /** m/s at which the kick starts, and at which it is full. */
  from: number;
  to: number;
  /** Ceiling on the kick, degrees, whatever the mode would give. */
  maxBoostDeg: number;
}

const SPEED_CURVES: Record<SpeedFeelBody, SpeedCurve> = {
  vehicle: { from: 8, to: 45, maxBoostDeg: Infinity },
  // The bus never passes 12.5 m/s, so on the car's curve the ride would get a third of a
  // degree. Its own curve gives cruise a small, steady kick; capped low because the ride
  // stops and starts every few hundred metres, and a large kick there reads as breathing.
  bus: { from: 3, to: 13, maxBoostDeg: 2 },
  // Walking to sprinting. Capped because a pill a few metres from the lens fills enough
  // of the frame that a car-sized kick visibly warps it.
  foot: { from: 3, to: 7, maxBoostDeg: 3 },
};

/**
 * Full-speed kick, degrees, in chase, the one mode that takes it: its dolly holds the
 * subject still against it. Freecam follows nothing, and cinematic's director picks a
 * lens per shot (see cinematicDirector.ts), which a kick on top would only blur.
 */
const CHASE_BOOST_DEG = 9;

/** Boost shake: m/s at which it starts and is full. Below a car's top normal speed, so
 * ordinary driving never shakes; only the boost does. */
const SHAKE_FROM = 40;
const SHAKE_TO = 110;
/** Peak sideways and vertical offset, metres, and peak roll. Small: the shake is a hum
 * the eye registers as speed, not a jolt it has to look through. */
const SHAKE_AMPLITUDE = 0.05;
const SHAKE_ROLL = THREE.MathUtils.degToRad(0.2);
/** Two incommensurate frequencies per axis (Hz), so the sum never visibly repeats. */
const SHAKE_LOW_HZ = 1.3;
const SHAKE_HIGH_HZ = 2.9;
const SHAKE_ROLL_HZ = 1.9;

/**
 * Time constant, seconds, the kick eases with. Without it the FOV would follow every
 * tick of the throttle; this is long enough to smooth gear-change-sized steps and short
 * enough that a boost still lands as a punch.
 */
const SPEED_FOV_TAU = 0.5;
/** Smallest FOV change worth an updateProjectionMatrix: well under what anyone can see. */
export const SPEED_FOV_WRITE_EPSILON = 0.02;

interface SpeedFeel {
  /** Degrees added to the player's field of view. */
  fovBoostDeg: number;
  /** Camera-local shake offset, metres (x right, y up). */
  shakeX: number;
  shakeY: number;
  /** Shake roll about the view axis, radians. */
  roll: number;
}

export function createSpeedFeel(): SpeedFeel {
  return { fovBoostDeg: 0, shakeX: 0, shakeY: 0, roll: 0 };
}

const TAU = Math.PI * 2;

/**
 * What speed should do to the camera this frame. `body` is null where it should do
 * nothing at all, and `amount` is
 * the player's speed-effects dial (0 off, 1 full). The shake is a pure function of
 * `timeSeconds`, the render clock, never an accumulator, so a dropped frame changes
 * nothing about where it is.
 */
export function resolveSpeedFeel(
  speed: number,
  mode: CameraMode,
  body: SpeedFeelBody | null,
  timeSeconds: number,
  amount: number,
  out: SpeedFeel,
): SpeedFeel {
  out.fovBoostDeg = 0;
  out.shakeX = 0;
  out.shakeY = 0;
  out.roll = 0;
  const weight = THREE.MathUtils.clamp(amount, 0, 1);
  if (body === null || weight === 0 || !Number.isFinite(speed)) return out;
  if (mode !== 'chase') return out;

  const curve = SPEED_CURVES[body];
  const v = Math.abs(speed);
  out.fovBoostDeg = weight * THREE.MathUtils.smoothstep(v, curve.from, curve.to) * Math.min(CHASE_BOOST_DEG, curve.maxBoostDeg);

  if (body !== 'vehicle') return out;
  const shake = weight * THREE.MathUtils.smoothstep(v, SHAKE_FROM, SHAKE_TO);
  if (shake === 0) return out;
  const t = timeSeconds;
  out.shakeX = shake * SHAKE_AMPLITUDE
    * (Math.sin(TAU * SHAKE_LOW_HZ * t) + 0.6 * Math.sin(TAU * SHAKE_HIGH_HZ * t + 1.7));
  out.shakeY = shake * SHAKE_AMPLITUDE
    * (Math.sin(TAU * SHAKE_LOW_HZ * t + 0.4) + 0.6 * Math.sin(TAU * SHAKE_HIGH_HZ * t + 2.2));
  out.roll = shake * SHAKE_ROLL * Math.sin(TAU * SHAKE_ROLL_HZ * t + 0.9);
  return out;
}

/**
 * The kick eased toward `target`, exactly frame-rate independent (an exponential step
 * over `dt`), and snapped home once within a hair so the lens comes to rest on the
 * player's own FOV rather than a thousandth of a degree off it forever.
 */
export function easeSpeedFovBoost(current: number, target: number, dt: number): number {
  const next = current + (target - current) * (1 - Math.exp(-Math.max(0, dt) / SPEED_FOV_TAU));
  return Math.abs(next - target) < SPEED_FOV_WRITE_EPSILON / 4 ? target : next;
}

/**
 * Pulls a boom shot in by exactly as much as widening the lens from `baseFovDeg` to
 * `fovDeg` shrank its subject, moving `placement.position` in place: the subject keeps
 * its size on screen while everything behind it stretches away, which is the speed
 * dolly-zoom. Only in chase, the one mode that takes the kick.
 */
export function applySpeedDolly(
  placement: CameraPlacement,
  mode: CameraMode,
  baseFovDeg: number,
  fovDeg: number,
): CameraPlacement {
  if (mode !== 'chase' || fovDeg === baseFovDeg) return placement;
  const halfBase = THREE.MathUtils.degToRad(baseFovDeg) / 2;
  const halfWide = THREE.MathUtils.degToRad(fovDeg) / 2;
  const scale = Math.tan(halfBase) / Math.tan(halfWide);
  placement.position.sub(placement.lookAt).multiplyScalar(scale).add(placement.lookAt);
  return placement;
}

const shakeRightScratch = new THREE.Vector3();
const shakeUpScratch = new THREE.Vector3();
const shakeForwardScratch = new THREE.Vector3();
const shakeRollScratch = new THREE.Quaternion();

/**
 * Applies the shake to a camera already placed this frame, in its own frame (so "up" is
 * screen up whichever way it looks). Applied last and never read back: the follow
 * camera's state lives elsewhere, so the offset cannot accumulate.
 */
export function applySpeedShake(
  camera: { position: THREE.Vector3; quaternion: THREE.Quaternion },
  feel: SpeedFeel,
): void {
  if (feel.shakeX === 0 && feel.shakeY === 0 && feel.roll === 0) return;
  const right = shakeRightScratch.set(1, 0, 0).applyQuaternion(camera.quaternion);
  const up = shakeUpScratch.set(0, 1, 0).applyQuaternion(camera.quaternion);
  camera.position.addScaledVector(right, feel.shakeX).addScaledVector(up, feel.shakeY);
  // Roll about the camera's own view axis, its local -Z.
  const forward = shakeForwardScratch.set(0, 0, -1);
  camera.quaternion.multiply(shakeRollScratch.setFromAxisAngle(forward, feel.roll));
}
