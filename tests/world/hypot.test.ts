import { describe, expect, it } from 'vitest';

import { hypot2, hypot3 } from '@/world/hypot';

const awkward = [
  0, -0, 1, -1, 3, 4, 0.1, 0.2, 1 / 3, Math.PI, 1e-8, 123456.789, -98765.4321,
  1e-300, 1e300, Number.MIN_VALUE, Number.MAX_VALUE, NaN, Infinity, -Infinity,
];

/** Spread over fourteen orders of magnitude, either sign, the same every run. */
function* randomValues(count: number, seed = 7): Generator<number> {
  let state = seed;
  for (let index = 0; index < count; index += 1) {
    state = (state * 16807) % 2147483647;
    const sign = state / 2147483647 - 0.5;
    state = (state * 16807) % 2147483647;
    yield sign * 10 ** ((state / 2147483647) * 14 - 7);
  }
}

describe('hypot2 and hypot3', () => {
  // The world's fingerprints are only unchanged if every distance is the same number.
  it('are Math.hypot to the bit on the values that trip implementations up', () => {
    for (const a of awkward) {
      for (const b of awkward) {
        expect(Object.is(hypot2(a, b), Math.hypot(a, b)), `${a}, ${b}`).toBe(true);
        for (const c of awkward) expect(Object.is(hypot3(a, b, c), Math.hypot(a, b, c)), `${a}, ${b}, ${c}`).toBe(true);
      }
    }
  });

  it('are Math.hypot to the bit on ordinary values', () => {
    const values = [...randomValues(60_000)];
    let mismatches = 0;
    for (let index = 0; index + 2 < values.length; index += 3) {
      const [a, b, c] = [values[index], values[index + 1], values[index + 2]];
      if (!Object.is(hypot2(a, b), Math.hypot(a, b))) mismatches += 1;
      if (!Object.is(hypot3(a, b, c), Math.hypot(a, b, c))) mismatches += 1;
    }
    expect(mismatches).toBe(0);
  });
});
