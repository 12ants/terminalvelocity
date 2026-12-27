/**
 * Animals as something to hunt: how much each takes to bring down, how big a mark it is, and
 * the meat on it. What an animal does when it is hit is its keeper's (wildlifeLayer.ts,
 * horseHerd.ts); what a weapon does is combat's.
 */
import type { ItemStack } from '@/game/inventory/inventory';

export type QuarryKind = 'gull' | 'fox' | 'deer' | 'horse';

export interface QuarrySpec {
  /** A pistol shot is 25, a crowbar 34 and a shotgun close to 88 (combat/weapons.ts). */
  hp: number;
  /** The ball a shot or a swing has to land on, and its middle's height over the feet, metres. */
  radius: number;
  centreY: number;
  /** Pieces of meat on it. */
  meat: number;
  /** m/s a vehicle must be doing to kill it, and the share of its speed that costs. */
  runOver: number;
  drag: number;
}

export const QUARRY: Readonly<Record<QuarryKind, QuarrySpec>> = {
  gull: { hp: 10, radius: 0.3, centreY: 0.2, meat: 1, runOver: 4, drag: 0 },
  fox: { hp: 25, radius: 0.35, centreY: 0.35, meat: 1, runOver: 4, drag: 0.01 },
  deer: { hp: 50, radius: 0.5, centreY: 0.65, meat: 3, runOver: 5, drag: 0.06 },
  // Five to a pocket: one horse fills one.
  horse: { hp: 100, radius: 0.8, centreY: 1.1, meat: 5, runOver: 7, drag: 0.25 },
};

/** A living animal, as combat aims at it: where its middle is, and what hitting it does. */
export interface Quarry {
  kind: QuarryKind;
  x: number;
  y: number;
  z: number;
  /** Takes `damage` off it; true if that killed it. */
  hit(damage: number): boolean;
}

/** A dead one with meat left on it. */
export interface Carcass {
  kind: QuarryKind;
  /** The middle of it as it lies. */
  x: number;
  y: number;
  z: number;
  meat: number;
  /** Takes `pieces` off it. */
  cut(pieces: number): void;
}

/** How long an animal takes to go over, seconds. */
const FALL_SECONDS = 0.55;

/** How far over it is, 0 to 1, `since` seconds after it was killed: slow to start and quick to
 * land, as a thing falling is. */
export function fallenShare(since: number): number {
  const t = Math.max(0, Math.min(1, since / FALL_SECONDS));
  return t * t;
}

const REACH: Readonly<Record<QuarryKind, number>> = { gull: 1.7, fox: 1.7, deer: 2.1, horse: 2.8 };
/** Further above or below than this it is on another level, metres. */
const REACH_UP = 1.6;

/** The nearest carcass somebody standing at `at` can cut meat from. */
export function carcassInReach(carcasses: readonly Carcass[], at: { x: number; y: number; z: number }): Carcass | null {
  let best: Carcass | null = null;
  let nearest = Infinity;
  for (const carcass of carcasses) {
    const off = Math.hypot(carcass.x - at.x, carcass.z - at.z);
    if (carcass.meat <= 0 || off > REACH[carcass.kind] || off >= nearest || Math.abs(carcass.y - at.y) > REACH_UP) continue;
    best = carcass;
    nearest = off;
  }
  return best;
}

/** Takes what meat there is room for, a piece at a time, and leaves the rest: how many. */
export function takeMeat(carcass: Carcass, take: (stacks: readonly ItemStack[]) => boolean): number {
  let taken = 0;
  while (taken < carcass.meat && take([{ item: 'meat', count: 1 }])) taken += 1;
  carcass.cut(taken);
  return taken;
}
