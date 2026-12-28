import { describe, expect, it } from 'vitest';
import {
  addEnemy, createEnemyDirector, damageEnemy, endNight, ENEMY_SPECS, stepEnemies, type EnemyKind, type EnemyTarget, type EnemyWorld,
} from '@/game/combat/enemies';
import { HAZMAT, STALKER, WOLF } from '@/game/combat/nightMinds';

const DT = 1 / 60;
const flat: EnemyWorld = { groundAt: () => 0, move: (_y, _x, _z, toX, toZ) => ({ x: toX, z: toZ }) };

function stage(kind: EnemyKind, z: number, facing: number) {
  const director = createEnemyDirector();
  const enemy = addEnemy(director, 0, 0, z, 0, 0, 0, kind);
  const target: EnemyTarget = { x: 0, y: 0, z: 0, radius: 0.42, facing };
  let now = 0;
  let damage = 0;
  const run = (seconds: number, each?: () => void) => {
    for (let t = 0; t < Math.round(seconds / DT); t += 1) {
      now += DT;
      damage += stepEnemies(director, target, now, DT, flat);
      each?.();
    }
  };
  return { director, enemy, target, run, off: () => Math.hypot(enemy.x, enemy.z), now: () => now, damage: () => damage };
}

describe('a zombie', () => {
  it('weaves its way to the walker, slower than a walk, and hits', () => {
    const { run, off, damage } = stage('zombie', 20, 0);
    let aside = 0;
    run(5, () => { aside = Math.max(aside, Math.abs(off())); });
    expect(off()).toBeGreaterThan(11);
    run(20);
    expect(off()).toBeLessThan(2);
    expect(damage()).toBeGreaterThanOrEqual(ENEMY_SPECS.zombie.contactDamage);
  });
});

describe('a stalker', () => {
  it('stands still while looked at and creeps up when not', () => {
    const { target, run, off } = stage('stalker', 30, 0);
    run(2);
    expect(off()).toBeCloseTo(30, 3);
    target.facing = Math.PI;
    run(2);
    expect(off()).toBeLessThan(25);
    target.facing = 0;
    const held = off();
    run(2);
    expect(off()).toBeCloseTo(held, 1);
  });

  it('loses patience with being stared at, rushes, hits once and slips away', () => {
    const { enemy, run, off, damage } = stage('stalker', 18, 0);
    run(STALKER.patience + 0.5);
    expect(enemy.mood).toBe('rush');
    while (damage() === 0 && off() < 40) run(DT);
    expect(damage()).toBe(ENEMY_SPECS.stalker.contactDamage);
    run(2);
    expect(enemy.mood).toBe('away');
    expect(off()).toBeGreaterThan(8);
  });
});

describe('a wolf', () => {
  it('wanders without minding a walker far off, and is not lost', () => {
    const { enemy, run, off, damage } = stage('wolf', 35, 0);
    let far = 0;
    run(120, () => { far = Math.max(far, off()); if (off() < WOLF.notice + 1) { enemy.z += Math.sign(enemy.z) * 10; } });
    expect(enemy.mood).toBe('roam');
    expect(damage()).toBe(0);
    expect(enemy.walked).toBeGreaterThan(20);
    expect(far).toBeLessThan(80);
  });

  it('goes for one who comes near, bites, and backs off', () => {
    const { enemy, run, off, damage } = stage('wolf', 11, 0);
    run(3);
    expect(damage()).toBe(ENEMY_SPECS.wolf.contactDamage);
    expect(enemy.mood).toBe('away');
    expect(off()).toBeGreaterThan(3);
  });

  it('comes when hurt a little and runs for good when hurt badly', () => {
    const { director, enemy, run, off, now } = stage('wolf', 25, 0);
    damageEnemy(director, enemy, 5, 0, 1, 0, now());
    expect(enemy.mood).toBe('rush');
    damageEnemy(director, enemy, 30, 0, 1, 0, now());
    run(12);
    expect(enemy.mood).toBe('away');
    expect(off()).toBeGreaterThan(70);
  });
});

describe('a hazmat man', () => {
  it('walks his round until he sees the walker, then comes on and keeps hitting', () => {
    const { enemy, target, run, damage } = stage('hazmat', HAZMAT.notice + 15, 0);
    run(2);
    expect(enemy.mood).toBe('roam');
    target.z = enemy.z - HAZMAT.notice + 1;
    target.x = enemy.x;
    run(12);
    expect(enemy.mood).toBe('rush');
    expect(damage()).toBeGreaterThanOrEqual(ENEMY_SPECS.hazmat.contactDamage * 2);
  });

  it('comes when hurt from afar, and gives up one who gets well away', () => {
    const { director, enemy, target, run, now } = stage('hazmat', 30, 0);
    damageEnemy(director, enemy, 100, 0, 1, 0, now());
    expect(enemy.mood).toBe('rush');
    target.z = enemy.z - HAZMAT.loseRange - 5;
    run(0.1);
    expect(enemy.mood).toBe('roam');
  });
});

it('day fells the dead and the stalkers, uncounted, and sends the wolves and hazmat men off', () => {
  const director = createEnemyDirector();
  const [zombie, stalker, wolf, bearman, hazmat] = (['zombie', 'stalker', 'wolf', 'bearman', 'hazmat'] as const).map((kind) => addEnemy(director, 0, 0, 20, 0, 0, 0, kind));
  endNight(director, 3);
  expect([zombie.diedAt, stalker.diedAt, wolf.diedAt, bearman.diedAt]).toEqual([3, 3, null, null]);
  expect(hazmat.diedAt).toBeNull();
  expect([wolf.mood, hazmat.mood]).toEqual(['away', 'away']);
  expect(director.kills).toBe(0);
});
