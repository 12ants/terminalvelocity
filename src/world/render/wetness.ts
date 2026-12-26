/**
 * What rain does to what it falls on: a darker surface, a shine over it, puddles and the
 * rings drops make in them, and walls that soak on the side the wind drives it at.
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
import { RAIN_SLANT } from './rain';
import type { SceneLighting } from './shaderLighting';
import type { Weather } from './weather';

export const WET_UNIFORMS = {
  /** 0 dry .. 1 soaked (Weather.wet). */
  uWetness: { value: 0 },
  /** What the shine mirrors: the sky at eye level, the sky overhead, and the key light. */
  uWetHorizon: { value: new THREE.Color(0, 0, 0) },
  uWetZenith: { value: new THREE.Color(0, 0, 0) },
  uWetSun: { value: new THREE.Color(0, 0, 0) },
  uWetSunDirection: { value: new THREE.Vector3(0, 1, 0) },
  /** 1 at a low quality: no rings in the puddles, and the lamps looked up once. The very uniform that
   * leaves the highlights off there, so the two always go together. */
  uWetPlain: MATTE_UNIFORMS.uPlainShading,
  /** 0 none falling .. 1 pouring (Weather.rain): what makes the rings. */
  uRainfall: { value: 0 },
  /** The animation clock, wrapped to RAIN_CLOCK_WRAP. */
  uRainClock: { value: 0 },
};

/** Seconds the drops' pattern repeats over: short enough for a phone's precision. Every rate
 * in rainRings is a whole number of drops over it, so nothing jumps where it wraps. */
export const RAIN_CLOCK_WRAP = 60;

/** Once a frame, on the clock the falling streaks go by (rain.ts). */
export function setRainClock(seconds: number): void {
  WET_UNIFORMS.uRainClock.value = seconds - Math.floor(seconds / RAIN_CLOCK_WRAP) * RAIN_CLOCK_WRAP;
}

export function applyWetness({ wet, rain }: Pick<Weather, 'wet' | 'rain'>, lighting: SceneLighting): void {
  WET_UNIFORMS.uWetness.value = wet;
  WET_UNIFORMS.uRainfall.value = rain;
  WET_UNIFORMS.uWetHorizon.value.copy(lighting.horizonColor);
  WET_UNIFORMS.uWetZenith.value.copy(lighting.zenithColor);
  WET_UNIFORMS.uWetSun.value.copy(lighting.sunColor).multiplyScalar(lighting.sunIntensity);
  WET_UNIFORMS.uWetSunDirection.value.copy(lighting.sunDirection);
}

/** How much a surface shines when it is soaked: a paved one lets the water lie, and grass
 * and soil drink it, and only darken. Over 1, as a road worn smooth, it also shines nearer the
 * eye: by a mirror's own falloff only the far end of a street did. */
export const WET_GLOSS = { road: 1.7, paved: 0.8, soil: 0.1 } as const;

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
const LAMP_SHINE = 0.3;

/** How much of its colour a soaked wall loses, where the rain drives at it and runs down. */
const WALL_DARKENING = 0.42;
/** What a wall in the lee takes of that. */
const LEE_SHARE = 0.3;
/** How much of its colour a roof, a tree or a car loses on its upper side. */
const BODY_DARKENING = 0.26;
/** Metres from the eye between which the drops' rings fade out: past it one is under a pixel. */
const RINGS_FADE = [7, 22] as const;

const windward = new THREE.Vector2(-RAIN_SLANT.x, -RAIN_SLANT.z).normalize();

/** The rings drops make where they land, for the ground (WET_PARS_GLSL) and the water
 * (worldMaterials.ts). */
export const RAIN_RINGS_GLSL = `
  uniform float uRainfall;
  uniform float uRainClock;

  vec3 ringHash(vec2 p) {
    vec3 q = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yxz + 33.33);
    return fract((q.xxy + q.yzz) * q.zyx);
  }
  /** One drop a cell at a time, each in its own place: the slope of its ring in xy, and in z
   * the splash as it lands. 'rate' is drops a second. */
  vec3 ringLayer(vec2 at, float rate, float layer) {
    // Wrapped, or the hash of a cell kilometres out runs out of digits.
    vec2 cell = mod(floor(at), 251.0);
    vec3 own = ringHash(cell + layer * 37.0);
    float turn = uRainClock * rate + own.x * 60.0;
    float age = fract(turn);
    vec3 drop = ringHash(cell + vec2(mod(floor(turn), 60.0 * rate) * 1.7, layer * 19.0));
    if (drop.z > uRainfall) return vec3(0.0);
    vec2 away = fract(at) - (0.3 + 0.4 * drop.xy);
    float far = length(away);
    float ripple = far - age * 0.3;
    float ring = sin(ripple * 55.0) * (1.0 - smoothstep(0.03, 0.09, abs(ripple))) * (1.0 - age) * (1.0 - age);
    float splash = (1.0 - smoothstep(0.01, 0.045, far)) * (1.0 - smoothstep(0.0, 0.18, age)) * 0.7;
    return vec3(away / max(far, 1e-3) * ring, splash);
  }
  /** 'size' is metres across a cell. */
  vec3 rainRings(vec2 worldXZ, float size) {
    return ringLayer(worldXZ / size, 2.0, 0.0) + ringLayer(worldXZ / (size * 0.73) + 0.37, 3.0, 1.0);
  }
`;

/** What every wet thing shares. Needs nothing before it. */
export const WET_SURFACE_GLSL = `
  uniform float uWetness;
  uniform vec3 uWetHorizon;
  uniform vec3 uWetZenith;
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

  /** What is left of a roof's, a tree's or a car's colour. */
  float wetBodyTint(vec3 worldNormal) {
    return 1.0 - uWetness * ${glslFloat(BODY_DARKENING)} * (0.35 + 0.65 * smoothstep(-0.2, 0.7, worldNormal.y));
  }

  /** The sky in the film on one. */
  vec3 wetBodyShine(vec3 worldNormal, vec3 toEye) {
    float up = smoothstep(0.0, 0.6, worldNormal.y);
    float grazing = 1.0 - clamp(dot(toEye, worldNormal), 0.0, 1.0);
    float squared = grazing * grazing;
    return mix(uWetHorizon, uWetZenith, clamp(reflect(-toEye, worldNormal).y, 0.0, 1.0)) * (0.03 + 0.5 * squared * squared) * up * uWetness;
  }
`;

/** The walls'. Needs WALL_WEAR_GLSL (wear.ts) before it, for the way down a wall: water runs
 * where the dirt has run. In a pattern of its own it laid a second set of stripes over the
 * first, and a wall in the rain was barred with both. */
export const WET_WALL_GLSL = `
  /** What is left of a wall's own colour, with 'along', 'height', 'key' and 'pixel' as
   * wornWall has them. The side the rain drives at soaks, in runs down from the top, and
   * every foot is splashed. */
  float wetWall(vec3 worldNormal, float along, float height, float key, float pixel) {
    float facing = smoothstep(-0.35, 0.75, dot(worldNormal.xz, vec2(${glslFloat(windward.x)}, ${glslFloat(windward.y)})));
    float runs = uWetPlain > 0.5 ? 0.5 : wallWear(along, height, key, pixel).g;
    float soaked = mix(${glslFloat(LEE_SHARE)}, 1.0, facing) * mix(0.6, 1.0, smoothstep(0.25, 0.75, runs));
    float splashed = 0.5 + 0.8 * runs;
    float foot = (1.0 - smoothstep(splashed * 0.4, splashed, height)) * 0.6;
    return 1.0 - uWetness * ${glslFloat(WALL_DARKENING)} * max(soaked, foot);
  }
`;

/** The ground's. Needs LAMP_LIGHT_PARS_GLSL before it, for the lamps' map. */
export const WET_PARS_GLSL = `${WET_SURFACE_GLSL}${RAIN_RINGS_GLSL}
  uniform vec3 uWetSun;
  uniform vec3 uWetSunDirection;

  /** 1 where water stands, 0 where it has run off. At a low quality too: a wet street mirrors
   * nothing but these. They shrink from their edges in as it dries. */
  float wetPuddle(vec2 worldXZ) {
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

  /** Light standing water mirrors to the eye, on top of what the surface scatters, and drops
   * landing on any of it. What is wet between the puddles is dark and mirrors nothing. 'toEye' is of unit
   * length, and 'sunMask' 1 out of the shade. */
  vec3 wetShine(vec3 worldPosition, vec3 worldNormal, vec3 toEye, float gloss, float puddle, float sunMask) {
    vec3 normal = normalize(mix(worldNormal, vec3(0.0, 1.0, 0.0), puddle));
    vec3 rings = vec3(0.0);
    if (uRainfall > 0.0 && uWetPlain < 0.5) {
      float near = 1.0 - smoothstep(${glslFloat(RINGS_FADE[0])}, ${glslFloat(RINGS_FADE[1])}, distance(cameraPosition, worldPosition));
      if (near > 0.0) {
        rings = rainRings(worldPosition.xz, 0.5) * near;
        // Rings only where water stands; the splash shows on any of it.
        rings.xy *= puddle;
        normal = normalize(normal + vec3(rings.x, 0.0, rings.y) * 0.22);
      }
    }
    // White water, not a reflection, so it is seen between the puddles as well.
    vec3 splash = (uWetHorizon * 0.4 + uWetZenith * 0.2) * rings.z * uWetness * min(gloss, 1.0);
    if (puddle <= 0.0) return splash;
    vec3 bounced = reflect(-toEye, normal);
    bounced.y = max(bounced.y, 0.015);
    float grazing = 1.0 - clamp(dot(toEye, normal), 0.0, 1.0);
    float mirror = 0.03 + 0.97 * pow(grazing, 5.0);
    float fresnel = 0.03 + 0.97 * pow(grazing, 5.0 - 2.0 * max(gloss - 1.0, 0.0));
    vec3 shine = mix(uWetHorizon, uWetZenith, pow(min(bounced.y, 1.0), 0.55)) * fresnel * ${glslFloat(SKY_SEEN)};
    float toSun = max(dot(normalize(bounced), uWetSunDirection), 0.0);
    shine += uWetSun * sunMask * fresnel * pow(toSun, 220.0) * 4.0;
    if (uLampPoolIntensity > 0.0 && uLampMapRect.z > 0.0) {
      // By the plain falloff: with a road's, a street under its lamps was one milky sheet.
      vec3 lamps = uWetPlain > 0.5
        ? wetLamp(worldPosition, bounced, ${glslFloat((LAMP_HEIGHTS[0] + LAMP_HEIGHTS[1]) / 2)})
        : 0.5 * (wetLamp(worldPosition, bounced, ${glslFloat(LAMP_HEIGHTS[0])}) + wetLamp(worldPosition, bounced, ${glslFloat(LAMP_HEIGHTS[1])}));
      shine += lamps * uLampPoolIntensity * ${glslFloat(LAMP_SHINE)} * (0.05 + mirror);
    }
    // The slope alone hardly shows under a closed sky, the same all over: lit on one side.
    // Held in, or a lamp's bright reflection is peppered black with them.
    shine *= clamp(1.0 + rings.x + rings.y, 0.6, 1.8);
    return shine * uWetness * min(gloss, 1.0) * puddle + splash;
  }
`;
