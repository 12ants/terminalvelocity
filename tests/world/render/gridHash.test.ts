import { describe, expect, it } from 'vitest';
import { GRID_HASH_PERIOD, gridHashGlsl } from '@/world/render/gridHash';
import { WET_PARS_GLSL } from '@/world/render/wetness';
import { ROAD_FRAGMENT_SHADER } from '@/world/roads/roadStyle';

const f = Math.fround;
const fract = (value: number) => f(value - Math.floor(value));

/** gridHashGlsl's sum in the GPU's single precision. */
function hash(x: number, z: number): number {
  const at = [x, z, x].map((value) => fract(f(f(value - GRID_HASH_PERIOD * Math.floor(value / GRID_HASH_PERIOD)) * f(0.1031))));
  const dot = f(at[0] * (at[1] + 33.33) + at[1] * (at[2] + 33.33) + at[2] * (at[0] + 33.33));
  const [a, b, c] = at.map((value) => f(value + dot));
  return fract(f((a + b) * c));
}

describe('gridHashGlsl', () => {
  it('is what the roads and the puddles are drawn with, and the sum tried here', () => {
    expect(ROAD_FRAGMENT_SHADER).toContain(gridHashGlsl('roadHash'));
    expect(WET_PARS_GLSL).toContain(gridHashGlsl('wetHash'));
    const glsl = gridHashGlsl('roadHash');
    expect(glsl).toContain('fract(mod(cell, 1024.0).xyx * 0.1031)');
    expect(glsl).toContain('p += dot(p, p.yzx + 33.33)');
    expect(glsl).toContain('fract((p.x + p.y) * p.z)');
  });

  // The old one came round after ten cells, and at 65,000 (the grain, 5 km off) had two values left.
  it.each([0, 13_500, 65_000, -65_000])('neither repeats nor runs out of digits from cell %i on', (from) => {
    const size = 60;
    const field = Array.from({ length: size * size }, (_, at) => hash(from + (at % size), from + Math.floor(at / size)));
    // Some fall together by chance: single precision leaves the sum a dozen or so bits.
    expect(new Set(field).size).toBeGreaterThan(size * size * 0.5);
    for (let step = 1; step <= 40; step += 1) {
      for (const stride of [step, step * size]) {
        let sum = 0;
        let count = 0;
        for (let at = 0; at + stride < field.length; at += 1, count += 1) sum += (field[at] - 0.5) * (field[at + stride] - 0.5);
        // 1/12 is the mean square of an even spread: this is their correlation.
        expect(Math.abs((sum / count) * 12)).toBeLessThan(0.15);
      }
    }
  });
});
