import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { installLayeredShadowPasses } from '@/world/render/layeredShadowPasses';

/** A stand-in for three's WebGLShadowMap: records each render call as three would see it,
 * and clears needsUpdate at the end of every call as three does. */
function fakeShadowMap() {
  const calls: Array<{ lights: string[]; cameraMask: number; needsUpdate: boolean }> = [];
  const map = {
    needsUpdate: true,
    type: THREE.PCFShadowMap as THREE.ShadowMapType,
    render(lights: THREE.Light[], _scene: THREE.Scene, camera: THREE.Camera) {
      calls.push({ lights: lights.map((light) => light.name), cameraMask: camera.layers.mask, needsUpdate: map.needsUpdate });
      map.needsUpdate = false;
    },
  };
  return { map, calls };
}

function light(name: string, layer?: number): THREE.Light {
  const spot = new THREE.SpotLight();
  spot.name = name;
  if (layer !== undefined) spot.shadow.camera.layers.set(layer);
  return spot;
}

describe('installLayeredShadowPasses', () => {
  it('leaves a pass with no layered shadow camera as one call', () => {
    const { map, calls } = fakeShadowMap();
    installLayeredShadowPasses(map);
    const camera = new THREE.PerspectiveCamera();
    map.render([light('sun'), light('other')], new THREE.Scene(), camera);
    expect(calls).toEqual([{ lights: ['sun', 'other'], cameraMask: 1, needsUpdate: true }]);
  });

  it('draws each layered light with the camera on its shadow camera\'s layers, then puts them back', () => {
    const { map, calls } = fakeShadowMap();
    installLayeredShadowPasses(map);
    const camera = new THREE.PerspectiveCamera();
    camera.layers.enable(5);
    const mainMask = camera.layers.mask;
    map.render([light('sun'), light('lamp-0', 3), light('lamp-1', 3)], new THREE.Scene(), camera);
    expect(calls).toEqual([
      // The sun by whatever the main camera sees, as before.
      { lights: ['sun'], cameraMask: mainMask, needsUpdate: true },
      // And the lamps by their own layer, still asked to update though the first call ended.
      { lights: ['lamp-0', 'lamp-1'], cameraMask: 1 << 3, needsUpdate: true },
    ]);
    expect(camera.layers.mask).toBe(mainMask);
    expect(map.needsUpdate).toBe(false);
  });

  it('hands a change of map type every light at once', () => {
    const { map, calls } = fakeShadowMap();
    installLayeredShadowPasses(map);
    map.type = THREE.VSMShadowMap;
    map.render([light('sun'), light('lamp', 3)], new THREE.Scene(), new THREE.PerspectiveCamera());
    expect(calls.map((call) => call.lights)).toEqual([['sun', 'lamp']]);
  });

  it('installs once however often it is asked', () => {
    const { map, calls } = fakeShadowMap();
    installLayeredShadowPasses(map);
    installLayeredShadowPasses(map);
    map.render([light('lamp', 3)], new THREE.Scene(), new THREE.PerspectiveCamera());
    expect(calls).toHaveLength(1);
  });
});

describe('three\'s shadow pass, as the wrapper assumes it', () => {
  it('still tests layers against the main camera, not the shadow camera', () => {
    // If three starts testing the shadow camera's own layers, this wrapper is redundant
    // and can go: the lamp passes would already draw only what moves.
    const source = readFileSync(resolve(process.cwd(), 'node_modules/three/src/renderers/webgl/WebGLShadowMap.js'), 'utf8');
    expect(source).toContain('const visible = object.layers.test( camera.layers );');
  });
});
