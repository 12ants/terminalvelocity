import { describe, expect, it } from 'vitest';

import {
  evaluateLightFlicker,
  flickerSpecForPosition,
  flickerTierFor,
  GLSL_LIGHT_FLICKER,
  packFlickerAttributes,
  spatialFlickerSeed,
  type FlickerKind,
  type FlickerTier,
} from '@/world/render/lightFlicker';

describe('lightFlicker', () => {
  it('assigns deterministic seeds and tiers from world coordinates', () => {
    const a = flickerSpecForPosition(123.42, -88.71, 'street_light');
    const b = flickerSpecForPosition(123.42, -88.71, 'street_light');
    expect(a).toEqual(b);
    expect(a.seed).toBeGreaterThanOrEqual(0);
    expect(a.seed).toBeLessThan(1);
    // Tiny floating-point jitter within a decimeter keeps the same seed across rebuilds.
    expect(spatialFlickerSeed(123.41, -88.72)).toBe(spatialFlickerSeed(123.42, -88.71));
  });

  it('produces all five brokenness tiers across a sample for every fixture kind', () => {
    const kinds: FlickerKind[] = ['street_light', 'ad_sign', 'bus_shelter', 'neon_sign'];
    for (const kind of kinds) {
      const counts = [0, 0, 0, 0, 0];
      for (let i = 0; i < 400; i += 1) {
        const tier = flickerTierFor((i + 0.5) / 400, kind);
        counts[tier] += 1;
      }
      for (const count of counts) expect(count).toBeGreaterThan(0);
      // Street lights keep a steady majority so boulevards remain readable.
      if (kind === 'street_light') expect(counts[0]).toBeGreaterThan(200);
    }
  });

  it('gives each brokenness tier a distinct flicker profile', () => {
    const sample = (tier: FlickerTier, seed = 0.37) => {
      const values: number[] = [];
      for (let step = 0; step < 600; step += 1) {
        values.push(evaluateLightFlicker(step * 0.05, seed, tier));
      }
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      const darkShare = values.filter((v) => v < 0.2).length / values.length;
      const brightShare = values.filter((v) => v > 0.85).length / values.length;
      const min = Math.min(...values);
      const max = Math.max(...values);
      return { mean, darkShare, brightShare, min, max };
    };

    const steady = sample(0);
    expect(steady.min).toBe(1);
    expect(steady.max).toBe(1);

    const aging = sample(1);
    expect(aging.mean).toBeGreaterThan(0.9);
    expect(aging.min).toBeLessThan(0.85);
    expect(aging.min).toBeGreaterThan(0.4);

    const intermittent = sample(2);
    expect(intermittent.brightShare).toBeGreaterThan(0.5);
    expect(intermittent.darkShare).toBeGreaterThan(0.05);
    expect(intermittent.darkShare).toBeLessThan(0.45);

    const failing = sample(3);
    expect(failing.darkShare).toBeGreaterThan(0.15);
    expect(failing.brightShare).toBeGreaterThan(0.2);

    const nearlyDead = sample(4);
    expect(nearlyDead.darkShare).toBeGreaterThan(0.75);
    expect(nearlyDead.max).toBeGreaterThan(0.7);

    // Mean brightness decreases monotonically as brokenness increases.
    expect(steady.mean).toBeGreaterThan(aging.mean);
    expect(aging.mean).toBeGreaterThan(intermittent.mean);
    expect(intermittent.mean).toBeGreaterThan(failing.mean);
    expect(failing.mean).toBeGreaterThan(nearlyDead.mean);
  });

  it('stays within [0, 1] across negative, zero, and multi-hour timestamps', () => {
    const tiers: FlickerTier[] = [0, 1, 2, 3, 4];
    for (const tier of tiers) {
      for (const time of [-5, 0, 1.23, 420.7, 50_000.3]) {
        const value = evaluateLightFlicker(time, 0.61, tier);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });

  it('packs per-instance [seed, tier] attributes with optional copies per fixture', () => {
    const packed = packFlickerAttributes(
      [{ seed: 0.25, tier: 2 }, { seed: 0.75, tier: 4 }],
      2,
    );
    expect(Array.from(packed)).toEqual([0.25, 2, 0.25, 2, 0.75, 4, 0.75, 4]);
  });

  it('exports GLSL helpers matching the CPU contract', () => {
    expect(GLSL_LIGHT_FLICKER).toContain('float flickerHash(float n)');
    expect(GLSL_LIGHT_FLICKER).toContain('float lightFlicker(float timeSeconds, float seed, float tier)');
  });
});
