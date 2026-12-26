/**
 * What the frost and the traffic have done to asphalt and paving: cracks, places where the top
 * layer has come off, broken and settled slabs, moss in the joints. Faint, and in stretches:
 * most of a street has none of it.
 *
 * Shared by the roads' shader (roadStyle.ts) and the pavements' (pavements.ts), because one
 * sidewalk can be drawn by either, and laid in the world's metres, so nothing breaks where one
 * hands over to the other. One fetch a pixel of a pattern baked once (wearTextures.ts); past
 * GROUND_WEAR_REACH, or at a low automatic quality, not even that.
 */
import { CRACK_RANGE, GROUND_TEXEL, GROUND_TILE } from './wearTextures';

/** Metres from the eye between which it fades out. */
export const GROUND_WEAR_REACH = [10, 24] as const;

const glsl = (value: number) => value.toFixed(4);

/** Needs `uGroundWear` (groundWearUniform) among the uniforms, and nothing before it. 'pixel' is
 * metres across a pixel, taken outside any branch, and names the mip level inside one. */
export const GROUND_WEAR_GLSL = `
uniform sampler2D uGroundWear;
// No smaller than the third level: averaged further, both sides of a crack come to its middle.
vec4 tearAt(vec2 at, float pixel) {
  return textureLod(uGroundWear, at * ${glsl(1 / GROUND_TILE)}, clamp(log2(pixel * ${glsl(1 / GROUND_TEXEL)}), 0.0, 3.0));
}
/** A slab's own 0..1, by its whole numbers on the grid. */
float tearSlab(vec2 cell) {
  vec2 p = fract((cell + 91.0) * vec2(0.1031, 0.1130));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
/** 1 near by, 0 at the reach and past it. */
float tearNear(float distance) {
  return 1.0 - smoothstep(${glsl(GROUND_WEAR_REACH[0])}, ${glsl(GROUND_WEAR_REACH[1])}, distance);
}
/** How much of a pixel a crack 'width' across covers, its middle 'away' off. */
float tearLine(float away, float width, float pixel) {
  float blur = max(pixel, 0.004);
  return (1.0 - smoothstep(width * 0.5, width * 0.5 + blur, away)) * min(1.0, width / blur);
}
/** Asphalt's colour with its cracks and bare places. 'old' is 0..1, how long since it was laid. */
vec3 tornAsphalt(vec3 color, vec2 at, float old, float pixel, float near) {
  vec4 torn = tearAt(at, pixel);
  // In stretches: followed all the way, some of them close into rings.
  float cracks = tearLine(abs(torn.r - 0.5) * ${glsl(2 * CRACK_RANGE)}, 0.014 * old, pixel) * smoothstep(0.42, 0.62, torn.b);
  float bare = smoothstep(0.72, 0.77, torn.g) * old;
  return color * (1.0 - (0.3 * cracks + 0.08 * bare) * near);
}
/** A sidewalk's: 'slab' is metres across one, laid on the world's own grid, and 'own' the
 * slab's own 0..1. */
vec3 tornSlabs(vec3 color, vec2 at, float slab, float own, float pixel, float near) {
  vec4 torn = tearAt(at, pixel);
  vec2 from = fract(at / slab) - 0.5;
  float shown = near * (1.0 - smoothstep(slab * 0.15, slab * 0.5, pixel));
  float other = fract(own * 97.0);
  float jag = torn.a - 0.5;
  if (own < 0.08) {
    // Sunk and dirty: a slab in twelve is off the others' shade.
    color *= 1.0 - 0.05 * shown;
  } else if (own > 0.965) {
    // Cracked across.
    float turn = other * 6.2832;
    float away = abs(dot(from, vec2(cos(turn), sin(turn))) + (other - 0.5) * 0.3 + jag * 0.13) * slab;
    color *= 1.0 - 0.27 * tearLine(away, 0.012, pixel) * near;
  } else if (own > 0.93) {
    // A corner broken off.
    vec2 corner = from * vec2(other > 0.5 ? 1.0 : -1.0, fract(other * 2.0) > 0.5 ? 1.0 : -1.0);
    color *= 1.0 - 0.16 * smoothstep(0.0, 0.03 + pixel, corner.x + corner.y + jag * 0.12 - 0.74) * shown;
  }
  // Moss and dirt in the joints, in stretches.
  vec2 toJoint = (0.5 - abs(from)) * slab;
  float joint = tearLine(min(toJoint.x, toJoint.y), 0.022, pixel) * smoothstep(0.52, 0.72, torn.b) * near;
  return mix(color, vec3(0.062, 0.07, 0.036), joint * 0.25);
}
`;
