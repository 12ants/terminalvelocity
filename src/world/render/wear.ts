/**
 * What the years have done to walls and street furniture: soot run down from the eaves, damp
 * and splashes at the foot, plaster gone in patches, paint dulled by dust and spotted with
 * rust. Kept faint on purpose, and uneven: what makes a street look old is that no two
 * things in it are equally dirty, not that everything is.
 *
 * One fetch a pixel of a pattern baked once (wearTextures.ts), and nothing on the geometry. Its
 * mip levels bring it to its mean before it is finer than a pixel. A low automatic quality
 * draws none of it: that is where a phone is, and there every fetch counts.
 */
import * as THREE from 'three';

import { MATTE_UNIFORMS } from './matteShading';
import { rainedOn } from './shaderLighting';
import { PLASTER_TEXEL, PLASTER_TILE, PROP_TILE, surfaceWearUniform, WALL_TEXEL, WALL_TILE } from './wearTextures';
import { WET_UNIFORMS } from './wetness';

const glsl = (value: number) => value.toFixed(4);
const glslColor = (hex: string) => {
  const c = new THREE.Color(hex);
  return `vec3(${glsl(c.r)}, ${glsl(c.g)}, ${glsl(c.b)})`;
};

/** Soot and road dirt on a wall. */
const SOOT = '#35302A';
/** What settles on dark paint and iron, which turn grey with it; pale things take the soot. */
const DUST = '#766D60';
const RUST = '#74452B';

/**
 * Whether housefronts show their dirt and get wet in the rain. Off for now, since
 * 2026-12-27: true brings back both, as they were. Known when the shaders are
 * compiled, so off costs a wall nothing. The streets, the roofs and what stands in the street
 * wear and soak as before.
 */
export const WEATHERED_FACADES: boolean = false;

/** How far soot covers a wall where it runs thickest, and at a soaked foot. */
const RUN_STRENGTH = 0.2;
const FOOT_STRENGTH = 0.17;
/** The whole swing in lightness between a wall's pale and dark patches. */
const PATCH_SWING = 0.13;

/**
 * The walls', for the facades and the skyline alike, which share the pixels of one wall where
 * they meet. Needs WET_SURFACE_GLSL before it, for its low quality switch and the rain, and `uSurfaceWear`
 * (surfaceWearUniform) among the uniforms.
 */
export const WALL_WEAR_GLSL = `${WEATHERED_FACADES ? '\n  #define WEATHERED_FACADES' : ''}
  uniform sampler2D uSurfaceWear;

  /** The wall's pattern at a place on it, for its dirt and for the rain (WET_WALL_GLSL). */
  vec4 wallWear(float along, float height, float key, float pixel) {
    float own = fract(key * 0.6180);
    return textureLod(uSurfaceWear, vec2(along, height) * ${glsl(1 / WALL_TILE)} + vec2(own * 7.0, own * 3.0), max(0.0, log2(pixel * ${glsl(1 / WALL_TEXEL)})));
  }

  /** A wall's colour under its dirt. 'along' and 'height' are metres on it, 'ground' and 'top'
   * the heights of its foot and its eaves, and 'key' the wall's own whole number. 'near' is 1
   * up close and 0 where the streaks and patches are left out: past that only the foot and the
   * eaves are darker, which takes no fetch, over all the far walls of a city. */
  vec3 wornWall(vec3 color, float along, float height, float ground, float top, float key, float near, float pixel) {
    if (uWetPlain > 0.5) return color;
    float own = fract(key * 0.6180);
    float amount = mix(0.4, 1.0, own);
    vec2 worn = vec2(0.5);
    if (near > 0.0) {
      worn = mix(worn, wallWear(along, height, key, pixel).rg, near);
    }
    float eaves = 1.0 - 0.7 * clamp((top - height) / 6.0, 0.0, 1.0);
    float foot = 1.0 - clamp((height - ground) / (0.5 + 1.3 * worn.g), 0.0, 1.0);
    // Under running water the dirt of the runs does not show: the wet is what is dark there.
    float soot = max(clamp((worn.g - 0.42) * 2.2, 0.0, 1.0) * (1.0 - uWetness) * eaves * ${glsl(RUN_STRENGTH)}, foot * ${glsl(FOOT_STRENGTH)});
    return mix(color * (1.0 + (worn.r - 0.5) * ${glsl(PATCH_SWING)} * amount), ${glslColor(SOOT)}, soot * amount);
  }
  /** Over 0 where a wall's plaster has gone. In a branch, so 'pixel' names the mip level. */
  float plasterGone(vec2 at, float pixel) {
    return textureLod(uSurfaceWear, at * ${glsl(1 / PLASTER_TILE)}, max(0.0, log2(pixel * ${glsl(1 / PLASTER_TEXEL)}))).b - 0.77;
  }
`;

const ITEM_NOISE_GLSL = `
float wearHash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1130));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float wearNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 at = fract(p);
  at = at * at * (3.0 - 2.0 * at);
  return mix(
    mix(wearHash(cell), wearHash(cell + vec2(1.0, 0.0)), at.x),
    mix(wearHash(cell + vec2(0.0, 1.0)), wearHash(cell + vec2(1.0, 1.0)), at.x), at.y);
}
`;

const ITEM_VERTEX = `
vWear = vec4(0.0);
if (uWearPlain < 0.5) {
  vec3 wearOrigin = vec3(0.0);
  vec3 wearLocal = transformed;
  vec4 wearWorld = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    // Unit boxes and posts are stretched by their instance: metres, not shares of a box.
    wearLocal *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
    wearWorld = instanceMatrix * wearWorld;
    wearOrigin = instanceMatrix[3].xyz;
  #endif
  vWear.xyz = uWearFixed > 0.5 ? (modelMatrix * wearWorld).xyz : wearLocal;
  // Smooth over the map, so the wear of a post that is knocked over drifts as it slides
  // rather than flickering.
  vWear.w = 0.5 + 0.5 * wearNoise((modelMatrix * vec4(wearOrigin, 1.0)).xz * 0.17);
}
`;

const ITEM_FRAGMENT = `
if (uWearPlain < 0.5) {
  // Seen slantwise, so that every side of a box and its top get a pattern, and drawn out
  // downwards, the way dirt runs.
  float dirty = texture2D(uSurfaceWear, vec2(vWear.x * 0.8 + vWear.z * 0.6, vWear.y * 0.45 - vWear.x * 0.6 + vWear.z * 0.8) * ${glsl(1 / PROP_TILE)}).a;
  float pale = smoothstep(0.06, 0.3, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
  float dust = 0.02 + 0.22 * smoothstep(0.35, 0.8, dirty) + 0.14 * (1.0 - smoothstep(0.0, 0.5, vWear.y - uWearFoot));
  // Rain washes the dust off: a dusty bin in a soaked street looked to stand indoors.
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(${glslColor(DUST)}, ${glslColor(SOOT)}, pale), dust * vWear.w * (1.0 - 0.7 * uWearWet));
  diffuseColor.rgb = mix(diffuseColor.rgb, ${glslColor(RUST)}, smoothstep(0.62, 0.78, dirty) * uWearRust * 0.6 * vWear.w);
}
`;

/** No foot: a thing that hangs, or whose lower edge its geometry does not tell. */
const NO_FOOT = -1e6;

export interface WearOptions {
  /** Height of the foot in the instance's own metres, where road dirt gathers. */
  foot?: number;
  /** 0 none .. 1: how much of it rusts through. For painted steel. */
  rust?: number;
  /** Stays where it is built, so the pattern can be the world's and run on from one length of
   * a railing to the next, where one of its own would show the same stain on each. On a length
   * knocked loose it slides, too faint to see on a thing in flight. A post, which can lie in
   * the street and be pushed along, carries its own instead. */
  fixed?: boolean;
}

/** `withWear` for what is part of a housefront, a doorstep or a balcony: dirt and rain on it
 * go with the wall's. */
export const withFacadeWear: typeof withWear = (material, options) => (WEATHERED_FACADES ? withWear(material, options) : material);

/** Wears a prop's material, after whatever it already does before compiling, and has it get wet:
 * what stands out in the dirt stands out in the rain. All worn materials are one program: how
 * they differ is in uniforms. */
export function withWear<T extends THREE.MeshStandardMaterial>(material: T, { foot, rust = 0, fixed = false }: WearOptions = {}): T {
  rainedOn(material);
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  const uniforms = {
    // By a name of its own: a material with a hook of its own is not given uPlainShading.
    uWearPlain: MATTE_UNIFORMS.uPlainShading,
    uWearWet: WET_UNIFORMS.uWetness,
    uSurfaceWear: surfaceWearUniform(),
    uWearFoot: { value: fixed ? NO_FOOT : foot ?? NO_FOOT },
    uWearRust: { value: rust },
    uWearFixed: { value: fixed ? 1 : 0 },
  };
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vWear;\nuniform float uWearPlain;\nuniform float uWearFixed;\n${ITEM_NOISE_GLSL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${ITEM_VERTEX}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vWear;\nuniform float uWearPlain;\nuniform float uWearFoot;\nuniform float uWearRust;\nuniform float uWearWet;\nuniform sampler2D uSurfaceWear;`)
      // After the vertex and instance colours, which the dirt lies on.
      .replace('#include <color_fragment>', `#include <color_fragment>\n${ITEM_FRAGMENT}`);
  };
  material.customProgramCacheKey = () => `${key()}|wear`;
  return material;
}
