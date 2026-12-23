/**
 * Skips the shading for a light that does not reach the pixel, and lets a spotlight that
 * only grazes a surface show on it (SPOT_GRAZE).
 *
 * three works out each point and spot light's reach at every lit pixel, notes in
 * `directLight.visible` when it is nothing, and then runs the whole surface model on it
 * anyway. At night fifteen spotlights are in the scene (nightLights.ts) and a street has a
 * few lit, so on the ground, the landuse and every model nearly all of that adds nothing. The
 * project's own shaders skip them already (dynamicLightsContribution in shaderLighting.ts).
 *
 * Skipping changes nothing in the picture: a light that is not visible has a black colour.
 */
import * as THREE from 'three';

/**
 * How much of a spotlight a surface takes by the cosine it faces it with: 1 straight on, and
 * far more than the cosine at a graze. A headlight hangs under a metre up, so ten metres on
 * it meets the road at a cosine of 0.07; lit by that alone, a beam that made a wall glare
 * left no mark on the road. Real asphalt is rough enough to throw a good part back.
 */
export const SPOT_GRAZE = 0.15;
export const SPOT_FACING_GLSL = `
  float spotFacing(float cosine) {
    float facing = max(cosine, 0.0);
    return facing * ${(1 + SPOT_GRAZE).toFixed(4)} / (facing + ${SPOT_GRAZE.toFixed(4)});
  }
`;
/** The same for three's own materials, which multiply by the cosine themselves. */
const SPOT_LIFT = `directLight.color *= ${(1 + SPOT_GRAZE).toFixed(4)} / (saturate(dot(geometryNormal, directLight.direction)) + ${SPOT_GRAZE.toFixed(4)});`;

const SHADE = 'RE_Direct( directLight, geometryPosition,';
/** Point, spot and directional lights, in that order in the chunk. The last is always there. */
export const DIRECT_LIGHT_SITES = 3;

/** `rest` opens inside the call; closes the block after the call's own semicolon. */
const closeCall = (rest: string): string => rest.replace(';', '; }');

/** The chunk with the point and spot lights' shading behind their visibility, and how many
 * places it found. Pure, so an upgrade of three that changes the chunk fails a test. */
export function patchUnlitLights(chunk: string): { chunk: string; found: number } {
  const parts = chunk.split(SHADE);
  const found = parts.length - 1;
  if (found !== DIRECT_LIGHT_SITES) return { chunk, found };
  const [before, afterPoint, afterSpot, afterSun] = parts;
  return {
    chunk: `${before}if ( directLight.visible ) ${SHADE}${afterPoint}if ( directLight.visible ) { ${SPOT_LIFT} ${SHADE}${closeCall(afterSpot)}${SHADE}${afterSun}`,
    found,
  };
}

let installed = false;

/** Patches THREE.ShaderChunk in place, once, before the first lit program is compiled. */
export function installUnlitLights(): void {
  if (installed) return;
  installed = true;
  const { chunk, found } = patchUnlitLights(THREE.ShaderChunk.lights_fragment_begin);
  if (found !== DIRECT_LIGHT_SITES) {
    console.warn(`unlitLights: expected ${DIRECT_LIGHT_SITES} lights shaded in three's chunk, found ${found}; every light is shaded everywhere.`);
  }
  THREE.ShaderChunk.lights_fragment_begin = chunk;
}
