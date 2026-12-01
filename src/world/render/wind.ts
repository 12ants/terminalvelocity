/**
 * The wind: one for the whole world, which the grass bends to (terrain/grassTufts.ts) and
 * whose gusts roll across a meadow's colour (terrain/surfacePattern.ts).
 *
 * A pure function of the animation clock, as everything that animates is
 * (ThreeWorld.setAnimationTime): the direction wanders about the prevailing south-westerly
 * and the strength rises and falls over a minute or two, each a sum of slow sines, so a
 * dropped frame or a rebuild changes nothing about what it shows. The gusts are the surface
 * noise tile carried downwind; how far they have travelled is the integral of their speed,
 * worked out in closed form rather than accumulated.
 */
import * as THREE from 'three';

import type { LocalPoint } from '@/world/types';

/** Where the wind blows toward with no wander, radians off +x: north-east, local z
 * running south (geo.ts), from Stockholm's prevailing south-westerly. */
const PREVAILING_ANGLE = -Math.PI / 4;
/** How far the direction wanders either side of it, radians, and over how long. Two
 * periods no multiple of the other lines up with, so it never settles into a cycle. */
const WANDER = [{ amplitude: 0.32, period: 173, phase: 0.6 }, { amplitude: 0.14, period: 61, phase: 2.3 }] as const;

/** The strength, 0 for still and 1 for a strong breeze: a middle and two swings about it.
 * Calm spells come where both swings are low together, a few times an hour. */
const STRENGTH_MIDDLE = 0.45;
const SWELLS = [{ amplitude: 0.3, period: 97, phase: 0.4 }, { amplitude: 0.17, period: 37, phase: 2.1 }] as const;
const MIN_STRENGTH = 0.06;

/** Metres a second the gusts roll downwind: a still day's and how much faster each unit of
 * strength carries them. */
const GUST_SPEED = 3;
const GUST_SPEED_PER_STRENGTH = 7;
/** Metres across the noise tile the gusts are read from (getSurfaceNoise's broad octaves),
 * so a gust is a patch of a dozen metres with smaller ones in it. The drift is kept to
 * within one tile: the tile repeats, and a drift of kilometres after an hour's play would
 * cost the shader's float the precision it reads the noise with. */
export const GUST_TILE = 60;

/** Radians a second the blades flutter through, about once a second. Passed wrapped to a
 * turn for the same reason as the drift. */
const FLUTTER_RATE = 2 * Math.PI * 0.9;

export interface WindState {
  /** Unit vector the wind blows toward, x and z. */
  direction: LocalPoint;
  /** 0 still .. 1 a strong breeze. */
  strength: number;
  /** Where the gust pattern has drifted to, metres, each axis wrapped to GUST_TILE. */
  drift: LocalPoint;
  /** The flutter's phase, radians, 0 .. 2π. */
  flutter: number;
}

const TAU = Math.PI * 2;
const wrap = (value: number, period: number) => value - Math.floor(value / period) * period;

/** The strength before it is clamped, whose integral the drift is. */
function swell(seconds: number): number {
  let value = STRENGTH_MIDDLE;
  for (const { amplitude, period, phase } of SWELLS) value += amplitude * Math.sin((TAU * seconds) / period + phase);
  return value;
}

/** ∫₀ᵗ swell: how much strength has blown by, in strength-seconds. */
function swellIntegral(seconds: number): number {
  let value = STRENGTH_MIDDLE * seconds;
  for (const { amplitude, period, phase } of SWELLS) {
    const rate = TAU / period;
    value -= (amplitude / rate) * (Math.cos(rate * seconds + phase) - Math.cos(phase));
  }
  return value;
}

/**
 * The wind at `seconds` on the animation clock. The gusts travel along the prevailing
 * direction, not the wandering one: the drift has to be an integral, and a pattern carried
 * along a turning direction swings about the origin the further it has gone. The blades
 * bend along the wandering direction, which is never more than half a radian off it.
 */
export function windAt(seconds: number): WindState {
  const t = Number.isFinite(seconds) ? seconds : 0;
  let angle = PREVAILING_ANGLE;
  for (const { amplitude, period, phase } of WANDER) angle += amplitude * Math.sin((TAU * t) / period + phase);
  const travelled = GUST_SPEED * t + GUST_SPEED_PER_STRENGTH * swellIntegral(t);
  return {
    direction: { x: Math.cos(angle), z: Math.sin(angle) },
    strength: Math.min(1, Math.max(MIN_STRENGTH, swell(t))),
    drift: {
      x: wrap(Math.cos(PREVAILING_ANGLE) * travelled, GUST_TILE),
      z: wrap(Math.sin(PREVAILING_ANGLE) * travelled, GUST_TILE),
    },
    flutter: wrap(FLUTTER_RATE * t, TAU),
  };
}

export interface WindUniforms {
  [name: string]: THREE.IUniform;
  /** (direction x, direction z, strength, flutter phase) */
  uWind: THREE.IUniform<THREE.Vector4>;
  /** The gusts' drift, metres. */
  uWindDrift: THREE.IUniform<THREE.Vector2>;
}

/** One set for every material that moves with the wind, held by reference as the lamp
 * pools' are: one write a frame reaches all of them. */
const WIND_UNIFORMS: WindUniforms = {
  uWind: { value: new THREE.Vector4(1, 0, 0, 0) },
  uWindDrift: { value: new THREE.Vector2() },
};

export function getWindUniforms(): WindUniforms {
  return WIND_UNIFORMS;
}

/** Sets the wind every material shares to the wind at `seconds`. */
export function setWindTime(seconds: number): void {
  const wind = windAt(seconds);
  WIND_UNIFORMS.uWind.value.set(wind.direction.x, wind.direction.z, wind.strength, wind.flutter);
  WIND_UNIFORMS.uWindDrift.value.set(wind.drift.x, wind.drift.z);
}
setWindTime(0);

/**
 * The declarations and `windGust`, for a shader that also has `uSurfaceNoise` (the noise
 * tile, getSurfaceNoise): the gust at a world position, in standard deviations of the
 * noise, positive where it blows harder. `noiseSpread` is SURFACE_NOISE_SPREAD, passed in
 * so this module does not reach into the terrain's.
 */
export function windGlsl(noiseSpread: number): string {
  return /* glsl */ `
uniform vec4 uWind;
uniform vec2 uWindDrift;
float windGust(vec2 at) {
  return (texture2D(uSurfaceNoise, (at - uWindDrift) * ${(1 / GUST_TILE).toFixed(6)} + 0.13).r - 0.5) * ${(1 / noiseSpread).toFixed(4)};
}
`;
}
