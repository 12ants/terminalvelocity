/**
 * The shadows the sky's clouds (clouds.ts) drift over the world with.
 *
 * Read from the dome's own noise where the way to the sun meets the layer, so a street goes
 * dim as the cloud seen overhead crosses the sun. Every surface asks it in the light of the
 * sun alone: one texture fetch, a second where a cloud's edge may run, no pass, no draw call
 * and nothing in the shadow map. With no shadow to throw (night, a closed sky, a low sun) it
 * is one branch.
 *
 * One set of uniforms for the page, as WET_UNIFORMS is: every material holds it by reference.
 */
import * as THREE from 'three';

import {
  CLOUD_HEIGHT, CLOUD_TILE, cloudDrift, cloudEdge, CURVATURE, DETAIL_SCALE, DETAIL_WEIGHT, FAIR_COVER_EDGE, getCloudTexture,
} from './clouds';
import { MATTE_UNIFORMS } from './matteShading';
import type { SceneLighting } from './shaderLighting';
import type { Weather } from './weather';

export const CLOUD_SHADOW_UNIFORMS = {
  uCloudShadowMap: { value: getCloudTexture() },
  /** Where the layer over the sun is read for the world's origin, in tiles (xy), the share of
   * the sun a cloud takes (z), and where the noise becomes cloud (w). */
  uCloudShadow: { value: new THREE.Vector4(0, 0, 0, FAIR_COVER_EDGE) },
  /** How far that moves for a metre up, in tiles: a tower's top is nearer the sun's ray. */
  uCloudShadowLean: { value: new THREE.Vector2() },
  /** The same place for the finer noise that frays the clouds' edges, in its own tiles. */
  uCloudShadowFray: { value: new THREE.Vector2() },
  /** 1 at a low quality: edges are left smooth, for the one fetch. The very uniform that
   * leaves the highlights off there, as uWetPlain is. */
  uCloudShadowPlain: MATTE_UNIFORMS.uPlainShading,
};

/** Share of the sun a cloud takes. Less than a real one does: the sky's own light does not
 * rise with it here, and at more a street under one read as dusk rather than as shade. */
const DEPTH = 0.7;
/** The sun's height (its direction's up) between which the shadows come in. Lower, they are
 * drawn out over kilometres and would run across town as the clock turns. */
const SUN_RISE = [0.12, 0.3] as const;
/** How closed a sky still has gaps for the sun to come through, from all to none of it. */
const CLOSED = [0.62, 0.95] as const;
/** From the edge of a cloud's shadow to its full depth, in the noise. Tighter than the
 * cloud's own fray (COVER_SOFTNESS), or no edge is ever seen to pass. */
const SOFTNESS = 0.06;

/** Share of the sun the clouds' shadows take under this light and weather, 0..DEPTH. */
export function cloudShadowDepth(
  { cover, haze }: Pick<Weather, 'cover' | 'haze'>, { sunDirection, nightFactor }: Pick<SceneLighting, 'sunDirection' | 'nightFactor'>,
): number {
  const { smoothstep } = THREE.MathUtils;
  return DEPTH * smoothstep(sunDirection.y, ...SUN_RISE) * (1 - smoothstep(cover, ...CLOSED))
    // Mist scatters the light round them; the moon's are too faint to pay for.
    * (1 - smoothstep(haze, 0.3, 1)) * (nightFactor > 0 ? 0 : 1);
}

/** Where the way to the sun meets the layer, in tiles from the point under it. */
const toSun = new THREE.Vector2();
const drift = new THREE.Vector4();

/** Whenever the hour or the weather is applied. */
export function applyCloudShadow(weather: Pick<Weather, 'cover' | 'haze'>, lighting: SceneLighting): void {
  const shadow = CLOUD_SHADOW_UNIFORMS.uCloudShadow.value;
  shadow.z = cloudShadowDepth(weather, lighting);
  shadow.w = cloudEdge(weather.cover);
  const { x, y, z } = lighting.sunDirection;
  // The dome's own flattening of the layer, or the shadow and the cloud would part.
  const slope = 1 / (Math.max(y, 0) + CURVATURE) / CLOUD_TILE;
  toSun.set(x, z).multiplyScalar(slope * CLOUD_HEIGHT);
  CLOUD_SHADOW_UNIFORMS.uCloudShadowLean.value.set(x, z).multiplyScalar(slope);
}

/** Once a frame, on the clock the clouds drift by. */
export function setCloudShadowTime(seconds: number): void {
  cloudDrift(seconds, drift);
  const shadow = CLOUD_SHADOW_UNIFORMS.uCloudShadow.value;
  shadow.x = toSun.x - drift.x;
  shadow.y = toSun.y - drift.y;
  CLOUD_SHADOW_UNIFORMS.uCloudShadowFray.value.set(toSun.x * DETAIL_SCALE - drift.z, toSun.y * DETAIL_SCALE - drift.w);
}

const glsl = (value: number) => value.toFixed(7);

/** `cloudSunlight(worldPosition)`: the share of the sun that comes through, 1 in the open. */
export const CLOUD_SHADOW_GLSL = `
  uniform sampler2D uCloudShadowMap;
  uniform vec4 uCloudShadow;
  uniform vec2 uCloudShadowLean;
  uniform vec2 uCloudShadowFray;
  uniform float uCloudShadowPlain;

  float cloudSunlight(vec3 worldPosition) {
    if (uCloudShadow.z <= 0.0) return 1.0;
    vec2 at = worldPosition.xz * ${glsl(1 / CLOUD_TILE)} - uCloudShadowLean * worldPosition.y;
    float cloud = textureLod(uCloudShadowMap, at + uCloudShadow.xy, 0.0).r * ${glsl(1 - DETAIL_WEIGHT)};
    // Open sky, or a cloud's solid middle, whatever the finer noise says: most of the world.
    if (cloud + ${glsl(DETAIL_WEIGHT)} <= uCloudShadow.w) return 1.0;
    if (cloud >= uCloudShadow.w + ${glsl(SOFTNESS)}) return 1.0 - uCloudShadow.z;
    // A mip down: the last of the grain is finer than the sun's own disc draws an edge.
    float fray = uCloudShadowPlain > 0.5 ? 0.5 : textureLod(uCloudShadowMap, at * ${glsl(DETAIL_SCALE)} + uCloudShadowFray, 1.0).r;
    cloud += fray * ${glsl(DETAIL_WEIGHT)};
    return 1.0 - uCloudShadow.z * smoothstep(uCloudShadow.w, uCloudShadow.w + ${glsl(SOFTNESS)}, cloud);
  }
`;

/**
 * For three's own materials: CLOUD_SHADOW_GLSL, and the name the patched chunk looks for,
 * standing for the fragment's world position. A material without it has no such sampler, and
 * is left in the sun: an unset one would sit on the first texture unit, which may hold a
 * shadow map, and a draw with two kinds of sampler on one unit is refused.
 */
export const cloudShadowPars = (worldPosition: string): string =>
  `${CLOUD_SHADOW_GLSL}#define CLOUD_SHADOW_AT ${worldPosition}\n`;

const SUN_SITE = 'getDirectionalLightInfo( directionalLight, directLight );';

/** Three's chunk with the sun dimmed by the clouds, or null where it is not as known. Pure,
 * so an upgrade of three that changes it fails a test. */
export function patchCloudShadow(chunk: string): string | null {
  if (chunk.split(SUN_SITE).length !== 2) return null;
  return chunk.replace(SUN_SITE, `${SUN_SITE}
		#ifdef CLOUD_SHADOW_AT
		directLight.color *= cloudSunlight( CLOUD_SHADOW_AT );
		#endif`);
}

let installed = false;

/** Patches THREE.ShaderChunk in place, once, before the first lit program is compiled. */
export function installCloudShadow(): void {
  if (installed) return;
  installed = true;
  const patched = patchCloudShadow(THREE.ShaderChunk.lights_fragment_begin);
  if (!patched) {
    console.warn('cloudShadow: three\'s light loop is not as known; only the streets and walls take the clouds\' shadows.');
    return;
  }
  THREE.ShaderChunk.lights_fragment_begin = patched;
}
