/**
 * Deterministic multi-level light flicker shared between CPU (LampLightRig, the lamp light
 * map, the shadows in their light) and GPU
 * (street lamps, halos, backlit ad boards, bus shelter tubes, neon signs).
 *
 * Every light fixture is assigned a stable brokenness tier (0..4) from its placement seed
 * so a street rebuild never changes which lights are faulty. The flicker curve is a pure
 * function of the monotonic clock (`ThreeWorld.setAnimationTime`), never an accumulator,
 * so a rebuild, a pause, or a dropped frame changes nothing about what is on screen.
 *
 * `evaluateLightFlicker` and `GLSL_LIGHT_FLICKER` implement the exact same piecewise
 * formula so a lamp's lens, its halo, and its real shadow-casting SpotLight stay in lockstep.
 */

/**
 * 0 = steady
 * 1 = aging (subtle ballast hum with occasional brief shallow dips)
 * 2 = intermittent (mostly lit, periodic loose-wire cutouts and sputters)
 * 3 = failing ballast (erratic fluorescent/sodium stutter and dark lulls)
 * 4 = nearly dead (mostly dark with occasional desperate ignition sparks)
 */
export type FlickerTier = 0 | 1 | 2 | 3 | 4;

export type FlickerKind = 'street_light' | 'ad_sign' | 'bus_shelter' | 'neon_sign';

export interface FlickerSpec {
  /** 0..1 phase/rhythm offset, stable per fixture. */
  seed: number;
  tier: FlickerTier;
  /** The clock when its light was broken, if it has been: see breakingLight. */
  brokenAt?: number;
}

/**
 * Cumulative probability thresholds `[t1, t2, t3, t4]` for a `[0, 1)` roll:
 *   roll < t1 -> tier 0 (steady)
 *   roll < t2 -> tier 1 (aging)
 *   roll < t3 -> tier 2 (intermittent)
 *   roll < t4 -> tier 3 (failing ballast)
 *   else      -> tier 4 (nearly dead)
 *
 * Street lamps are kept mostly steady so a long boulevard stays readable while still
 * showing several semi-broken posts; ad boards, shelter tubes and neon signs lean more
 * visibly weathered.
 */
const TIER_THRESHOLDS: Readonly<Record<FlickerKind, readonly [number, number, number, number]>> = {
  street_light: [0.62, 0.76, 0.87, 0.95],
  ad_sign: [0.45, 0.63, 0.79, 0.92],
  bus_shelter: [0.45, 0.60, 0.76, 0.91],
  neon_sign: [0.45, 0.63, 0.79, 0.92],
};

function fract(x: number): number {
  return x - Math.floor(x);
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Hash matching GLSL's `flickerHash`. Wrapping `n` into `[0, 4096)` keeps `sin` inside a
 * range where float32 GPU drivers and float64 JS agree even hours into a session.
 */
function flickerHash(n: number): number {
  const wrapped = ((n % 4096) + 4096) % 4096;
  return fract(Math.sin(wrapped * 127.1 + 311.7) * 43758.5453123);
}

/**
 * Deterministic `[0, 1)` seed from world `(x, z)` rounded to decimeters so a lamp or
 * shelter keeps its exact fault tier and phase across street-detail rebuilds.
 */
export function spatialFlickerSeed(x: number, z: number): number {
  const xi = Math.round(x * 10) | 0;
  const zi = Math.round(z * 10) | 0;
  let h = Math.imul(xi, 374761393) ^ Math.imul(zi, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Maps a fixture's `[0, 1)` seed to a brokenness tier. Hashes the seed first so the tier
 * selection is uncorrelated with the phase offset driven by the same seed.
 */
export function flickerTierFor(seed: number, kind: FlickerKind): FlickerTier {
  const roll = flickerHash(seed * 913.7 + 17.3);
  const [t1, t2, t3, t4] = TIER_THRESHOLDS[kind];
  if (roll < t1) return 0;
  if (roll < t2) return 1;
  if (roll < t3) return 2;
  if (roll < t4) return 3;
  return 4;
}

export function flickerSpecForPosition(x: number, z: number, kind: FlickerKind): FlickerSpec {
  const seed = spatialFlickerSeed(x, z);
  return { seed, tier: flickerTierFor(seed, kind) };
}

export function flickerSpecForSeed(seed: number, kind: FlickerKind): FlickerSpec {
  return { seed, tier: flickerTierFor(seed, kind) };
}

/** A lit board's flicker (noSigns.ts): its own, or by its seed until it is given one. */
export function signFlicker({ seed, flicker }: { seed: number; flicker?: FlickerSpec }): FlickerSpec {
  return flicker ?? flickerSpecForSeed(seed, 'ad_sign');
}

/** Packs `[seed, tier]` pairs into a flat `Float32Array` for a `vec2` `aFlicker` attribute. */
export function packFlickerAttributes(specs: readonly FlickerSpec[], copiesPerItem = 1): Float32Array {
  const data = new Float32Array(specs.length * copiesPerItem * 2);
  for (let index = 0; index < specs.length; index += 1) {
    const { seed, tier } = specs[index];
    for (let copy = 0; copy < copiesPerItem; copy += 1) {
      const offset = (index * copiesPerItem + copy) * 2;
      data[offset] = seed;
      data[offset + 1] = tier;
    }
  }
  return data;
}

/**
 * Brightness multiplier in `[0, 1]` for a light at `timeSeconds`. Pure function of the
 * clock; mirrors `lightFlicker` in `GLSL_LIGHT_FLICKER`.
 */
export function evaluateLightFlicker(timeSeconds: number, seed: number, tier: FlickerTier): number {
  if (tier < 0.5) return 1;

  const t = Math.max(0, timeSeconds) + seed * 97.3;
  const s = seed * 53.7;

  if (tier < 1.5) {
    // Tier 1: aging ballast — subtle hum with an occasional brief shallow dip.
    const hum = 0.96 + 0.04 * Math.sin(t * (22 + seed * 14));
    const win = Math.floor(t * 0.55);
    const phase = fract(t * 0.55);
    const hasDip = flickerHash(win + s) >= 0.78 ? 1 : 0;
    const dipEnv = smoothstep(0.30, 0.36, phase) * (1 - smoothstep(0.46, 0.56, phase));
    const dipDepth = 0.52 + 0.18 * flickerHash(win * 3.1 + s);
    return hum * (1 + (dipDepth - 1) * hasDip * dipEnv);
  }

  if (tier < 2.5) {
    // Tier 2: intermittent / loose wire — mostly steady, periodic cutouts and sputters.
    const macro = Math.floor(t * 0.85);
    const macroRoll = flickerHash(macro + s);
    if (macroRoll >= 0.28) return 0.95 + 0.05 * Math.sin(t * 19 + s);
    const fast = Math.floor(t * 11);
    const fRoll = flickerHash(fast + s * 2.3);
    if (macroRoll < 0.14) return fRoll < 0.25 ? 0.55 : 0.08;
    return fRoll < 0.45 ? 0.14 : fRoll < 0.65 ? 0.55 : 0.96;
  }

  if (tier < 3.5) {
    // Tier 3: failing ballast — erratic fluorescent/sodium stutter with dark lulls.
    const block = Math.floor(t * 0.9);
    const bRoll = flickerHash(block + s * 1.7);
    const beat = Math.floor(t * (13 + seed * 5));
    const r = flickerHash(beat + s * 3.1);
    if (bRoll < 0.22) return r < 0.12 ? 0.45 : 0.05;
    if (bRoll < 0.78) return r < 0.38 ? 0.06 : r < 0.58 ? 0.42 : 0.98;
    return 0.88 + 0.12 * Math.sin(t * 29 + s);
  }

  // Tier 4: nearly dead — mostly dark with occasional desperate ignition bursts.
  const slot = Math.floor(t * 0.62);
  const sPhase = fract(t * 0.62);
  const sRoll = flickerHash(slot + s * 2.9);
  if (sRoll < 0.26 && sPhase >= 0.15 && sPhase < 0.48) {
    const strike = Math.floor(t * 16);
    const k = flickerHash(strike + s * 4.3);
    return k < 0.45 ? 0.88 : k < 0.65 ? 0.32 : 0.04;
  }
  return 0.03;
}

/** How long a light goes on stuttering once it is broken, seconds. */
export const BREAKING_SECONDS = 1.4;
/** How often a breaking light may change, times a second: far quicker than any that is only
 * failing, so that it does not pass for one of those. */
const BREAKING_BEATS = 24;

/**
 * A light `elapsed` seconds after it was broken, in `[0, 1]`: a rapid stutter whose flashes
 * come further apart and weaker, then nothing. A pure function of the clock, like the rest.
 */
export function breakingLight(elapsed: number, seed: number): number {
  if (elapsed >= BREAKING_SECONDS) return 0;
  const gone = clamp01(elapsed / BREAKING_SECONDS);
  const beat = Math.floor(Math.max(0, elapsed) * BREAKING_BEATS);
  const roll = flickerHash(beat * 7.1 + seed * 53.7);
  return roll < 0.7 - 0.45 * gone ? 1 - 0.55 * gone : 0.03;
}

/** What a fixture gives of its light at `timeSeconds`, broken or only failing. */
export function lightLevel({ seed, tier, brokenAt }: FlickerSpec, timeSeconds: number): number {
  return brokenAt === undefined ? evaluateLightFlicker(timeSeconds, seed, tier) : breakingLight(timeSeconds - brokenAt, seed);
}

/** What a light of each tier gives on average: what one too far off to be watched is given. */
export const MEAN_LIGHT: Readonly<Record<FlickerTier, number>> = { 0: 1, 1: 0.95, 2: 0.8, 3: 0.54, 4: 0.07 };

/**
 * GLSL implementation matching `evaluateLightFlicker`. Injected into fragment shaders
 * for street lamp lenses, lamp halos, backlit ad boards, bus shelter tubes, and neon signs.
 */
export const GLSL_LIGHT_FLICKER = `
  float flickerHash(float n) {
    return fract(sin(mod(n, 4096.0) * 127.1 + 311.7) * 43758.5453123);
  }

  float lightFlicker(float timeSeconds, float seed, float tier) {
    if (tier < 0.5) return 1.0;

    float t = max(0.0, timeSeconds) + seed * 97.3;
    float s = seed * 53.7;

    if (tier < 1.5) {
      float hum = 0.96 + 0.04 * sin(t * (22.0 + seed * 14.0));
      float win = floor(t * 0.55);
      float phase = fract(t * 0.55);
      float hasDip = step(0.78, flickerHash(win + s));
      float dipEnv = smoothstep(0.30, 0.36, phase) * (1.0 - smoothstep(0.46, 0.56, phase));
      float dipDepth = 0.52 + 0.18 * flickerHash(win * 3.1 + s);
      return hum * mix(1.0, dipDepth, hasDip * dipEnv);
    }

    if (tier < 2.5) {
      float macro = floor(t * 0.85);
      float macroRoll = flickerHash(macro + s);
      if (macroRoll >= 0.28) return 0.95 + 0.05 * sin(t * 19.0 + s);
      float fast = floor(t * 11.0);
      float fRoll = flickerHash(fast + s * 2.3);
      if (macroRoll < 0.14) return fRoll < 0.25 ? 0.55 : 0.08;
      return fRoll < 0.45 ? 0.14 : (fRoll < 0.65 ? 0.55 : 0.96);
    }

    if (tier < 3.5) {
      float block = floor(t * 0.9);
      float bRoll = flickerHash(block + s * 1.7);
      float beat = floor(t * (13.0 + seed * 5.0));
      float r = flickerHash(beat + s * 3.1);
      if (bRoll < 0.22) return r < 0.12 ? 0.45 : 0.05;
      if (bRoll < 0.78) return r < 0.38 ? 0.06 : (r < 0.58 ? 0.42 : 0.98);
      return 0.88 + 0.12 * sin(t * 29.0 + s);
    }

    float slot = floor(t * 0.62);
    float sPhase = fract(t * 0.62);
    float sRoll = flickerHash(slot + s * 2.9);
    if (sRoll < 0.26 && sPhase >= 0.15 && sPhase < 0.48) {
      float strike = floor(t * 16.0);
      float k = flickerHash(strike + s * 4.3);
      return k < 0.45 ? 0.88 : (k < 0.65 ? 0.32 : 0.04);
    }
    return 0.03;
  }
`;
