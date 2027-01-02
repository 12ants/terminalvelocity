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

export type ColorGradeName = 'neutral' | 'illustrated' | 'filmic' | 'tealOrange' | 'nordic' | 'noir' | 'bleach';

export interface PostEffects {
  grade: ColorGradeName;
  /** Glow round whatever is brighter than white: neon, lamps, headlights, the sun's glare. */
  bloom: boolean;
  /** Fine animated grain, a pure function of the animation clock. */
  filmGrain: boolean;
  /** Red and blue pulled apart toward the frame's edges, as a cheap lens does. */
  chromaticAberration: boolean;
  /** Soft charcoal ink edges along high-contrast silhouettes and creases. */
  outlines: boolean;
  /** How strong each of the four is while it is on, 1 as it was made. */
  bloomStrength: number;
  filmGrainStrength: number;
  chromaticAberrationStrength: number;
  outlinesStrength: number;
  /** The player's own, on top of whichever grade: 1 leaves the picture alone. */
  brightness: number;
  contrast: number;
  saturation: number;
}

/** What their sliders go between, shared with the normalizer. */
export const POST_EFFECT_BOUNDS = {
  bloomStrength: { min: 0, max: 5, step: 0.05 },
  filmGrainStrength: { min: 0, max: 5, step: 0.05 },
  chromaticAberrationStrength: { min: 0, max: 5, step: 0.05 },
  outlinesStrength: { min: 0, max: 3, step: 0.05 },
  brightness: { min: 0.2, max: 3, step: 0.05 },
  contrast: { min: 0.3, max: 2.5, step: 0.05 },
  saturation: { min: 0, max: 4, step: 0.05 },
} as const satisfies Partial<Record<keyof PostEffects, { min: number; max: number; step: number }>>;

/** The three effects are on by default since 2026-12-25, the grade still neutral. */
export const DEFAULT_POST_EFFECTS: Readonly<PostEffects> = {
  grade: 'neutral', bloom: true, filmGrain: true, chromaticAberration: true, outlines: false,
  bloomStrength: 1, filmGrainStrength: 1, chromaticAberrationStrength: 1, outlinesStrength: 1,
  brightness: 1, contrast: 1, saturation: 1,
};

export const COLOR_GRADE_NAMES: readonly ColorGradeName[] = ['neutral', 'illustrated', 'filmic', 'tealOrange', 'nordic', 'noir', 'bleach'];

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
  // Clean warm-highlight / cool-slate-shadow contrast, tuned for the faceted low-poly look.
  illustrated: {
    exposure: 1.03, whiteBalance: [1.01, 1.0, 0.99], saturation: 1.1, contrast: 1.08,
    shadowTint: [0.93, 0.97, 1.07], highlightTint: [1.05, 1.01, 0.93],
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
  return isGraded(effects) || effects.bloom || effects.filmGrain || effects.chromaticAberration || effects.outlines;
}

/** Whether the grade does anything at all, the player's own part of it included. */
export function isGraded(effects: PostEffects): boolean {
  return effects.grade !== 'neutral' || effects.brightness !== 1 || effects.contrast !== 1 || effects.saturation !== 1;
}

export function samePostEffects(a: PostEffects, b: PostEffects): boolean {
  return (Object.keys(DEFAULT_POST_EFFECTS) as Array<keyof PostEffects>).every((key) => a[key] === b[key]);
}

/** A stored number within its slider's bounds, or `otherwise` where there is none. */
export function clampedOr(value: unknown, { min, max }: { min: number; max: number }, otherwise: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : otherwise;
}

/** A stored payload as settings; anything missing or unknown is the default. */
export function normalizePostEffects(raw: unknown): PostEffects {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_POST_EFFECTS };
  const input = raw as Record<string, unknown>;
  const flag = (key: 'bloom' | 'filmGrain' | 'chromaticAberration' | 'outlines'): boolean =>
    typeof input[key] === 'boolean' ? input[key] : DEFAULT_POST_EFFECTS[key];
  const dial = (key: keyof typeof POST_EFFECT_BOUNDS): number => clampedOr(input[key], POST_EFFECT_BOUNDS[key], DEFAULT_POST_EFFECTS[key]);
  return {
    grade: (COLOR_GRADE_NAMES as readonly unknown[]).includes(input.grade) ? input.grade as ColorGradeName : DEFAULT_POST_EFFECTS.grade,
    bloom: flag('bloom'),
    filmGrain: flag('filmGrain'),
    chromaticAberration: flag('chromaticAberration'),
    outlines: flag('outlines'),
    bloomStrength: dial('bloomStrength'),
    filmGrainStrength: dial('filmGrainStrength'),
    chromaticAberrationStrength: dial('chromaticAberrationStrength'),
    outlinesStrength: dial('outlinesStrength'),
    brightness: dial('brightness'),
    contrast: dial('contrast'),
    saturation: dial('saturation'),
  };
}
