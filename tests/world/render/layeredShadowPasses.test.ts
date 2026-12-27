import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  installLayeredShadowPasses, installStaticShadowCache, markStaticShadowCaster, SHADOW_ONLY_LAYER, STATIC_SHADOW_MAX_REUSE, STATIC_SHADOW_SLICES,
} from '@/world/render/layeredShadowPasses';

const shadowOnly = 1 << SHADOW_ONLY_LAYER;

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
  const spot = new THREE.SpotLight(0xffffff, 1);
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
    expect(calls).toEqual([{ lights: ['sun', 'other'], cameraMask: 1 | shadowOnly, needsUpdate: true }]);
  });

  it('draws each layered light with the camera on its shadow camera\'s layers, then puts them back', () => {
    const { map, calls } = fakeShadowMap();
    installLayeredShadowPasses(map);
    const camera = new THREE.PerspectiveCamera();
    camera.layers.enable(5);
    const mainMask = camera.layers.mask;
    map.render([light('sun'), light('lamp-0', 3), light('lamp-1', 3)], new THREE.Scene(), camera);
    expect(calls).toEqual([
      // The sun by whatever the main camera sees, and what only casts; a lamp by neither.
      { lights: ['sun'], cameraMask: mainMask | shadowOnly, needsUpdate: true },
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

  it('draws no pass for a light that is out, and catches its map up when it comes on', () => {
    const { map, calls } = fakeShadowMap();
    installLayeredShadowPasses(map);
    const lamp = light('lamp', 3) as THREE.SpotLight;
    lamp.intensity = 0;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    // Once, out or not: the programs sample its map, and WebGL refuses a draw without one.
    map.render([lamp], scene, camera);
    expect(calls.map((call) => call.lights)).toEqual([['lamp']]);
    lamp.shadow.map = new THREE.WebGLRenderTarget(1, 1);
    calls.length = 0;
    map.needsUpdate = true;
    map.render([light('sun'), lamp], scene, camera);
    expect(calls.map((call) => call.lights)).toEqual([['sun']]);
    // Nothing has moved since, but its map is from before the pass it missed.
    lamp.intensity = 5;
    map.render([lamp], scene, camera);
    expect(calls[1]).toMatchObject({ lights: ['lamp'], needsUpdate: true });
    map.render([lamp], scene, camera);
    expect(calls[2]).toMatchObject({ needsUpdate: false });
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

describe('installStaticShadowCache', () => {
  /** A renderer whose shadow pass records what each call drew, and whether it was cleared
   * first (three clears a map as it starts on it); its sun gets a map on the first pass. */
  function fakeRenderer() {
    const passes: Array<{ lights: string[]; drew: string[]; cleared: boolean }> = [];
    const copies: Array<[string, string]> = [];
    let cleared = false;
    /** What the frame is drawn into, and what the chip would draw into. */
    const target = new THREE.WebGLRenderTarget(8, 8);
    let bound: unknown = target;
    const renderer = {
      shadowMap: {
        enabled: true,
        autoUpdate: false,
        needsUpdate: true,
        type: THREE.PCFShadowMap as THREE.ShadowMapType,
        // The camera goes unread here: three's pass takes it, so the cache passes it on.
        render: ((lights: THREE.Light[], scene: THREE.Scene) => {
          if (!renderer.shadowMap.needsUpdate) return;
          for (const light of lights) {
            const shadow = (light as THREE.DirectionalLight).shadow;
            if (!shadow.map) {
              shadow.map = new THREE.WebGLRenderTarget(64, 64, { depthTexture: new THREE.DepthTexture(64, 64) });
              shadow.map.depthTexture!.name = `${light.name}.map`;
            }
            cleared = false;
            renderer.clear();
            passes.push({ lights: [light.name], drew: scene.children.filter((child) => child.visible).map((child) => child.name), cleared });
          }
          renderer.shadowMap.needsUpdate = false;
        }) as (lights: THREE.Light[], scene: THREE.Scene, camera: THREE.Camera) => void,
      },
      clear() {
        cleared = true;
      },
      copyTextureToTexture(src: THREE.Texture, dst: THREE.Texture) {
        copies.push([src.name || 'cache', dst.name || 'cache']);
        // As three's does: nothing of the render's own is bound after it.
        bound = null;
      },
      initRenderTarget() {},
      getRenderTarget: () => target,
      getActiveCubeFace: () => 0,
      getActiveMipmapLevel: () => 0,
      setRenderTarget(next: unknown) {
        bound = next;
      },
    };
    return { renderer, passes, copies, target, bound: () => bound };
  }

  function sceneWith(...children: Array<[string, boolean]>) {
    const scene = new THREE.Scene();
    for (const [name, still] of children) {
      const object = new THREE.Group();
      object.name = name;
      if (still) markStaticShadowCaster(object);
      scene.add(object);
    }
    return scene;
  }

  function sun() {
    const light = new THREE.DirectionalLight();
    light.name = 'sun';
    light.castShadow = true;
    return light;
  }

  it('draws the city, keeps its depth, then draws what moves over it', () => {
    const { renderer, passes, copies } = fakeRenderer();
    installStaticShadowCache(renderer);
    const scene = sceneWith(['city', true], ['car', false]);
    renderer.shadowMap.render([sun()], scene, new THREE.PerspectiveCamera());
    expect(passes).toEqual([
      { lights: ['sun'], drew: ['city'], cleared: true },
      { lights: ['sun'], drew: ['car'], cleared: false },
    ]);
    expect(copies).toEqual([['sun.map', 'cache']]);
    expect(renderer.shadowMap.needsUpdate).toBe(false);
    // The scene is left as it was.
    expect(scene.children.map((child) => child.parent)).toEqual([scene, scene]);
  });

  it('on a pass where only bodies moved, puts the city back and draws only them', () => {
    const { renderer, passes, copies } = fakeRenderer();
    const cache = installStaticShadowCache(renderer);
    const scene = sceneWith(['city', true], ['car', false]);
    const light = sun();
    const camera = new THREE.PerspectiveCamera();
    renderer.shadowMap.render([light], scene, camera);
    passes.length = 0;
    copies.length = 0;
    renderer.shadowMap.needsUpdate = true;
    renderer.shadowMap.render([light], scene, camera);
    expect(passes).toEqual([{ lights: ['sun'], drew: ['car'], cleared: false }]);
    expect(copies).toEqual([['cache', 'sun.map']]);
    expect(cache.counts()).toEqual({ full: 1, cached: 1 });
  });

  it('leaves the frame\'s own target bound where no pass follows the copy', () => {
    const { renderer, target, bound } = fakeRenderer();
    const cache = installStaticShadowCache(renderer);
    cache.setStillOnly(true);
    const scene = sceneWith(['city', true], ['car', false]);
    const light = sun();
    for (let pass = 0; pass < 2; pass += 1) {
      renderer.shadowMap.needsUpdate = true;
      renderer.shadowMap.render([light], scene, new THREE.PerspectiveCamera());
      expect(bound()).toBe(target);
    }
  });

  it('keeps the city through the frames that draw no pass at all', () => {
    // three calls the pass every frame and draws nothing unless asked: those frames are
    // most of them, and each once threw the cache away.
    const { renderer, passes } = fakeRenderer();
    installStaticShadowCache(renderer);
    const scene = sceneWith(['city', true], ['car', false]);
    const light = sun();
    const camera = new THREE.PerspectiveCamera();
    renderer.shadowMap.render([light], scene, camera);
    for (let frame = 0; frame < 5; frame += 1) renderer.shadowMap.render([light], scene, camera);
    passes.length = 0;
    renderer.shadowMap.needsUpdate = true;
    renderer.shadowMap.render([light], scene, camera);
    expect(passes.map((entry) => entry.drew.join())).toEqual(['car']);
  });

  it('draws the city again at once when invalidated, and ahead when it is another or its reuse runs out', () => {
    const { renderer, passes } = fakeRenderer();
    const cache = installStaticShadowCache(renderer);
    const scene = sceneWith(['city', true], ['car', false]);
    const light = sun();
    const camera = new THREE.PerspectiveCamera();
    const pass = () => {
      passes.length = 0;
      renderer.shadowMap.needsUpdate = true;
      renderer.shadowMap.render([light], scene, camera);
      return passes.map((entry) => entry.drew.join());
    };
    expect(pass()).toEqual(['city', 'car']);
    cache.invalidate();
    expect(pass()).toEqual(['city', 'car']);
    // A world swapped in: another root.
    const next = new THREE.Group();
    next.name = 'next-city';
    markStaticShadowCaster(next);
    scene.add(next);
    expect(pass()).toEqual(['car']);
    expect(cache.drawingAhead()).toBe(true);
    pass();
    expect(cache.drawingAhead()).toBe(false);
    const { full } = cache.counts();
    for (let index = 1; index < STATIC_SHADOW_MAX_REUSE; index += 1) pass();
    expect([cache.drawingAhead(), cache.counts().full]).toEqual([false, full]);
    pass();
    expect(cache.drawingAhead()).toBe(true);
  });

  it('draws the still city alone while told to, and the bodies again after', () => {
    const { renderer, passes } = fakeRenderer();
    const cache = installStaticShadowCache(renderer);
    const scene = sceneWith(['city', true], ['car', false]);
    const light = sun();
    const pass = () => {
      passes.length = 0;
      renderer.shadowMap.needsUpdate = true;
      renderer.shadowMap.render([light], scene, new THREE.PerspectiveCamera());
      return passes.map((each) => each.drew);
    };
    cache.setStillOnly(true);
    expect(pass()).toEqual([['city']]);
    // Kept, and only put back.
    expect(pass()).toEqual([]);
    cache.setStillOnly(false);
    expect(pass()).toEqual([['car']]);
  });

  describe('a light that moves on', () => {
    /** A city of `count` boxes round the origin and one far out of the light's sight. */
    function town(count: number) {
      const scene = sceneWith(['city', true], ['car', false]);
      const box = (name: string, x: number) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
        mesh.name = name;
        mesh.castShadow = true;
        mesh.position.x = x;
        scene.children[0].add(mesh);
        return mesh;
      };
      const boxes = Array.from({ length: count }, (_value, index) => box(`box ${index}`, (index % 4) - 2));
      box('far off', 4_000);
      scene.updateMatrixWorld();
      return { scene, boxes };
    }
    function setUp(count: number) {
      const { renderer, passes } = fakeRenderer();
      const cache = installStaticShadowCache(renderer);
      const { scene, boxes } = town(count);
      const light = sun();
      light.position.set(0, 50, 0);
      light.updateMatrixWorld();
      const camera = new THREE.PerspectiveCamera();
      const frame = (ask = false) => {
        passes.length = 0;
        renderer.shadowMap.needsUpdate = ask;
        renderer.shadowMap.render([light], scene, camera);
        return passes.map(({ drew }) => drew);
      };
      frame(true);
      return { cache, light, boxes, frame };
    }
    const there = new THREE.Vector3(3, 50, 0);
    const target = new THREE.Vector3(3, 0, 0);

    it('stays where it is while the city is drawn from its next place, a slice a frame', () => {
      const { cache, light, frame } = setUp(80);
      expect(cache.moveTo(light, there, target)).toBe(true);
      const drawn: string[] = [];
      let frames = 0;
      while (cache.drawingAhead()) {
        expect(light.position.x).toBe(0);
        const [slice, ...rest] = frame();
        frames += 1;
        expect(slice.length).toBeLessThanOrEqual(11);
        drawn.push(...slice);
        // What moves is drawn over the new city as soon as it is up.
        expect(rest).toEqual(cache.drawingAhead() ? [] : [['car']]);
      }
      expect(frames).toBe(STATIC_SHADOW_SLICES);
      expect(new Set(drawn).size).toBe(80);
      expect(drawn).not.toContain('far off');
      expect([light.position.x, light.target.position.x]).toEqual([3, 3]);
      expect(cache.counts().full).toBe(2);
      expect(frame()).toEqual([]);
    });

    it('leaves out what is taken out of the scene meanwhile, and stops when invalidated', () => {
      const { cache, light, boxes, frame } = setUp(80);
      cache.moveTo(light, there, target);
      const drawn = frame().flat();
      const gone = boxes.filter(({ name }) => !drawn.includes(name))[0];
      gone.removeFromParent();
      while (cache.drawingAhead()) drawn.push(...frame().flat());
      expect(drawn).not.toContain(gone.name);
      cache.moveTo(light, new THREE.Vector3(6, 50, 0), target);
      frame();
      cache.invalidate();
      expect(cache.drawingAhead()).toBe(false);
      expect(light.position.x).toBe(3);
      // With no city to show, the caller draws one at once.
      expect(cache.moveTo(light, there, target)).toBe(false);
    });
  });

  it('leaves a pass nobody asked for, and lights it does not cache, as they were', () => {
    const { renderer, passes } = fakeRenderer();
    installStaticShadowCache(renderer);
    const scene = sceneWith(['city', true], ['car', false]);
    const lamp = new THREE.SpotLight();
    lamp.name = 'lamp';
    renderer.shadowMap.render([lamp], scene, new THREE.PerspectiveCamera());
    expect(passes).toEqual([{ lights: ['lamp'], drew: ['city', 'car'], cleared: true }]);
    passes.length = 0;
    renderer.shadowMap.render([sun()], scene, new THREE.PerspectiveCamera());
    expect(passes).toEqual([]);
  });
});
