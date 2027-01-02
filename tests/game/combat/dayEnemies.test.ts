import { describe, expect, it } from 'vitest';

import {
  addEnemy, createEnemyDirector, createEnemyStepEffects, damageEnemy, ENEMY, endDay, stepEnemies, type EnemyWorld,
} from '@/game/combat/enemies';
import { MAN_BABY, OFFICE_RAT, POWER_WALKER } from '@/game/combat/dayMinds';
import { buildDayShapes, poseDay } from '@/game/combat/dayShapes';
import { dayHauntOf, pickDayKind } from '@/game/combat/haunts';
import { createNightModels } from '@/game/combat/nightModels';
import { createAnimalPose } from '@/game/wildlife/animalPose';

const openWorld: EnemyWorld = {
  groundAt: () => 0,
  move: (_y, _fx, _fz, tx, tz) => ({ x: tx, z: tz }),
};

const walledWorld: EnemyWorld = {
  groundAt: () => 0,
  move: (_y, fx, fz) => ({ x: fx, z: fz }),
};

describe('daytime enemies and the man baby boss', () => {
  it('office rat drains stamina and slows in aura, ticks health at zero stamina, and staggers when hurt', () => {
    const director = createEnemyDirector();
    const rat = addEnemy(director, 0, 0, 4, 0, 0, 0, 'office_rat');
    const effects = createEnemyStepEffects();

    // First tick notices the walker and begins his quick sync.
    stepEnemies(director, { x: 0, y: 0, z: 0, radius: 0.4, stamina: 50 }, 0.1, 0.1, openWorld, effects);
    expect(rat.mood).toBe('hunt');

    // Inside aura with stamina left: drains stamina, slows movement, no direct HP damage yet.
    const dmgWithStamina = stepEnemies(director, { x: 0, y: 0, z: 0, radius: 0.4, stamina: 50 }, 0.2, 0.1, openWorld, effects);
    expect(effects.staminaDrain).toBeCloseTo(OFFICE_RAT.staminaDrain * 0.1);
    expect(effects.boredomSlow).toBeCloseTo(OFFICE_RAT.slowFactor);
    expect(effects.mumbling).toBe(true);
    expect(dmgWithStamina).toBe(0);

    // At zero stamina: boredom ticks health down.
    const dmgAtZero = stepEnemies(director, { x: 0, y: 0, z: 0, radius: 0.4, stamina: 0 }, 0.3, 0.5, openWorld, effects);
    expect(dmgAtZero).toBeCloseTo(OFFICE_RAT.boredomDamage * 0.5);

    // Taking a hit staggers him and shuts off the aura immediately.
    damageEnemy(director, rat, 20, 0, 1, 4, 0.4);
    expect(rat.mood).toBe('stunned');
    const dmgStaggered = stepEnemies(director, { x: 0, y: 0, z: 0, radius: 0.4, stamina: 0 }, 0.5, 0.2, openWorld, effects);
    expect(dmgStaggered).toBe(0);
    expect(effects.staminaDrain).toBe(0);
    expect(effects.boredomSlow).toBe(1);
  });

  it('power walker charges when the walker enters its lane and shoves hard on contact', () => {
    const director = createEnemyDirector();
    const pw = addEnemy(director, 0, 0, 5, 0, 0, 0, 'power_walker');
    const effects = createEnemyStepEffects();

    stepEnemies(director, { x: 0, y: 0, z: 0, radius: 0.4 }, 0.1, 0.1, openWorld, effects);
    expect(pw.mood).toBe('rush');

    // Close enough for trekking-pole contact: deals damage, shoves walker, and overshoots.
    pw.x = 0;
    pw.z = 1.2;
    const damage = stepEnemies(director, { x: 0, y: 0, z: 0, radius: 0.4 }, 0.2, 0.05, openWorld, effects);
    expect(damage).toBe(16);
    expect(effects.poleJab).toBe(true);
    expect(Math.hypot(effects.shoveX, effects.shoveZ)).toBeCloseTo(POWER_WALKER.shoveSpeed, 1);
    expect(pw.mood).toBe('away');
  });

  it('man baby stomps grounded walkers, misses airborne ones, wails in phase 2, and stuns on wall slam', () => {
    const director = createEnemyDirector();
    const boss = addEnemy(director, 0, 0, 6, 0, 0, 0, 'man_baby');
    const effects = createEnemyStepEffects();

    // Trigger Phase 1 stomp telegraph.
    boss.nextSpecialAt = 0;
    stepEnemies(director, { x: 0, y: 0, z: 0, radius: 0.4, grounded: true }, 1, 0.1, openWorld, effects);
    expect(boss.mood).toBe('stomp');

    // Stomp lands while walker is airborne: shockwave fires, 0 stomp damage.
    const airDamage = stepEnemies(
      director, { x: 0, y: 1.5, z: 0, radius: 0.4, grounded: false }, 1 + MAN_BABY.stompTelegraph + 0.05, 0.05, openWorld, effects,
    );
    expect(effects.stomped).toBe(true);
    expect(airDamage).toBe(0);

    // Repeat while grounded: takes full stomp shockwave damage.
    boss.nextSpecialAt = 0;
    stepEnemies(director, { x: 0, y: 0, z: 0, radius: 0.4, grounded: true }, 5, 0.05, openWorld, effects);
    const groundDamage = stepEnemies(
      director, { x: 0, y: 0, z: 0, radius: 0.4, grounded: true }, 5 + MAN_BABY.stompTelegraph + 0.05, 0.05, openWorld, effects,
    );
    expect(groundDamage).toBe(MAN_BABY.stompDamage);

    // Drop below 50% HP -> Phase 2 meltdown wail, then crawl-charge, then wall-slam stun.
    damageEnemy(director, boss, boss.maxHp * 0.6, 0, 1, 10, 10);
    stepEnemies(director, { x: 0, y: 0, z: 0, radius: 0.4, grounded: true }, 10.1, 0.1, openWorld, effects);
    expect(boss.mood).toBe('wail');
    stepEnemies(director, { x: 0, y: 0, z: 0, radius: 0.4, grounded: true }, 10.2, 0.1, openWorld, effects);
    expect(effects.wailing).toBe(true);
    expect(effects.staminaDrain).toBeGreaterThan(0);

    // Finish wail -> enters rush crawl -> blocked by wall -> stunned.
    stepEnemies(director, { x: 0, y: 0, z: 0, radius: 0.4, grounded: true }, 10.1 + MAN_BABY.wailSeconds + 0.1, 0.05, openWorld, effects);
    expect(boss.mood).toBe('rush');
    stepEnemies(director, { x: 0, y: 0, z: 0, radius: 0.4, grounded: true }, 10.1 + MAN_BABY.wailSeconds + 0.2, 0.1, walledWorld, effects);
    expect(boss.mood).toBe('stunned');

    // Killing the boss sets the long boss cooldown.
    damageEnemy(director, boss, boss.hp, 0, 1, 0, 20);
    expect(director.nextBossAt).toBe(20 + ENEMY.bossCooldown);
  });

  it('classifies daytime haunts, honours boss cooldown, and sends commuters home at night', () => {
    expect(dayHauntOf({ kind: 'commercial' })).toBe('commercial');
    expect(dayHauntOf({ kind: 'retail' })).toBe('commercial');
    expect(dayHauntOf({ kind: 'park' })).toBe('park');
    expect(dayHauntOf({ kind: 'residential' })).toBe('residential');

    const director = createEnemyDirector();
    director.nextBossAt = 200;
    // Even with a high roll that would normally pick man_baby, cooldown blocks it before t=200.
    expect(pickDayKind(director, 'commercial', () => 0.99, 50)).toBe('office_rat');
    expect(pickDayKind(director, 'commercial', () => 0.99, 250)).toBe('man_baby');

    const rat = addEnemy(director, 10, 0, 0, 0, 0, 0, 'office_rat');
    const pw = addEnemy(director, 12, 0, 0, 0, 0, 0, 'power_walker');
    const boss = addEnemy(director, 15, 0, 0, 0, 0, 0, 'man_baby');
    endDay(director);
    expect(rat.mood).toBe('away');
    expect(pw.mood).toBe('away');
    expect(boss.mood).toBe('hunt');
  });

  it('builds and draws all three daytime procedural shapes in nightModels', () => {
    const shapes = buildDayShapes();
    for (const kind of ['office_rat', 'power_walker', 'man_baby'] as const) {
      expect(shapes[kind].length).toBeGreaterThan(0);
      for (const shape of shapes[kind]) {
        expect(shape.body.positions.length).toBeGreaterThan(0);
        expect(shape.body.index.length).toBeGreaterThan(0);
        const pose = createAnimalPose(shape.body);
        expect(() => poseDay(kind, shape.body, { speed: 2, walked: 3, clock: 1, id: 1, strike: 0.5, coming: true, mood: 'hunt' }, pose)).not.toThrow();
      }
    }
    const models = createNightModels();
    const director = createEnemyDirector();
    addEnemy(director, 0, 0, 5, 0, 0, 0, 'office_rat');
    addEnemy(director, 3, 0, 5, 0, 0, 0, 'power_walker');
    addEnemy(director, 8, 0, 5, 0, 0, 0, 'man_baby');
    expect(() => models.draw(director.enemies, 1)).not.toThrow();
    models.dispose();
  });
});
