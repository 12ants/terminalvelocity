import { describe, expect, it } from 'vitest';

import { getWindUniforms, GUST_TILE, setWindTime, windAt, windGlsl } from '@/world/render/wind';

const minutes = (count: number) => Array.from({ length: count * 60 }, (_, second) => windAt(second));

describe('windAt', () => {
  it('is a function of the clock alone', () => {
    expect(windAt(123.4)).toEqual(windAt(123.4));
    expect(windAt(Number.NaN)).toEqual(windAt(0));
  });

  it('blows a unit direction about the prevailing north-easterly heading, never round the compass', () => {
    for (const wind of minutes(20)) {
      expect(Math.hypot(wind.direction.x, wind.direction.z)).toBeCloseTo(1, 9);
      // North-east is +x, -z: the heading stays within a right angle of it.
      expect(wind.direction.x * Math.SQRT1_2 - wind.direction.z * Math.SQRT1_2).toBeGreaterThan(Math.SQRT1_2);
    }
  });

  it('rises and falls between a near calm and a strong breeze', () => {
    const strengths = minutes(20).map((wind) => wind.strength);
    expect(Math.min(...strengths)).toBeGreaterThan(0);
    expect(Math.min(...strengths)).toBeLessThan(0.15);
    expect(Math.max(...strengths)).toBeLessThanOrEqual(1);
    expect(Math.max(...strengths)).toBeGreaterThan(0.75);
  });

  it('carries the gusts steadily downwind, wrapped to the tile, without a jump between frames', () => {
    const frame = 1 / 60;
    for (let second = 0; second < 600; second += 7.3) {
      const now = windAt(second);
      const next = windAt(second + frame);
      expect(now.drift.x).toBeGreaterThanOrEqual(0);
      expect(now.drift.x).toBeLessThan(GUST_TILE);
      // Downwind is +x, -z: a frame moves the pattern a little that way, modulo the tile.
      const dx = ((next.drift.x - now.drift.x + GUST_TILE * 1.5) % GUST_TILE) - GUST_TILE / 2;
      const dz = ((next.drift.z - now.drift.z + GUST_TILE * 1.5) % GUST_TILE) - GUST_TILE / 2;
      expect(dx).toBeGreaterThan(0);
      expect(dz).toBeLessThan(0);
      expect(Math.hypot(dx, dz)).toBeLessThan(0.25);
    }
  });

  it('keeps the flutter to one turn', () => {
    for (const wind of minutes(2)) {
      expect(wind.flutter).toBeGreaterThanOrEqual(0);
      expect(wind.flutter).toBeLessThan(Math.PI * 2);
    }
  });
});

describe('the shared wind uniforms', () => {
  it('are one set, written by setWindTime', () => {
    const uniforms = getWindUniforms();
    expect(getWindUniforms()).toBe(uniforms);
    setWindTime(42);
    const wind = windAt(42);
    expect(uniforms.uWind.value.toArray()).toEqual([wind.direction.x, wind.direction.z, wind.strength, wind.flutter]);
    expect(uniforms.uWindDrift.value.toArray()).toEqual([wind.drift.x, wind.drift.z]);
  });

  it('reads a gust off the noise tile at the drifted position', () => {
    const glsl = windGlsl(0.125);
    expect(glsl).toContain('uniform vec4 uWind;');
    expect(glsl).toMatch(/float windGust\(vec2 at\) \{\n\s+return \(texture2D\(uSurfaceNoise, \(at - uWindDrift\)/);
  });
});
