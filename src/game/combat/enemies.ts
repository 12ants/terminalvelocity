/**
 * The enemies: boxes that turn up out of sight round the walker and close in on it.
 *
 * Rudimentary on purpose. An enemy has no pathfinding: it heads straight for the walker
 * and slides along whatever is in the way, through the same character controller the
 * walker uses (combatSystem.ts supplies it as `EnemyWorld.move`), so it is stopped by a
 * wall rather than walking through it, and can be lost behind a building.
 *
 * Everything here is pure state and arithmetic over injected ground and movement queries,
 * so it is tested without a scene or a physics world.
 */

export const ENEMY = {
  /** Edge of the box, metres. */
  size: 0.9,
  maxHp: 60,
  /** m/s. Under the walker's 5 m/s walk, so walking away gains ground and running away
   * loses them; standing still to aim lets them close. */
  speed: 3.4,
  /** rad/s an enemy turns toward its target, so a box sidestepped swings round rather
   * than snapping to face the new heading. */
  turnRate: 5,
  /** Gap, metres, between the box's face and the walker's at which it lands a hit. */
  contactGap: 0.35,
  contactDamage: 12,
  /** Seconds between one enemy's hits while it stays in contact. */
  attackInterval: 0.9,
  /** Metres either side of the walker's height an enemy can still reach it from. Taller
   * than a box, shorter than a storey: one on the street cannot hit a walker on a roof. */
  contactHeight: 1.6,
  /** Ring, metres round the walker, new enemies are placed in: past the edge of what a
   * chase camera shows at street level, close enough to arrive within ten seconds. */
  spawnMinRadius: 24,
  spawnMaxRadius: 40,
  /** Seconds between spawns while fewer than `maxAlive` are up. */
  spawnInterval: 2.2,
  maxAlive: 8,
  /** Further than this from the walker an enemy is dropped: left behind by a car, or the
   * walker teleported away. */
  despawnRadius: 110,
  /** Seconds a killed box takes to shrink away. */
  dyingSeconds: 0.7,
  /** 1/s at which a shove dies away. */
  knockDecay: 6,
  /** Centres closer than this push apart, so a crowd forms a ring rather than one box. */
  separation: 1.1,
  /** How far, metres, an enemy can step up onto higher ground in one tick's worth of
   * movement; more than that is a wall, and the controller already stopped it there. */
  stepUp: 0.6,
  /** Seconds a box walks along a wall it has been stopped by before trying the straight
   * line again. With no pathfinding this is all that gets one round a building corner;
   * without it a box with a wall between it and the walker stood there for good. */
  detourSeconds: 1.2,
  /** Share of a tick's chase that counts as stopped: less headway than this is a wall. */
  blockedProgress: 0.3,
} as const;

export interface Enemy {
  id: number;
  x: number;
  /** Ground under the box's centre: the box stands on it. */
  y: number;
  z: number;
  heading: number;
  hp: number;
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
}

/** What an enemy needs of the world to move through it. */
export interface EnemyWorld {
  /** Ground height at a point, no higher than `maxHeight`. */
  groundAt(x: number, z: number, maxHeight?: number): number;
  /** A move from where the enemy stands to the desired point, resolved against walls. */
  move(feetY: number, fromX: number, fromZ: number, toX: number, toZ: number): { x: number; z: number };
}

export interface EnemyTarget {
  x: number;
  /** Feet height. */
  y: number;
  z: number;
  /** Horizontal radius of the target's own body. */
  radius: number;
}

export interface EnemyDirector {
  enemies: Enemy[];
  nextId: number;
  nextSpawnAt: number;
  /** Clock seconds before which nothing spawns: after the walker goes down. */
  pausedUntil: number;
  kills: number;
}

export function createEnemyDirector(): EnemyDirector {
  return { enemies: [], nextId: 1, nextSpawnAt: 0, pausedUntil: 0, kills: 0 };
}

export function isAlive(enemy: Enemy): boolean {
  return enemy.diedAt === null;
}

export function aliveCount(director: EnemyDirector): number {
  let count = 0;
  for (const enemy of director.enemies) if (isAlive(enemy)) count += 1;
  return count;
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
): Enemy {
  const enemy: Enemy = {
    id: director.nextId,
    x,
    y,
    z,
    heading: Math.atan2(faceX - x, faceZ - z),
    hp: ENEMY.maxHp,
    knockX: 0,
    knockZ: 0,
    nextAttackAt: now,
    diedAt: null,
    hitAt: Number.NEGATIVE_INFINITY,
    spawnedAt: now,
    detourUntil: Number.NEGATIVE_INFINITY,
    detourStartedAt: Number.NEGATIVE_INFINITY,
    // Alternating by id, so two boxes stopped by the same wall go round it both ways.
    detourSide: director.nextId % 2 === 0 ? 1 : -1,
  };
  director.nextId += 1;
  director.enemies.push(enemy);
  director.nextSpawnAt = now + ENEMY.spawnInterval;
  return enemy;
}

/**
 * Takes `amount` off an enemy and shoves it along (dirX, dirZ) at `knockback` m/s.
 * Returns true if this hit killed it; a box already dying takes nothing.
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
    enemy.knockX += (dirX / length) * knockback;
    enemy.knockZ += (dirZ / length) * knockback;
  }
  if (enemy.hp > 0) return false;
  enemy.diedAt = now;
  director.kills += 1;
  return true;
}

/**
 * One tick: every live enemy turns toward the target and moves on it, shoves decay,
 * crowded boxes push apart, and those in contact land their hits. Returns the damage
 * landed on the target this tick.
 */
export function stepEnemies(
  director: EnemyDirector,
  target: EnemyTarget,
  now: number,
  dt: number,
  world: EnemyWorld,
): number {
  const half = ENEMY.size / 2;
  const reach = half + target.radius + ENEMY.contactGap;
  const decay = Math.exp(-ENEMY.knockDecay * dt);
  let damage = 0;

  for (const enemy of director.enemies) {
    if (!isAlive(enemy)) continue;
    const dx = target.x - enemy.x;
    const dz = target.z - enemy.z;
    const distance = Math.hypot(dx, dz);

    const detouring = now < enemy.detourUntil;
    const wanted = Math.atan2(dx, dz) + (detouring ? enemy.detourSide * Math.PI / 2 : 0);
    const turn = wrap(wanted - enemy.heading);
    const maxTurn = ENEMY.turnRate * dt;
    enemy.heading = wrap(enemy.heading + Math.max(-maxTurn, Math.min(maxTurn, turn)));

    // Stops at arm's length rather than pressing into the walker: it is there to hit, not
    // to shove, and a box inside the walker's own collider would be inside its swing too.
    const chase = distance > reach * 0.9 ? ENEMY.speed : 0;
    const vx = Math.sin(enemy.heading) * chase + enemy.knockX;
    const vz = Math.cos(enemy.heading) * chase + enemy.knockZ;
    enemy.knockX *= decay;
    enemy.knockZ *= decay;
    if (vx !== 0 || vz !== 0) {
      const moved = world.move(enemy.y, enemy.x, enemy.z, enemy.x + vx * dt, enemy.z + vz * dt);
      const progress = Math.hypot(moved.x - enemy.x, moved.z - enemy.z);
      enemy.x = moved.x;
      enemy.z = moved.z;
      enemy.y = world.groundAt(enemy.x, enemy.z, enemy.y + ENEMY.stepUp);
      // Stopped while chasing: walk along the wall for a while. Stopped well into the way
      // round as well, a corner: the other way. Not in its first half, which is mostly the
      // box still turning off the wall it was stopped by, making no headway either.
      if (chase > 0 && progress < ENEMY.speed * dt * ENEMY.blockedProgress) {
        if (!detouring) {
          enemy.detourStartedAt = now;
          enemy.detourUntil = now + ENEMY.detourSeconds;
        } else if (now - enemy.detourStartedAt > ENEMY.detourSeconds / 2) {
          enemy.detourSide = enemy.detourSide === 1 ? -1 : 1;
          enemy.detourStartedAt = now;
          enemy.detourUntil = now + ENEMY.detourSeconds;
        }
      }
    }

    if (distance <= reach && Math.abs(target.y - enemy.y) <= ENEMY.contactHeight && now >= enemy.nextAttackAt) {
      damage += ENEMY.contactDamage;
      enemy.nextAttackAt = now + ENEMY.attackInterval;
    }
  }

  separate(director.enemies);
  return damage;
}

/** Pushes overlapping live boxes apart, half the overlap each. O(n^2), and n is eight. */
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
      if (distance >= ENEMY.separation) continue;
      // Two boxes on exactly the same spot are split along x rather than left stacked.
      const nx = distance > 1e-6 ? dx / distance : 1;
      const nz = distance > 1e-6 ? dz / distance : 0;
      const push = (ENEMY.separation - distance) / 2;
      a.x -= nx * push;
      a.z -= nz * push;
      b.x += nx * push;
      b.z += nz * push;
    }
  }
}

/** Drops boxes that have finished dying, and live ones left too far behind. */
export function pruneEnemies(director: EnemyDirector, now: number, cx: number, cz: number): void {
  const far = ENEMY.despawnRadius * ENEMY.despawnRadius;
  director.enemies = director.enemies.filter((enemy) => {
    if (enemy.diedAt !== null) return now - enemy.diedAt < ENEMY.dyingSeconds;
    const dx = enemy.x - cx;
    const dz = enemy.z - cz;
    return dx * dx + dz * dz <= far;
  });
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
