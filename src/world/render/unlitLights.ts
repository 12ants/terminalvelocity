/**
 * Skips the shading for a light that does not reach the pixel.
 *
 * three works out each point and spot light's reach at every lit pixel, notes in
 * `directLight.visible` when it is nothing, and then runs the whole surface model on it
 * anyway. At night fifteen spotlights are in the scene (nightLights.ts) and a street has a
 * few lit, so on the ground, the landuse and every model nearly all of that adds nothing. The
 * project's own shaders skip them already (dynamicLightsContribution in shaderLighting.ts).
 *
 * The picture is the same: a light that is not visible has a black colour.
 */
import * as THREE from 'three';

const SHADE = 'RE_Direct( directLight, geometryPosition,';
/** Point, spot and directional lights, in that order in the chunk. The last is always there. */
export const DIRECT_LIGHT_SITES = 3;

/** The chunk with the point and spot lights' shading behind their visibility, and how many
 * places it found. Pure, so an upgrade of three that changes the chunk fails a test. */
export function patchUnlitLights(chunk: string): { chunk: string; found: number } {
  const parts = chunk.split(SHADE);
  const found = parts.length - 1;
  if (found !== DIRECT_LIGHT_SITES) return { chunk, found };
  const [before, afterPoint, afterSpot, afterSun] = parts;
  return {
    chunk: `${before}if ( directLight.visible ) ${SHADE}${afterPoint}if ( directLight.visible ) ${SHADE}${afterSpot}${SHADE}${afterSun}`,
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
