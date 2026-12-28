import { describe, expect, it } from 'vitest';

import {
  POST_EFFECT_BOUNDS,
  COLOR_GRADE_NAMES,
  COLOR_GRADES,
  DEFAULT_POST_EFFECTS,
  normalizePostEffects,
  postEffectsActive,
  samePostEffects,
} from '@/world/render/colorGrade';

const NOTHING_ON = { ...DEFAULT_POST_EFFECTS, bloom: false, filmGrain: false, chromaticAberration: false, outlines: false };

describe('colour grades and post effects', () => {
  it('starts with the three effects on under a neutral grade', () => {
    expect(DEFAULT_POST_EFFECTS).toMatchObject({ grade: 'neutral', bloom: true, filmGrain: true, chromaticAberration: true, outlines: false });
  });

  it('runs the pass for any one grade or effect, and for nothing else', () => {
    expect(postEffectsActive(NOTHING_ON)).toBe(false);
    expect(postEffectsActive({ ...NOTHING_ON, grade: 'illustrated' })).toBe(true);
    expect(postEffectsActive({ ...NOTHING_ON, grade: 'noir' })).toBe(true);
    expect(postEffectsActive({ ...NOTHING_ON, bloom: true })).toBe(true);
    expect(postEffectsActive({ ...NOTHING_ON, filmGrain: true })).toBe(true);
    expect(postEffectsActive({ ...NOTHING_ON, chromaticAberration: true })).toBe(true);
    expect(postEffectsActive({ ...NOTHING_ON, outlines: true })).toBe(true);
    expect(postEffectsActive({ ...NOTHING_ON, brightness: 1.2 })).toBe(true);
  });

  it('leaves the neutral grade an identity', () => {
    const neutral = COLOR_GRADES.neutral;
    expect(neutral.exposure).toBe(1);
    expect(neutral.saturation).toBe(1);
    expect(neutral.contrast).toBe(1);
    for (const gain of [neutral.whiteBalance, neutral.shadowTint, neutral.highlightTint]) expect(gain).toEqual([1, 1, 1]);
  });

  it('keeps every grade near the palettes it was tuned under', () => {
    for (const name of COLOR_GRADE_NAMES) {
      const grade = COLOR_GRADES[name];
      expect(grade.exposure, name).toBeGreaterThanOrEqual(0.95);
      expect(grade.exposure, name).toBeLessThanOrEqual(1.1);
      expect(grade.saturation, name).toBeLessThanOrEqual(1.15);
      expect(grade.contrast, name).toBeGreaterThanOrEqual(1);
      expect(grade.contrast, name).toBeLessThanOrEqual(1.35);
      for (const gain of [...grade.whiteBalance, ...grade.shadowTint, ...grade.highlightTint]) {
        expect(Math.abs(gain - 1), name).toBeLessThanOrEqual(0.15);
      }
    }
  });

  it('reads a stored payload, anything missing or unknown as the default', () => {
    expect(normalizePostEffects(undefined)).toEqual(DEFAULT_POST_EFFECTS);
    expect(normalizePostEffects({ grade: 'sepia', bloom: 'yes', filmGrain: false })).toEqual({
      ...DEFAULT_POST_EFFECTS, filmGrain: false,
    });
    expect(normalizePostEffects({ grade: 'tealOrange', bloom: true, filmGrain: false, chromaticAberration: true, brightness: 99 })).toEqual({
      ...DEFAULT_POST_EFFECTS, grade: 'tealOrange', filmGrain: false, brightness: POST_EFFECT_BOUNDS.brightness.max,
    });
  });

  it('compares settings by value', () => {
    expect(samePostEffects(DEFAULT_POST_EFFECTS, { ...DEFAULT_POST_EFFECTS })).toBe(true);
    expect(samePostEffects(DEFAULT_POST_EFFECTS, { ...DEFAULT_POST_EFFECTS, bloom: false })).toBe(false);
  });
});
