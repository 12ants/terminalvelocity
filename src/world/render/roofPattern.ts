/**
 * What a roof is covered with, drawn in its shader: courses of pantiles, the standing seams
 * of folded sheet, and the stains of a flat one. Without it a roof is one flat colour, and
 * from any hill or bridge half the city is roofs.
 *
 * One smooth noise to a pixel and no more: it is the dearest thing here, and over the old
 * city half the picture is roofs.
 *
 * No texture and nothing on the geometry: a sloping face says itself which way is down, so
 * the courses run level and the seams run up it whatever way the house is turned. Each
 * pattern fades out before it is finer than a pixel, to the plain colour it averages to,
 * which is also what a low automatic quality draws throughout (matteShading.ts), and what
 * the skyline (buildingSkyline.ts) draws from where the near tier ends.
 */
import * as THREE from 'three';

export type RoofCovering = 'tile' | 'sheet' | 'flat';
const COVERING_CODE: Readonly<Record<RoofCovering, number>> = { tile: 0, sheet: 1, flat: 2 };

/** One course of pantiles up the slope, and one tile along it, metres. */
const TILE_COURSE = 0.36;
const TILE_WIDTH = 0.26;
/** Between two standing seams. */
const SEAM_SPACING = 0.6;

const ROOF_VERTEX = `
vRoofWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vRoofUp = mat3(modelMatrix) * objectNormal;
`;

const ROOF_PARS = `
varying vec3 vRoofWorld;
varying vec3 vRoofUp;
uniform float uRoofCovering;
const vec3 ROOF_MOSS = vec3(0.078, 0.088, 0.045);
float roofHash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1130));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float roofNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 at = fract(p);
  at = at * at * (3.0 - 2.0 * at);
  return mix(
    mix(roofHash(cell), roofHash(cell + vec2(1.0, 0.0)), at.x),
    mix(roofHash(cell + vec2(0.0, 1.0)), roofHash(cell + vec2(1.0, 1.0)), at.x), at.y);
}
`;

const ROOF_FRAGMENT = `
{
  float level = abs(vRoofUp.y);
  float run = length(vRoofUp.xz);
  // The way down the slope; anything will do on a level roof, which has no courses.
  vec2 down = run > 0.05 ? vRoofUp.xz / run : vec2(1.0, 0.0);
  float along = dot(vRoofWorld.xz, vec2(-down.y, down.x));
  float upSlope = run > 0.05 ? vRoofWorld.y / run : dot(vRoofWorld.xz, down);
  float pixelAlong = fwidth(along);
  float pixelUp = fwidth(upSlope);
  // The gables and the boards along the edges stand upright, and are painted.
  if (level > 0.1 && uPlainShading < 0.5) {
    float tint = 1.0;
    // Where the dirt lies: what a roof grows moss in, from the one noise.
    float stain = 0.0;
    if (uRoofCovering > 1.5 || level > 0.995) {
      stain = roofNoise(vRoofWorld.xz * 0.23);
      tint += (stain - 0.5) * 0.22;
    } else if (uRoofCovering > 0.5) {
      float seam = abs(fract(along / ${SEAM_SPACING.toFixed(2)}) - 0.5) * ${SEAM_SPACING.toFixed(2)};
      float shown = 1.0 - smoothstep(0.12, 0.3, pixelAlong);
      // A lit fold with its shade beside it.
      float fold = 1.0 - smoothstep(0.02, 0.03 + pixelAlong, seam);
      tint += shown * fold * 0.3;
      // And some light of its own: a share of black sheet's colour is still black.
      diffuseColor.rgb += shown * fold * 0.035;
      float sheet = floor(along / ${SEAM_SPACING.toFixed(2)} + 0.5);
      tint += shown * (roofHash(vec2(sheet, 7.0)) - 0.5) * 0.1;
      tint += (roofNoise(vec2(along * 0.5, upSlope * 0.18)) - 0.5) * 0.24;
    } else {
      float course = upSlope / ${TILE_COURSE.toFixed(2)};
      float tile = along / ${TILE_WIDTH.toFixed(2)};
      float shownUp = 1.0 - smoothstep(0.12, 0.3, pixelUp);
      float shownAlong = 1.0 - smoothstep(0.06, 0.14, pixelAlong);
      // Dark under each course's lip, and round over each tile. Both average to nothing.
      float lip = 1.0 - smoothstep(0.0, 0.3, fract(course));
      tint += shownUp * (0.15 - lip) * 0.55;
      tint += shownAlong * sin(tile * 6.2832) * 0.13;
      tint += shownAlong * shownUp * (roofHash(vec2(floor(course), floor(tile))) - 0.5) * 0.2;
      stain = roofNoise(vec2(along * 0.3, upSlope * 0.5));
      tint += (stain - 0.5) * 0.3;
    }
    diffuseColor.rgb = mix(diffuseColor.rgb * tint, ROOF_MOSS, 0.12 * smoothstep(0.6, 0.95, 1.0 - stain) * step(0.001, stain));
  }
}
`;

/** Covers a roof's material, after whatever it already does before compiling. Every covering
 * is the one program: which it is is a uniform. */
export function withRoofPattern(material: THREE.MeshStandardMaterial, covering: RoofCovering): THREE.MeshStandardMaterial {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  const code = { value: COVERING_CODE[covering] };
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.uRoofCovering = code;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRoofWorld;\nvarying vec3 vRoofUp;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${ROOF_VERTEX}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${ROOF_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${ROOF_FRAGMENT}`);
  };
  material.customProgramCacheKey = () => `${key()}|roof`;
  return material;
}
