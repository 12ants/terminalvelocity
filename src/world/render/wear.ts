/**
 * What the years have done to walls and street furniture: soot run down from the eaves, damp
 * and splashes at the foot, plaster gone in patches, paint dulled by dust and spotted with
 * rust. Kept faint on purpose, and uneven: what makes a street look old is that no two
 * things in it are equally dirty, not that everything is.
 *
 * No texture and nothing on the geometry, as with the roofs' coverings (roofPattern.ts). Each
 * pattern fades, before it is finer than a pixel, to the even tone it averages to, which is
 * also all a low automatic quality draws, so a wall does not change its tone as you near it.
 */
import * as THREE from 'three';

import { MATTE_UNIFORMS } from './matteShading';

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

/** How far soot covers a wall where it runs thickest, and at a soaked foot. */
const RUN_STRENGTH = 0.4;
const FOOT_STRENGTH = 0.34;
/** The whole swing in lightness between a wall's pale and dark patches. */
const PATCH_SWING = 0.26;
/** What the runs' noise, cut to its upper part, averages to. */
const RUN_MEAN = 0.25;

/**
 * The walls', for the facades and the skyline alike, which share the pixels of one wall where
 * they meet. Needs WET_SURFACE_GLSL before it, for its noise and its low quality switch.
 */
export const WALL_WEAR_GLSL = `
  /** A wall's colour under its dirt. 'along' and 'height' are metres on it, 'ground' and 'top'
   * the heights of its foot and its eaves, and 'key' the wall's own whole number. */
  vec3 wornWall(vec3 color, float along, float height, float ground, float top, float key) {
    float own = fract(key * 0.6180);
    float amount = mix(0.4, 1.0, own);
    float blot = 0.5;
    float run = ${glsl(RUN_MEAN)};
    float splash = 0.5;
    // Out here: a derivative taken inside a branch is undefined.
    float shown = 1.0 - smoothstep(0.15, 0.5, fwidth(along));
    if (uWetPlain < 0.5) {
      blot = wetNoise(vec2(along * 0.23 + own * 97.0, height * 0.29));
      if (shown > 0.0) {
        splash = mix(0.5, wetNoise(vec2(along * 1.7 + own * 53.0, height * 0.12 + blot)), shown);
        run = mix(run, smoothstep(0.42, 0.88, splash), shown);
      }
    }
    color *= 1.0 + (blot - 0.5) * ${glsl(PATCH_SWING)} * amount;
    float eaves = 0.3 + 0.7 * (1.0 - smoothstep(0.0, 6.0, top - height));
    float foot = 1.0 - smoothstep(0.1, 0.5 + 1.3 * splash, height - ground);
    float soot = max(run * eaves * ${glsl(RUN_STRENGTH)}, foot * ${glsl(FOOT_STRENGTH)});
    return mix(color, ${glslColor(SOOT)}, soot * amount);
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
{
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
{
  float wearPixel = length(fwidth(vWear.xyz));
  float broad = 0.5;
  float fine = 0.5;
  if (uWearPlain < 0.5 && wearPixel < 0.5) {
    // Seen slantwise, so that every side of a box and its top get a pattern, and drawn out
    // downwards, the way dirt runs.
    vec2 at = vec2(vWear.x * 0.8 + vWear.z * 0.6, vWear.y * 0.45 - vWear.x * 0.6 + vWear.z * 0.8);
    broad = mix(broad, wearNoise(at * 3.4 + 31.0), 1.0 - smoothstep(0.15, 0.5, wearPixel));
    fine = mix(fine, wearNoise(at * 17.0 + 7.0), 1.0 - smoothstep(0.02, 0.08, wearPixel));
  }
  float pale = smoothstep(0.06, 0.3, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
  vec3 dirt = mix(${glslColor(DUST)}, ${glslColor(SOOT)}, pale);
  float dust = 0.05 + 0.45 * smoothstep(0.35, 0.8, broad * 0.65 + fine * 0.35);
  dust += 0.3 * (1.0 - smoothstep(0.0, 0.25 + 0.5 * broad, vWear.y - uWearFoot));
  diffuseColor.rgb = mix(diffuseColor.rgb, dirt, min(dust, 0.6) * vWear.w);
  diffuseColor.rgb = mix(diffuseColor.rgb, ${glslColor(RUST)}, smoothstep(0.58, 0.72, broad * 0.5 + fine * 0.5) * uWearRust * vWear.w);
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

/** Wears a prop's material, after whatever it already does before compiling. All worn
 * materials are one program: how they differ is in uniforms. */
export function withWear<T extends THREE.MeshStandardMaterial>(material: T, { foot, rust = 0, fixed = false }: WearOptions = {}): T {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  const uniforms = {
    // By a name of its own: a material with a hook of its own is not given uMatteShading.
    uWearPlain: MATTE_UNIFORMS.uMatteShading,
    uWearFoot: { value: fixed ? NO_FOOT : foot ?? NO_FOOT },
    uWearRust: { value: rust },
    uWearFixed: { value: fixed ? 1 : 0 },
  };
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vWear;\nuniform float uWearFixed;\n${ITEM_NOISE_GLSL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${ITEM_VERTEX}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vWear;\nuniform float uWearPlain;\nuniform float uWearFoot;\nuniform float uWearRust;\n${ITEM_NOISE_GLSL}`)
      // After the vertex and instance colours, which the dirt lies on.
      .replace('#include <color_fragment>', `#include <color_fragment>\n${ITEM_FRAGMENT}`);
  };
  material.customProgramCacheKey = () => `${key()}|wear`;
  return material;
}
