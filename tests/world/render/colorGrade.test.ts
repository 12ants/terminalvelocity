import { describe, expect, it } from 'vitest';

import {
  COLOR_GRADE_NAMES,
  COLOR_GRADES,
  DEFAULT_POST_EFFECTS,
  normalizePostEffects,
  postEffectsActive,
  samePostEffects,
} from '@/world/render/colorGrade';

describe('colour grades and post effects', () => {
  it('starts with everything off, so no pass runs and the frame draws as before', () => {
    expect(DEFAULT_POST_EFFECTS).toEqual({ grade: 'neutral', bloom: false, filmGrain: false, chromaticAberration: false });
    expect(postEffectsActive(DEFAULT_POST_EFFECTS)).toBe(false);
  });

  it('runs the pass for any one grade or effect', () => {
    expect(postEffectsActive({ ...DEFAULT_POST_EFFECTS, grade: 'noir' })).toBe(true);
    expect(postEffectsActive({ ...DEFAULT_POST_EFFECTS, bloom: true })).toBe(true);
    expect(postEffectsActive({ ...DEFAULT_POST_EFFECTS, filmGrain: true })).toBe(true);
    expect(postEffectsActive({ ...DEFAULT_POST_EFFECTS, chromaticAberration: true })).toBe(true);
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

  it('reads a stored payload, anything missing or unknown as off', () => {
    expect(normalizePostEffects(undefined)).toEqual(DEFAULT_POST_EFFECTS);
    expect(normalizePostEffects({ grade: 'sepia', bloom: 'yes', filmGrain: true })).toEqual({
      ...DEFAULT_POST_EFFECTS, filmGrain: true,
    });
    expect(normalizePostEffects({ grade: 'tealOrange', bloom: true, filmGrain: false, chromaticAberration: true })).toEqual({
      grade: 'tealOrange', bloom: true, filmGrain: false, chromaticAberration: true,
    });
  });

  it('compares settings by value', () => {
    expect(samePostEffects(DEFAULT_POST_EFFECTS, { ...DEFAULT_POST_EFFECTS })).toBe(true);
    expect(samePostEffects(DEFAULT_POST_EFFECTS, { ...DEFAULT_POST_EFFECTS, bloom: true })).toBe(false);
  });
});
