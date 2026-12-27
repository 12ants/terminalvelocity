import { cloudDrift, cloudEdge, FAIR_COVER_EDGE, getCloudTexture } from '@/world/render/clouds';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { sceneLighting } from '@/world/render/timeOfDay';
import {
  createShallowsMaterial,
  createShorelineFoamMaterial,
  createWaterMaterial,
  landuseMaterialOptions,
  setWaterAnimationTime,
  setWaterSky,
  setWorldTextureAnisotropy,
} from '@/world/render/worldMaterials';

/** Runs a material's onBeforeCompile against a stand-in for the shader three would hand
 * it, and returns what came back out. The GLSL itself needs a GPU to verify; what can be
 * checked here is that the hooks it edits are actually present and actually edited. */
function compiled(material: THREE.Material, vertexShader: string, fragmentShader: string) {
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader, fragmentShader };
  material.onBeforeCompile(shader as never, null as never);
  return shader;
}

const STANDARD_VERTEX = [
  'void main() {',
  '#include <begin_vertex>',
  '#include <project_vertex>',
  '#include <logdepthbuf_vertex>',
  '}',
].join('\n');

const STANDARD_FRAGMENT = [
  'void main() {',
  '#include <color_fragment>',
  '#include <normal_fragment_maps>',
  '#include <opaque_fragment>',
  '}',
].join('\n');

describe('world materials', () => {
  it('creates stable translucent water with cinematic normal detail', () => {
    const material = createWaterMaterial(true);
    expect(material.depthWrite).toBe(false);
    // It has no cap, and at the horizon drew the water over the walls in front of it.
    expect(material.polygonOffset).toBe(false);
    expect(material.normalMap).not.toBeNull();
    material.dispose();
  });

  it('uses grass normals only for grass-like landuse', () => {
    expect(landuseMaterialOptions('pitch').normalMap).not.toBeNull();
    expect(landuseMaterialOptions('commercial').normalMap).toBeNull();
  });

  it('dithers every landuse surface, so a night lawn running into the fog does not band', () => {
    for (const kind of ['park', 'residential', 'forest', 'commercial']) {
      expect(landuseMaterialOptions(kind).dithering).toBe(true);
    }
  });

  it('tiles water waves per world unit and mip-filters them', () => {
    // Water surfaces are a ShapeGeometry whose UVs are the shape's own coordinates in
    // meters, so a repeat above 1 means more than one wave per meter.
    const material = createWaterMaterial(true);
    const normalMap = material.normalMap as THREE.Texture;
    expect(normalMap.repeat.x).toBeLessThan(1);
    expect(normalMap.generateMipmaps).toBe(true);
    expect(normalMap.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    material.dispose();
  });

  it('animates water from a clock the caller writes, not from an accumulator', () => {
    const material = createWaterMaterial(true);
    const shader = compiled(material, STANDARD_VERTEX, STANDARD_FRAGMENT);
    expect(shader.uniforms.uWaterTime.value).toBe(0);
    setWaterAnimationTime(material, 12.5);
    expect(shader.uniforms.uWaterTime.value).toBe(12.5);
    // A monotonic clock, so replaying an earlier time shows exactly what it showed then —
    // the same property the traffic signals are built on.
    setWaterAnimationTime(material, 3);
    expect(shader.uniforms.uWaterTime.value).toBe(3);
    material.dispose();
  });

  it('scrolls two normal layers and reflects the sky by view angle, and keeps the depth bias', () => {
    const material = createWaterMaterial(true);
    const shader = compiled(material, STANDARD_VERTEX, STANDARD_FRAGMENT);
    // Two taps, not one: a single scrolling layer reads as a sheet sliding sideways.
    expect(shader.fragmentShader.match(/texture2D\( normalMap/g)?.length).toBe(2);
    expect(shader.fragmentShader).toContain('uWaterHorizon');
    expect(shader.fragmentShader).not.toContain('#include <normal_fragment_maps>');
    // The log-depth bias is what actually separates the sheet from the ground under it;
    // polygonOffset is inert in this scene (see depthBias.ts), so losing this is the bug.
    expect(shader.vertexShader).toContain('vFragDepth *=');
    material.dispose();
  });

  it('reflects the sky as light rather than painting it onto the albedo', () => {
    // As albedo, the scene's lights lit the sky tint like paint: a night bay glowed pale
    // under a black sky, and a sunset never reached the water.
    const material = createWaterMaterial(true);
    const shader = compiled(material, THREE.ShaderLib.standard.vertexShader, THREE.ShaderLib.standard.fragmentShader);
    expect(shader.fragmentShader).not.toMatch(/diffuseColor\.rgb = mix\(/);
    const reflection = shader.fragmentShader.indexOf('waterFresnel * ');
    const opaque = shader.fragmentShader.indexOf('#include <opaque_fragment>');
    const fog = shader.fragmentShader.indexOf('#include <fog_fragment>');
    // After the lights are summed, before the colour is written out and fogged: the fog
    // then takes far water to the same horizon colour the reflection converged on.
    expect(reflection).toBeGreaterThan(shader.fragmentShader.indexOf('vec3 totalSpecular'));
    expect(opaque).toBeGreaterThan(reflection);
    expect(fog).toBeGreaterThan(opaque);
    expect(shader.fragmentShader.match(/#include <opaque_fragment>/g)?.length).toBe(1);
    // The direct specular — the sun's and the moon's glitter path — is added back
    // unmixed, so a grazing sunset view keeps it.
    expect(shader.fragmentShader).toMatch(/\)\s*\+ totalSpecular;/);
    material.dispose();
  });

  it('patches every hook it relies on in the installed three.js shader', () => {
    // A hook that is missing from the real shader is a replace() that silently does
    // nothing: the water would compile, and simply stop reflecting or rippling.
    const material = createWaterMaterial(true);
    const shader = compiled(material, THREE.ShaderLib.standard.vertexShader, THREE.ShaderLib.standard.fragmentShader);
    expect(shader.fragmentShader).toContain('float waterGrazing');
    expect(shader.fragmentShader).toContain('vec3 waterN');
    expect(shader.fragmentShader).toContain('waterFresnel');
    expect(shader.vertexShader).toContain('vWaterFacing = ');
    material.dispose();
  });

  it('reflects whatever sky it is handed, through the uniform the shader was bound to', () => {
    const material = createWaterMaterial(false);
    const shader = compiled(material, STANDARD_VERTEX, STANDARD_FRAGMENT);
    const horizon = new THREE.Color(0xd97a4d);
    const zenith = new THREE.Color(0x3a5f85);
    setWaterSky(material, { ...sceneLighting(18), horizonColor: horizon, zenithColor: zenith });
    expect((shader.uniforms.uWaterHorizon.value as THREE.Color).getHex()).toBe(0xd97a4d);
    expect((shader.uniforms.uWaterZenith.value as THREE.Color).getHex()).toBe(0x3a5f85);
    // Copied, not aliased: a later sky state must not reach in through the caller's object.
    expect(shader.uniforms.uWaterHorizon.value).not.toBe(horizon);
    material.dispose();
  });

  it('mirrors the clouds where the dome draws them, by one more look at the wave-tier water only', () => {
    const material = createWaterMaterial(true);
    const shader = compiled(material, THREE.ShaderLib.standard.vertexShader, THREE.ShaderLib.standard.fragmentShader);
    expect(shader.fragmentShader).toContain('waterSky = mix( waterSky, uWaterCloud');
    expect(shader.vertexShader).toContain('vWaterWorld = ');
    expect(shader.uniforms.uWaterCloudMap.value).toBe(getCloudTexture());
    // Drifting with the dome's, off the same clock, or a cloud and its reflection part.
    setWaterAnimationTime(material, 900);
    expect((shader.uniforms.uWaterCloudDrift.value as THREE.Vector4).toArray()).toEqual(cloudDrift(900, new THREE.Vector4()).toArray());
    material.dispose();
  });

  it('mirrors as many clouds as the weather has', () => {
    const material = createWaterMaterial(true);
    const shader = compiled(material, STANDARD_VERTEX, STANDARD_FRAGMENT);
    expect(shader.uniforms.uWaterCloudEdge.value).toBe(FAIR_COVER_EDGE);
    setWaterSky(material, { ...sceneLighting(12), cloudCover: 1 });
    expect(shader.uniforms.uWaterCloudEdge.value).toBe(cloudEdge(1));
    material.dispose();
  });

  it('mirrors dark clouds at night', () => {
    const material = createWaterMaterial(true);
    const shader = compiled(material, STANDARD_VERTEX, STANDARD_FRAGMENT);
    const brightness = (hour: number) => {
      setWaterSky(material, sceneLighting(hour));
      const { r, g, b } = shader.uniforms.uWaterCloud.value as THREE.Color;
      return (r + g + b) / 3;
    };
    expect(brightness(0)).toBeLessThan(brightness(12) * 0.25);
    material.dispose();
  });

  it('keeps each water material on its own sky, so two worlds at two hours do not share one', () => {
    const preview = createWaterMaterial(true);
    const game = createWaterMaterial(true);
    setWaterSky(preview, { ...sceneLighting(12), horizonColor: new THREE.Color(0x9db9c6), zenithColor: new THREE.Color(0x4a80b5) });
    setWaterSky(game, { ...sceneLighting(12), horizonColor: new THREE.Color(0x050a18), zenithColor: new THREE.Color(0x010412) });
    const previewShader = compiled(preview, STANDARD_VERTEX, STANDARD_FRAGMENT);
    const gameShader = compiled(game, STANDARD_VERTEX, STANDARD_FRAGMENT);
    expect((previewShader.uniforms.uWaterHorizon.value as THREE.Color).getHex()).toBe(0x9db9c6);
    expect((gameShader.uniforms.uWaterHorizon.value as THREE.Color).getHex()).toBe(0x050a18);
    preview.dispose();
    game.dispose();
  });

  it('gives water its own program cache key, so the bias and the waves are not shared away', () => {
    const water = createWaterMaterial(true);
    const foam = createShorelineFoamMaterial();
    expect(water.customProgramCacheKey!()).not.toBe(new THREE.MeshStandardMaterial().customProgramCacheKey!());
    expect(foam.customProgramCacheKey!()).not.toBe(water.customProgramCacheKey!());
    water.dispose();
    foam.dispose();
  });

  it('washes the shoreline foam along the shore instead of ringing it with a constant band', () => {
    const material = createShorelineFoamMaterial();
    expect(material.vertexColors).toBe(true);
    expect(material.depthWrite).toBe(false);
    const shader = compiled(material, STANDARD_VERTEX, STANDARD_FRAGMENT);
    expect(shader.fragmentShader).toContain('diffuseColor.a *=');
    setWaterAnimationTime(material, 4);
    expect(shader.uniforms.uWaterTime.value).toBe(4);
    material.dispose();
  });

  it('lights the shore by the hour, so foam does not shine white round a night bay', () => {
    for (const material of [createShorelineFoamMaterial(), createShallowsMaterial()]) {
      setWaterSky(material, sceneLighting(12));
      for (const channel of material.color.toArray()) expect(channel).toBeCloseTo(1, 5);
      setWaterSky(material, sceneLighting(0));
      for (const channel of material.color.toArray()) {
        expect(channel).toBeGreaterThan(0.05);
        expect(channel).toBeLessThan(0.35);
      }
      material.dispose();
    }
  });

  it('leaves a material it did not make alone', () => {
    const plain = new THREE.MeshBasicMaterial();
    expect(() => setWaterAnimationTime(plain, 5)).not.toThrow();
    expect(() => setWaterSky(plain, { ...sceneLighting(12), horizonColor: new THREE.Color(), zenithColor: new THREE.Color() })).not.toThrow();
    const foam = createShorelineFoamMaterial();
    // The foam is lit by the sky and reflects none of it.
    expect(() => setWaterSky(foam, { ...sceneLighting(12), horizonColor: new THREE.Color(), zenithColor: new THREE.Color() })).not.toThrow();
    plain.dispose();
    foam.dispose();
  });

  it('pushes the renderer anisotropy limit onto both shared detail maps', () => {
    setWorldTextureAnisotropy(8);
    const water = createWaterMaterial(true);
    expect((water.normalMap as THREE.Texture).anisotropy).toBe(8);
    expect((landuseMaterialOptions('park').normalMap as THREE.Texture).anisotropy).toBe(8);
    water.dispose();
  });
});
