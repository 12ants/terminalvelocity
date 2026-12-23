import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import '@/world/render/rendererSetup';
import { BODY_LAMP_UNIFORMS, createLampLightUniforms, withLampPools } from '@/world/render/shaderLighting';

function compiled(material: THREE.Material, source: string) {
  const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: '', fragmentShader: source };
  material.onBeforeCompile(shader as never, null as never);
  return shader;
}

describe('body lamp pools', () => {
  it.each([
    ['standard', new THREE.MeshStandardMaterial(), THREE.ShaderLib.standard.fragmentShader],
    ['physical', new THREE.MeshPhysicalMaterial(), THREE.ShaderLib.standard.fragmentShader],
    ['lambert', new THREE.MeshLambertMaterial(), THREE.ShaderLib.lambert.fragmentShader],
    ['cloned', new THREE.MeshStandardMaterial().clone(), THREE.ShaderLib.standard.fragmentShader],
  ])('has a plain %s material read the one shared map', (_name, material, source) => {
    const shader = compiled(material, source);
    expect(shader.fragmentShader).toContain('vec3 lampBodyLight(');
    expect(shader.fragmentShader).toContain('reflectedLight.directDiffuse += lampBodyLight(');
    expect(shader.uniforms.uLampMap).toBe(BODY_LAMP_UNIFORMS.uLampMap);
  });

  it('leaves the ground to its own pools, and unlit materials alone', () => {
    const ground = compiled(withLampPools(new THREE.MeshStandardMaterial(), createLampLightUniforms()), THREE.ShaderLib.standard.fragmentShader);
    expect(ground.fragmentShader).not.toContain('lampBodyLight');
    const source = THREE.ShaderLib.basic.fragmentShader;
    expect(compiled(new THREE.MeshBasicMaterial(), source).fragmentShader).toBe(source);
  });
});
