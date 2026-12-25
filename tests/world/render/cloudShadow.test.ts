import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';

import { getOrCreateFacadeMaterial, getFacadeProfile } from '@/world/buildings/buildingFacade';
import { createSkylineMaterial } from '@/world/buildings/buildingSkyline';
import {
  applyCloudShadow, CLOUD_SHADOW_UNIFORMS, cloudShadowDepth, patchCloudShadow, setCloudShadowTime,
} from '@/world/render/cloudShadow';
import { CLOUD_HEIGHT, CLOUD_TILE, cloudDrift, CURVATURE } from '@/world/render/clouds';
import '@/world/render/rendererSetup';
import { createLampLightUniforms, withLampPools } from '@/world/render/shaderLighting';
import { lightingFrom, skyState } from '@/world/render/timeOfDay';
import { WEATHERS, weatheredSky, type WeatherKind } from '@/world/render/weather';
import { createWaterMaterial } from '@/world/render/worldMaterials';
import { getOrCreateRoadMaterial } from '@/world/roads/roadStyle';

const lit = (hours: number, kind: WeatherKind = 'fair') => lightingFrom(weatheredSky(skyState(hours), WEATHERS[kind]), WEATHERS[kind].cover);
const depth = (hours: number, kind: WeatherKind) => cloudShadowDepth(WEATHERS[kind], lit(hours, kind));

afterEach(() => {
  CLOUD_SHADOW_UNIFORMS.uCloudShadow.value.z = 0;
});

describe('cloud shadows', () => {
  it('fall by day from a broken sky, and not from a closed one, in mist, at night or at sunset', () => {
    for (const kind of ['fair', 'cloudy', 'clearing'] as const) expect(depth(13, kind)).toBeGreaterThan(0.5);
    for (const kind of ['overcast', 'rain', 'mist'] as const) expect(depth(13, kind)).toBe(0);
    for (const hours of [0, 5, 18, 19, 23]) expect(depth(hours, 'fair')).toBe(0);
  });

  it('come and go without a jump as the day turns', () => {
    for (let hours = 0; hours < 24; hours += 0.05) {
      expect(Math.abs(depth(hours + 0.05, 'fair') - depth(hours, 'fair'))).toBeLessThan(0.06);
    }
  });

  it('lie under the very cloud the dome draws before the sun', () => {
    const lighting = lit(10);
    applyCloudShadow(WEATHERS.fair, lighting);
    setCloudShadowTime(500);
    const { uCloudShadow, uCloudShadowLean } = CLOUD_SHADOW_UNIFORMS;
    // The eye is where the shadow is asked for; the dome's own sum (CLOUD_GLSL).
    const eye = new THREE.Vector3(830, 0, -2_400);
    const sun = lighting.sunDirection;
    const drift = cloudDrift(500, new THREE.Vector4());
    const reach = CLOUD_HEIGHT / (sun.y + CURVATURE);
    const dome = [(eye.x + sun.x * reach) / CLOUD_TILE - drift.x, (eye.z + sun.z * reach) / CLOUD_TILE - drift.y];
    expect(eye.x / CLOUD_TILE + uCloudShadow.value.x).toBeCloseTo(dome[0], 6);
    expect(eye.z / CLOUD_TILE + uCloudShadow.value.y).toBeCloseTo(dome[1], 6);
    // At the layer's own height the shadow is the cloud, with no way left to go.
    expect(uCloudShadowLean.value.x * CLOUD_HEIGHT).toBeCloseTo((sun.x * reach) / CLOUD_TILE, 6);
  });

  it('reach every surface off the one set of uniforms', () => {
    const { uCloudShadow } = CLOUD_SHADOW_UNIFORMS;
    expect(getOrCreateRoadMaterial('primary', new Map()).uniforms.uCloudShadow).toBe(uCloudShadow);
    expect(createSkylineMaterial().uniforms.uCloudShadow).toBe(uCloudShadow);
    expect(getOrCreateFacadeMaterial('test', getFacadeProfile(null), new Map()).uniforms.uCloudShadow).toBe(uCloudShadow);
    for (const [material, source] of [
      [new THREE.MeshStandardMaterial(), THREE.ShaderLib.standard],
      [new THREE.MeshLambertMaterial(), THREE.ShaderLib.lambert],
      [withLampPools(new THREE.MeshStandardMaterial(), createLampLightUniforms()), THREE.ShaderLib.standard],
      [createWaterMaterial(true), THREE.ShaderLib.standard],
    ] as const) {
      const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: source.vertexShader, fragmentShader: source.fragmentShader };
      material.onBeforeCompile(shader as never, null as never);
      expect(shader.uniforms.uCloudShadow).toBe(uCloudShadow);
      expect(shader.fragmentShader.match(/#define CLOUD_SHADOW_AT/g)).toHaveLength(1);
    }
  });

  it('dims the sun alone in three\'s light loop, and says so when the loop is not as known', () => {
    expect(THREE.ShaderChunk.lights_fragment_begin.match(/cloudSunlight/g)).toHaveLength(1);
    const [others, sun] = THREE.ShaderChunk.lights_fragment_begin.split('getDirectionalLightInfo(');
    expect(others).not.toContain('cloudSunlight');
    expect(sun).toContain('cloudSunlight');
    expect(patchCloudShadow('void main() {}')).toBeNull();
  });
});
