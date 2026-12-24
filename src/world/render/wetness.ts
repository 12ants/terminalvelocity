/**
 * What rain leaves on the ground: a darker surface, a shine over it, and puddles.
 *
 * The ground under a sky is wet all over or dry all over, so one shared set of uniforms does
 * for every road, pavement and field (as MATTE_UNIFORMS does), written once whenever the
 * weather is (applyWetness). Nothing is drawn twice for it: a mirror image of the street
 * would be a second drawing of the street. What a wet street really shows is long smears of
 * light, and those can be read from what the shaders already have, the sky's two colours,
 * the sun, and the baked map of the lamps.
 *
 * Dry, a surface takes one branch and none of this.
 */
import * as THREE from 'three';

import { LAMP_MAP_HEIGHT_RANGE, LAMP_MAP_RANGE } from '@/world/props/lampLightMap';
import { MATTE_UNIFORMS } from './matteShading';
import type { SceneLighting } from './shaderLighting';

export const WET_UNIFORMS = {
  /** 0 dry .. 1 soaked (Weather.wet). */
  uWetness: { value: 0 },
  /** What the shine mirrors: the sky at eye level, the sky overhead, and the key light. */
  uWetHorizon: { value: new THREE.Color(0, 0, 0) },
  uWetZenith: { value: new THREE.Color(0, 0, 0) },
  uWetSun: { value: new THREE.Color(0, 0, 0) },
  uWetSunDirection: { value: new THREE.Vector3(0, 1, 0) },
  /** 1 at a low quality: no puddles, and the lamps looked up once. The very uniform that
   * leaves the highlights off there, so the two always go together. */
  uWetPlain: MATTE_UNIFORMS.uMatteShading,
};

export function applyWetness(wet: number, lighting: SceneLighting): void {
  WET_UNIFORMS.uWetness.value = wet;
  WET_UNIFORMS.uWetHorizon.value.copy(lighting.horizonColor);
  WET_UNIFORMS.uWetZenith.value.copy(lighting.zenithColor);
  WET_UNIFORMS.uWetSun.value.copy(lighting.sunColor).multiplyScalar(lighting.sunIntensity);
  WET_UNIFORMS.uWetSunDirection.value.copy(lighting.sunDirection);
}

/** How much a surface shines when it is soaked: a paved one lets the water lie, and grass
 * and soil drink it, and only darken. */
export const WET_GLOSS = { paved: 0.8, soil: 0.1 } as const;

const glslFloat = (value: number) => value.toFixed(4);

/** How much of its colour a soaked surface loses, and one under a puddle. */
const WET_DARKENING = 0.38;
const PUDDLE_DARKENING = 0.55;
/** Share of the bare sky a street shows: the rest of what it would mirror is housefronts. */
const SKY_SEEN = 0.75;
/** Heights over the ground at which the way of a mirrored ray is looked up in the lamps' map,
 * metres. A lamp hangs between them; two, since a rough wet surface draws a light out long. */
const LAMP_HEIGHTS = [3.5, 8] as const;
/** Metres past which a mirrored ray meets no lamp: near the horizon it would sweep the town. */
const LAMP_REACH = 55;
/** How bright a lamp's mirror image is, against the pool it throws. */
const LAMP_SHINE = 0.45;

/** Needs LAMP_LIGHT_PARS_GLSL before it, for the lamps' map. */
export const WET_PARS_GLSL = `
  uniform float uWetness;
  uniform vec3 uWetHorizon;
  uniform vec3 uWetZenith;
  uniform vec3 uWetSun;
  uniform vec3 uWetSunDirection;
  uniform float uWetPlain;

  float wetHash(vec2 p) {
    vec2 wrapped = fract(p * vec2(127.31, 311.7));
    wrapped += dot(wrapped, wrapped + 41.17);
    return fract(wrapped.x * wrapped.y);
  }
  float wetNoise(vec2 p) {
    vec2 cell = floor(p);
    vec2 offset = fract(p);
    vec2 blend = offset * offset * (3.0 - 2.0 * offset);
    return mix(
      mix(wetHash(cell), wetHash(cell + vec2(1.0, 0.0)), blend.x),
      mix(wetHash(cell + vec2(0.0, 1.0)), wetHash(cell + vec2(1.0, 1.0)), blend.x),
      blend.y
    );
  }

  /** 1 where water stands, 0 where it has run off. They shrink from their edges in as it dries. */
  float wetPuddle(vec2 worldXZ) {
    if (uWetPlain > 0.5) return 0.0;
    float hollow = wetNoise(worldXZ * 0.19) * 0.62 + wetNoise(worldXZ * 0.71 + 9.0) * 0.38;
    float edge = mix(0.95, 0.63, uWetness);
    return smoothstep(edge, edge + 0.1, hollow);
  }

  /** What is left of a surface's own colour. */
  float wetTint(float puddle) {
    return 1.0 - uWetness * mix(${glslFloat(WET_DARKENING)}, ${glslFloat(PUDDLE_DARKENING)}, puddle);
  }

  /** The lamps in a mirrored ray, as their pools seen from 'height' over the ground. */
  vec3 wetLamp(vec3 worldPosition, vec3 bounced, float height) {
    vec2 at = worldPosition.xz + bounced.xz * min(height / bounced.y, ${glslFloat(LAMP_REACH)});
    vec4 texel = texture2D(uLampMap, (at - uLampMapRect.xy) * uLampMapRect.z + 0.5);
    float level = 1.0 - smoothstep(4.0, 8.0, abs(texel.a * ${glslFloat(LAMP_MAP_HEIGHT_RANGE)} - worldPosition.y));
    vec3 pool = texel.rgb * ${glslFloat(LAMP_MAP_RANGE)};
    // Sharpened: the pool is as wide as the street, and the lamp over it is a point.
    float bright = max(pool.r, max(pool.g, pool.b));
    return pool * bright * bright * level;
  }

  /** Light a wet surface mirrors to the eye, on top of what it scatters. 'toEye' is of unit
   * length, and 'sunMask' 1 out of the shade. */
  vec3 wetShine(vec3 worldPosition, vec3 worldNormal, vec3 toEye, float gloss, float puddle, float sunMask) {
    vec3 normal = normalize(mix(worldNormal, vec3(0.0, 1.0, 0.0), puddle));
    vec3 bounced = reflect(-toEye, normal);
    bounced.y = max(bounced.y, 0.015);
    float fresnel = 0.03 + 0.97 * pow(1.0 - clamp(dot(toEye, normal), 0.0, 1.0), 5.0);
    float film = uWetness * gloss * mix(0.45, 1.0, puddle);
    vec3 shine = mix(uWetHorizon, uWetZenith, pow(min(bounced.y, 1.0), 0.55)) * fresnel * ${glslFloat(SKY_SEEN)};
    // The low sun laid along the street: a broad smear on the film, a hard glint in a puddle.
    float toSun = max(dot(normalize(bounced), uWetSunDirection), 0.0);
    shine += uWetSun * sunMask * fresnel * mix(pow(toSun, 24.0) * 0.5, pow(toSun, 220.0) * 4.0, puddle);
    if (uLampPoolIntensity > 0.0 && uLampMapRect.z > 0.0) {
      vec3 lamps = uWetPlain > 0.5
        ? wetLamp(worldPosition, bounced, ${glslFloat((LAMP_HEIGHTS[0] + LAMP_HEIGHTS[1]) / 2)})
        : 0.5 * (wetLamp(worldPosition, bounced, ${glslFloat(LAMP_HEIGHTS[0])}) + wetLamp(worldPosition, bounced, ${glslFloat(LAMP_HEIGHTS[1])}));
      shine += lamps * uLampPoolIntensity * ${glslFloat(LAMP_SHINE)} * (0.05 + fresnel);
    }
    return shine * film;
  }
`;
