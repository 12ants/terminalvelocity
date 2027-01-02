/**
 * How the night's enemies go about it, where a bearman just walks at the walker:
 *
 * - a zombie shambles straight at them, weaving, and lurches the last few metres;
 * - a stalker creeps up behind and stands stock still while looked at, until it is near, or
 *   has been stared at long enough, and rushes; it slips away after a hit;
 * - a wolf wanders on its own business, goes for a walker who comes near or hurts it, backs
 *   off after a bite, and runs for good once badly hurt;
 * - a hazmat man walks his round, and once he has seen the walker, or been hurt, comes on
 *   without a pause until he is left well behind.
 *
 * Each says which way it wants to go and how fast; enemies.ts does the moving. Chance comes
 * from the enemy's id and its count of choices, so a tick needs no random source.
 */
import type { Enemy, EnemyTarget } from './enemies';

export type EnemyMood = 'hunt' | 'stalk' | 'watched' | 'rush' | 'roam' | 'away' | 'stomp' | 'wail' | 'stunned';

export const STALKER = {
  creep: 3.4,
  rush: 7,
  away: 5.5,
  /** Metres at which it stops hiding, and beyond which a rush is given up. */
  rushRange: 7,
  loseRange: 22,
  /** Half the angle, radians, in which the walker is taken to see it, and how far. */
  sightHalfAngle: 0.75,
  sightRange: 45,
  /** Seconds stared at before it comes anyway. */
  patience: 6,
  awaySeconds: 4,
} as const;

export const WOLF = {
  walk: 1.4,
  run: 7,
  /** Metres within which it goes for the walker, and beyond which it loses interest. */
  notice: 13,
  loseRange: 30,
  /** Seconds it backs off after a bite. */
  awaySeconds: 3.5,
  /** Share of its health under which it runs and does not come back. */
  flees: 0.45,
  /** Metres from the walker past which its wandering leans back, to be met at all. */
  strays: 45,
} as const;

export const HAZMAT = {
  walk: 1.3,
  /** Faster than a walk, and outrun at a run. */
  run: 3.6,
  notice: 17,
  loseRange: 38,
  strays: 40,
} as const;

/** Radians a zombie weaves either side of its way. */
const WEAVE = 0.4;

export interface Intent {
  heading: number;
  speed: number;
  /** Stops at arm's length of the walker rather than going on past. */
  closing: boolean;
}

const wrap = (radians: number) => Math.atan2(Math.sin(radians), Math.cos(radians));
const roll = (enemy: Enemy, salt: number) => {
  const value = Math.sin(enemy.id * 12.9898 + enemy.choices * 78.233 + salt * 37.719) * 43758.5453;
  return value - Math.floor(value);
};

function turnTo(enemy: Enemy, mood: EnemyMood, until: number): void {
  enemy.mood = mood;
  enemy.moodUntil = until;
  enemy.watched = 0;
}

/** Whether the walker's back is not turned on it. Unknown which way they look: it is seen. */
export function isWatched(enemy: Pick<Enemy, 'x' | 'z'>, target: EnemyTarget, distance: number): boolean {
  if (distance > STALKER.sightRange) return false;
  if (target.facing === undefined) return true;
  return Math.abs(wrap(Math.atan2(enemy.x - target.x, enemy.z - target.z) - target.facing)) < STALKER.sightHalfAngle;
}

const out: Intent = { heading: 0, speed: 0, closing: true };

/** What it does this tick. The one object is reused: read it before asking again. */
export function thinkAtNight(enemy: Enemy, target: EnemyTarget, bearing: number, distance: number, now: number, dt: number): Intent {
  out.heading = bearing;
  out.closing = true;
  if (enemy.kind === 'zombie') {
    const near = distance < 7;
    out.speed = near ? 2.6 : 1.5;
    if (!near) out.heading += Math.sin(now * 0.9 + enemy.id * 2.1) * WEAVE;
    return out;
  }
  const ways = enemy.kind === 'hazmat' ? HAZMAT : WOLF;
  if (enemy.mood === 'away') {
    out.heading = bearing + Math.PI + (enemy.id % 2 ? 0.5 : -0.5);
    out.closing = false;
    out.speed = enemy.kind === 'stalker' ? STALKER.away : ways.run;
    if (now >= enemy.moodUntil) turnTo(enemy, enemy.kind === 'stalker' ? 'stalk' : 'roam', now);
    return out;
  }
  if (enemy.kind === 'stalker') {
    if (enemy.mood === 'rush') {
      if (distance > STALKER.loseRange) turnTo(enemy, 'stalk', now);
      out.speed = STALKER.rush;
      return out;
    }
    const watched = isWatched(enemy, target, distance);
    enemy.mood = watched ? 'watched' : 'stalk';
    if (watched) enemy.watched += dt;
    if (distance < STALKER.rushRange || enemy.watched > STALKER.patience) turnTo(enemy, 'rush', now);
    out.speed = enemy.mood === 'watched' ? 0 : STALKER.creep;
    return out;
  }
  if (enemy.mood === 'rush') {
    if (distance > ways.loseRange) turnTo(enemy, 'roam', now);
    out.speed = ways.run;
    return out;
  }
  if (distance < ways.notice) turnTo(enemy, 'rush', now);
  else if (now >= enemy.moodUntil) {
    enemy.choices += 1;
    enemy.moodUntil = now + 3 + roll(enemy, 1) * 6;
    enemy.roamHeading = distance > ways.strays ? bearing + (roll(enemy, 2) - 0.5) * 2 : roll(enemy, 2) * Math.PI * 2;
  }
  // Every third choice or so is to stand and look about.
  const standing = roll(enemy, 3) < 0.3;
  out.heading = standing ? enemy.heading : enemy.roamHeading;
  out.speed = standing ? 0 : ways.walk;
  out.closing = false;
  return out;
}

/** After landing a hit: a stalker and a wolf are off again, for a while. */
export function afterHitting(enemy: Enemy, now: number): void {
  if (enemy.kind === 'stalker') turnTo(enemy, 'away', now + STALKER.awaySeconds);
  else if (enemy.kind === 'wolf') turnTo(enemy, 'away', now + WOLF.awaySeconds);
}

/** After taking one and living. */
export function afterHurt(enemy: Enemy, now: number): void {
  if (enemy.kind === 'wolf' && enemy.hp <= enemy.maxHp * WOLF.flees) turnTo(enemy, 'away', Infinity);
  else if (enemy.kind !== 'zombie' && enemy.kind !== 'bearman' && enemy.mood !== 'away') turnTo(enemy, 'rush', now);
}
