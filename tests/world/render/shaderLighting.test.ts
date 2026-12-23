import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  applyLampLight,
  applySceneLighting,
  createLampLightUniforms,
  createSceneLightingUniforms,
  LAMP_LIGHT_PARS_GLSL,
  LAMP_POOL_UNIFORMS_KEY,
  SCENE_LIGHTING_PARS_GLSL,
  setLampPoolNight,
  withLampPools,
  type SceneLighting,
} from '@/world/render/shaderLighting';
import {
  createLampLightBinding,
  LAMP_FILL_FLOOR,
  LAMP_POOL_PEAK,
  lampLightRect,
  splatLampLight,
} from '@/world/props/lampLightMap';

function lighting(): SceneLighting {
  return {
    sunDirection: new THREE.Vector3(0.2, 0.9, -0.3).normalize(),
    sunColor: new THREE.Color(0xff8844),
    sunIntensity: 1.75,
    skyColor: new THREE.Color(0x99ccff),
    groundColor: new THREE.Color(0x332211),
    ambientIntensity: 0.65,
    nightFactor: 0.4,
    nightFill: new THREE.Color(0x664422),
    horizonColor: new THREE.Color(0xd97a4d),
    zenithColor: new THREE.Color(0x3a5f85),
  };
}

describe('scene lighting contract', () => {
  it('declares in GLSL exactly the uniforms the factory creates', () => {
    // The two are the two halves of one contract — a name that exists on only one side
    // is a uniform that silently never updates.
    const declared = [...SCENE_LIGHTING_PARS_GLSL.matchAll(/uniform\s+\w+\s+(u\w+)\s*;/g)]
      .map((match) => match[1])
      .sort();
    expect(Object.keys(createSceneLightingUniforms()).sort()).toEqual(declared);
  });

  it('copies every field of a lighting state into a material', () => {
    const material = new THREE.ShaderMaterial({ uniforms: createSceneLightingUniforms() });
    const state = lighting();

    applySceneLighting(material, state);

    expect(material.uniforms.uSunDirection.value.toArray()).toEqual(state.sunDirection.toArray());
    expect(material.uniforms.uSunColor.value.getHex()).toBe(state.sunColor.getHex());
    expect(material.uniforms.uSkyColor.value.getHex()).toBe(state.skyColor.getHex());
    expect(material.uniforms.uGroundColor.value.getHex()).toBe(state.groundColor.getHex());
    expect(material.uniforms.uSunIntensity.value).toBe(state.sunIntensity);
    expect(material.uniforms.uAmbientIntensity.value).toBe(state.ambientIntensity);
    expect(material.uniforms.uNightFactor.value).toBe(state.nightFactor);
    expect(material.uniforms.uNightFill.value.getHex()).toBe(state.nightFill.getHex());
  });

  it('copies into the material rather than aliasing the caller state', () => {
    // ThreeWorld caches one lighting state and re-applies it after every rebuild; if
    // materials aliased it, mutating the cache would silently reach into the GPU.
    const material = new THREE.ShaderMaterial({ uniforms: createSceneLightingUniforms() });
    const state = lighting();
    applySceneLighting(material, state);

    expect(material.uniforms.uSunColor.value).not.toBe(state.sunColor);
    expect(material.uniforms.uSunDirection.value).not.toBe(state.sunDirection);
  });

  it('skips a material that predates the contract instead of throwing', () => {
    const material = new THREE.ShaderMaterial({ uniforms: { uSunIntensity: { value: 0 } } });
    expect(() => applySceneLighting(material, lighting())).not.toThrow();
    expect(material.uniforms.uSunIntensity.value).toBe(1.75);
  });

  it('normalizes direct and ambient the way MeshStandardMaterial does', () => {
    // Without BRDF_Lambert's reciprocal, a road renders pi times brighter than the
    // ground it sits on despite both being lit by the same two lights.
    expect(SCENE_LIGHTING_PARS_GLSL).toContain('RECIPROCAL_PI');
  });

  describe('lamp light map', () => {
    const binding = () => {
      const rect = lampLightRect({ x: 10, z: 20 }, 50);
      return createLampLightBinding(splatLampLight([{ x: 10, z: 20, y: 0, radius: 15, r: 1, g: 0.7, b: 0.3 }], rect, 50));
    };

    it('starts every material on no map: a black texel, a zero rect and no pools', () => {
      const uniforms = createSceneLightingUniforms();
      const texture = uniforms.uLampMap.value as THREE.DataTexture;
      expect([texture.image.width, texture.image.height]).toEqual([1, 1]);
      expect(Array.from(texture.image.data as Uint8Array)).toEqual([0, 0, 0, 0]);
      // A zero inverse extent is what the shader reads as "no map" and skips the fetch on.
      expect(uniforms.uLampMapRect.value.toArray()).toEqual([0, 0, 0, 0]);
      expect(uniforms.uLampPoolIntensity.value).toBe(0);
    });

    it('scales the pools with the night factor on the lamps\' strike curve, off by day', () => {
      const material = new THREE.ShaderMaterial({ uniforms: createSceneLightingUniforms() });
      applySceneLighting(material, { ...lighting(), nightFactor: 0 });
      expect(material.uniforms.uLampPoolIntensity.value).toBe(0);
      applySceneLighting(material, { ...lighting(), nightFactor: 0.2 });
      const dusk = material.uniforms.uLampPoolIntensity.value as number;
      expect(dusk).toBeGreaterThan(0);
      expect(dusk).toBeLessThan(LAMP_POOL_PEAK);
      applySceneLighting(material, { ...lighting(), nightFactor: 1 });
      expect(material.uniforms.uLampPoolIntensity.value).toBe(LAMP_POOL_PEAK);
    });

    it('points a material at a build\'s map and back at no map', () => {
      const uniforms = createSceneLightingUniforms();
      const fallback = uniforms.uLampMap.value;
      const baked = binding();
      applyLampLight(uniforms, baked);
      expect(uniforms.uLampMap.value).toBe(baked.texture);
      expect(uniforms.uLampMapRect.value.toArray()).toEqual(baked.rect.toArray());
      // Copied, not aliased: the material must not change if the binding object does.
      expect(uniforms.uLampMapRect.value).not.toBe(baked.rect);

      applyLampLight(uniforms, null);
      expect(uniforms.uLampMap.value).toBe(fallback);
      expect(uniforms.uLampMapRect.value.toArray()).toEqual([0, 0, 0, 0]);
    });

    it('skips a uniform set without the lamp contract instead of throwing', () => {
      expect(() => applyLampLight({ uSunIntensity: { value: 1 } }, binding())).not.toThrow();
      expect(() => applyLampLight(undefined, null)).not.toThrow();
      expect(() => setLampPoolNight({}, 1)).not.toThrow();
    });

    it('rebuilds the world position from the camera-space one with the view matrix', () => {
      // The facade and road shaders have no world-position varying to spare: the lookup
      // has to come from what shadeSurface is already handed.
      expect(LAMP_LIGHT_PARS_GLSL).toContain('cameraPosition + (vec4(viewPosition, 0.0) * viewMatrix).xyz');
      expect(SCENE_LIGHTING_PARS_GLSL).toContain('nightStreetLight(viewPosition, normal, nightShare.y)');
      // The flat fill is traded down to the floor only where the map speaks for a street.
      expect(SCENE_LIGHTING_PARS_GLSL).toContain((1 - LAMP_FILL_FLOOR).toFixed(4));
    });

    it('hooks the same pools into a MeshStandardMaterial, sharing the uniforms by reference', () => {
      const shared = createLampLightUniforms();
      const material = withLampPools(new THREE.MeshStandardMaterial(), shared);
      const shader = {
        uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms),
        vertexShader: THREE.ShaderLib.standard.vertexShader,
        fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      } as unknown as THREE.WebGLProgramParametersWithUniforms;
      material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);

      expect(shader.uniforms.uLampMap).toBe(shared.uLampMap);
      expect(shader.uniforms.uLampPoolIntensity).toBe(shared.uLampPoolIntensity);
      expect(shader.fragmentShader).toContain('uniform sampler2D uLampMap;');
      expect(shader.fragmentShader).toMatch(/#include <lights_fragment_end>\s+reflectedLight\.directDiffuse \+= lampPoolLight/);
      expect(material.userData[LAMP_POOL_UNIFORMS_KEY]).toBe(shared);
      // One program per parameter set for every hooked material, never shared with an
      // unhooked one.
      expect(material.customProgramCacheKey()).toBe(withLampPools(new THREE.MeshStandardMaterial(), shared).customProgramCacheKey());
      expect(material.customProgramCacheKey()).not.toBe(new THREE.MeshStandardMaterial().customProgramCacheKey());
    });

    it('refuses a shader it cannot hook rather than silently lighting nothing', () => {
      const material = withLampPools(new THREE.MeshStandardMaterial(), createLampLightUniforms());
      const shader = { uniforms: {}, vertexShader: '', fragmentShader: 'void main() {}' } as unknown as THREE.WebGLProgramParametersWithUniforms;
      expect(() => material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)).toThrow();
    });
  });
});
