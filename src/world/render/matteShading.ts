/**
 * Leaves the highlights off matte surfaces under the PS2 look and at a low quality.
 *
 * Half of a phone frame's drawing is MeshStandardMaterial, and most of what that covers is
 * grass, paving, concrete and bark: rough, no metal, with a highlight and a reflection of the
 * sky that are worked out in full at each pixel and barely show. With `uMatteShading` on,
 * such a surface takes the diffuse light alone, and a little more of it for the sky's. Anything glossy or metal keeps its shine.
 *
 * A uniform, not a material or a define: automatic quality moves while the game runs, and
 * another program for each surface would be a stall in place of a saving. It is one branch
 * that a whole surface takes the same way. A material that is not given the uniform reads 0,
 * the full shading.
 */
import * as THREE from 'three';

/** Shared by every material that shades matte surfaces so (shaderLighting.ts).
 * `uPlainShading` is the step below, at a low automatic quality alone: what is painted onto
 * those surfaces (wear, tears, tiles, puddles, the clouds' shadows) is left off as well. */
export const MATTE_UNIFORMS = { uMatteShading: { value: 0 }, uPlainShading: { value: 0 } };

/** Rougher than this, with less metal than that, has no shine worth its cost. */
const MATTE_ROUGHNESS = 0.6;
const MATTE_METALNESS = 0.3;

/** What the reflected sky gave such a surface, as shares of the light that already falls on
 * it from all round: on its own, and by its colour. Without it black awnings went to nothing
 * and the ground was a twentieth darker. */
export const MATTE_SKY = { gloss: 0.04, diffuse: 0.05 } as const;

const MATTE_PARS = `
uniform float uMatteShading;
uniform float uPlainShading;
#define MATTE_SURFACE ( uMatteShading > 0.5 && material.roughness > ${MATTE_ROUGHNESS.toFixed(2)} && material.metalness < ${MATTE_METALNESS.toFixed(2)} )
void RE_Direct_Matte( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  if ( MATTE_SURFACE ) {
    reflectedLight.directDiffuse += saturate( dot( geometryNormal, directLight.direction ) ) * directLight.color * BRDF_Lambert( material.diffuseContribution );
  } else {
    RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
}
void RE_IndirectSpecular_Matte( const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  if ( MATTE_SURFACE ) reflectedLight.indirectDiffuse += radiance * ( ${MATTE_SKY.gloss.toFixed(3)} + ${MATTE_SKY.diffuse.toFixed(3)} * material.diffuseContribution );
  else RE_IndirectSpecular_Physical( radiance, irradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
}
`;

const DIRECT = /#define RE_Direct(\s+)RE_Direct_Physical/;
const SPECULAR = /#define RE_IndirectSpecular(\s+)RE_IndirectSpecular_Physical/;
const RADIANCE = 'radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );';
const IRRADIANCE = 'iblIrradiance += getIBLIrradiance( geometryNormal );';

/** Three's two chunks with matte surfaces' way out, or null where they are not as known.
 * Pure, so an upgrade of three that changes them fails a test. */
export function patchMatteShading(chunks: { pars: string; maps: string }): { pars: string; maps: string } | null {
  const { pars, maps } = chunks;
  if (!DIRECT.test(pars) || !SPECULAR.test(pars) || !maps.includes(RADIANCE) || !maps.includes(IRRADIANCE)) return null;
  return {
    pars: `${pars
      .replace(DIRECT, '#define RE_Direct RE_Direct_Matte')
      .replace(SPECULAR, '#define RE_IndirectSpecular RE_IndirectSpecular_Matte')}${MATTE_PARS}`,
    // The chunk is Lambert's and Phong's too, which know no roughness.
    maps: maps
      .replace(IRRADIANCE, `#ifdef STANDARD\nif ( ! MATTE_SURFACE )\n#endif\n${IRRADIANCE}`)
      .replace(RADIANCE, `if ( MATTE_SURFACE ) radiance += irradiance * RECIPROCAL_PI;\nelse ${RADIANCE}`),
  };
}

let installed = false;

/** Patches THREE.ShaderChunk in place, once, before the first standard material compiles. */
export function installMatteShading(): void {
  if (installed) return;
  installed = true;
  const patched = patchMatteShading({
    pars: THREE.ShaderChunk.lights_physical_pars_fragment, maps: THREE.ShaderChunk.lights_fragment_maps,
  });
  if (!patched) {
    console.warn('matteShading: three\'s physical lighting chunks are not as known; matte surfaces keep their full shading.');
    return;
  }
  THREE.ShaderChunk.lights_physical_pars_fragment = patched.pars;
  THREE.ShaderChunk.lights_fragment_maps = patched.maps;
}
