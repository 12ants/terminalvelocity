import { describe, expect, it } from 'vitest';
import {
  addEnemy, aliveCount, clearEnemies, createEnemyDirector, damageEnemy, ENEMY, ENEMY_SPECS, pickSpawnKind,
  pruneEnemies, spawnPointAround, stepEnemies, wantsSpawn, type EnemyTarget, type EnemyWorld,
} from '@/game/combat/enemies';

const DT = 1 / 60;
const flat: EnemyWorld = {
  groundAt: () => 0,
  move: (_feetY, _fromX, _fromZ, toX, toZ) => ({ x: toX, z: toZ }),
};
const walker: EnemyTarget = { x: 0, y: 0, z: 0, radius: 0.35 };

const run = (seconds: number, step: (now: number) => void, start = 0) => {
  const ticks = Math.round(seconds / DT);
  for (let t = 1; t <= ticks; t += 1) step(start + t * DT);
};

describe('spawning', () => {
  it('places new enemies on the ring round the walker', () => {
    const values = [0, 0, 0.25, 1 - 1e-9, 0.5, 0.5];
    let i = 0;
    const random = () => values[i++];
    for (let n = 0; n < 3; n += 1) {
      const point = spawnPointAround(10, -5, random);
      const distance = Math.hypot(point.x - 10, point.z + 5);
      expect(distance).toBeGreaterThanOrEqual(ENEMY.spawnMinRadius - 1e-6);
      expect(distance).toBeLessThanOrEqual(ENEMY.spawnMaxRadius + 1e-6);
    }
  });

  it('spawns one per interval up to the cap, and none while paused', () => {
    const director = createEnemyDirector();
    let spawned = 0;
    run(60, (now) => {
      if (!wantsSpawn(director, now)) return;
      addEnemy(director, 30, 0, 0, 0, 0, now);
      spawned += 1;
    });
    expect(spawned).toBe(ENEMY.maxAlive);
    expect(aliveCount(director)).toBe(ENEMY.maxAlive);

    clearEnemies(director, 60, 5);
    expect(director.enemies).toHaveLength(0);
    expect(wantsSpawn(director, 62)).toBe(false);
    expect(wantsSpawn(director, 65.01)).toBe(true);
  });
});

describe('chasing', () => {
  it('closes on the walker at its speed and stops at arm\'s length', () => {
    const director = createEnemyDirector();
    const enemy = addEnemy(director, 0, 0, 30, 0, 0, 0);
    run(1, (now) => { stepEnemies(director, walker, now, DT, flat); });
    expect(30 - enemy.z).toBeCloseTo(ENEMY.speed, 1);
    run(20, (now) => { stepEnemies(director, walker, now, DT, flat); }, 1);
    const gap = Math.hypot(enemy.x, enemy.z);
    expect(gap).toBeGreaterThan(ENEMY.size / 2 + walker.radius * 0.5);
    expect(gap).toBeLessThanOrEqual(ENEMY.size / 2 + walker.radius + ENEMY.contactGap);
  });

  it('turns toward a walker behind it rather than snapping round', () => {
    const director = createEnemyDirector();
    // Spawned facing away (+z), with the walker at -z.
    const enemy = addEnemy(director, 0, 0, 10, 0, 20, 0);
    stepEnemies(director, walker, DT, DT, flat);
    expect(Math.abs(enemy.heading)).toBeLessThan(ENEMY.turnRate * DT + 1e-9);
  });

  it('is held by a wall the world will not let it through', () => {
    const director = createEnemyDirector();
    const enemy = addEnemy(director, 0, 0, 20, 0, 0, 0);
    const wall: EnemyWorld = { ...flat, move: (_y, fromX, fromZ, toX, toZ) => (toZ < 10 ? { x: fromX, z: fromZ } : { x: toX, z: toZ }) };
    run(10, (now) => { stepEnemies(director, walker, now, DT, wall); });
    expect(enemy.z).toBeGreaterThanOrEqual(10);
  });

  it('walks round a wall it is stopped by rather than standing at it', () => {
    const director = createEnemyDirector();
    const enemy = addEnemy(director, 0, 0, 20, 0, 0, 0);
    // A wall across z = 10 from x = -6 to x = 6, between the box and the walker.
    const wall: EnemyWorld = {
      ...flat,
      move: (_y, _fromX, fromZ, toX, toZ) => (toZ < 10.5 && fromZ >= 10.5 && Math.abs(toX) < 6 ? { x: toX, z: 10.5 } : { x: toX, z: toZ }),
    };
    run(20, (now) => { stepEnemies(director, walker, now, DT, wall); });
    expect(Math.hypot(enemy.x, enemy.z)).toBeLessThan(2);
  });

  it('stands on the ground the world reports', () => {
    const director = createEnemyDirector();
    const enemy = addEnemy(director, 0, 0, 20, 0, 0, 0);
    const slope: EnemyWorld = { ...flat, groundAt: (_x, z) => z * 0.1 };
    run(1, (now) => { stepEnemies(director, walker, now, DT, slope); });
    expect(enemy.y).toBeCloseTo(enemy.z * 0.1, 6);
  });

  it('pushes a crowd apart rather than stacking it', () => {
    const director = createEnemyDirector();
    for (let i = 0; i < 4; i += 1) addEnemy(director, 0, 0, 20, 0, 0, 0);
    run(0.5, (now) => { stepEnemies(director, walker, now, DT, flat); });
    const [a, b] = director.enemies;
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.5);
  });
});

describe('contact', () => {
  it('hurts the walker once per attack interval while in contact', () => {
    const director = createEnemyDirector();
    addEnemy(director, 0, 0, 1, 0, 0, 0);
    let damage = 0;
    run(2, (now) => { damage += stepEnemies(director, walker, now, DT, flat); });
    // At 0, 0.9 and 1.8 s.
    expect(damage).toBe(ENEMY.contactDamage * 3);
  });

  it('cannot reach a walker a storey above it', () => {
    const director = createEnemyDirector();
    addEnemy(director, 0, 0, 1, 0, 0, 0);
    let damage = 0;
    run(2, (now) => { damage += stepEnemies(director, { ...walker, y: 4 }, now, DT, flat); });
    expect(damage).toBe(0);
  });
});

describe('damage', () => {
  it('dies at zero, counts the kill once, and is shoved along the hit', () => {
    const director = createEnemyDirector();
    const enemy = addEnemy(director, 0, 0, 10, 0, 0, 0);
    expect(damageEnemy(director, enemy, 34, 0, 1, 5, 1)).toBe(false);
    expect(enemy.knockZ).toBeCloseTo(5, 6);
    expect(damageEnemy(director, enemy, 34, 0, 1, 5, 2)).toBe(true);
    expect(enemy.diedAt).toBe(2);
    expect(damageEnemy(director, enemy, 34, 0, 1, 5, 3)).toBe(false);
    expect(director.kills).toBe(1);
  });

  it('a dead box neither moves nor hurts, and is pruned once it has shrunk away', () => {
    const director = createEnemyDirector();
    const enemy = addEnemy(director, 0, 0, 1, 0, 0, 0);
    damageEnemy(director, enemy, ENEMY.maxHp, 0, 1, 0, 0);
    expect(stepEnemies(director, walker, 0.1, DT, flat)).toBe(0);
    expect(enemy.z).toBe(1);
    pruneEnemies(director, ENEMY.dyingSeconds / 2, 0, 0);
    expect(director.enemies).toHaveLength(1);
    pruneEnemies(director, ENEMY.dyingSeconds + 0.01, 0, 0);
    expect(director.enemies).toHaveLength(0);
  });

  it('drops a live box left far behind', () => {
    const director = createEnemyDirector();
    addEnemy(director, 0, 0, 30, 0, 0, 0);
    pruneEnemies(director, 0, 0, 30 - ENEMY.despawnRadius + 1);
    expect(director.enemies).toHaveLength(1);
    pruneEnemies(director, 0, 0, -ENEMY.despawnRadius - 1);
    expect(director.enemies).toHaveLength(0);
  });
});

describe('bearman enemy type', () => {
  it('picks bearman up to the live cap and boxes otherwise', () => {
    const director = createEnemyDirector();
    expect(pickSpawnKind(director, () => 0.1)).toBe('bearman');
    expect(pickSpawnKind(director, () => 0.9)).toBe('box');
    for (let i = 0; i < ENEMY.maxBearmen; i += 1) {
      addEnemy(director, 20 + i * 5, 0, 0, 0, 0, i, 'bearman');
    }
    expect(pickSpawnKind(director, () => 0)).toBe('box');
  });

  it('stalks at walk speed from afar, charges within sprint range, and idles at reach', () => {
    const director = createEnemyDirector();
    const spec = ENEMY_SPECS.bearman;
    const bear = addEnemy(director, 0, 0, 25, 0, 0, 0, 'bearman');
    expect(bear.kind).toBe('bearman');
    expect(bear.hp).toBe(spec.maxHp);

    // At 25 m (outside sprintRange), walks at base speed.
    run(1, (now) => { stepEnemies(director, walker, now, DT, flat); });
    expect(bear.moveState).toBe('walk');
    expect(25 - bear.z).toBeCloseTo(spec.speed, 1);

    // Moved inside sprintRange (10 m), switches to sprint speed.
    bear.z = 10;
    run(1, (now) => { stepEnemies(director, walker, now, DT, flat); }, 1);
    expect(bear.moveState).toBe('sprint');
    expect(10 - bear.z).toBeCloseTo(spec.sprintSpeed, 1);

    // Closes all the way to arm's length and stops in idle pose.
    run(5, (now) => { stepEnemies(director, walker, now, DT, flat); }, 2);
    expect(bear.moveState).toBe('idle');
  });

  it('hits harder and resists knockback compared to a box', () => {
    const director = createEnemyDirector();
    const bear = addEnemy(director, 0, 0, 1.2, 0, 0, 0, 'bearman');
    const damage = stepEnemies(director, walker, DT, DT, flat);
    expect(damage).toBe(ENEMY_SPECS.bearman.contactDamage);
    damageEnemy(director, bear, 20, 0, 1, 10, 1);
    expect(bear.knockZ).toBeCloseTo(10 * ENEMY_SPECS.bearman.knockbackScale, 6);
    expect(bear.diedAt).toBeNull();
  });
});
