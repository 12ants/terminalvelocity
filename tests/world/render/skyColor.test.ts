import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createFacadeProfile, getOrCreateFacadeMaterial } from '@/world/buildings/buildingFacade';
import { createSkylineMaterial } from '@/world/buildings/buildingSkyline';
import { cloudLight } from '@/world/render/clouds';
import { withRoofPattern } from '@/world/render/roofPattern';
import { createSkyDome } from '@/world/render/sky';
import { HAZE_GLSL, SKY_COLOR_UNIFORMS } from '@/world/render/skyColor';
import { skyState } from '@/world/render/timeOfDay';

/** A roof's program as three is handed it. */
function roofShader() {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  withRoofPattern(new THREE.MeshStandardMaterial(), 'tile').onBeforeCompile(shader as never, null as never);
  return shader;
}

describe('the haze over eye level', () => {
  const surfaces = {
    facade: () => getOrCreateFacadeMaterial('test', createFacadeProfile('residential'), new Map()),
    skyline: () => createSkylineMaterial(),
    roof: roofShader,
  };

  it.each(Object.entries(surfaces))('ends on the sky behind a %s, not on the horizon', (_name, make) => {
    const { fragmentShader } = make();
    expect(fragmentShader).toContain('vec3 hazeBehind(');
    // Every mix with the fog's own colour goes through it.
    expect(fragmentShader).toMatch(/hazeBehind\(fogColor, fogFactor, /);
    expect(fragmentShader).not.toMatch(/mix\(\s*gl_FragColor\.rgb, fogColor/);
  });

  it.each(Object.entries(surfaces))('is the dome\'s own colour, moving with it, on a %s', (_name, make) => {
    const { uniforms } = make();
    for (const [name, uniform] of Object.entries(SKY_COLOR_UNIFORMS)) expect(uniforms[name], name).toBe(uniform);
    const sky = skyState(18.2);
    const dome = createSkyDome();
    dome.update({
      horizonColor: sky.backgroundColor, zenithColor: sky.zenithColor, starVisibility: 0, moonDirection: sky.moonDirection,
      sunDirection: sky.sunDirection, sunColor: sky.sunColor, sunGlow: sky.sunGlow, clouds: cloudLight(sky), cover: 0.35, rainbow: 0,
    });
    expect((uniforms.uZenithColor.value as THREE.Color).getHex()).toBe(sky.zenithColor.getHex());
    expect(uniforms.uSunGlow.value).toBe(sky.sunGlow);
    dome.dispose();
  });

  it('is the plain fog under eye level and close by, where the ground is behind', () => {
    expect(HAZE_GLSL).toContain('if (fogFactor <= 0.5 || away.y <= 0.0) return fog;');
  });
});
