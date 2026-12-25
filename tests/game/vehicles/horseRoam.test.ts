import { describe, expect, it } from 'vitest';

import { createHorseState, stepHorse, type HorseState } from '@/game/vehicles/horseBody';
import { createHorseRoam, stepRoam, type RoamSurroundings } from '@/game/vehicles/horseRoam';

const DT = 1 / 30;
const field: RoamSurroundings = { open: () => true, person: null, threat: null };

function live(seed: number, seconds: number, around: RoamSurroundings, each: (state: HorseState) => void = () => undefined, range = 40) {
  let state = createHorseState(0, 0);
  const roam = createHorseRoam(seed, state, range);
  for (let t = 0; t < seconds; t += DT) {
    state = stepHorse(state, stepRoam(roam, state, DT, around), DT, () => 0);
    each(state);
  }
  return { state, roam };
}

describe('a loose horse', () => {
  it('walks about its field, standing between, and stays in it', () => {
    for (const seed of [1, 2, 3, 4]) {
      let moved = 0;
      let stood = 0;
      const paces = new Set<string>();
      live(seed, 600, field, (state) => {
        if (state.speed > 0.1) moved += DT; else stood += DT;
        paces.add(state.gait);
        expect(Math.hypot(state.x, state.z)).toBeLessThan(55);
      });
      expect(moved).toBeGreaterThan(90);
      expect(stood).toBeGreaterThan(90);
      expect(paces).toContain('walk');
      expect(paces.size).toBeGreaterThan(2);
    }
  });

  it('does not set off across anything but open ground', () => {
    live(7, 600, { ...field, open: (x) => x < 6 }, (state) => expect(state.x).toBeLessThan(8));
  });

  it('stands to be walked up to', () => {
    const { state } = live(3, 60, { ...field, person: { x: 3, z: 0 } });
    expect(Math.hypot(state.x, state.z)).toBe(0);
  });

  it('gallops away from a fright, then settles', () => {
    let state = createHorseState(0, 0);
    const roam = createHorseRoam(9, state, 40);
    let fastest = 0;
    for (let t = 0; t < 4; t += DT) {
      state = stepHorse(state, stepRoam(roam, state, DT, { ...field, threat: t < 0.2 ? { x: -5, z: 0 } : null }), DT, () => 0);
      fastest = Math.max(fastest, state.speed);
    }
    expect(state.x).toBeGreaterThan(15);
    expect(fastest).toBeGreaterThan(9);
    for (let t = 0; t < 5; t += DT) state = stepHorse(state, stepRoam(roam, state, DT, field), DT, () => 0);
    expect(roam.mood).not.toBe('bolt');
  });
});
