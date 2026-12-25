import { describe, expect, it } from 'vitest';

import {
  createHorseMotion, createHorsePose, gaitAt, GAITS, horseIdleAt, IDLE_SPELL, sampleHorsePose, stepHorseMotion,
} from '@/game/vehicles/horseMotion';

const DT = 1 / 60;
const ride = (speed: number, seconds: number, motion = createHorseMotion(), ridden = true) => {
  for (let t = 0; t < seconds; t += DT) stepHorseMotion(motion, { speed, turning: 0, ridden, watch: null }, DT);
  return motion;
};

describe('the gaits', () => {
  it('lands a walk one hoof at a time, a trot in diagonal pairs and a canter in three beats', () => {
    const [walk, trot, canter, gallop] = GAITS;
    expect(new Set(walk.lands).size).toBe(4);
    const [lf, rf, lh, rh] = trot.lands;
    expect(lf).toBe(rh);
    expect(rf).toBe(lh);
    expect(Math.abs(lf - rf)).toBe(0.5);
    // Nothing on the ground between the last fore leaving and the first hind landing.
    expect(Math.max(...canter.lands) + canter.duty).toBeLessThan(1);
    expect(Math.max(...gallop.lands) + gallop.duty).toBeLessThan(1);
    expect(new Set(gallop.lands).size).toBe(4);
    expect(Math.min(...walk.lands) + walk.duty).toBeGreaterThan(0.5);
  });

  it('never asks a hoof to sweep further than a leg reaches, at any speed', () => {
    for (let speed = 1.6; speed <= 15; speed += 0.1) {
      const gait = gaitAt(speed);
      expect((speed / gait.rate) * gait.duty, `at ${speed.toFixed(1)} m/s`).toBeLessThan(1.05);
    }
  });

  it.each(GAITS.map((gait) => gait.speed))('keeps a hoof that is down still on the ground at %f m/s', (speed) => {
    const motion = ride(speed, 3);
    const pose = createHorsePose();
    let checked = 0;
    let before = sampleHorsePose(motion, 0, createHorsePose()).legs.map((leg) => ({ ...leg }));
    for (let tick = 0; tick < 120; tick += 1) {
      stepHorseMotion(motion, { speed, turning: 0, ridden: true, watch: null }, DT);
      sampleHorsePose(motion, 0, pose);
      pose.legs.forEach((leg, index) => {
        if (leg.lift < 1e-6 && before[index].lift < 1e-6 && leg.reach < before[index].reach) {
          // Back under the horse exactly as fast as the horse goes forward.
          expect((before[index].reach - leg.reach) / DT).toBeCloseTo(speed, 1);
          checked += 1;
        }
      });
      before = pose.legs.map((leg) => ({ ...leg }));
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe('changing pace', () => {
  it('never jerks a leg, from standing up to a gallop and back down', () => {
    const motion = createHorseMotion();
    const pose = createHorsePose();
    sampleHorsePose(motion, 0, pose);
    let before = pose.legs.map((leg) => ({ ...leg }));
    let speed = 0;
    for (let tick = 0; tick < 600; tick += 1) {
      speed = tick < 300 ? Math.min(15, speed + 7 * DT) : Math.max(0, speed - 11 * DT);
      stepHorseMotion(motion, { speed, turning: 0, ridden: true, watch: null }, DT);
      sampleHorsePose(motion, 0, pose);
      pose.legs.forEach((leg, index) => {
        // A swinging hoof does twice the horse's speed and more; a cut is a metre in a tick.
        expect(Math.abs(leg.reach - before[index].reach)).toBeLessThan(0.3);
        expect(Math.abs(leg.lift - before[index].lift)).toBeLessThan(0.12);
      });
      before = pose.legs.map((leg) => ({ ...leg }));
    }
    // Pulled up: every foot is back on the ground and square under it.
    for (const leg of pose.legs) {
      expect(leg.lift).toBeLessThan(0.05);
      expect(Math.abs(leg.reach)).toBeLessThan(0.12);
    }
  });

  it('steps round when it is turned on the spot', () => {
    const motion = createHorseMotion();
    const pose = createHorsePose();
    let highest = 0;
    for (let tick = 0; tick < 120; tick += 1) {
      stepHorseMotion(motion, { speed: 0, turning: 1.4, ridden: true, watch: null }, DT);
      highest = Math.max(highest, ...sampleHorsePose(motion, 0, pose).legs.map((leg) => leg.lift));
    }
    expect(highest).toBeGreaterThan(0.05);
  });
});

describe('a leap', () => {
  it('goes up nose first with the knees folded, comes down reaching, and gives on landing', () => {
    const motion = ride(8.5, 1);
    const fly = (vy: number | null, seconds: number) => {
      for (let t = 0; t < seconds; t += DT) stepHorseMotion(motion, { speed: 8.5, turning: 0, ridden: true, watch: null, vy }, DT);
      return structuredClone(sampleHorsePose(motion, 0, createHorsePose()));
    };
    const up = fly(5, 0.3);
    const down = fly(-5, 0.3);
    expect(up.pitch).toBeLessThan(-0.15);
    expect(down.pitch).toBeGreaterThan(0.1);
    expect(up.legs[0].lift).toBeGreaterThan(0.4);
    expect(down.legs[0].reach).toBeGreaterThan(up.legs[0].reach);
    fly(null, DT);
    expect(motion.landing).toBeGreaterThan(0.5);
    fly(null, 1);
    expect(motion.landing).toBeLessThan(0.01);
    expect(motion.aloft).toBeLessThan(0.01);
  });
});

describe('left to itself', () => {
  const spellOf = (what: string) => {
    let clock = 0;
    while (horseIdleAt(clock) !== what) clock += IDLE_SPELL;
    return clock + IDLE_SPELL / 2;
  };

  it('has eight things it does, grazing most', () => {
    const seen = new Map<string, number>();
    for (let spell = 0; spell < 400; spell += 1) {
      const what = horseIdleAt(spell * IDLE_SPELL + 1);
      seen.set(what, (seen.get(what) ?? 0) + 1);
    }
    expect([...seen.keys()].sort()).toEqual(['graze', 'look', 'nibble', 'paw', 'rear', 'rest', 'shake', 'toss']);
    expect(seen.get('graze')).toBe(Math.max(...seen.values()));
  });

  it('puts its head down to graze, but not with a rider up or somebody walking over', () => {
    const clock = spellOf('graze');
    const neck = (ridden: boolean, watch: number | null) => {
      const motion = createHorseMotion();
      for (let t = 0; t < 5; t += DT) stepHorseMotion(motion, { speed: 0, turning: 0, ridden, watch }, DT);
      return sampleHorsePose(motion, clock, createHorsePose());
    };
    expect(neck(false, null).neckLow).toBeGreaterThan(0.9);
    expect(neck(true, null).neckLow).toBeLessThan(0.1);
    const watching = neck(false, 0.9);
    expect(watching.neckLow).toBeLessThan(0.1);
    expect(watching.look).toBeGreaterThan(0.4);
  });

  it('is never still for long, and rears only with nobody near', () => {
    const height = (watch: number | null) => {
      const motion = createHorseMotion();
      for (let t = 0; t < 5; t += DT) stepHorseMotion(motion, { speed: 0, turning: 0, ridden: false, watch }, DT);
      return sampleHorsePose(motion, spellOf('rear') - 0.4, createHorsePose()).legs[0].lift;
    };
    expect(height(null)).toBeGreaterThan(0.7);
    expect(height(0)).toBeLessThan(0.1);
  });

  it('is a function of the clock alone: the same moment is the same pose', () => {
    const motion = ride(0, 3, createHorseMotion(), false);
    const a = structuredClone(sampleHorsePose(motion, 1234.5, createHorsePose()));
    sampleHorsePose(motion, 99, createHorsePose());
    expect(sampleHorsePose(motion, 1234.5, createHorsePose())).toEqual(a);
  });
});
