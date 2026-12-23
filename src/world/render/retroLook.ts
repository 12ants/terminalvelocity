/**
 * The PS2 look: what the game draws like with `RenderOptions.retro` on, chosen as much for
 * what it saves as for how it looks.
 *
 * - **A 448-line frame, upscaled with hard pixels.** Every surface in this world writes its
 *   own depth through the log depth buffer, which turns the GPU's early depth test off, so
 *   a street pixel is shaded once for every layer drawn over it (sky, ground, landuse,
 *   road, wall). Fewer pixels is the largest saving there is: about a sixth of the
 *   fragments of a 1080p frame at the balanced tier's pixel ratio.
 * - **The smallest shadow map** (renderOptions.ts). The look went without one, since it
 *   re-rendered every caster on nearly every frame while driving or streaming; but a world
 *   where nothing casts a shadow reads as cut out and pasted on, so it is back, at the
 *   performance tier's size, which is all a 448-line frame can resolve anyway.
 * - **Sixteen-bit colour with an ordered dither**, the console's own framebuffer: costs a
 *   few instructions per fragment, and is most of what makes the frame read as the era.
 * - A shorter draw distance under denser fog (renderOptions.ts), and no grass normal map.
 *
 * Not the PS1's wobbling vertices or affine textures: the PS2 had neither, and snapping the
 * ground's, landuse's and roads' coplanar layers independently would set them fighting.
 */
import * as THREE from 'three';

/** Lines the frame is drawn at, the PS2's own NTSC height. */
export const RETRO_RENDER_LINES = 448;

/** Levels per channel: the 5 bits of a 16-bit colour. */
const RETRO_LEVELS = 31;

const STOCK_CUSTOM_TONE_MAPPING = 'vec3 CustomToneMapping( vec3 color ) { return color; }';

/**
 * The ACES grade the rest of the world is authored under, then quantised in display
 * space. Display space, because that is where the console's framebuffer held its 5 bits:
 * quantised in linear light, the darks band into a few steps and the brights barely move.
 * The colour-space conversion three applies after tone mapping takes it back to the
 * quantised value.
 */
const RETRO_TONE_MAPPING = /* glsl */ `
float retroBayer4(vec2 fragCoord) {
  ivec2 cell = ivec2(mod(fragCoord, 4.0));
  const float threshold[16] = float[16](
    0.0, 8.0, 2.0, 10.0,
    12.0, 4.0, 14.0, 6.0,
    3.0, 11.0, 1.0, 9.0,
    15.0, 7.0, 13.0, 5.0
  );
  return (threshold[cell.x + cell.y * 4] + 0.5) / 16.0;
}
vec3 retroToDisplay(vec3 linear) {
  return mix(linear * 12.92, 1.055 * pow(linear, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, linear));
}
vec3 retroToLinear(vec3 display) {
  return mix(display / 12.92, pow((display + 0.055) / 1.055, vec3(2.4)), step(0.04045, display));
}
vec3 CustomToneMapping( vec3 color ) {
  vec3 display = retroToDisplay(clamp(ACESFilmicToneMapping(color), 0.0, 1.0));
  display = floor(display * ${RETRO_LEVELS.toFixed(1)} + retroBayer4(gl_FragCoord.xy)) / ${RETRO_LEVELS.toFixed(1)};
  return retroToLinear(clamp(display, 0.0, 1.0));
}
`;

/**
 * Puts the retro grade where three's CustomToneMapping stub is. Idempotent, and inert until
 * a renderer selects THREE.CustomToneMapping: tone mapping is part of every program's cache
 * key, so switching to it recompiles the world's shaders, built-in and custom alike, and
 * switching back restores the stock grade the same way.
 */
export function installRetroToneMapping(): void {
  const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
  if (chunk.includes('retroBayer4')) return;
  if (!chunk.includes(STOCK_CUSTOM_TONE_MAPPING)) {
    throw new Error('three.js changed CustomToneMapping; the retro grade cannot be installed');
  }
  THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(STOCK_CUSTOM_TONE_MAPPING, RETRO_TONE_MAPPING);
}

/** The tone mapping a world renderer uses, with the retro look on or off. */
export function worldToneMapping(retro: boolean): THREE.ToneMapping {
  return retro ? THREE.CustomToneMapping : THREE.ACESFilmicToneMapping;
}

/**
 * The pixel ratio that draws `cssHeight` CSS pixels in RETRO_RENDER_LINES lines, or the
 * device's own capped at `cap` when the look is off. `lineScale` is the share of those lines
 * the frame budget leaves (EffectiveRenderQuality.retroLineScale). Never above the cap the quality tier
 * and the frame budget allow, nor above the device: a phone already near 448 lines keeps
 * its own resolution rather than being upscaled past it.
 */
export function worldPixelRatio(retro: boolean, cssHeight: number, devicePixelRatio: number, cap: number, lineScale = 1): number {
  const native = Math.min(devicePixelRatio, cap);
  if (!retro || !(cssHeight > 0)) return native;
  // Half a line past the target: three floors height × ratio, and exactly 448 / height
  // lands one ulp under 448 at about one height in twelve (721px gives 447 lines).
  return Math.min(native, Math.max(0.2, (RETRO_RENDER_LINES * lineScale + 0.5) / cssHeight));
}
