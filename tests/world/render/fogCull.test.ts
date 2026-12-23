import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { applyFogCull, EDGE_REACH, fogCullEntry, fogOpaqueDepth } from '@/world/render/fogCull';
import { ROAD_EDGE_FADE } from '@/world/roads/roadStyle';

/** A 100m square of ground centred at (x, z). */
function tile(x: number, z: number): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(100, 100).rotateX(-Math.PI / 2).translate(x, 0, z);
  return new THREE.Mesh(geometry);
}

describe('fog culling', () => {
  const fog = new THREE.FogExp2(0xffffff, 0.0025);
  const opaque = fogOpaqueDepth(fog);

  it('puts the opaque depth where under 0.2% of a colour is left', () => {
    expect(opaque).toBeCloseTo(1_000, 6);
    expect(Math.exp(-((fog.density * opaque) ** 2))).toBeLessThan(0.002);
    expect(fogOpaqueDepth(null)).toBe(Infinity);
    expect(fogOpaqueDepth(new THREE.Fog(0xffffff, 10, 700))).toBe(700);
  });

  it('hides what lies wholly past it in view depth, and nothing nearer', () => {
    const camera = new THREE.PerspectiveCamera(95, 16 / 9, 0.1, 2_500);
    camera.position.set(0, 2, 0);
    camera.lookAt(0, 2, -1);
    camera.updateMatrixWorld();
    const ahead = tile(0, -500);
    const farAhead = tile(0, -1_200);
    const straddling = tile(0, -1_020);
    const behind = tile(0, 1_500);
    // Off to the side and far away, but at a view depth of only 600m: fog goes by depth.
    const aside = tile(-1_400, -600);
    const entries = [ahead, farAhead, straddling, behind, aside].map((mesh) => fogCullEntry(mesh));
    applyFogCull(entries, camera, fog);
    expect(ahead.visible).toBe(true);
    expect(farAhead.visible).toBe(false);
    expect(straddling.visible).toBe(true);
    expect(aside.visible).toBe(true);
    // Behind the camera is the frustum's business; a negative depth is never past the fog.
    expect(behind.visible).toBe(true);
  });

  it('leaves the roads\' edges out past their own reach, faded out by then, whatever the budget', () => {
    const camera = new THREE.PerspectiveCamera();
    camera.updateMatrixWorld();
    const near = tile(0, -(EDGE_REACH + 40));
    const far = tile(0, -(EDGE_REACH + 60));
    const entries = [near, far].map((mesh) => fogCullEntry(mesh, 'edges'));
    applyFogCull(entries, camera, null);
    expect([near.visible, far.visible]).toEqual([true, false]);
    expect(ROAD_EDGE_FADE[1]).toBeLessThan(EDGE_REACH);
  });

  it('shows everything again when the fog clears', () => {
    const camera = new THREE.PerspectiveCamera();
    camera.updateMatrixWorld();
    const far = tile(0, -5_000);
    const entries = [fogCullEntry(far)];
    applyFogCull(entries, camera, fog);
    expect(far.visible).toBe(false);
    applyFogCull(entries, camera, null);
    expect(far.visible).toBe(true);
  });

  it('gives up the fine layers past their reach, but no tunnel from inside one', () => {
    const camera = new THREE.PerspectiveCamera(95, 16 / 9, 0.1, 2_500);
    camera.position.set(0, 2, 0);
    camera.lookAt(0, 2, -1);
    camera.updateMatrixWorld();
    const [near, far, lines, plain] = [tile(0, -200), tile(0, -500), tile(0, -500), tile(0, -500)];
    const entries = [fogCullEntry(near, 'tube'), fogCullEntry(far, 'tube'), fogCullEntry(lines, 'lines'), fogCullEntry(plain)];
    const shown = () => [near, far, lines, plain].map((mesh) => mesh.visible);
    applyFogCull(entries, camera, fog);
    expect(shown()).toEqual([true, true, true, true]);
    applyFogCull(entries, camera, fog, 300);
    expect(shown()).toEqual([true, false, false, true]);
    camera.position.set(0, 0, -200);
    camera.updateMatrixWorld();
    applyFogCull(entries, camera, fog, 200);
    expect(shown()).toEqual([true, true, false, true]);
  });

  it('shows the inside of a tunnel only while a mouth is in view, and says when it is back', () => {
    const camera = new THREE.PerspectiveCamera(95, 16 / 9, 0.1, 2_500);
    camera.position.set(0, 2, 0);
    camera.lookAt(0, 2, -1);
    camera.updateMatrixWorld();
    const tube = tile(0, -200);
    const entries = [fogCullEntry(tube, 'tube')];
    const ahead = new THREE.Sphere(new THREE.Vector3(0, 0, -100), 5);
    const behind = new THREE.Sphere(new THREE.Vector3(0, 0, 100), 5);
    expect(applyFogCull(entries, camera, fog, Infinity, [behind])).toBe(false);
    expect(tube.visible).toBe(false);
    expect(applyFogCull(entries, camera, fog, Infinity, [behind, ahead])).toBe(true);
    expect(tube.visible).toBe(true);
    expect(applyFogCull(entries, camera, fog, Infinity, [ahead])).toBe(false);
    camera.position.set(0, 0, -200);
    camera.updateMatrixWorld();
    applyFogCull(entries, camera, fog, Infinity, []);
    expect(tube.visible).toBe(true);
  });
});
