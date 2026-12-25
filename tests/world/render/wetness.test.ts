import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { getOrCreateRoadMaterial, ROAD_FRAGMENT_SHADER } from '@/world/roads/roadStyle';
import { createLampLightUniforms, installBodyLampPools, rainedOn, withLampPools } from '@/world/render/shaderLighting';
import { lightingFrom, skyState } from '@/world/render/timeOfDay';
import { clearing, rainbow, WEATHERS, weatherAt, weatheredSky } from '@/world/render/weather';
import { getOrCreateFacadeMaterial, getFacadeProfile } from '@/world/buildings/buildingFacade';
import { createSkylineMaterial } from '@/world/buildings/buildingSkyline';
import { createWaterMaterial } from '@/world/render/worldMaterials';
import { createTreeMaterials } from '@/world/build/geometry/treeMeshes';
import { applyWetness, RAIN_CLOCK_WRAP, setRainClock, WET_GLOSS, WET_PARS_GLSL, WET_UNIFORMS } from '@/world/render/wetness';

const at = (seed: number, clock: number) => weatherAt('changing', seed, Math.floor(clock / 24), clock % 24);

describe('wet ground', () => {
  it('is wet while it rains, dries over hours after, and dries all the way', () => {
    let outlasted = 0;
    let lastRain = -Infinity;
    for (let clock = 24; clock < 24 * 12; clock += 0.05) {
      const now = at(3, clock);
      if (now.rain > 0.7) expect(now.wet).toBe(1);
      if (now.rain > 0) lastRain = clock;
      else if (now.wet > 0.5 && now.haze < 0.5) outlasted += 1;
      // The damp of a mist is all that is left.
      if (clock - lastRain > 4) expect(now.wet).toBeLessThanOrEqual(WEATHERS.mist.wet);
    }
    expect(outlasted).toBeGreaterThan(5);
  });

  it('never jumps from one step of the clock to the next, and runs back with it', () => {
    for (let clock = 24; clock < 24 * 8; clock += 0.02) {
      expect(Math.abs(at(3, clock + 0.02).wet - at(3, clock).wet)).toBeLessThan(0.15);
    }
    expect(at(3, 60)).toEqual(at(3, 60));
  });

  it('is one set of uniforms for every road and every ground material', () => {
    const roads = new Map<string, THREE.ShaderMaterial>();
    for (const kind of ['primary', 'footway', 'pier']) {
      expect(getOrCreateRoadMaterial(kind, roads).uniforms.uWetness).toBe(WET_UNIFORMS.uWetness);
    }
    for (const [material, source] of [
      [new THREE.MeshStandardMaterial(), THREE.ShaderLib.standard.fragmentShader],
      [new THREE.MeshLambertMaterial(), THREE.ShaderLib.lambert.fragmentShader],
    ] as const) {
      const shader = { uniforms: {}, vertexShader: '', fragmentShader: source } as unknown as THREE.WebGLProgramParametersWithUniforms;
      withLampPools(material, createLampLightUniforms(), WET_GLOSS.paved).onBeforeCompile(shader, {} as THREE.WebGLRenderer);
      expect(shader.uniforms.uWetness).toBe(WET_UNIFORMS.uWetness);
      expect(shader.uniforms.uWetGloss.value).toBe(WET_GLOSS.paved);
      // Darkened before the material is set up with its colour, or it would be lit dry.
      expect(shader.fragmentShader).toMatch(/wetTint\(puddle\)[^#]*#include <lights_(physical|lambert)_fragment>/);
    }
    applyWetness({ wet: 0.4, rain: 0 }, lightingFrom(skyState(12)));
    expect(roads.values().next().value!.uniforms.uWetness.value).toBe(0.4);
    applyWetness({ wet: 0, rain: 0 }, lightingFrom(skyState(12)));
  });

  it('mirrors in the puddles alone, which are there at a low quality too', () => {
    expect(WET_PARS_GLSL).toMatch(/if \(puddle <= 0\.0\) return splash;\s+vec3 bounced = reflect/);
    expect(WET_PARS_GLSL).toMatch(/return shine \* [^;]*\* puddle \+ splash;/);
    expect(WET_PARS_GLSL.match(/float wetPuddle\(vec2 worldXZ\) \{[^}]*\}/)![0]).not.toContain('uWetPlain');
  });

  it('costs a dry street nothing but the question', () => {
    expect(ROAD_FRAGMENT_SHADER.match(/wetShine\(|wetPuddle\(/g)!.length)
      .toBe(WET_PARS_GLSL.match(/wetShine\(|wetPuddle\(/g)!.length + 2);
    expect(ROAD_FRAGMENT_SHADER).toMatch(/if \(uWetness > 0\.0\) \{[^}]*wetPuddle\(/);
    expect(ROAD_FRAGMENT_SHADER).toMatch(/if \(wetness > 0\.0\) color \+= wetness \* wetShine\(/);
  });
});

describe('what the rain falls on', () => {
  const compiled = (material: THREE.Material, { fragmentShader, vertexShader }: { fragmentShader: string; vertexShader: string }) => {
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, fragmentShader, vertexShader };
    material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    return shader;
  };

  it('wets a roof, a tree or a car, and nothing that was not asked to be', () => {
    installBodyLampPools();
    const roof = rainedOn(new THREE.MeshStandardMaterial());
    const chair = new THREE.MeshStandardMaterial();
    expect(compiled(roof, THREE.ShaderLib.standard).uniforms.uRainedOn.value).toBe(1);
    // A repainted car is a clone of its model's.
    expect(compiled(roof.clone(), THREE.ShaderLib.standard).uniforms.uRainedOn.value).toBe(1);
    expect(compiled(chair, THREE.ShaderLib.standard).uniforms.uRainedOn.value).toBe(0);
    // One program for both, or every roof would be another to compile.
    expect(roof.customProgramCacheKey()).toBe(chair.customProgramCacheKey());
  });

  it('shines on a roof, hardly on a tree, and on a road most of the ground', () => {
    installBodyLampPools();
    expect(compiled(rainedOn(new THREE.MeshStandardMaterial()), THREE.ShaderLib.standard).uniforms.uRainShine.value).toBe(1);
    const { crown, trunk, far, low, undergrowth } = createTreeMaterials();
    for (const material of [crown, trunk, far, low, undergrowth]) {
      const { uniforms } = compiled(material, THREE.ShaderLib.standard);
      expect(uniforms.uRainedOn.value).toBe(1);
      expect(uniforms.uRainShine.value).toBeLessThan(0.3);
    }
    expect(WET_GLOSS.road).toBeGreaterThan(WET_GLOSS.paved);
  });

  it('wets the walls near and far off the ground\'s own uniform', () => {
    expect(createSkylineMaterial().uniforms.uWetness).toBe(WET_UNIFORMS.uWetness);
    const facade = getOrCreateFacadeMaterial('test', getFacadeProfile(null), new Map());
    expect(facade.uniforms.uWetness).toBe(WET_UNIFORMS.uWetness);
  });

  it('rings the water', () => {
    const water = compiled(createWaterMaterial(true), THREE.ShaderLib.standard);
    expect(water.uniforms.uRainfall).toBe(WET_UNIFORMS.uRainfall);
    expect(water.fragmentShader).toContain('vec3 rainRings(');
  });

  it('keeps the drops\' clock short, and running back with the game\'s', () => {
    setRainClock(RAIN_CLOCK_WRAP * 100 + 7);
    expect(WET_UNIFORMS.uRainClock.value).toBeCloseTo(7);
    setRainClock(0);
  });
});

describe('the light after rain', () => {
  it('comes with the sun over wet ground, not in the rain nor on a dry day', () => {
    expect(clearing(WEATHERS.clearing)).toBeGreaterThan(0.8);
    for (const kind of ['clear', 'fair', 'cloudy', 'mist', 'overcast', 'rain'] as const) expect(clearing(WEATHERS[kind])).toBeCloseTo(0, 5);
  });

  it('raises a rainbow by day only', () => {
    expect(rainbow(WEATHERS.clearing, skyState(16))).toBeGreaterThan(0.8);
    expect(rainbow(WEATHERS.clearing, skyState(23))).toBe(0);
    expect(rainbow(WEATHERS.fair, skyState(16))).toBe(0);
  });

  it('is what some spells of changing weather end in', () => {
    let bright = 0;
    for (const seed of [1, 2, 3, 4]) for (let clock = 24; clock < 24 * 11; clock += 0.1) if (clearing(at(seed, clock)) > 0.5) bright += 1;
    expect(bright).toBeGreaterThan(20);
  });
});

describe('each weather\'s colour', () => {
  const ratio = (c: THREE.Color) => c.b / c.r;
  const under = (hours: number, kind: keyof typeof WEATHERS) => weatheredSky(skyState(hours), WEATHERS[kind]);

  it('sets rain cool against the lamps, and mist warm round a low sun', () => {
    for (const hours of [13, 18, 22]) {
      expect(ratio(under(hours, 'rain').backgroundColor)).toBeGreaterThan(ratio(under(hours, 'overcast').backgroundColor));
      expect(ratio(under(hours, 'mist').backgroundColor)).toBeLessThan(ratio(under(hours, 'overcast').backgroundColor));
    }
  });

  it('deepens the blue overhead on a clear day, and more warmth than usual comes with the sun after rain', () => {
    expect(ratio(under(13, 'clear').zenithColor)).toBeGreaterThan(ratio(under(13, 'fair').zenithColor));
    expect(ratio(under(15, 'clearing').key.color)).toBeLessThan(ratio(under(15, 'fair').key.color));
  });
});
