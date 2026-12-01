import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createCrtTelevisionModel } from '@/game/crtTelevision/crtTelevisionModel';

const size = (object: THREE.Object3D) => new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());

describe('createCrtTelevisionModel', () => {
  it('is the size of a small CRT, centred on its body', () => {
    const { group } = createCrtTelevisionModel(null);
    const box = new THREE.Box3().setFromObject(group);
    const extent = size(group);
    expect(extent.x).toBeCloseTo(0.5, 1);
    expect(extent.y).toBeCloseTo(0.42, 1);
    expect(extent.z).toBeCloseTo(0.45, 1);
    expect(Math.abs(extent.x - 0.5)).toBeLessThan(0.02);
    expect(Math.abs(extent.y - 0.42)).toBeLessThan(0.02);
    expect(Math.abs(extent.z - 0.45)).toBeLessThan(0.02);
    expect(box.min.y).toBeCloseTo(-0.21, 2);
  });

  it('puts the screen on the front, 4:3', () => {
    const { group, screen } = createCrtTelevisionModel(null);
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(screen);
    const extent = box.getSize(new THREE.Vector3());
    expect(screen.name).toBe('crt-screen');
    expect(box.max.z).toBeGreaterThan(0.225);
    expect(extent.x / extent.y).toBeCloseTo(4 / 3, 1);
  });

  it('screen shader samples the clip', () => {
    const texture = new THREE.Texture();
    const { screen } = createCrtTelevisionModel(texture);
    const material = screen.material as THREE.ShaderMaterial;
    expect(material.uniforms.map.value).toBe(texture);
  });

  // The scene renders with a logarithmic depth buffer: a shader that does not write that
  // depth loses the depth test to the shell behind it, and the screen draws as nothing.
  it('screen writes the scene\'s logarithmic depth', () => {
    const { screen } = createCrtTelevisionModel(null);
    const material = screen.material as THREE.ShaderMaterial;
    expect(material.vertexShader).toContain('#include <logdepthbuf_pars_vertex>');
    expect(material.vertexShader).toContain('#include <logdepthbuf_vertex>');
    expect(material.fragmentShader).toContain('#include <logdepthbuf_pars_fragment>');
    expect(material.fragmentShader).toContain('#include <logdepthbuf_fragment>');
  });

  it('dispose frees every geometry and material', () => {
    const model = createCrtTelevisionModel(null);
    const freed: Array<ReturnType<typeof vi.spyOn>> = [];
    model.group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      freed.push(vi.spyOn(child.geometry, 'dispose'));
      for (const material of [child.material].flat()) freed.push(vi.spyOn(material, 'dispose'));
    });
    expect(freed.length).toBeGreaterThan(4);
    model.dispose();
    for (const spy of freed) expect(spy).toHaveBeenCalled();
  });
});
