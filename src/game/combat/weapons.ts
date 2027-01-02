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

import { wrapAngle } from '@/world/angle';
import type { CombatSound } from '@/game/audio/combatSounds';

/** Letters only: a hit on another player names its weapon, and protocol.ts drops a name with
 * anything else in it. */
export type WeaponKind = 'crowbar' | 'pistol' | 'shotgun' | 'rifle' | 'sniper' | 'launcher' | 'grenade' | 'chainsaw';

/** The order the number keys and the touch button walk through. */
export const WEAPON_ORDER: readonly WeaponKind[] = [
  'crowbar', 'pistol', 'shotgun', 'rifle', 'sniper', 'launcher', 'grenade', 'chainsaw',
];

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
  /** Heard on every use of it. */
  sound: CombatSound;
}

export interface MeleeWeapon extends WeaponBase {
  kind: 'melee';
  /** Metres from the walker's centre to the far edge of the swing. */
  reach: number;
  /** Radians either side of the aim the swing sweeps. */
  halfArc: number;
  /** Heard when it meets something. */
  strikes: CombatSound;
}

/** What is aimed from a distance, whatever comes out of it. */
interface AimedWeapon extends WeaponBase {
  range: number;
  /** Radians either side of the aim within which a shot bends onto an enemy. The view
   * is a chase camera with no crosshair to line up, so without this an enemy a few degrees
   * off the walker's facing could not be hit at all. */
  assistCone: number;
  /** Radians the muzzle kicks up on a shot. */
  kick: number;
}

export interface GunWeapon extends AimedWeapon {
  kind: 'gun';
  pellets: number;
  /** Radians of scatter at the edge of the pattern. */
  spread: number;
  /** Degrees of view through its scope, for a gun with one. */
  scopeFov?: number;
}

/** What goes off: `damage` is what the middle of the blast does. */
interface Blast {
  /** Metres from the middle at which the blast does nothing any more. */
  blastRadius: number;
}

/** Fires something that flies straight and goes off on the first thing it meets. */
export interface LauncherWeapon extends AimedWeapon, Blast {
  kind: 'launcher';
  /** m/s. */
  speed: number;
}

/** Thrown in an arc, and goes off when its fuse has burnt down. */
export interface ThrownWeapon extends AimedWeapon, Blast {
  kind: 'thrown';
  /** m/s of a throw at nothing in particular; one at an enemy is thrown to land by it. */
  speed: number;
  /** Seconds from the hand to the bang. */
  fuse: number;
}

export type RangedWeapon = GunWeapon | LauncherWeapon | ThrownWeapon;
export type WeaponSpec = MeleeWeapon | RangedWeapon;

export const WEAPONS: Record<WeaponKind, WeaponSpec> = {
  // Two hits to drop an enemy, and a swing a little slower than a pistol's trigger.
  crowbar: { kind: 'melee', label: 'CROWBAR', damage: 34, cooldown: 0.5, knockback: 5, push: 600, reach: 2.1, halfArc: 0.9, sound: 'swing', strikes: 'thud' },
  pistol: {
    kind: 'gun', label: 'PISTOL', damage: 25, cooldown: 0.28, knockback: 1.5, push: 400,
    range: 80, pellets: 1, spread: 0.006, assistCone: 0.1, kick: 0.2, sound: 'pistol',
  },
  // Most of its pellets land at close range and drop an enemy in one; at twenty metres
  // the pattern is wider than a zombie and it takes two.
  shotgun: {
    kind: 'gun', label: 'SHOTGUN', damage: 11, cooldown: 0.9, knockback: 0.8, push: 140,
    range: 35, pellets: 8, spread: 0.075, assistCone: 0.14, kick: 0.35, sound: 'shotgun',
  },
  // Ten a second. Each does less than a pistol's, and they scatter: it wins by the number.
  rifle: {
    kind: 'gun', label: 'AK-47', damage: 18, cooldown: 0.1, knockback: 0.7, push: 260,
    range: 120, pellets: 1, spread: 0.02, assistCone: 0.08, kick: 0.09, sound: 'rifle',
  },
  // One shot drops anything but a bearman, from as far as the scope can find it.
  sniper: {
    kind: 'gun', label: 'SNIPER', damage: 140, cooldown: 1.4, knockback: 7, push: 1_500,
    range: 400, pellets: 1, spread: 0.003, assistCone: 0.05, kick: 0.3, sound: 'sniper', scopeFov: 11,
  },
  // A direct hit wrecks any vehicle there is (health.ts); a near miss, most of them.
  launcher: {
    kind: 'launcher', label: 'RPG', damage: 280, cooldown: 1.8, knockback: 12, push: 9_000,
    range: 200, speed: 48, blastRadius: 7.5, assistCone: 0.08, kick: 0.25, sound: 'rocket',
  },
  grenade: {
    kind: 'thrown', label: 'GRENADE', damage: 190, cooldown: 0.9, knockback: 10, push: 7_000,
    range: 28, speed: 14, blastRadius: 6.5, fuse: 2.4, assistCone: 0.2, kick: 0, sound: 'swing',
  },
  // Held against something: a tree is through in a second and a half.
  chainsaw: {
    kind: 'melee', label: 'CHAINSAW', damage: 12, cooldown: 0.1, knockback: 0.6, push: 120,
    reach: 1.9, halfArc: 0.5, sound: 'chainsaw', strikes: 'grind',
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
  /** Looking through the scope of the gun in hand. */
  scoped: boolean;
}

export function createWeaponState(): WeaponState {
  return { drawn: null, readyAt: 0, lastAttackAt: Number.NEGATIVE_INFINITY, shots: 0, scoped: false };
}

/** A number key: draws that weapon, or puts it away if it is the one already in hand. */
export function selectWeapon(state: WeaponState, kind: WeaponKind): void {
  takeInHand(state, state.drawn === kind ? null : kind);
}

/** The touch button: holstered, then each weapon of `carried` in turn, then holstered again. */
export function cycleWeapon(state: WeaponState, carried: readonly WeaponKind[] = WEAPON_ORDER): void {
  const index = state.drawn === null ? -1 : carried.indexOf(state.drawn);
  takeInHand(state, index + 1 < carried.length ? carried[index + 1] : null);
}

/** Every change of what is in hand goes through here, so that no weapon is taken up already
 * looking through the last one's scope. */
export function takeInHand(state: WeaponState, kind: WeaponKind | null): void {
  state.drawn = kind;
  state.scoped = false;
}

/** Up to the scope of the gun in hand or down from it: whether it has one. */
export function toggleScope(state: WeaponState): boolean {
  if (scopeFov(state.drawn) === null) return false;
  state.scoped = !state.scoped;
  return true;
}

/** Degrees of view through a weapon's scope, or null for one with none. */
export function scopeFov(kind: WeaponKind | null): number | null {
  const spec = kind ? WEAPONS[kind] : null;
  return spec?.kind === 'gun' ? spec.scopeFov ?? null : null;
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
 * with distance as the tie-break so one behind another is not chosen over it.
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
    // An enemy's own width widens the cone near it: up close it fills more of the view.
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
 * swing (one on a wall the walker is standing under is not in reach of a crowbar).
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

function hash01(seed: number): number {
  // Integer hash (a variant of Thomas Wang's), folded into [0, 1).
  let h = Math.imul(seed | 0, 0x27d4eb2d) ^ 0x165667b1;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
