import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { CLOUD_SHADOW_UNIFORMS } from '@/world/render/cloudShadow';
import { createLampLightUniforms } from '@/world/render/shaderLighting';
import { WET_UNIFORMS } from '@/world/render/wetness';
import type { GrassSample } from '@/world/terrain/grassGround';
import { DEFAULT_RENDER_OPTIONS } from '@/world/render/renderOptions';
import { windAt } from '@/world/render/wind';
import { createGrassPatches, MOST_TUFTS } from '@/world/terrain/grassPatches';
import { createGrassLayer, createGrassTuftGeometry, createGrassTuftMaterial, type GrassUniforms } from '@/world/terrain/grassTufts';

describe('createGrassTuftGeometry', () => {
  it('is one small tuft, drawn as often as was gathered', () => {
    const patches = createGrassPatches();
    const geometry = createGrassTuftGeometry(patches);
    // Four blades of two triangles each.
    expect(geometry.getAttribute('position').count).toBe(16);
    expect(geometry.getIndex()!.count).toBe(24);
    expect(geometry.instanceCount).toBe(0);
    // The gathered buffers themselves, not copies.
    expect(geometry.getAttribute('tuftRoot').array).toBe(patches.out.roots);
    expect(geometry.getAttribute('tuftShape').array).toBe(patches.out.shapes);
    expect(geometry.getAttribute('tuftTint').array).toBe(patches.out.tints);
    expect(geometry.getAttribute('tuftRoot').count).toBe(MOST_TUFTS);
    // A normal for three to see, so it does not shade the blades flat; the positions' own buffer.
    expect(geometry.getAttribute('normal')).toBe(geometry.getAttribute('position'));
  });
});

describe('createGrassTuftMaterial', () => {
  it('places and lights the blades in the vertex shader, and leaves a pixel the fog alone', () => {
    const uniforms: GrassUniforms = {
      uSurfaceNoise: { value: new THREE.Texture() }, uGrassReach: { value: 1 }, uGrassSize: { value: 1 }, uGrassLook: { value: new THREE.Vector4(1, 1, 1, 1) }, uGrassBody: { value: new THREE.Vector2() },
      uGrassFull: { value: 1 }, uGrassMiddle: { value: new THREE.Vector2() }, uWind: { value: new THREE.Vector4() }, uWindDrift: { value: new THREE.Vector2() },
    };
    const lamps = createLampLightUniforms();
    const material = createGrassTuftMaterial(uniforms, lamps);
    // Three's own source, so that a chunk it renames fails here.
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
    material.onBeforeCompile(shader as never, null as never);
    expect(shader.vertexShader).toContain('attribute vec3 tuftRoot;');
    expect(shader.vertexShader).not.toContain('#include <begin_vertex>');
    expect(shader.vertexShader).toContain('groundLight(tuftRoot,');
    // Shorter the further from the player.
    expect(shader.vertexShader).toMatch(/float taper = mix\(1\.0, [^;]*fromMiddle[^;]*;[^;]*;\s*float height = taper \*/);
    expect(shader.fragmentShader).not.toContain('lights_');
    expect(shader.fragmentShader).toContain('#include <fog_fragment>');
    expect(shader.uniforms.uGrassReach).toBe(uniforms.uGrassReach);
    expect(shader.uniforms.uGrassSize).toBe(uniforms.uGrassSize);
    expect(shader.uniforms.uWind).toBe(uniforms.uWind);
    // The lamps, the clouds and the wet, by reference: the ground's own.
    expect(shader.uniforms.uLampMap).toBe(lamps.uLampMap);
    expect(shader.uniforms.uCloudShadow).toBe(CLOUD_SHADOW_UNIFORMS.uCloudShadow);
    expect(shader.uniforms.uWetness).toBe(WET_UNIFORMS.uWetness);
    expect(material.side).toBe(THREE.DoubleSide);
    expect(material.transparent).toBe(false);
    expect(material.customProgramCacheKey()).toBe('grassTufts');
  });
});

describe('createGrassLayer', () => {
  const lawn = (_x: number, _z: number, out: GrassSample) => { out.height = 5; out.tuft = 0.2; out.density = 1; out.color.setRGB(0, 1, 0); };
  const cameraAt = (x: number, y: number, z: number) => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(x, y, z);
    camera.rotation.x = -1.2;
    camera.updateMatrixWorld();
    return camera;
  };

  it('is one draw, out of every raycast, and none where nothing grows or the camera is far over it', () => {
    const layer = createGrassLayer(createLampLightUniforms());
    layer.setEnabled(true);
    const { mesh } = layer;
    const hits: THREE.Intersection[] = [];
    mesh.raycast(new THREE.Raycaster(new THREE.Vector3(0, 10, 0), new THREE.Vector3(0, -1, 0)), hits);
    expect(hits).toHaveLength(0);
    expect(mesh.castShadow).toBe(false);

    layer.setGround(lawn);
    const look = (x: number, y: number, z: number) => {
      layer.setFocus(x, z);
      layer.look(cameraAt(x, y, z), 1);
      layer.plant(Infinity);
      layer.look(cameraAt(x, y, z), 1);
      return mesh.visible;
    };
    layer.setFocus(100, 104);
    layer.look(cameraAt(100, 7, 104), 1);
    layer.plant(Infinity);
    expect(layer.pending()).toBe(0);
    expect(look(100, 80, 104)).toBe(false);
    layer.setGround((x, z, out) => { lawn(x, z, out); out.tuft = 0; });
    expect(look(100, 7, 104)).toBe(false);
    layer.dispose();
  });

  it('uploads only the tufts drawn', async () => {
    const layer = createGrassLayer(createLampLightUniforms());
    layer.setEnabled(true);
    layer.setGround(lawn);
    layer.setFocus(0, 0);
    layer.look(cameraAt(0, 7, 0), 1);
    layer.plant(Infinity);
    // Past the time a patch takes to fill in.
    await new Promise((done) => { setTimeout(done, 700); });
    layer.look(cameraAt(0, 7, 0), 1);
    const { geometry } = layer.mesh;
    expect(layer.mesh.visible).toBe(true);
    expect(geometry.instanceCount).toBeGreaterThan(100);
    const root = geometry.getAttribute('tuftRoot') as THREE.InstancedBufferAttribute;
    expect(root.updateRanges).toEqual([{ start: 0, count: geometry.instanceCount * 3 }]);
    const { version } = root;
    layer.look(cameraAt(0, 7, 0), 1);
    expect(root.version).toBe(version);
    layer.dispose();
  });

  it('stands round a walker only, and draws in under one who gets on something', async () => {
    const layer = createGrassLayer(createLampLightUniforms());
    layer.setEnabled(true);
    let asked = 0;
    layer.setGround((x, z, out) => { asked += 1; lawn(x, z, out); });
    layer.setFocus(0, 0);
    layer.look(cameraAt(0, 7, 0), 1);
    layer.plant(Infinity);
    await new Promise((done) => { setTimeout(done, 700); });
    layer.look(cameraAt(0, 7, 0), 1);
    const standing = layer.mesh.geometry.instanceCount;
    expect(standing).toBeGreaterThan(100);

    layer.setOnFoot(false);
    await new Promise((done) => { setTimeout(done, 250); });
    layer.look(cameraAt(0, 7, 0), 1);
    expect(layer.mesh.geometry.instanceCount).toBeLessThan(standing);
    await new Promise((done) => { setTimeout(done, 350); });
    layer.look(cameraAt(0, 7, 0), 1);
    expect(layer.mesh.visible).toBe(false);
    // Driving over a meadow plants nothing.
    const before = asked;
    layer.setFocus(200, 0);
    layer.plant(Infinity);
    expect(asked).toBe(before);

    layer.setOnFoot(true);
    layer.plant(Infinity);
    await new Promise((done) => { setTimeout(done, 700); });
    layer.look(cameraAt(200, 7, 0), 1);
    layer.look(cameraAt(200, 7, 0), 1);
    expect(layer.mesh.visible).toBe(true);
    layer.dispose();
  });

  it('keeps a size given before it was first on', () => {
    const layer = createGrassLayer(createLampLightUniforms());
    layer.setLook({ ...DEFAULT_RENDER_OPTIONS, grassSize: 2 });
    layer.setEnabled(true);
    let furthest = 0;
    layer.setGround((x, z, out) => { furthest = Math.max(furthest, Math.hypot(x, z)); lawn(x, z, out); });
    layer.setFocus(0, 0);
    layer.look(cameraAt(0, 7, 0), 1);
    layer.plant(Infinity);
    expect(furthest).toBeGreaterThan(30);
    layer.dispose();
  });

  it('stands round the player or the camera, and blows at its own speed', () => {
    const lamps = createLampLightUniforms();
    const layer = createGrassLayer(lamps);
    const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: '', fragmentShader: '' };
    layer.mesh.material.onBeforeCompile(shader as never, null as never);
    const asked: number[] = [];
    layer.setEnabled(true);
    layer.setGround((x, z, out) => { asked.push(x); lawn(x, z, out); });
    layer.setFocus(0, 0);
    layer.look(cameraAt(80, 7, 0), 1);
    layer.plant(Infinity);
    expect(Math.max(...asked)).toBeLessThan(25);
    asked.length = 0;
    layer.setLook({ ...DEFAULT_RENDER_OPTIONS, grassOrigin: 'camera', grassWindSpeed: 0.5 });
    layer.plant(Infinity);
    expect(Math.min(...asked)).toBeGreaterThan(55);
    // The blades still part at the player's feet.
    expect(shader.uniforms.uGrassBody.value.x).toBe(0);
    expect(shader.uniforms.uGrassMiddle.value.x).toBe(80);
    layer.setTime(30);
    expect(shader.uniforms.uWind.value.w).toBeCloseTo(windAt(15).flutter);
    layer.dispose();
  });

  it('asks nothing and draws nothing while switched off', () => {
    const layer = createGrassLayer(createLampLightUniforms());
    let asked = 0;
    layer.setGround((x, z, out) => { asked += 1; lawn(x, z, out); });
    layer.setFocus(10, 10);
    layer.look(cameraAt(10, 7, 10), 1);
    layer.plant(Infinity);
    expect(asked).toBe(0);
    expect(layer.mesh.visible).toBe(false);
    layer.setEnabled(true);
    layer.plant(Infinity);
    expect(asked).toBeGreaterThan(0);
    layer.setEnabled(false);
    expect(layer.mesh.visible).toBe(false);
    layer.dispose();
  });
});
