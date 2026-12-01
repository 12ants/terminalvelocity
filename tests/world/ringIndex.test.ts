import { describe, expect, it } from 'vitest';

import { pointInRing } from '@/world/geo';
import { createRingIndex } from '@/world/ringIndex';
import type { LocalPoint } from '@/world/types';

/** A jagged shoreline-like ring: a star of `points` vertices whose radius wobbles, with
 * some vertices on whole metres so points level with them are asked about too. */
function jaggedRing(points: number, radius: number): LocalPoint[] {
  const ring: LocalPoint[] = [];
  for (let index = 0; index < points; index += 1) {
    const angle = (index / points) * Math.PI * 2;
    const r = radius * (0.6 + 0.4 * Math.abs(Math.sin(index * 1.7)) + (index % 3 === 0 ? 0.15 : 0));
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    ring.push(index % 5 === 0 ? { x: Math.round(x), z: Math.round(z) } : { x, z });
  }
  return ring;
}

/** A deterministic sequence in [0, 1), so a failure is the same failure on every run. */
function sequence(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

describe('createRingIndex', () => {
  it('answers exactly what pointInRing does, inside, outside and level with a vertex', () => {
    for (const [points, radius] of [[600, 900], [64, 40], [33, 3000], [12, 50]] as const) {
      const ring = jaggedRing(points, radius);
      const index = createRingIndex(ring);
      const random = sequence(points);
      for (let probe = 0; probe < 4000; probe += 1) {
        const x = (random() * 2.4 - 1.2) * radius;
        const z = (random() * 2.4 - 1.2) * radius;
        expect(index.contains(x, z)).toBe(pointInRing({ x, z }, ring));
      }
      for (const vertex of ring) {
        for (const dx of [-0.5, 0, 0.5]) {
          expect(index.contains(vertex.x + dx, vertex.z)).toBe(pointInRing({ x: vertex.x + dx, z: vertex.z }, ring));
        }
      }
    }
  });

  it('is outside past either end of the ring in z, and for a point that is not a number', () => {
    const ring = jaggedRing(100, 100);
    const index = createRingIndex(ring);
    expect(index.contains(0, 0)).toBe(true);
    expect(index.contains(0, 1_000)).toBe(false);
    expect(index.contains(0, -1_000)).toBe(false);
    expect(index.contains(Number.NaN, 0)).toBe(false);
    expect(index.contains(0, Number.NaN)).toBe(false);
  });

  it('is outside everywhere for an empty ring', () => {
    expect(createRingIndex([]).contains(0, 0)).toBe(false);
  });
});
