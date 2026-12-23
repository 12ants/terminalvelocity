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
import * as THREE from 'three';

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

function hasShadowMap(light: THREE.Light): boolean {
  return !!(light as THREE.Light & { shadow?: THREE.LightShadow }).shadow?.map;
}

export function installLayeredShadowPasses(shadowMap: ShadowMapLike): void {
  if (installed.has(shadowMap)) return;
  installed.add(shadowMap);
  const render = shadowMap.render.bind(shadowMap) as ShadowRender;
  const groups = new Map<number, THREE.Light[]>();
  let lastType = shadowMap.type;
  const lit: THREE.Light[] = [];
  /** Lights whose maps have missed a pass, being out: drawn when they next come on. */
  const stale = new Set<THREE.Light>();
  shadowMap.render = (all, scene, camera) => {
    // A change of map type is handled once, in a call that sees every light: three
    // recreates the maps of only the lights in the call that notices it.
    if (shadowMap.type !== lastType) {
      lastType = shadowMap.type;
      render(all, scene, camera);
      return;
    }
    // A light that is out casts nothing: the four lamp lights stay in the scene by day at
    // intensity 0 (their number is compiled into every program), and each cleared its map
    // and walked the whole scene for casters on every frame anything moved. Not before it has
    // a map, though: the programs sample one for every light that casts, and with none bound
    // WebGL refuses the draw, which left the whole city undrawn by day.
    lit.length = 0;
    let missed = false;
    for (const light of all) {
      if (light.intensity > 0 || !hasShadowMap(light)) {
        lit.push(light);
        if (stale.delete(light)) missed = true;
      } else if (shadowMap.needsUpdate) stale.add(light);
    }
    if (missed) shadowMap.needsUpdate = true;
    const lights = lit;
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

/**
 * The sun's shadow map, split into what stands still and what moves.
 *
 * The shadow map is baked (shadowMap.autoUpdate off), but it is redrawn whole every frame a
 * body moves, and the city is nearly all of what it draws: at Nacka, the sun's pass was 77
 * draws and about 540 k vertices for a car's worth of change. So the city's depth is kept
 * in a second depth texture: when the city or the light has changed (`invalidate`) the pass
 * draws only the scene's static roots, copies their depth aside and draws the rest over it;
 * on a frame when only bodies moved it copies that depth back and draws only the rest.
 *
 * Static is opt-in: a direct child of the scene counts only if it was marked with
 * markStaticShadowCaster, so anything nobody thought about is redrawn every pass, as all of
 * it was before. What it cannot see is a change inside a static root that nothing reports,
 * so the cache is also redrawn at least every STATIC_SHADOW_MAX_REUSE passes.
 */
const STATIC_SHADOW_KEY = 'staticShadowCaster';

/** Passes a cached city depth is reused for at most, as a bound on how long a change nobody
 * reported (a cell faded in, a building swapped into the near tier) can go unshadowed:
 * about half a second at 60 fps. */
export const STATIC_SHADOW_MAX_REUSE = 30;

/** Marks a direct child of the scene as part of the still city for the sun's shadow cache. */
export function markStaticShadowCaster(object: THREE.Object3D): void {
  object.userData[STATIC_SHADOW_KEY] = true;
}

function isStaticShadowCaster(object: THREE.Object3D): boolean {
  return object.userData[STATIC_SHADOW_KEY] === true;
}

export interface StaticShadowCache {
  /** The still city or the light changed: the next pass draws the city again. */
  invalidate(): void;
  /** Only the still city, and nothing copied aside for the bodies to be drawn over: for when
   * their shadows are not worth a pass a frame. Ask for a pass after changing it. */
  setStillOnly(stillOnly: boolean): void;
  /** Passes drawn in full and from the cache since install, for diagnostics. */
  counts(): { full: number; cached: number };
  dispose(): void;
}

interface CacheRenderer {
  shadowMap: ShadowMapLike & { enabled: boolean; autoUpdate: boolean };
  clear: (color?: boolean, depth?: boolean, stencil?: boolean) => void;
  copyTextureToTexture: THREE.WebGLRenderer['copyTextureToTexture'];
  initRenderTarget: (target: THREE.WebGLRenderTarget) => void;
}

interface CachedLight {
  map: THREE.RenderTarget;
  depth: THREE.WebGLRenderTarget;
  reused: number;
  roots: THREE.Object3D[];
}

const cacheOf = new WeakMap<object, StaticShadowCache>();

/** The cache installed on this shadow map, if any. */
export function staticShadowCacheOf(shadowMap: object): StaticShadowCache | null {
  return cacheOf.get(shadowMap) ?? null;
}

function cacheableLight(light: THREE.Light, type: THREE.ShadowMapType): boolean {
  const shadow = (light as THREE.Light & { shadow?: THREE.LightShadow }).shadow;
  // VSM blurs the map after drawing it, so a depth copied back would be blurred twice; a
  // point light's map is a cube. Neither is what the game draws.
  return (light as THREE.DirectionalLight).isDirectionalLight === true
    && type !== THREE.VSMShadowMap
    && !!shadow && shadow.camera.layers.mask === DEFAULT_LAYER_MASK;
}

/**
 * Installs the cache on `renderer.shadowMap`, over whatever render it has (the layered
 * passes above, if installed first). Lights it does not cache go through as before.
 */
export function installStaticShadowCache(renderer: CacheRenderer): StaticShadowCache {
  const shadowMap = renderer.shadowMap;
  const existing = cacheOf.get(shadowMap);
  if (existing) return existing;
  const render = shadowMap.render.bind(shadowMap) as ShadowRender;
  const cached = new Map<THREE.Light, CachedLight>();
  let valid = false;
  let stillOnly = false;
  let lastType = shadowMap.type;
  let full = 0;
  let reusedCount = 0;
  /** What a pass of only the moving roots is handed as its scene: never added to one. */
  const moving = new THREE.Object3D();
  const still = new THREE.Object3D();
  const others: THREE.Light[] = [];
  const cacheable: THREE.Light[] = [];

  const withoutClear = (draw: () => void) => {
    const clear = renderer.clear;
    renderer.clear = () => {};
    try {
      draw();
    } finally {
      renderer.clear = clear;
    }
  };

  const depthTargetFor = (light: THREE.Light, map: THREE.RenderTarget, entry: CachedLight | undefined) => {
    if (entry && entry.map === map && entry.depth.width === map.width && entry.depth.height === map.height) return entry.depth;
    entry?.depth.dispose();
    const depthTexture = new THREE.DepthTexture(map.width, map.height, map.depthTexture?.type ?? THREE.UnsignedIntType);
    depthTexture.format = THREE.DepthFormat;
    const depth = new THREE.WebGLRenderTarget(map.width, map.height, { depthTexture });
    depth.texture.name = `${light.name}.staticShadowCache`;
    renderer.initRenderTarget(depth);
    return depth;
  };

  shadowMap.render = (lights, scene, camera) => {
    const needsUpdate = shadowMap.needsUpdate;
    // three calls this every frame, drawing nothing unless asked: a frame without a pass
    // keeps the cache, and only a map switched off or of another type loses it.
    if (!shadowMap.enabled || shadowMap.type !== lastType) {
      lastType = shadowMap.type;
      valid = false;
      render(lights, scene, camera);
      return;
    }
    if (!shadowMap.autoUpdate && !needsUpdate) return;
    others.length = 0;
    cacheable.length = 0;
    for (const light of lights) (cacheableLight(light, shadowMap.type) ? cacheable : others).push(light);
    if (!cacheable.length) {
      render(lights, scene, camera);
      return;
    }
    if (others.length) {
      render(others, scene, camera);
      // Each call ends by clearing needsUpdate; the cached lights still need theirs.
      shadowMap.needsUpdate = needsUpdate;
    }

    still.children = [];
    moving.children = [];
    for (const child of scene.children) (isStaticShadowCaster(child) ? still.children : moving.children).push(child);
    for (const light of cacheable) {
      const shadow = (light as THREE.DirectionalLight).shadow;
      const entry = cached.get(light);
      const map = shadow.map;
      const reusable = valid && !!entry && !!map && entry.map === map
        && entry.reused < STATIC_SHADOW_MAX_REUSE && sameRoots(entry.roots, still.children);
      if (reusable) {
        renderer.copyTextureToTexture(entry.depth.depthTexture!, map.depthTexture!);
        entry.reused += 1;
        reusedCount += 1;
        shadowMap.needsUpdate = needsUpdate;
        withoutClear(() => render([light], moving as THREE.Scene, camera));
        continue;
      }
      // The still city alone, cleared first as three always clears; then kept.
      shadowMap.needsUpdate = needsUpdate;
      render([light], still as THREE.Scene, camera);
      full += 1;
      if (stillOnly) continue;
      const drawn = shadow.map;
      if (drawn?.depthTexture) {
        const depth = depthTargetFor(light, drawn, entry);
        renderer.copyTextureToTexture(drawn.depthTexture, depth.depthTexture!);
        cached.set(light, { map: drawn, depth, reused: 0, roots: [...still.children] });
      }
      shadowMap.needsUpdate = needsUpdate;
      withoutClear(() => render([light], moving as THREE.Scene, camera));
    }
    valid = !stillOnly;
    still.children = [];
    moving.children = [];
    shadowMap.needsUpdate = false;
  };

  const cache: StaticShadowCache = {
    invalidate() {
      valid = false;
    },
    setStillOnly(next) {
      if (next === stillOnly) return;
      stillOnly = next;
      valid = false;
    },
    counts: () => ({ full, cached: reusedCount }),
    dispose() {
      for (const entry of cached.values()) entry.depth.dispose();
      cached.clear();
      valid = false;
    },
  };
  cacheOf.set(shadowMap, cache);
  return cache;
}

/** Whether the scene's static roots are the ones the cache was drawn from: a world swapped
 * in or a group added is a different city. */
function sameRoots(drawn: readonly THREE.Object3D[], now: readonly THREE.Object3D[]): boolean {
  if (drawn.length !== now.length) return false;
  for (let index = 0; index < drawn.length; index += 1) if (drawn[index] !== now[index]) return false;
  return true;
}
