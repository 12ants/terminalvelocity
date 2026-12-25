import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { FACADE_FRAGMENT_SHADER } from '@/world/buildings/buildingFacade';
import { createSkylineMaterial } from '@/world/buildings/buildingSkyline';
import { createStreetLightMaterials } from '@/world/props/streetLightMeshes';
import { createLodFadeUniforms, withLodFade } from '@/world/render/lodFade';
import { MATTE_UNIFORMS } from '@/world/render/matteShading';
import { withWear } from '@/world/render/wear';

function compiled(material: THREE.Material) {
  const { vertexShader, fragmentShader } = THREE.ShaderLib.standard;
  const shader = { uniforms: {}, vertexShader, fragmentShader } as unknown as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

describe('worn walls', () => {
  it('are dirty the same way near and far, so a wall keeps its stains as it is neared', () => {
    const skyline = createSkylineMaterial().fragmentShader;
    const body = /vec3 wornWall\([\s\S]*?\n {2}\}/;
    expect(FACADE_FRAGMENT_SHADER.match(body)?.[0]).toBeTruthy();
    expect(skyline.match(body)?.[0]).toBe(FACADE_FRAGMENT_SHADER.match(body)?.[0]);
    for (const source of [FACADE_FRAGMENT_SHADER, skyline]) expect(source).toMatch(/albedo = wornWall\(/);
  });

  it('keep the glass and the lit windows clean of soot', () => {
    expect(FACADE_FRAGMENT_SHADER.indexOf('albedo = wornWall(')).toBeLessThan(FACADE_FRAGMENT_SHADER.indexOf('// ---- Windows ---'));
  });
});

describe('worn props', () => {
  it('lay the dirt over the vertex and instance colours', () => {
    expect(compiled(withWear(new THREE.MeshStandardMaterial())).fragmentShader)
      .toMatch(/#include <color_fragment>\s*\{\s*float wearPixel/);
  });

  it('are one program however they are worn, and not the unworn one', () => {
    const post = withWear(new THREE.MeshStandardMaterial(), { foot: 0, rust: 1 });
    const rail = withWear(new THREE.MeshStandardMaterial(), { fixed: true });
    expect(post.customProgramCacheKey()).toBe(rail.customProgramCacheKey());
    expect(post.customProgramCacheKey()).not.toBe(new THREE.MeshStandardMaterial().customProgramCacheKey());
    const [a, b] = [compiled(post), compiled(rail)];
    expect(a.fragmentShader).toBe(b.fragmentShader);
    expect(a.vertexShader).toBe(b.vertexShader);
    expect(a.uniforms.uWearRust.value).toBe(1);
    expect(b.uniforms.uWearRust.value).toBe(0);
  });

  it('go plain with the other matte shading at a low quality', () => {
    expect(compiled(withWear(new THREE.MeshStandardMaterial())).uniforms.uWearPlain).toBe(MATTE_UNIFORMS.uMatteShading);
  });

  it('keep what a material already does: a lamp its glow, and the fade at the near edge', () => {
    const shader = compiled(withLodFade(createStreetLightMaterials().materials.metal, createLodFadeUniforms()));
    for (const part of ['uLampGlow', 'uWearRust', 'lodFade(']) expect(shader.fragmentShader).toContain(part);
  });
});
