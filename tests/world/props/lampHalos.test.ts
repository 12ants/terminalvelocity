import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createLampHaloMaterial, createLampHaloMesh, LAMP_HALO_RADIUS, setLampHaloArrivals, setLampHaloLevel } from '@/world/props/lampHalos';
import { roadMeshRenderOrder, type RoadStyleKey } from '@/world/roads/roadStyle';
import { INSPECTION_HIGHLIGHT_RENDER_ORDER } from '@/game/worldInspector';

describe('lamp halos', () => {
  it('adds light without occluding anything, and fades in fog by losing energy', () => {
    const material = createLampHaloMaterial(new THREE.Color(1, 0.7, 0.35));
    expect(material.blending).toBe(THREE.AdditiveBlending);
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.depthTest).toBe(true);
    expect(material.fog).toBe(true);
    // The fog uniforms the renderer refreshes have to be declared, or refreshing throws.
    expect(material.uniforms.fogDensity).toBeDefined();
    expect(material.fragmentShader).toContain('exp(-fogDensity * fogDensity * vFogDepth * vFogDepth)');
    // The scene renders with a logarithmic depth buffer; a halo without its chunks would
    // depth-test in a different space from everything around it.
    expect(material.vertexShader).toContain('#include <logdepthbuf_vertex>');
    expect(material.fragmentShader).toContain('#include <logdepthbuf_fragment>');
    expect(material.uniforms.uRadius.value).toBe(LAMP_HALO_RADIUS);
  });

  it('keeps its own copy of the colour', () => {
    const color = new THREE.Color(1, 0.5, 0.2);
    const material = createLampHaloMaterial(color);
    color.setRGB(0, 0, 0);
    expect(material.uniforms.uColor.value.r).toBe(1);
  });

  it('is never culled by its unit quad\'s bounds, never casts, and is never hit by the inspector', () => {
    const mesh = createLampHaloMesh(3, new THREE.Color(1, 1, 1));
    expect(mesh.count).toBe(3);
    expect(mesh.frustumCulled).toBe(false);
    expect(mesh.castShadow).toBe(false);
    const hits: THREE.Intersection[] = [];
    mesh.raycast(new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1)), hits);
    expect(hits).toHaveLength(0);
  });

  it('draws nothing while the lamps are off and follows their level once on', () => {
    const mesh = createLampHaloMesh(1, new THREE.Color(1, 1, 1));
    const uniforms = (mesh.material as THREE.ShaderMaterial).uniforms;
    expect(mesh.visible).toBe(false);
    setLampHaloLevel(mesh, 0.5);
    expect([mesh.visible, uniforms.uNight.value]).toEqual([true, 0.5]);
    setLampHaloLevel(mesh, 0);
    expect([mesh.visible, uniforms.uNight.value]).toEqual([false, 0]);
  });

  it('brings each glow up from when its lamp comes in', () => {
    const mesh = createLampHaloMesh(2, new THREE.Color(1, 1, 1));
    const since = mesh.geometry.getAttribute('aSince');
    expect(since.getX(0)).toBeLessThan(-1e5);
    setLampHaloArrivals(mesh, [-Infinity, 12]);
    expect(Number.isFinite(since.getX(0))).toBe(true);
    expect(since.getX(1)).toBe(12);
    expect((mesh.material as THREE.ShaderMaterial).vertexShader).toContain('uTime - aSince');
  });

  it('draws after every road, ground or deck, and before the inspection highlight', () => {
    // Roads blend at full alpha without writing depth, so any road drawn after a halo
    // painted asphalt over its glow, however far behind the light the road was.
    const halo = createLampHaloMesh(1, new THREE.Color(1, 1, 1)).renderOrder;
    const keys: RoadStyleKey[] = ['path', 'pier', 'minor', 'major', 'highway'];
    for (const key of keys) {
      for (const elevated of [false, true]) expect(halo).toBeGreaterThan(roadMeshRenderOrder(key, elevated));
    }
    expect(INSPECTION_HIGHLIGHT_RENDER_ORDER).toBeGreaterThan(halo);
  });
});
