/**
 * The walker's weapons: what each one does, when it may next be used, and which way its
 * shots go.
 *
 * Pure numbers and geometry, no Three.js scene and no physics world, so the rules can be
 * read and tested as a table. combatSystem.ts asks these and then does the hitting.
 *
 * Headings follow cameraRig's convention: forward is `(sin h, 0, cos h)` and a larger
 * heading is a turn to the left. Pitch is up from the horizontal.
 */

export type WeaponKind = 'crowbar' | 'pistol' | 'shotgun';

/** The order the number keys and the touch button walk through. */
export const WEAPON_ORDER: readonly WeaponKind[] = ['crowbar', 'pistol', 'shotgun'];

interface WeaponBase {
  label: string;
  /** Health taken off whatever is hit, per hit (per pellet for a shotgun). */
  damage: number;
  /** Seconds between attacks while the trigger is held. */
  cooldown: number;
  /** m/s an enemy is shoved along the attack by one hit. */
  knockback: number;
  /** N·s a loose body (a vehicle, a prop already knocked over) is shoved by one hit. */
  push: number;
}

export interface MeleeWeapon extends WeaponBase {
  kind: 'melee';
  /** Metres from the walker's centre to the far edge of the swing. */
  reach: number;
  /** Radians either side of the aim the swing sweeps. */
  halfArc: number;
}

export interface GunWeapon extends WeaponBase {
  kind: 'gun';
  range: number;
  pellets: number;
  /** Radians of scatter at the edge of the pattern. */
  spread: number;
  /** Radians either side of the aim within which a shot bends onto an enemy. The view
   * is a chase camera with no crosshair to line up, so without this a box a few degrees
   * off the walker's facing could not be hit at all. */
  assistCone: number;
}

export type WeaponSpec = MeleeWeapon | GunWeapon;

export const WEAPONS: Record<WeaponKind, WeaponSpec> = {
  // Two hits to drop an enemy, and a swing a little slower than a pistol's trigger.
  crowbar: { kind: 'melee', label: 'CROWBAR', damage: 34, cooldown: 0.5, knockback: 5, push: 600, reach: 2.1, halfArc: 0.9 },
  pistol: {
    kind: 'gun', label: 'PISTOL', damage: 25, cooldown: 0.28, knockback: 1.5, push: 400,
    range: 80, pellets: 1, spread: 0.006, assistCone: 0.1,
  },
  // Most of its pellets land at close range and drop an enemy in one; at twenty metres
  // the pattern is wider than a box and it takes two.
  shotgun: {
    kind: 'gun', label: 'SHOTGUN', damage: 11, cooldown: 0.9, knockback: 0.8, push: 140,
    range: 35, pellets: 8, spread: 0.075, assistCone: 0.14,
  },
};

export interface WeaponState {
  /** In hand, or null when holstered. */
  drawn: WeaponKind | null;
  /** Clock seconds before which the trigger does nothing. */
  readyAt: number;
  /** Clock seconds of the last attack, for the swing and the muzzle flash. */
  lastAttackAt: number;
  /** Attacks made so far; seeds each shot's scatter so a pattern is never repeated. */
  shots: number;
}

export function createWeaponState(): WeaponState {
  return { drawn: null, readyAt: 0, lastAttackAt: Number.NEGATIVE_INFINITY, shots: 0 };
}

/** A number key: draws that weapon, or puts it away if it is the one already in hand. */
export function selectWeapon(state: WeaponState, kind: WeaponKind): void {
  state.drawn = state.drawn === kind ? null : kind;
}

/** The touch button: holstered, then each weapon in WEAPON_ORDER, then holstered again. */
export function cycleWeapon(state: WeaponState): void {
  const index = state.drawn === null ? -1 : WEAPON_ORDER.indexOf(state.drawn);
  state.drawn = index + 1 < WEAPON_ORDER.length ? WEAPON_ORDER[index + 1] : null;
}

/** Attacks if a weapon is drawn and ready, and says whether it did. A held trigger calls
 * this every tick, so the cooldown alone sets the rate of fire. */
export function tryAttack(state: WeaponState, now: number): boolean {
  if (state.drawn === null || now < state.readyAt) return false;
  state.readyAt = now + WEAPONS[state.drawn].cooldown;
  state.lastAttackAt = now;
  state.shots += 1;
  return true;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/** Writes the unit vector for `yaw` and `pitch` into `out`. */
export function aimDirection<T extends Vec3Like>(yaw: number, pitch: number, out: T): T {
  const flat = Math.cos(pitch);
  out.x = Math.sin(yaw) * flat;
  out.y = Math.sin(pitch);
  out.z = Math.cos(yaw) * flat;
  return out;
}

/**
 * Where pellet `pellet` of shot `shot` goes, as offsets from the aim, inside a disc of
 * radius `spread`. A hash of the two indices rather than Math.random, so a test can say
 * exactly where a pattern lands and a replay lands it there again.
 */
export function pelletOffset(shot: number, pellet: number, spread: number): { yaw: number; pitch: number } {
  if (spread <= 0) return { yaw: 0, pitch: 0 };
  const angle = hash01(shot * 92821 + pellet * 68917 + 1) * Math.PI * 2;
  // sqrt for an even spread over the disc rather than a clump at its centre.
  const radius = Math.sqrt(hash01(shot * 37307 + pellet * 15731 + 7)) * spread;
  return { yaw: Math.cos(angle) * radius, pitch: Math.sin(angle) * radius };
}

/** Something a weapon can be aimed at: a centre and how far round it counts as on it. */
export interface AimTarget extends Vec3Like {
  radius: number;
}

/**
 * The target a shot fired along `yaw` from `origin` bends onto, or -1. Within the cone
 * either side of the aim and inside the range; of those, the one nearest the aim line,
 * with distance as the tie-break so a box behind another is not chosen over it.
 */
export function pickAssistTarget(
  origin: Vec3Like,
  yaw: number,
  targets: readonly AimTarget[],
  cone: number,
  range: number,
): number {
  let best = -1;
  let bestScore = Infinity;
  for (let i = 0; i < targets.length; i += 1) {
    const target = targets[i];
    const dx = target.x - origin.x;
    const dz = target.z - origin.z;
    const distance = Math.hypot(dx, dz);
    if (distance > range || distance < 1e-3) continue;
    // A box's own width widens the cone near it: up close a box fills more of the view.
    const off = Math.abs(wrapAngle(Math.atan2(dx, dz) - yaw)) - Math.atan(target.radius / distance);
    if (off > cone) continue;
    const score = Math.max(0, off) + distance * 0.002;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/** The aim, in yaw and pitch, from `origin` straight at `target`. */
export function aimAt(origin: Vec3Like, target: Vec3Like): { yaw: number; pitch: number } {
  const dx = target.x - origin.x;
  const dz = target.z - origin.z;
  return { yaw: Math.atan2(dx, dz), pitch: Math.atan2(target.y - origin.y, Math.hypot(dx, dz)) };
}

/**
 * Every target a swing from `origin` along `yaw` connects with: within `reach` of the
 * walker counting the target's own size, inside the arc, and not far above or below the
 * swing (a box on a wall the walker is standing under is not in reach of a crowbar).
 */
export function meleeTargets(
  origin: Vec3Like,
  yaw: number,
  targets: readonly AimTarget[],
  reach: number,
  halfArc: number,
): number[] {
  const hits: number[] = [];
  for (let i = 0; i < targets.length; i += 1) {
    const target = targets[i];
    const dx = target.x - origin.x;
    const dz = target.z - origin.z;
    if (Math.abs(target.y - origin.y) > MELEE_VERTICAL_REACH + target.radius) continue;
    const distance = Math.hypot(dx, dz);
    if (distance - target.radius > reach) continue;
    // Something the walker is standing inside is hit whichever way the swing goes.
    if (distance > target.radius && Math.abs(wrapAngle(Math.atan2(dx, dz) - yaw)) > halfArc) continue;
    hits.push(i);
  }
  return hits;
}

/** Metres above or below the swing's height a target's centre may be and still be hit. */
const MELEE_VERTICAL_REACH = 1.1;

export function wrapAngle(radians: number): number {
  return Math.atan2(Math.sin(radians), Math.cos(radians));
}

function hash01(seed: number): number {
  // Integer hash (a variant of Thomas Wang's), folded into [0, 1).
  let h = Math.imul(seed | 0, 0x27d4eb2d) ^ 0x165667b1;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
