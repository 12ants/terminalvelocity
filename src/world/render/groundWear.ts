/**
 * What the frost and the traffic have done to asphalt and paving: cracks, places where the top
 * layer has come off, broken and settled slabs, moss in the joints. Faint, and in stretches:
 * most of a street has none of it.
 *
 * Shared by the roads' shader (roadStyle.ts) and the pavements' (pavements.ts), because one
 * sidewalk can be drawn by either, and laid in the world's metres, so nothing breaks where one
 * hands over to the other. It is all centimetres wide: what a pixel is too wide to show fades,
 * and past GROUND_WEAR_REACH, or at a low automatic quality, none of it is worked out.
 */

/** Metres from the eye between which it fades out. */
export const GROUND_WEAR_REACH = [22, 48] as const;

const glsl = (value: number) => value.toFixed(3);

/** Needs nothing before it. 'pixel' is metres across a pixel, taken outside any branch. */
export const GROUND_WEAR_GLSL = `
float tearHash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1130));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float tearNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 at = fract(p);
  at = at * at * (3.0 - 2.0 * at);
  return mix(
    mix(tearHash(cell), tearHash(cell + vec2(1.0, 0.0)), at.x),
    mix(tearHash(cell + vec2(0.0, 1.0)), tearHash(cell + vec2(1.0, 1.0)), at.x), at.y);
}
/** Metres from the line where the same noise, 'scale' cells to a metre, passes its middle:
 * its height there over its own slope. By the height alone a crack swelled into a blot
 * wherever the noise ran level. */
float tearAway(vec2 p, float scale) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  vec2 at = f * f * (3.0 - 2.0 * f);
  vec2 rise = 6.0 * f * (1.0 - f);
  float a = tearHash(cell);
  float b = tearHash(cell + vec2(1.0, 0.0));
  float c = tearHash(cell + vec2(0.0, 1.0));
  float d = tearHash(cell + vec2(1.0, 1.0));
  float twist = a - b - c + d;
  vec2 slope = rise * vec2(b - a + twist * at.y, c - a + twist * at.x);
  float height = a + (b - a) * at.x + (c - a) * at.y + twist * at.x * at.y;
  return abs(height - 0.5) / (max(length(slope), 0.02) * scale);
}
/** 1 far enough in, 0 at 'reach' and past it. */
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
  float jag = tearNoise(at * 5.3 + 11.0) - 0.5;
  // The line where a slow noise passes its middle wanders like a crack; the jag breaks it up.
  float big = tearAway(at * 0.55 + jag * 0.16 + 71.0, 0.55);
  float cracks = tearLine(big, 0.02 * old, pixel);
  // Finer ones only beside the big ones, as they come.
  cracks = max(cracks, 0.7 * tearLine(tearAway(at * 1.7 + jag * 0.3 + 23.0, 1.7), 0.01 * old, pixel) * (1.0 - smoothstep(0.15, 0.6, big)));
  color *= 1.0 - 0.5 * cracks * near;
  // The top layer gone, coarse stone showing under a lip in shade.
  float gone = tearNoise(at * 1.1 + 3.0) * 0.8 + jag * 0.2 + old * 0.1 - 0.8;
  float bare = smoothstep(0.0, 0.03, gone) * smoothstep(0.4, 0.8, old) * near;
  float stones = mix(0.5, tearNoise(at * 38.0), 1.0 - smoothstep(0.01, 0.04, pixel));
  color *= 1.0 - bare * (0.06 + 0.12 * (1.0 - smoothstep(0.015, 0.045, gone)) - (stones - 0.5) * 0.35);
  return color;
}
/** A sidewalk's: 'slab' is metres across one, laid on the world's own grid. */
vec3 tornSlabs(vec3 color, vec2 at, float slab, float pixel, float near) {
  vec2 cell = floor(at / slab);
  vec2 from = fract(at / slab) - 0.5;
  float own = tearHash(cell + 91.0);
  float other = tearHash(cell + 47.0);
  float shown = near * (1.0 - smoothstep(slab * 0.15, slab * 0.5, pixel));
  // Relaid, or sunk and dirty: a slab in eight is off the others' shade.
  color *= 1.0 + shown * (step(own, 0.05) * 0.07 - step(0.05, own) * step(own, 0.125) * 0.1);
  float jag = tearNoise(at * 9.0) - 0.5;
  if (own > 0.93) {
    // Cracked across.
    float turn = other * 6.2832;
    float away = abs(dot(from, vec2(cos(turn), sin(turn))) + (other - 0.5) * 0.3 + jag * 0.13) * slab;
    color *= 1.0 - 0.45 * tearLine(away, 0.014, pixel) * near;
  } else if (own > 0.87) {
    // A corner broken off.
    vec2 corner = from * vec2(other > 0.5 ? 1.0 : -1.0, fract(other * 2.0) > 0.5 ? 1.0 : -1.0);
    color *= 1.0 - 0.3 * smoothstep(0.0, 0.03 + pixel, corner.x + corner.y + jag * 0.12 - 0.72) * shown;
  }
  // Moss and dirt in the joints, in stretches.
  vec2 toJoint = (0.5 - abs(from)) * slab;
  float mossy = smoothstep(0.52, 0.72, tearNoise(at * 0.31 + 5.0)) * smoothstep(-0.25, 0.3, jag);
  float joint = tearLine(min(toJoint.x, toJoint.y), 0.026, pixel) * mossy * near;
  return mix(color, vec3(0.062, 0.07, 0.036), joint * 0.38);
}
`;
