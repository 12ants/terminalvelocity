import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { MATTE_UNIFORMS, patchMatteShading } from '@/world/render/matteShading';
import { createLampLightUniforms, withLampPools } from '@/world/render/shaderLighting';

describe('matte shading', () => {
  it('gives matte surfaces of the installed three.js a way past the highlights', async () => {
    // As three ships it: importing rendererSetup patches the shared one.
    const { ShaderChunk } = await import('three/src/renderers/shaders/ShaderChunk.js');
    const patched = patchMatteShading({
      pars: ShaderChunk.lights_physical_pars_fragment as string, maps: ShaderChunk.lights_fragment_maps as string,
    });
    expect(patched?.pars).toContain('#define RE_Direct RE_Direct_Matte');
    expect(patched?.pars).toContain('#define RE_IndirectSpecular RE_IndirectSpecular_Matte');
    expect(patched?.maps).toMatch(/if \( MATTE_SURFACE \) radiance \+= irradiance \* RECIPROCAL_PI;\s*else radiance \+= getIBLRadiance\(/);
  });

  it('leaves chunks it does not know alone', () => {
    expect(patchMatteShading({ pars: '', maps: '' })).toBeNull();
  });

  it('is switched for the ground and for plain materials by one uniform', async () => {
    await import('@/world/render/rendererSetup');
    for (const material of [new THREE.MeshStandardMaterial(), withLampPools(new THREE.MeshStandardMaterial(), createLampLightUniforms())]) {
      const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: '', fragmentShader: THREE.ShaderLib.standard.fragmentShader };
      material.onBeforeCompile(shader as never, null as never);
      expect(shader.uniforms.uMatteShading).toBe(MATTE_UNIFORMS.uMatteShading);
    }
  });
});
