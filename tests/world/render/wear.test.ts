import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { FACADE_FRAGMENT_SHADER } from '@/world/buildings/buildingFacade';
import { createSkylineMaterial } from '@/world/buildings/buildingSkyline';
import { createStreetLightMaterials } from '@/world/props/streetLightMeshes';
import { createLodFadeUniforms, withLodFade } from '@/world/render/lodFade';
import { MATTE_UNIFORMS } from '@/world/render/matteShading';
import { WEATHERED_FACADES, withFacadeWear, withWear } from '@/world/render/wear';
import { groundWearData, surfaceWearData } from '@/world/render/wearTextures';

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

  it('are clean and dry near and far while WEATHERED_FACADES is off, and what hangs on them too', () => {
    for (const source of [FACADE_FRAGMENT_SHADER, createSkylineMaterial().fragmentShader]) {
      expect(source.includes('#define WEATHERED_FACADES')).toBe(WEATHERED_FACADES);
      const drawn = source.replace(/#ifdef WEATHERED_FACADES[\s\S]*?#endif/g, '');
      expect(drawn).not.toMatch(/albedo \*?= [^;]*(wornWall|wetWall|plasterGone)\(/);
    }
    const plain = new THREE.MeshStandardMaterial();
    const hook = plain.onBeforeCompile;
    expect(withFacadeWear(plain, { fixed: true }).onBeforeCompile === hook).toBe(!WEATHERED_FACADES);
  });

  it('keep the glass and the lit windows clean of soot', () => {
    expect(FACADE_FRAGMENT_SHADER.indexOf('albedo = wornWall(')).toBeLessThan(FACADE_FRAGMENT_SHADER.indexOf('// ---- Windows ---'));
  });
});

describe('the baked patterns', () => {
  const data = { surface: surfaceWearData(), ground: groundWearData() };
  const size = 256;
  const mean = (pixels: Uint8Array, channel: number) => {
    let sum = 0;
    for (let at = channel; at < pixels.length; at += 4) sum += pixels[at];
    return sum / (pixels.length / 4) / 255;
  };

  it('meet themselves at the edges, or every repeat would show a seam', () => {
    for (const pixels of [data.surface, data.ground]) {
      for (let channel = 0; channel < 4; channel += 1) {
        const step = (a: number, b: number) => {
          let sum = 0;
          for (let row = 0; row < size; row += 1) sum += Math.abs(pixels[(row * size + a) * 4 + channel] - pixels[(row * size + b) * 4 + channel]);
          return sum / size;
        };
        const inside = (step(63, 64) + step(127, 128) + step(191, 192) + step(31, 32)) / 4;
        expect(step(size - 1, 0), `channel ${channel}`).toBeLessThan(inside * 1.6 + 2);
      }
    }
  });

  it('average to the middle, so far walls keep their colour', () => {
    for (let channel = 0; channel < 4; channel += 1) {
      expect(mean(data.surface, channel)).toBeGreaterThan(0.4);
      expect(mean(data.surface, channel)).toBeLessThan(0.6);
    }
  });

  it('crack only a little of the ground', () => {
    let cracked = 0;
    for (let at = 0; at < data.ground.length; at += 4) if (Math.abs(data.ground[at] / 255 - 0.5) < 0.05) cracked += 1;
    expect(cracked / (size * size)).toBeGreaterThan(0.001);
    expect(cracked / (size * size)).toBeLessThan(0.1);
  });
});

describe('worn props', () => {
  it('lay the dirt over the vertex and instance colours', () => {
    expect(compiled(withWear(new THREE.MeshStandardMaterial())).fragmentShader)
      .toMatch(/#include <color_fragment>\s*if \(uWearPlain < 0\.5\) \{/);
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
    expect(compiled(withWear(new THREE.MeshStandardMaterial())).uniforms.uWearPlain).toBe(MATTE_UNIFORMS.uPlainShading);
  });

  it('share one texture, uploaded once', () => {
    const [a, b] = [compiled(withWear(new THREE.MeshStandardMaterial())), compiled(withWear(new THREE.MeshStandardMaterial()))];
    expect(a.uniforms.uSurfaceWear.value).toBe(b.uniforms.uSurfaceWear.value);
    expect(createSkylineMaterial().uniforms.uSurfaceWear.value).toBe(a.uniforms.uSurfaceWear.value);
  });

  it('keep what a material already does: a lamp its glow, and the fade at the near edge', () => {
    const shader = compiled(withLodFade(createStreetLightMaterials().materials.metal, createLodFadeUniforms()));
    for (const part of ['uLampGlow', 'uWearRust', 'lodFade(']) expect(shader.fragmentShader).toContain(part);
  });
});
