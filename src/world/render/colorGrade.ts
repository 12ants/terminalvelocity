/**
 * The post-processing pass's settings (postEffects.ts): a colour grade and three effects,
 * each its own option, none of them the quality tiers'. Like the PS2 look they are what the
 * player is looking at, not how well it is drawn, so pressing a tier leaves them alone.
 *
 * A grade is a handful of numbers applied in linear light before tone mapping, not a LUT:
 * a LUT is a texture fetch per pixel and an asset per look, and graded after the ACES curve
 * it would land after the PS2 look's 16-bit quantise (retroLook.ts), banding the darks
 * that the dither is there to hide. Numbers are uniforms, so changing grade never
 * recompiles anything.
 */

export type ColorGradeName = 'neutral' | 'filmic' | 'tealOrange' | 'nordic' | 'noir' | 'bleach';

export interface PostEffects {
  grade: ColorGradeName;
  /** Glow round whatever is brighter than white: neon, lamps, headlights, the sun's glare. */
  bloom: boolean;
  /** Fine animated grain, a pure function of the animation clock. */
  filmGrain: boolean;
  /** Red and blue pulled apart toward the frame's edges, as a cheap lens does. */
  chromaticAberration: boolean;
}

/** The three effects are on by default since 2026-12-25, the grade still neutral. */
export const DEFAULT_POST_EFFECTS: Readonly<PostEffects> = {
  grade: 'neutral', bloom: true, filmGrain: true, chromaticAberration: true,
};

export const COLOR_GRADE_NAMES: readonly ColorGradeName[] = ['neutral', 'filmic', 'tealOrange', 'nordic', 'noir', 'bleach'];

type Rgb = readonly [number, number, number];

export interface ColorGrade {
  /** A multiplier before anything else: a grade that crushes contrast gives some back. */
  exposure: number;
  /** Per-channel gain, white balance: warm is more red and less blue. */
  whiteBalance: Rgb;
  /** 1 leaves colour alone, 0 is greyscale. */
  saturation: number;
  /** Power around middle grey in linear light: above 1 is darker darks and brighter
   * brights, while 18% grey, and so the exposure the palettes were tuned at, stays put. */
  contrast: number;
  /** Gains toward the darks and toward the brights (split toning), blended by luminance
   * in stops round middle grey. */
  shadowTint: Rgb;
  highlightTint: Rgb;
}

const IDENTITY: Rgb = [1, 1, 1];

/**
 * Each look's numbers. Kept small: the palettes in timeOfDay.ts were tuned under the plain
 * ACES grade, and a grade that moves middle grey or pushes saturation past ~1.15 turns the
 * night's sodium lamps and the dusk sky garish.
 */
export const COLOR_GRADES: Readonly<Record<ColorGradeName, Readonly<ColorGrade>>> = {
  neutral: {
    exposure: 1, whiteBalance: IDENTITY, saturation: 1, contrast: 1, shadowTint: IDENTITY, highlightTint: IDENTITY,
  },
  filmic: {
    exposure: 1.02, whiteBalance: [1.03, 1, 0.96], saturation: 1.08, contrast: 1.12,
    shadowTint: [0.98, 0.99, 1.03], highlightTint: [1.03, 1.01, 0.96],
  },
  tealOrange: {
    exposure: 1.02, whiteBalance: IDENTITY, saturation: 1.12, contrast: 1.15,
    shadowTint: [0.88, 1.0, 1.1], highlightTint: [1.1, 1.0, 0.86],
  },
  nordic: {
    exposure: 1.04, whiteBalance: [0.95, 0.99, 1.06], saturation: 0.82, contrast: 1.05,
    shadowTint: [0.96, 1.0, 1.05], highlightTint: [1.0, 1.0, 1.02],
  },
  noir: {
    exposure: 1.05, whiteBalance: IDENTITY, saturation: 0, contrast: 1.3, shadowTint: IDENTITY, highlightTint: IDENTITY,
  },
  bleach: {
    exposure: 1.06, whiteBalance: [1.0, 1.0, 0.98], saturation: 0.5, contrast: 1.32,
    shadowTint: [0.98, 1.0, 1.02], highlightTint: IDENTITY,
  },
};

/** Whether anything is on: with nothing, no pass runs at all and the frame is drawn
 * straight to the screen as before, tone mapped in each material's own shader. */
export function postEffectsActive(effects: PostEffects): boolean {
  return effects.grade !== 'neutral' || effects.bloom || effects.filmGrain || effects.chromaticAberration;
}

export function samePostEffects(a: PostEffects, b: PostEffects): boolean {
  return a.grade === b.grade && a.bloom === b.bloom && a.filmGrain === b.filmGrain
    && a.chromaticAberration === b.chromaticAberration;
}

/** A stored payload as settings; anything missing or unknown is the default. */
export function normalizePostEffects(raw: unknown): PostEffects {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_POST_EFFECTS };
  const input = raw as Record<string, unknown>;
  const flag = (key: keyof Omit<PostEffects, 'grade'>): boolean =>
    typeof input[key] === 'boolean' ? input[key] : DEFAULT_POST_EFFECTS[key];
  return {
    grade: (COLOR_GRADE_NAMES as readonly unknown[]).includes(input.grade) ? input.grade as ColorGradeName : DEFAULT_POST_EFFECTS.grade,
    bloom: flag('bloom'),
    filmGrain: flag('filmGrain'),
    chromaticAberration: flag('chromaticAberration'),
  };
}
