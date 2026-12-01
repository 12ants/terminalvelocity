import { describe, expect, it } from 'vitest';

import { regroundFeetY } from '@/game/player/reground';
import { composeGroundHeight } from '@/world/roads/tunnelGround';

/** A tube 6 m under a hill whose top is `terrain`, its road at `terrain - 6`. */
const tubeGround = (terrain: number) => (feetY: number) =>
  composeGroundHeight(terrain, feetY + 0.3 >= terrain - 6 ? terrain - 6 : null, { kind: 'tube', floor: terrain - 6 }, feetY + 0.3);

/** A street at `terrain` with a bridge deck 5 m over it. */
const underDeck = (terrain: number) => (feetY: number) => (feetY + 0.3 >= terrain + 5 ? terrain + 5 : terrain);

describe('regroundFeetY', () => {
  it('carries a walker on the ground onto the new ground', () => {
    expect(regroundFeetY(0, 0, 30, (feetY) => (feetY + 0.3 >= 30 ? 30 : 30))).toBe(30);
    expect(regroundFeetY(30, 30, 0, () => 0)).toBe(0);
  });

  it('leaves a walker in a tube on its road rather than lifting it onto the hill', () => {
    expect(regroundFeetY(-6, 0, 0, tubeGround(0))).toBe(-6);
    // Hills switched on: the hill and the tube under it rise together.
    expect(regroundFeetY(-6, 0, 20, tubeGround(20))).toBe(14);
  });

  it('leaves a walker under a bridge on the street', () => {
    expect(regroundFeetY(0, 0, 0, underDeck(0))).toBe(0);
  });

  it('keeps a walker on a deck on it, and lifts one the new ground buries', () => {
    expect(regroundFeetY(5, 0, 0, underDeck(0))).toBe(5);
    expect(regroundFeetY(8, 0, 20, () => 20)).toBe(20);
  });
});
