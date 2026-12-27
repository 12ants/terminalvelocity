/**
 * Fades directional shadows out towards the edge of the shadow map instead of cutting
 * them off.
 *
 * three.js tests whether a fragment falls inside the shadow camera's frustum and, if not,
 * returns "fully lit" — so the shadow map's edge is a hard line across the world, with
 * every building on one side shadowed and every building on the other side not. The
 * frustum only reaches a hundred-odd metres, and fog that close is thin, so the line is
 * plainly visible travelling ahead of the car. Fading the shadow's strength over the
 * outermost part of the map turns that line into a gradient nobody can point at.
 *
 * Done by patching three's shared shadow chunk once, rather than per material, because
 * every receiver reaches the same code: MeshStandardMaterials through their lighting, and
 * the facade and road ShaderMaterials through getShadowMask. Patching one and not the
 * other would put the edge back wherever the two meet.
 */
import * as THREE from 'three';

/** The return every directional/spot getShadow variant ends with in three r185. */
const SHADOW_RETURN = 'return mix( 1.0, shadow, shadowIntensity );';
/** Where the point-light variants start. Their shadowCoord is a light-to-fragment vector
 * into a cube map, not a [0, 1] map coordinate, so a 2D edge fade means nothing there. */
const POINT_SHADOW_START = 'float getPointShadow(';
/** One getShadow per shadow-map type: PCF, VSM and basic. */
export const SHADOW_EDGE_FADE_SITES = 3;
/** Width of the fade, as a fraction of the shadow map's side: a fifth of the map's
 * half-width on each edge, about 26 m on the default 130 m frustum. */
export const SHADOW_EDGE_FADE_WIDTH = 0.1;

const FADED_RETURN = `vec2 shadowEdge = min( shadowCoord.xy, 1.0 - shadowCoord.xy );
			return mix( 1.0, shadow, shadowIntensity * smoothstep( 0.0, ${SHADOW_EDGE_FADE_WIDTH.toFixed(2)}, min( shadowEdge.x, shadowEdge.y ) ) );`;

/**
 * Returns the chunk with the edge fade applied to the directional/spot getShadow
 * variants, and how many it found. Pure, so the count can be pinned against the installed
 * three.js: an upgrade that changes the chunk fails a test rather than silently dropping
 * the fade.
 */
export function patchShadowEdgeFade(chunk: string): { chunk: string; patched: number } {
  const pointStart = chunk.indexOf(POINT_SHADOW_START);
  const head = pointStart >= 0 ? chunk.slice(0, pointStart) : chunk;
  const tail = pointStart >= 0 ? chunk.slice(pointStart) : '';
  const parts = head.split(SHADOW_RETURN);
  return { chunk: parts.join(FADED_RETURN) + tail, patched: parts.length - 1 };
}

let installed = false;

/** Patches THREE.ShaderChunk in place, once. Has to run before the first program that
 * includes shadowmap_pars_fragment is compiled: three resolves includes at compile time
 * and caches the program. */
export function installShadowEdgeFade(): void {
  if (installed) return;
  installed = true;
  const { chunk, patched } = patchShadowEdgeFade(THREE.ShaderChunk.shadowmap_pars_fragment);
  if (patched !== SHADOW_EDGE_FADE_SITES) {
    console.warn(
      `shadowEdgeFade: expected ${SHADOW_EDGE_FADE_SITES} shadow returns in three's shadow chunk, found ${patched}; `
        + 'shadow edges may cut off hard.',
    );
  }
  if (patched > 0) THREE.ShaderChunk.shadowmap_pars_fragment = chunk;
}
