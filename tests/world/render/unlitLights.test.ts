import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { DIRECT_LIGHT_SITES, patchLightReach, patchUnlitLights, REACH_SITES } from '@/world/render/unlitLights';

describe('unlit lights', () => {
  it('puts the point and spot lights of the installed three.js behind their reach, not the sun', async () => {
    // As three ships it: importing rendererSetup patches the shared one.
    const { ShaderChunk } = await import('three/src/renderers/shaders/ShaderChunk.js');
    const { chunk, found } = patchUnlitLights(ShaderChunk.lights_fragment_begin as string);
    expect(found).toBe(DIRECT_LIGHT_SITES);
    const [points, spots, suns] = ['NUM_POINT_LIGHTS; i', 'NUM_SPOT_LIGHTS; i', 'NUM_DIR_LIGHTS; i'].map((loop) => {
      const from = chunk.indexOf(loop);
      expect(from).toBeGreaterThan(0);
      return chunk.slice(from, chunk.indexOf('unroll_loop_end', from));
    });
    expect(points).toContain('if ( directLight.visible ) RE_Direct(');
    // Lifted at a graze first, and the block closed after the call.
    expect(spots).toMatch(/if \( directLight\.visible \) \{ directLight\.color \*= [^;]+; RE_Direct\([^;]+; \}/);
    expect(suns).toContain('RE_Direct(');
    expect(suns).not.toContain('if ( directLight.visible ) RE_Direct(');
  });

  it('passes over a point or a spot light that is out before working out its reach', async () => {
    const { ShaderChunk } = await import('three/src/renderers/shaders/ShaderChunk.js');
    const { chunk, found } = patchLightReach(ShaderChunk.lights_pars_begin as string);
    expect(found).toBe(REACH_SITES);
    for (const light of ['pointLight', 'spotLight']) {
      expect(chunk).toMatch(new RegExp(`out IncidentLight light \\) \\{\\s*if \\( ${light}\\.color == vec3\\( 0\\.0 \\) \\) \\{[^}]+return; \\}\\s*vec3 lVector`));
    }
    expect(patchLightReach('void main() {}')).toEqual({ chunk: 'void main() {}', found: 0 });
  });

  it('leaves a chunk it does not know as it is', () => {
    expect(patchUnlitLights('void main() {}')).toEqual({ chunk: 'void main() {}', found: 0 });
  });

  it('is installed before anything that draws the world compiles', async () => {
    await import('@/world/render/rendererSetup');
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain('if ( directLight.visible ) RE_Direct(');
  });
});
