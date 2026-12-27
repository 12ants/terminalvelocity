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
 * formula so a lamp's lens, its halo, its pool and its real shadow-casting SpotLight stay in
 * lockstep. What they roll is a hash of whole numbers, which comes out the same to the last bit
 * on both sides: one of a sine did not (its argument runs to half a million, where a GPU's 32
 * bits are 0.03 apart), and a lens and its own light flickered each to a rhythm of its own.
 *
 * The flicker is a gentle one: a failing lamp sinks to a half and never blinks out.
 */

/**
 * 0 = steady
 * 1 = aging (steady, with an occasional brief shallow dip)
 * 2 = intermittent (mostly lit, with a loose wire's sputters now and then)
 * 3 = failing ballast (uneven, stuttering and sinking low by turns)
 * 4 = nearly dead (a dull glow, with an occasional weak attempt to light)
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

/** Seeds are told apart to this fine a step, which 32 bits hold exactly. */
const SEED_STEPS = 65536;
/** A seed as the whole number the rolls are made of. */
const seedKey = (seed: number) => Math.floor(seed * SEED_STEPS);

/** `[0, 1)` for the whole numbers `n` and `key`, bit for bit what GLSL's `flickerHash` gives. */
function flickerHash(n: number, key: number): number {
  let h = Math.imul(n, 0x9e3779b1) ^ Math.imul(key, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 8) / 16777216;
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
  return ((h ^ (h >>> 16)) >>> 16) / SEED_STEPS;
}

/** Before any beat of the clock, so that the tier has nothing to do with the rhythm. */
const TIER_ROLL = -1;

/**
 * Maps a fixture's `[0, 1)` seed to a brokenness tier. Hashes the seed first so the tier
 * selection is uncorrelated with the phase offset driven by the same seed.
 */
export function flickerTierFor(seed: number, kind: FlickerKind): FlickerTier {
  const roll = flickerHash(TIER_ROLL, seedKey(seed));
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
      data[offset] = seedKey(seed) / SEED_STEPS;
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

  const key = seedKey(seed);
  const t = Math.max(0, timeSeconds) + (key / SEED_STEPS) * 97;

  if (tier < 1.5) {
    // Tier 1: aging ballast — steady, with an occasional brief shallow dip.
    const at = t * 0.55;
    if (flickerHash(Math.floor(at), key) < 0.78) return 1;
    const phase = fract(at);
    return 1 - 0.2 * smoothstep(0.30, 0.36, phase) * (1 - smoothstep(0.46, 0.56, phase));
  }

  if (tier < 2.5) {
    // Tier 2: intermittent / loose wire — mostly steady, with sputters now and then.
    if (flickerHash(Math.floor(t * 0.85), key) >= 0.28) return 0.95;
    const roll = flickerHash(Math.floor(t * 8), key + SEED_STEPS);
    return roll < 0.4 ? 0.6 : roll < 0.65 ? 0.78 : 0.95;
  }

  if (tier < 3.5) {
    // Tier 3: failing ballast — a stutter, a low lull or a steady while, by turns.
    const block = flickerHash(Math.floor(t * 0.9), key);
    if (block < 0.22) return 0.5;
    if (block >= 0.78) return 0.85;
    const roll = flickerHash(Math.floor(t * 9), key + SEED_STEPS);
    return roll < 0.35 ? 0.5 : roll < 0.6 ? 0.68 : 0.85;
  }

  // Tier 4: nearly dead — a dull glow, with an occasional weak attempt to light.
  const at = t * 0.62;
  const phase = fract(at);
  if (flickerHash(Math.floor(at), key) >= 0.26 || phase < 0.15 || phase >= 0.48) return 0.16;
  const strike = flickerHash(Math.floor(t * 10), key + SEED_STEPS);
  return strike < 0.45 ? 0.42 : strike < 0.7 ? 0.28 : 0.16;
}

/** How long a light goes on stuttering once it is broken, seconds. */
export const BREAKING_SECONDS = 1.4;
/** How often a breaking light may change, times a second: far quicker than any that is only
 * failing, so that it does not pass for one of those. */
const BREAKING_BEATS = 24;

/**
 * A light `elapsed` seconds after it was broken, in `[0, 1]`: a rapid stutter whose flashes
 * come further apart and weaker, then nothing. Even the first is under what the light gave
 * whole, which at this pace was a strobe. A pure function of the clock, like the rest.
 */
export function breakingLight(elapsed: number, seed: number): number {
  if (elapsed >= BREAKING_SECONDS) return 0;
  const gone = clamp01(elapsed / BREAKING_SECONDS);
  const beat = Math.floor(Math.max(0, elapsed) * BREAKING_BEATS);
  const roll = flickerHash(beat, seedKey(seed));
  return roll < 0.7 - 0.45 * gone ? 0.7 - 0.4 * gone : 0.08;
}

/** What a fixture gives of its light at `timeSeconds`, broken or only failing. */
export function lightLevel({ seed, tier, brokenAt }: FlickerSpec, timeSeconds: number): number {
  return brokenAt === undefined ? evaluateLightFlicker(timeSeconds, seed, tier) : breakingLight(timeSeconds - brokenAt, seed);
}

/** What a light of each tier gives on average: what one too far off to be watched is given. */
export const MEAN_LIGHT: Readonly<Record<FlickerTier, number>> = { 0: 1, 1: 0.99, 2: 0.9, 3: 0.68, 4: 0.17 };

/**
 * GLSL implementation matching `evaluateLightFlicker`, for the vertex shaders of the street
 * lamps' lenses and halos, the ad boards, the bus shelters' tubes and the neon signs. There, not
 * per fragment: a light has one level, and a seed that has been interpolated is not quite the seed.
 */
export const GLSL_LIGHT_FLICKER = `
  float flickerHash(float n, highp int key) {
    highp uint h = (uint(int(n)) * 0x9e3779b1u) ^ (uint(key) * 0x85ebca77u);
    h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
    h = (h ^ (h >> 12u)) * 0x297a2d39u;
    h ^= h >> 15u;
    return float(h >> 8u) / 16777216.0;
  }

  float lightFlicker(highp float timeSeconds, highp float seed, float tier) {
    if (tier < 0.5) return 1.0;

    highp int key = int(floor(seed * 65536.0));
    highp float t = max(0.0, timeSeconds) + (float(key) / 65536.0) * 97.0;

    if (tier < 1.5) {
      highp float at = t * 0.55;
      if (flickerHash(floor(at), key) < 0.78) return 1.0;
      float phase = fract(at);
      return 1.0 - 0.2 * smoothstep(0.30, 0.36, phase) * (1.0 - smoothstep(0.46, 0.56, phase));
    }

    if (tier < 2.5) {
      if (flickerHash(floor(t * 0.85), key) >= 0.28) return 0.95;
      float roll = flickerHash(floor(t * 8.0), key + 65536);
      return roll < 0.4 ? 0.6 : (roll < 0.65 ? 0.78 : 0.95);
    }

    if (tier < 3.5) {
      float block = flickerHash(floor(t * 0.9), key);
      if (block < 0.22) return 0.5;
      if (block >= 0.78) return 0.85;
      float roll = flickerHash(floor(t * 9.0), key + 65536);
      return roll < 0.35 ? 0.5 : (roll < 0.6 ? 0.68 : 0.85);
    }

    highp float at = t * 0.62;
    float phase = fract(at);
    if (flickerHash(floor(at), key) >= 0.26 || phase < 0.15 || phase >= 0.48) return 0.16;
    float strike = flickerHash(floor(t * 10.0), key + 65536);
    return strike < 0.45 ? 0.42 : (strike < 0.7 ? 0.28 : 0.16);
  }
`;
