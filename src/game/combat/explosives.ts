/**
 * What is in the air and about to go off: a rocket, which flies straight until it meets
 * something, and a grenade, which is thrown in an arc, bounces, and waits for its fuse.
 *
 * Flight and falloff only. What a blast does to what it reaches is combatSystem.ts's, and
 * what one looks like is blastModels.ts's.
 */
import * as THREE from 'three';

export type ProjectileKind = 'rocket' | 'grenade';

export interface Projectile {
  kind: ProjectileKind;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  bornAt: number;
  /** Clock seconds at which it goes off whatever it has met. */
  burstsAt: number;
  /** From `position` at birth to the muzzle or the hand: it leaves from the chest, as every
   * shot does, and is drawn coming out of what fired it. */
  drawnFrom: THREE.Vector3;
}

/** What a ray along the flight found: the world, or something alive standing in it. */
export interface FlightHit {
  distance: number;
  normal: { x: number; y: number; z: number };
}

export type FlightCast = (from: THREE.Vector3, direction: THREE.Vector3, distance: number) => FlightHit | null;

const GRAVITY = 9.81;
/** Metres short of what it struck that a rocket goes off. */
const STAND_OFF = 0.1;
/** Metres a grenade's middle is kept off what it lies on. */
const GRENADE_RADIUS = 0.07;
/** Shares of its speed a bounce keeps, off the surface and along it. */
const BOUNCE = 0.35;
const SKID = 0.65;
/** m/s below which one lying on something flat enough stays there, rather than bouncing for
 * ever by less and less. */
const REST_SPEED = 0.9;
const REST_SLOPE = 0.7;
/** Share of a blast's radius inside which nothing is spared. */
const BLAST_CORE = 0.25;
/** Radians above the aim a grenade is thrown at, and the speeds an arm can throw it. */
export const THROW_LOFT = 0.5;
const SLOWEST_THROW = 4;
const FASTEST_THROW = 19;

const heading = new THREE.Vector3();

/**
 * One tick of flight. True when it goes off, with `position` where it does. A long tick is
 * no trouble: the whole of the way it covers is cast along, so nothing is flown through.
 */
export function stepProjectile(projectile: Projectile, now: number, dt: number, cast: FlightCast): boolean {
  const { position, velocity } = projectile;
  if (projectile.kind === 'grenade' && velocity.lengthSq() > 0) velocity.y -= GRAVITY * dt;
  const speed = velocity.length();
  if (speed > 0) {
    heading.copy(velocity).divideScalar(speed);
    const way = speed * dt;
    const clearance = projectile.kind === 'grenade' ? GRENADE_RADIUS : 0;
    const hit = cast(position, heading, way + clearance);
    if (!hit) position.addScaledVector(heading, way);
    else {
      position.addScaledVector(heading, Math.max(0, hit.distance - clearance));
      if (projectile.kind === 'rocket') {
        // Off the face it struck, or a wall it went off against would shelter everything from it.
        position.addScaledVector(heading, -Math.min(STAND_OFF, hit.distance));
        return true;
      }
      const into = velocity.x * hit.normal.x + velocity.y * hit.normal.y + velocity.z * hit.normal.z;
      // Only off a surface it was going into: one left just inside a wall it has already
      // bounced off would otherwise be turned back into it.
      if (into < 0) {
        const { x, y, z } = hit.normal;
        velocity.set(
          (velocity.x - x * into) * SKID - x * into * BOUNCE,
          (velocity.y - y * into) * SKID - y * into * BOUNCE,
          (velocity.z - z * into) * SKID - z * into * BOUNCE,
        );
      }
      if (hit.normal.y > REST_SLOPE && velocity.length() < REST_SPEED) velocity.set(0, 0, 0);
    }
  }
  return now >= projectile.burstsAt;
}

/** What is left of a blast's damage `distance` metres from its middle, 0 to 1. */
export function blastShare(distance: number, radius: number): number {
  const core = radius * BLAST_CORE;
  if (distance <= core) return 1;
  return Math.max(0, 1 - (distance - core) / (radius - core));
}

/**
 * The speed that lands a throw `away` metres off and `up` metres higher (lower is negative),
 * thrown `pitch` above the horizontal; the fastest there is for somewhere out of reach.
 */
export function throwSpeed(away: number, up: number, pitch: number): number {
  const cos = Math.cos(pitch);
  const rise = away * Math.tan(pitch) - up;
  if (rise <= 0) return FASTEST_THROW;
  const speed = Math.sqrt((GRAVITY * away * away) / (2 * cos * cos * rise));
  return Math.min(FASTEST_THROW, Math.max(SLOWEST_THROW, speed));
}

/** Where a throw first comes down, by the ground alone, written into `out`: for the ring that
 * shows it, thirty times a second, so no ray is cast. */
export function landingPoint(
  from: THREE.Vector3, velocity: THREE.Vector3, groundAt: (x: number, z: number) => number, out: THREE.Vector3,
): THREE.Vector3 {
  const STEP = 0.1;
  const LONGEST = 3;
  for (let t = STEP; ; t += STEP) {
    out.copy(from).addScaledVector(velocity, t);
    out.y -= 0.5 * GRAVITY * t * t;
    const ground = groundAt(out.x, out.z);
    if (out.y > ground && t < LONGEST) continue;
    out.y = ground + GRENADE_RADIUS;
    return out;
  }
}
