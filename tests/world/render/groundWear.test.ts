import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { GROUND_WEAR_GLSL } from '@/world/render/groundWear';
import { MATTE_UNIFORMS } from '@/world/render/matteShading';
import { withPavingPattern } from '@/world/roads/pavements';
import { ROAD_FRAGMENT_SHADER } from '@/world/roads/roadStyle';

function paving(material: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial, lib: { vertexShader: string; fragmentShader: string }) {
  const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader } as unknown as THREE.WebGLProgramParametersWithUniforms;
  withPavingPattern(material).onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

describe('torn ground', () => {
  it('is one and the same on a sidewalk whichever shader draws it', () => {
    for (const shader of [
      paving(new THREE.MeshStandardMaterial(), THREE.ShaderLib.standard),
      paving(new THREE.MeshLambertMaterial(), THREE.ShaderLib.lambert),
    ]) {
      expect(shader.fragmentShader).toContain(GROUND_WEAR_GLSL);
      expect(shader.fragmentShader).toMatch(/tornSlabs\(pavingTint, slabFrame, 0\.60/);
      // How far off it is, from the varying both kinds of material have: Lambert's is in a chunk.
      const resolved = shader.fragmentShader.replace(/#include <(\w+)>/g, (_, name: keyof typeof THREE.ShaderChunk) => THREE.ShaderChunk[name]);
      const declared = resolved.indexOf('varying vec3 vViewPosition;');
      expect(declared).toBeGreaterThan(-1);
      expect(declared).toBeLessThan(resolved.indexOf('tearNear(length(vViewPosition))'));
    }
    expect(ROAD_FRAGMENT_SHADER).toContain(GROUND_WEAR_GLSL);
    expect(ROAD_FRAGMENT_SHADER).toMatch(/tornSlabs\(color, slabAt, 0\.60/);
  });

  it('is not worked out at a low quality', () => {
    expect(paving(new THREE.MeshStandardMaterial(), THREE.ShaderLib.standard).uniforms.uTearPlain).toBe(MATTE_UNIFORMS.uPlainShading);
    expect(ROAD_FRAGMENT_SHADER).toMatch(/float tear = uWetPlain > 0\.5/);
  });

  it('lies under the paint', () => {
    expect(ROAD_FRAGMENT_SHADER.indexOf('color = tornAsphalt(')).toBeLessThan(ROAD_FRAGMENT_SHADER.indexOf("A zebra crossing's stripes"));
  });
});
