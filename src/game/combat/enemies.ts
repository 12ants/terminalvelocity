/**
 * The enemies: heavy axe-wielding bearmen that turn up out of sight round
 * the walker and close in on it; and at night, in the places haunts.ts names, zombies,
 * stalkers, wolves and hazmat men instead, whose ways are nightMinds.ts's.
 *
 * Rudimentary on purpose. An enemy has no pathfinding: it heads straight for the walker
 * and slides along whatever is in the way, through the same character controller the
 * walker uses (combatSystem.ts supplies it as `EnemyWorld.move`), so it is stopped by a
 * wall rather than walking through it, and can be lost behind a building.
 *
 * Everything here is pure state and arithmetic over injected ground and movement queries,
 * so it is tested without a scene or a physics world.
 */

import { afterHitting, afterHurt, thinkAtNight, type EnemyMood } from './nightMinds';
import { afterHittingDay, afterHurtDay, isDayKind, onBlockedDay, thinkByDay } from './dayMinds';

export type EnemyKind = 'bearman' | 'zombie' | 'stalker' | 'wolf' | 'hazmat' | 'office_rat' | 'power_walker' | 'man_baby';

export type EnemyMoveState = 'idle' | 'walk' | 'sprint';

export interface EnemySpec {
  /** Horizontal collider radius, metres. */
  radius: number;
  /** Full standing height, metres, for roof clearance and rendering scale. */
  height: number;
  /** Height above feet of the aim/hit sphere centre, metres. */
  hitCenterY: number;
  /** Gun hit sphere radius, metres. */
  hitRadius: number;
  maxHp: number;
  /** Base chase speed, m/s. */
  speed: number;
  /** Speed when charging within `sprintRange`, m/s. */
  sprintSpeed: number;
  /** Distance from the walker within which the enemy shifts up to `sprintSpeed`, metres
   * (0 for enemies with one speed). */
  sprintRange: number;
  /** rad/s an enemy turns toward its target. */
  turnRate: number;
  /** Gap, metres, between the enemy's edge and the walker's at which it lands a hit. */
  contactGap: number;
  contactDamage: number;
  /** Seconds between one enemy's hits while it stays in contact. */
  attackInterval: number;
  /** Metres either side of the walker's height an enemy can still reach it from. */
  contactHeight: number;
  /** Multiplier on knockback velocity from hits and shoves (heavier enemies budge less). */
  knockbackScale: number;
  /** Minimum centre-to-centre separation from other enemies, metres. */
  separation: number;
  /** Street boss: immune to instant car run-over and gated by a long respawn cooldown. */
  boss?: boolean;
}

export const ENEMY_SPECS: Record<EnemyKind, EnemySpec> = {
  bearman: {
    radius: 0.55,
    height: 2.2,
    hitCenterY: 1.15,
    hitRadius: 0.85,
    maxHp: 150,
    // Stalks at a slow lumber from afar, then raises its axe and sprints inside 14 m
    // (faster than a walk, still outrunnable by the walker's sprint).
    speed: 2.6,
    sprintSpeed: 4.2,
    sprintRange: 14,
    turnRate: 4.2,
    contactGap: 0.55,
    contactDamage: 24,
    attackInterval: 1.15,
    contactHeight: 2.2,
    knockbackScale: 0.4,
    separation: 1.35,
  },
  // The speeds of the rest are their minds' (nightMinds.ts); these say which stride
  // is a walk and which a run.
  zombie: {
    radius: 0.42,
    height: 1.75,
    hitCenterY: 1,
    hitRadius: 0.68,
    maxHp: 90,
    speed: 1.5,
    sprintSpeed: 2.6,
    sprintRange: 0,
    turnRate: 2.2,
    contactGap: 0.45,
    contactDamage: 14,
    attackInterval: 1.4,
    contactHeight: 1.8,
    knockbackScale: 0.7,
    separation: 0.95,
  },
  stalker: {
    radius: 0.4,
    height: 2.3,
    hitCenterY: 1.2,
    hitRadius: 0.78,
    maxHp: 80,
    speed: 3.4,
    sprintSpeed: 7,
    sprintRange: 0,
    turnRate: 7,
    contactGap: 0.6,
    contactDamage: 28,
    attackInterval: 1,
    contactHeight: 2.2,
    knockbackScale: 0.8,
    separation: 1.4,
  },
  wolf: {
    radius: 0.4,
    height: 0.95,
    hitCenterY: 0.6,
    hitRadius: 0.62,
    maxHp: 55,
    speed: 1.4,
    sprintSpeed: 7,
    sprintRange: 0,
    turnRate: 5,
    contactGap: 0.5,
    contactDamage: 10,
    attackInterval: 1,
    contactHeight: 1.5,
    knockbackScale: 1,
    separation: 1.5,
  },
  // Slower to come than a bearman and lighter in the blow, but the suit takes some getting through.
  hazmat: {
    radius: 0.42,
    height: 1.82,
    hitCenterY: 1,
    hitRadius: 0.7,
    maxHp: 120,
    speed: 1.3,
    sprintSpeed: 3.6,
    sprintRange: 0,
    turnRate: 3.4,
    contactGap: 0.5,
    contactDamage: 18,
    attackInterval: 1.3,
    contactHeight: 1.9,
    knockbackScale: 0.6,
    separation: 1.2,
  },
  // Human office worker: never punches, kills through his proximity boredom aura.
  office_rat: {
    radius: 0.42,
    height: 1.74,
    hitCenterY: 0.98,
    hitRadius: 0.68,
    maxHp: 85,
    speed: 1.7,
    sprintSpeed: 3.4,
    sprintRange: 0,
    turnRate: 3.0,
    contactGap: 0.45,
    contactDamage: 0,
    attackInterval: 1.2,
    contactHeight: 1.8,
    knockbackScale: 0.9,
    separation: 1.1,
  },
  // Nordic walker with trekking poles: extra reach and a strong horizontal shove.
  power_walker: {
    radius: 0.42,
    height: 1.78,
    hitCenterY: 1.02,
    hitRadius: 0.68,
    maxHp: 95,
    speed: 3.1,
    sprintSpeed: 5.2,
    sprintRange: 0,
    turnRate: 2.6,
    contactGap: 0.85,
    contactDamage: 16,
    attackInterval: 1.0,
    contactHeight: 1.8,
    knockbackScale: 0.75,
    separation: 1.05,
  },
  // Pathetic, towering 4.8 m street boss: car-proof, two-phase tantrums.
  man_baby: {
    radius: 1.35,
    height: 4.8,
    hitCenterY: 2.4,
    hitRadius: 1.65,
    maxHp: 850,
    speed: 2.0,
    sprintSpeed: 5.6,
    sprintRange: 0,
    turnRate: 1.8,
    contactGap: 1.5,
    contactDamage: 36,
    attackInterval: 1.7,
    contactHeight: 3.2,
    knockbackScale: 0.05,
    separation: 2.8,
    boss: true,
  },
};

export const ENEMY = {
  /** Ring, metres round the walker, new enemies are placed in: past the edge of what a
   * chase camera shows at street level, close enough to arrive within ten seconds. */
  spawnMinRadius: 24,
  spawnMaxRadius: 40,
  /** Seconds between spawns while fewer than `maxAlive` are up. */
  spawnInterval: 2.2,
  maxAlive: 8,
  /** The same after a bearman: he takes a magazine to stop, so the next is not on his heels. */
  bearmanSpawnInterval: 7,
  /** Bearmen alive at once. */
  maxBearmen: 2,
  /** Seconds before another Man Baby boss can spawn after one dies or despawns. */
  bossCooldown: 180,
  /** Further than this from the walker an enemy is dropped: left behind by a car, or the
   * walker teleported away. */
  despawnRadius: 110,
  /** Seconds a killed enemy takes to shrink/fall away. */
  dyingSeconds: 0.7,
  /** 1/s at which a shove dies away. */
  knockDecay: 6,
  /** How far, metres, an enemy can step up onto higher ground in one tick's worth of
   * movement; more than that is a wall, and the controller already stopped it there. */
  stepUp: 0.6,
  /** Seconds an enemy walks along a wall it has been stopped by before trying the straight
   * line again. With no pathfinding this is all that gets one round a building corner;
   * without it one with a wall between it and the walker stood there for good. */
  detourSeconds: 1.2,
  /** Share of a tick's chase that counts as stopped: less headway than this is a wall. */
  blockedProgress: 0.3,
} as const;

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  /** Ground under the enemy's centre: it stands on it. */
  y: number;
  z: number;
  heading: number;
  hp: number;
  maxHp: number;
  moveState: EnemyMoveState;
  knockX: number;
  knockZ: number;
  /** Clock seconds before which it cannot land another hit. */
  nextAttackAt: number;
  /** Clock seconds it was killed, or null while alive. */
  diedAt: number | null;
  /** Clock seconds it was last hit, for the flash. */
  hitAt: number;
  spawnedAt: number;
  /** Until this clock time it walks square to the walker's bearing, on `detourSide`. */
  detourUntil: number;
  detourStartedAt: number;
  /** +1 turns left of the walker's bearing, -1 right. */
  detourSide: 1 | -1;
  /** Metres walked, for its stride to be drawn from. */
  walked: number;
  /** The rest is nightMinds.ts's and dayMinds.ts's; a bearman only ever hunts. */
  mood: EnemyMood;
  moodUntil: number;
  /** Seconds a stalker has been stared at since it last did anything about it. */
  watched: number;
  roamHeading: number;
  choices: number;
  /** Clock seconds before a boss can trigger its next stomp or wail. */
  nextSpecialAt: number;
}

/** Side-effects accumulated during one stepEnemies tick for combatSystem/runtime. */
export interface EnemyStepEffects {
  staminaDrain: number;
  boredomSlow: number;
  auraDamage: number;
  stompDamage: number;
  shoveX: number;
  shoveZ: number;
  stompAt: { x: number; z: number; radius: number } | null;
  mumbling: boolean;
  wailing: boolean;
  stomped: boolean;
  poleJab: boolean;
}

export function createEnemyStepEffects(): EnemyStepEffects {
  return {
    staminaDrain: 0,
    boredomSlow: 1,
    auraDamage: 0,
    stompDamage: 0,
    shoveX: 0,
    shoveZ: 0,
    stompAt: null,
    mumbling: false,
    wailing: false,
    stomped: false,
    poleJab: false,
  };
}

export function resetEnemyStepEffects(effects: EnemyStepEffects): EnemyStepEffects {
  effects.staminaDrain = 0;
  effects.boredomSlow = 1;
  effects.auraDamage = 0;
  effects.stompDamage = 0;
  effects.shoveX = 0;
  effects.shoveZ = 0;
  effects.stompAt = null;
  effects.mumbling = false;
  effects.wailing = false;
  effects.stomped = false;
  effects.poleJab = false;
  return effects;
}

/** What an enemy needs of the world to move through it. */
export interface EnemyWorld {
  /** Ground height at a point, no higher than `maxHeight`. */
  groundAt(x: number, z: number, maxHeight?: number): number;
  /** A move from where the enemy stands to the desired point, resolved against walls. */
  move(feetY: number, fromX: number, fromZ: number, toX: number, toZ: number, radius: number): { x: number; z: number };
}

export interface EnemyTarget {
  x: number;
  /** Feet height. */
  y: number;
  z: number;
  /** Horizontal radius of the target's own body. */
  radius: number;
  /** Which way it looks, which a stalker minds. */
  facing?: number;
  /** Walker's current stamina, read by the office rat's boredom aura. */
  stamina?: number;
  /** Whether the walker is on the ground, read by the man baby's stomp shockwave. */
  grounded?: boolean;
}

export interface EnemyDirector {
  enemies: Enemy[];
  nextId: number;
  nextSpawnAt: number;
  /** Clock seconds before which nothing spawns: after the walker goes down. */
  pausedUntil: number;
  /** Clock seconds before another street boss may spawn. */
  nextBossAt: number;
  kills: number;
}

export function createEnemyDirector(): EnemyDirector {
  return { enemies: [], nextId: 1, nextSpawnAt: 0, pausedUntil: 0, nextBossAt: 0, kills: 0 };
}

export function isAlive(enemy: Enemy): boolean {
  return enemy.diedAt === null;
}

export function aliveCount(director: EnemyDirector): number {
  let count = 0;
  for (const enemy of director.enemies) if (isAlive(enemy)) count += 1;
  return count;
}

export function aliveCountByKind(director: EnemyDirector, kind: EnemyKind): number {
  let count = 0;
  for (const enemy of director.enemies) if (isAlive(enemy) && enemy.kind === kind) count += 1;
  return count;
}

/** Who comes where the night has nobody of its own: a bearman, or null with `maxBearmen` up. */
export function pickSpawnKind(director: EnemyDirector): EnemyKind | null {
  return aliveCountByKind(director, 'bearman') < ENEMY.maxBearmen ? 'bearman' : null;
}

/** Whether a new enemy is due: fewer than the cap up, the interval passed, not paused. */
export function wantsSpawn(director: EnemyDirector, now: number): boolean {
  return now >= director.nextSpawnAt && now >= director.pausedUntil && aliveCount(director) < ENEMY.maxAlive;
}

/** A point on the spawn ring round (cx, cz), from two draws of `random` in [0, 1). */
export function spawnPointAround(cx: number, cz: number, random: () => number): { x: number; z: number } {
  const angle = random() * Math.PI * 2;
  const radius = ENEMY.spawnMinRadius + random() * (ENEMY.spawnMaxRadius - ENEMY.spawnMinRadius);
  return { x: cx + Math.sin(angle) * radius, z: cz + Math.cos(angle) * radius };
}

/** Puts a new enemy at (x, z) on the ground, facing (faceX, faceZ), and restarts the
 * spawn interval. */
export function addEnemy(
  director: EnemyDirector,
  x: number,
  y: number,
  z: number,
  faceX: number,
  faceZ: number,
  now: number,
  kind: EnemyKind = 'bearman',
): Enemy {
  const spec = ENEMY_SPECS[kind];
  const heading = Math.atan2(faceX - x, faceZ - z);
  const initialMood: EnemyMood = kind === 'wolf' || kind === 'hazmat' || kind === 'office_rat' || kind === 'power_walker'
    ? 'roam'
    : kind === 'stalker' ? 'stalk' : 'hunt';
  const enemy: Enemy = {
    id: director.nextId,
    kind,
    x,
    y,
    z,
    heading,
    hp: spec.maxHp,
    maxHp: spec.maxHp,
    moveState: 'walk',
    knockX: 0,
    knockZ: 0,
    nextAttackAt: now,
    diedAt: null,
    hitAt: Number.NEGATIVE_INFINITY,
    spawnedAt: now,
    detourUntil: Number.NEGATIVE_INFINITY,
    detourStartedAt: Number.NEGATIVE_INFINITY,
    // Alternating by id, so two enemies stopped by the same wall go round it both ways.
    detourSide: director.nextId % 2 === 0 ? 1 : -1,
    walked: 0,
    mood: initialMood,
    moodUntil: now,
    watched: 0,
    roamHeading: heading,
    choices: 0,
    nextSpecialAt: now + 3.5,
  };
  director.nextId += 1;
  director.enemies.push(enemy);
  director.nextSpawnAt = now + (kind === 'bearman' || spec.boss ? ENEMY.bearmanSpawnInterval : ENEMY.spawnInterval);
  return enemy;
}

/**
 * Takes `amount` off an enemy and shoves it along (dirX, dirZ) at `knockback` m/s (scaled
 * by the kind's knockback resistance). Returns true if this hit killed it; one already
 * dying takes nothing.
 */
export function damageEnemy(
  director: EnemyDirector,
  enemy: Enemy,
  amount: number,
  dirX: number,
  dirZ: number,
  knockback: number,
  now: number,
): boolean {
  if (!isAlive(enemy)) return false;
  enemy.hp = Math.max(0, enemy.hp - amount);
  enemy.hitAt = now;
  const length = Math.hypot(dirX, dirZ);
  if (length > 1e-6) {
    const scaled = knockback * ENEMY_SPECS[enemy.kind].knockbackScale;
    enemy.knockX += (dirX / length) * scaled;
    enemy.knockZ += (dirZ / length) * scaled;
  }
  if (enemy.hp > 0) {
    if (isDayKind(enemy.kind)) afterHurtDay(enemy, now);
    else afterHurt(enemy, now);
    return false;
  }
  enemy.diedAt = now;
  director.kills += 1;
  if (ENEMY_SPECS[enemy.kind].boss) director.nextBossAt = now + ENEMY.bossCooldown;
  return true;
}

/**
 * One tick: every live enemy turns toward the target and moves on it, shoves decay,
 * crowded enemies push apart, and those in contact land their hits. Returns the damage
 * landed on the target this tick.
 */
export function stepEnemies(
  director: EnemyDirector,
  target: EnemyTarget,
  now: number,
  dt: number,
  world: EnemyWorld,
  effects?: EnemyStepEffects,
): number {
  const decay = Math.exp(-ENEMY.knockDecay * dt);
  if (effects) resetEnemyStepEffects(effects);
  let damage = 0;

  for (const enemy of director.enemies) {
    if (!isAlive(enemy)) continue;
    const spec = ENEMY_SPECS[enemy.kind];
    const day = isDayKind(enemy.kind);
    const reach = spec.radius + target.radius + spec.contactGap;
    const dx = target.x - enemy.x;
    const dz = target.z - enemy.z;
    const distance = Math.hypot(dx, dz);

    const bearing = Math.atan2(dx, dz);
    const intent = enemy.kind === 'bearman'
      ? null
      : day
        ? thinkByDay(enemy, target, bearing, distance, now, dt, effects)
        : thinkAtNight(enemy, target, bearing, distance, now, dt);
    const detouring = now < enemy.detourUntil;
    const wanted = (intent ? intent.heading : bearing) + (detouring ? enemy.detourSide * Math.PI / 2 : 0);
    const turn = wrap(wanted - enemy.heading);
    const maxTurn = (enemy.kind === 'man_baby' && enemy.mood === 'rush' ? 0.8 : spec.turnRate) * dt;
    enemy.heading = wrap(enemy.heading + Math.max(-maxTurn, Math.min(maxTurn, turn)));

    // Stops at arm's length rather than pressing into the walker: it is there to hit, not
    // to shove, and an enemy inside the walker's own collider would be inside its swing too.
    const sprinting = intent ? intent.speed > spec.speed : spec.sprintRange > 0 && distance <= spec.sprintRange;
    const moveSpeed = intent ? intent.speed : sprinting ? spec.sprintSpeed : spec.speed;
    const chase = distance > reach * 0.9 || (intent && !intent.closing) ? moveSpeed : 0;
    enemy.moveState = chase === 0 ? 'idle' : sprinting ? 'sprint' : 'walk';

    const vx = Math.sin(enemy.heading) * chase + enemy.knockX;
    const vz = Math.cos(enemy.heading) * chase + enemy.knockZ;
    enemy.knockX *= decay;
    enemy.knockZ *= decay;
    if (vx !== 0 || vz !== 0) {
      const moved = world.move(enemy.y, enemy.x, enemy.z, enemy.x + vx * dt, enemy.z + vz * dt, spec.radius);
      const progress = Math.hypot(moved.x - enemy.x, moved.z - enemy.z);
      enemy.x = moved.x;
      enemy.z = moved.z;
      if (chase > 0) enemy.walked += progress;
      enemy.y = world.groundAt(enemy.x, enemy.z, enemy.y + ENEMY.stepUp);
      // Stopped while chasing: walk along the wall for a while. Stopped well into the way
      // round as well, a corner: the other way. Not in its first half, which is mostly the
      // enemy still turning off the wall it was stopped by, making no headway either.
      if (chase > 0 && progress < moveSpeed * dt * ENEMY.blockedProgress) {
        if (day && onBlockedDay(enemy, now)) {
          enemy.detourUntil = Number.NEGATIVE_INFINITY;
        } else if (!detouring) {
          enemy.detourStartedAt = now;
          enemy.detourUntil = now + ENEMY.detourSeconds;
        } else if (now - enemy.detourStartedAt > ENEMY.detourSeconds / 2) {
          enemy.detourSide = enemy.detourSide === 1 ? -1 : 1;
          enemy.detourStartedAt = now;
          enemy.detourUntil = now + ENEMY.detourSeconds;
        }
      }
    }

    const canStrike = enemy.mood !== 'away' && enemy.mood !== 'stunned' && enemy.mood !== 'stomp' && enemy.mood !== 'wail';
    if (canStrike && spec.contactDamage > 0 && distance <= reach && Math.abs(target.y - enemy.y) <= spec.contactHeight && now >= enemy.nextAttackAt) {
      damage += spec.contactDamage;
      enemy.nextAttackAt = now + spec.attackInterval;
      if (day) afterHittingDay(enemy, now, effects);
      else afterHitting(enemy, now);
    }
  }

  if (effects) damage += effects.auraDamage + effects.stompDamage;
  separate(director.enemies);
  return damage;
}

/** Pushes overlapping live enemies apart, half the overlap each. O(n^2), and n is eight. */
function separate(enemies: Enemy[]): void {
  for (let i = 0; i < enemies.length; i += 1) {
    const a = enemies[i];
    if (!isAlive(a)) continue;
    for (let j = i + 1; j < enemies.length; j += 1) {
      const b = enemies[j];
      if (!isAlive(b)) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const distance = Math.hypot(dx, dz);
      const minSeparation = (ENEMY_SPECS[a.kind].separation + ENEMY_SPECS[b.kind].separation) / 2;
      if (distance >= minSeparation) continue;
      // Two enemies on exactly the same spot are split along x rather than left stacked.
      const nx = distance > 1e-6 ? dx / distance : 1;
      const nz = distance > 1e-6 ? dz / distance : 0;
      const push = (minSeparation - distance) / 2;
      a.x -= nx * push;
      a.z -= nz * push;
      b.x += nx * push;
      b.z += nz * push;
    }
  }
}

/** Drops those that have finished dying, and live ones left too far behind. */
export function pruneEnemies(director: EnemyDirector, now: number, cx: number, cz: number): void {
  const far = ENEMY.despawnRadius * ENEMY.despawnRadius;
  director.enemies = director.enemies.filter((enemy) => {
    if (enemy.diedAt !== null) return now - enemy.diedAt < ENEMY.dyingSeconds;
    const dx = enemy.x - cx;
    const dz = enemy.z - cz;
    const keep = dx * dx + dz * dz <= far;
    if (!keep && ENEMY_SPECS[enemy.kind].boss) director.nextBossAt = now + ENEMY.bossCooldown;
    return keep;
  });
}

/** Day has come: the dead and the stalkers fall where they are, which is nobody's kill, and
 * the wolves and the hazmat men make off. */
export function endNight(director: EnemyDirector, now: number): void {
  for (const enemy of director.enemies) {
    if (!isAlive(enemy)) continue;
    if (enemy.kind === 'zombie' || enemy.kind === 'stalker') enemy.diedAt = now;
    else if (enemy.kind === 'wolf' || enemy.kind === 'hazmat') {
      enemy.mood = 'away';
      enemy.moodUntil = Infinity;
    }
  }
}

/** Night has fallen: the daytime commuters head home; the man baby stays out. */
export function endDay(director: EnemyDirector): void {
  for (const enemy of director.enemies) {
    if (!isAlive(enemy)) continue;
    if (enemy.kind === 'office_rat' || enemy.kind === 'power_walker') {
      enemy.mood = 'away';
      enemy.moodUntil = Infinity;
    }
  }
}

/** Every enemy gone, and none spawning for `pauseSeconds`. */
export function clearEnemies(director: EnemyDirector, now: number, pauseSeconds = 0): void {
  director.enemies = [];
  director.pausedUntil = now + pauseSeconds;
  director.nextSpawnAt = Math.max(director.nextSpawnAt, director.pausedUntil);
}

function wrap(radians: number): number {
  return Math.atan2(Math.sin(radians), Math.cos(radians));
}
