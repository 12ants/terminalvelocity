/**
 * Makes a light's shadow camera layers mean what they say.
 *
 * three's shadow pass decides what to draw into every light's map by testing each object's
 * layers against the *main* camera's, never the shadow camera's own (WebGLShadowMap's
 * renderObject). The lamp lights (lampLightRig.ts) set their shadow cameras to the layer only
 * moving bodies carry, so as to shade the player and the cars and not the city: that setting
 * did nothing, and each of the four lamp passes drew every shadow caster in reach of a 26 m
 * cone again. The city's casters are merged meshes and per-cell batches whose bounds meet any
 * cone, so that was the whole near city four more times, every frame anything moved: measured
 * 2026-12-13 at Nacka by night in a car, 2.1 M of a frame's 3.8 M vertices.
 *
 * Wrapped here, the pass runs once for the lights that keep the default layer (the sun, as
 * before, by the main camera's layers), then once per other layer mask with the main
 * camera's layers set to that mask for the length of the call.
 */
import type * as THREE from 'three';

/** The mask of a camera whose layers were never changed: layer 0 alone. */
const DEFAULT_LAYER_MASK = 1;

type ShadowRender = (lights: THREE.Light[], scene: THREE.Scene, camera: THREE.Camera) => void;

interface ShadowMapLike {
  render: ShadowRender;
  needsUpdate: boolean;
  type: THREE.ShadowMapType;
}

const installed = new WeakSet<object>();

function shadowLayerMask(light: THREE.Light): number {
  // Every light handed to the pass casts, so has a shadow; typed loosely on Light.
  const shadow = (light as THREE.Light & { shadow?: THREE.LightShadow }).shadow;
  return shadow?.camera.layers.mask ?? DEFAULT_LAYER_MASK;
}

export function installLayeredShadowPasses(shadowMap: ShadowMapLike): void {
  if (installed.has(shadowMap)) return;
  installed.add(shadowMap);
  const render = shadowMap.render.bind(shadowMap) as ShadowRender;
  const groups = new Map<number, THREE.Light[]>();
  let lastType = shadowMap.type;
  shadowMap.render = (lights, scene, camera) => {
    // A change of map type is handled once, in a call that sees every light: three
    // recreates the maps of only the lights in the call that notices it.
    if (shadowMap.type !== lastType) {
      lastType = shadowMap.type;
      render(lights, scene, camera);
      return;
    }
    let layered = false;
    for (const light of lights) if (shadowLayerMask(light) !== DEFAULT_LAYER_MASK) layered = true;
    if (!layered) {
      render(lights, scene, camera);
      return;
    }
    for (const group of groups.values()) group.length = 0;
    for (const light of lights) {
      const mask = shadowLayerMask(light);
      let group = groups.get(mask);
      if (!group) groups.set(mask, group = []);
      group.push(light);
    }
    // Each call clears needsUpdate as it ends, which would skip every group after the first.
    const needsUpdate = shadowMap.needsUpdate;
    const cameraMask = camera.layers.mask;
    try {
      for (const [mask, group] of groups) {
        if (!group.length) continue;
        shadowMap.needsUpdate = needsUpdate;
        camera.layers.mask = mask === DEFAULT_LAYER_MASK ? cameraMask : mask;
        render(group, scene, camera);
      }
    } finally {
      camera.layers.mask = cameraMask;
    }
  };
}
