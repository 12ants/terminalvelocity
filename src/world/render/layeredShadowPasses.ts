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

/**
 * What casts a shadow and is never seen (buildingShadows.ts): on this layer alone, which no
 * camera looks at. three decides what a light draws by the main camera's layers, so the sun's
 * pass has it added to them.
 */
export const SHADOW_ONLY_LAYER = 30;
const SHADOW_ONLY_MASK = 1 << SHADOW_ONLY_LAYER;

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
  const renderSeen = shadowMap.render.bind(shadowMap) as ShadowRender;
  const render: ShadowRender = (lights, scene, camera) => {
    const { mask } = camera.layers;
    // A lamp's pass is given its own layer below, and the city stays out of it.
    if (mask & DEFAULT_LAYER_MASK) camera.layers.mask = mask | SHADOW_ONLY_MASK;
    try {
      renderSeen(lights, scene, camera);
    } finally {
      camera.layers.mask = mask;
    }
  };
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
 *
 * Drawing the city again is up to as much as the picture itself, and a driver's frustum moves
 * on several times a second, as the sun does: one frame in seven was half as heavy again as
 * those round it, which is a stutter however fast the rest are. So a light that moves on
 * (`moveTo`), and a cache that has grown old, are drawn ahead: the next city goes into a depth
 * of its own, a slice of its casters a frame, while the last one stays on screen, and light and
 * depth change places together once it is whole.
 */
const STATIC_SHADOW_KEY = 'staticShadowCaster';

/** Passes a cached city depth is reused for at most, as a bound on how long a change nobody
 * reported (a cell faded in, a building swapped into the near tier) can go unshadowed:
 * about half a second at 60 fps. */
export const STATIC_SHADOW_MAX_REUSE = 30;

/** Frames the next city's depth is drawn over. */
export const STATIC_SHADOW_SLICES = 8;
/** What a draw costs beside its triangles, in triangles: how the slices are made even. */
const DRAW_WEIGHT = 500;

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
  /** The light is to stand at `position`, looking at `target`, once the city has been drawn
   * from there, over the next frames; the light is moved then, not before. False when there is
   * no city to show meanwhile: move the light and invalidate. Asked for while another is being
   * drawn (`drawingAhead`), it is passed over. */
  moveTo(light: THREE.DirectionalLight, position: THREE.Vector3, target: THREE.Vector3): boolean;
  /** Whether a city is being drawn ahead. */
  drawingAhead(): boolean;
  /** Only the still city, with no bodies drawn over it: for when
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
  getRenderTarget: THREE.WebGLRenderer['getRenderTarget'];
  getActiveCubeFace: THREE.WebGLRenderer['getActiveCubeFace'];
  getActiveMipmapLevel: THREE.WebGLRenderer['getActiveMipmapLevel'];
  setRenderTarget: THREE.WebGLRenderer['setRenderTarget'];
}

interface CachedLight {
  map: THREE.RenderTarget;
  depth: THREE.WebGLRenderTarget;
  reused: number;
  roots: THREE.Object3D[];
  /** The target the next city is drawn into: the last one's, once there has been one. */
  spare: THREE.WebGLRenderTarget | null;
}

/** A city being drawn ahead, and from where. */
interface Ahead {
  light: THREE.DirectionalLight;
  position: THREE.Vector3;
  target: THREE.Vector3;
  roots: THREE.Object3D[];
  /** What is still to be drawn, in slices of about the same weight; null until the first
   * frame, whose scene it is read from. */
  slices: THREE.Object3D[][] | null;
  cleared: boolean;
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
  let ahead: Ahead | null = null;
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

  const newDepthTarget = (light: THREE.Light, map: THREE.RenderTarget) => {
    const depthTexture = new THREE.DepthTexture(map.width, map.height, map.depthTexture?.type ?? THREE.UnsignedIntType);
    depthTexture.format = THREE.DepthFormat;
    const depth = new THREE.WebGLRenderTarget(map.width, map.height, { depthTexture });
    depth.texture.name = `${light.name}.staticShadowCache`;
    renderer.initRenderTarget(depth);
    return depth;
  };

  const depthTargetFor = (light: THREE.Light, map: THREE.RenderTarget, entry: CachedLight | undefined) => {
    if (entry && entry.map === map && entry.depth.width === map.width && entry.depth.height === map.height) return entry.depth;
    entry?.depth.dispose();
    entry?.spare?.dispose();
    return newDepthTarget(light, map);
  };

  /** Runs `draw` with the light where the next city is drawn from, and puts it back. */
  const fromAhead = ({ light, position, target }: Ahead, draw: () => void) => {
    _lightWas.copy(light.matrixWorld);
    _targetWas.copy(light.target.matrixWorld);
    light.matrixWorld.setPosition(position);
    light.target.matrixWorld.setPosition(target);
    try {
      draw();
    } finally {
      light.matrixWorld.copy(_lightWas);
      light.target.matrixWorld.copy(_targetWas);
      light.shadow.updateMatrices(light);
    }
  };

  /** Draws the next slice of the city ahead. True once it is whole. */
  const drawAhead = (work: Ahead, entry: CachedLight, scene: THREE.Scene, camera: THREE.Camera): boolean => {
    const { light } = work;
    const { shadow } = light;
    const spare = entry.spare ??= newDepthTarget(light, entry.map);
    fromAhead(work, () => {
      if (!work.slices) {
        shadow.updateMatrices(light);
        work.roots = scene.children.filter(isStaticShadowCaster);
        work.slices = slicesOf(work.roots, shadow.getFrustum());
      }
      still.children = (work.slices.shift() ?? []).filter((object) => isIn(object, scene));
      const shown = shadow.map;
      shadow.map = spare as typeof shadow.map;
      shadowMap.needsUpdate = true;
      const draw = () => render([light], still as THREE.Scene, camera);
      try {
        if (work.cleared) withoutClear(draw);
        else draw();
        work.cleared = true;
      } finally {
        shadow.map = shown;
        still.children = [];
      }
    });
    return !work.slices!.length;
  };

  /** The city drawn ahead takes the last one's place, and the light stands where it was
   * drawn from. */
  const showAhead = (work: Ahead, entry: CachedLight) => {
    const { light, position, target } = work;
    light.position.copy(position);
    light.target.position.copy(target);
    light.updateMatrixWorld();
    light.target.updateMatrixWorld();
    light.shadow.updateMatrices(light);
    [entry.depth, entry.spare] = [entry.spare!, entry.depth];
    entry.reused = 0;
    entry.roots = work.roots;
    full += 1;
  };

  const usable = (light: THREE.Light): CachedLight | null => {
    const entry = cached.get(light);
    return valid && entry && entry.map === (light as THREE.DirectionalLight).shadow.map ? entry : null;
  };

  shadowMap.render = (lights, scene, camera) => {
    let { needsUpdate } = shadowMap;
    // three calls this every frame, drawing nothing unless asked: a frame without a pass
    // keeps the cache, and only a map switched off or of another type loses it.
    if (!shadowMap.enabled || shadowMap.type !== lastType) {
      lastType = shadowMap.type;
      valid = false;
      ahead = null;
      render(lights, scene, camera);
      return;
    }
    // Not in a render of something else (a body's silhouette), which has none of the city.
    if (ahead && lights.includes(ahead.light)) {
      const work = ahead;
      const entry = usable(work.light);
      if (!entry) ahead = null;
      else if (drawAhead(work, entry, scene, camera)) {
        showAhead(work, entry);
        ahead = null;
        needsUpdate = true;
      }
      shadowMap.needsUpdate = needsUpdate;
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
      if (valid && entry && map && entry.map === map) {
        // Another city, or one kept long enough: drawn ahead, from where the light stands.
        if (!ahead && (entry.reused >= STATIC_SHADOW_MAX_REUSE || !sameRoots(entry.roots, still.children))) {
          const { position, target } = light as THREE.DirectionalLight;
          ahead = aheadOf(light as THREE.DirectionalLight, position, target.position);
        }
        renderer.copyTextureToTexture(entry.depth.depthTexture!, map.depthTexture!);
        entry.reused += 1;
        reusedCount += 1;
        if (stillOnly) continue;
        shadowMap.needsUpdate = needsUpdate;
        withoutClear(() => render([light], moving as THREE.Scene, camera));
        continue;
      }
      // The still city alone, cleared first as three always clears; then kept.
      shadowMap.needsUpdate = needsUpdate;
      render([light], still as THREE.Scene, camera);
      full += 1;
      const drawn = shadow.map;
      if (drawn?.depthTexture) {
        const depth = depthTargetFor(light, drawn, entry);
        renderer.copyTextureToTexture(drawn.depthTexture, depth.depthTexture!);
        cached.set(light, { map: drawn, depth, reused: 0, roots: [...still.children], spare: entry?.depth === depth ? entry.spare : null });
      }
      if (stillOnly) continue;
      shadowMap.needsUpdate = needsUpdate;
      withoutClear(() => render([light], moving as THREE.Scene, camera));
    }
    valid = true;
    still.children = [];
    moving.children = [];
    shadowMap.needsUpdate = false;
    // A copy leaves the screen bound and three unaware of it. Where no pass follows the copy
    // (`stillOnly`, the nights) the scene was then drawn to the screen, under the last frame
    // the post pass still held: a frame lost at each redraw of the shadows.
    renderer.setRenderTarget(renderer.getRenderTarget(), renderer.getActiveCubeFace(), renderer.getActiveMipmapLevel());
  };

  const cache: StaticShadowCache = {
    invalidate() {
      valid = false;
      ahead = null;
    },
    moveTo(light, position, target) {
      if (!usable(light)) return false;
      ahead ??= aheadOf(light, position, target);
      return true;
    },
    drawingAhead: () => !!ahead,
    setStillOnly(next) {
      if (next === stillOnly) return;
      stillOnly = next;
    },
    counts: () => ({ full, cached: reusedCount }),
    dispose() {
      for (const entry of cached.values()) {
        entry.depth.dispose();
        entry.spare?.dispose();
      }
      cached.clear();
      valid = false;
      ahead = null;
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

const aheadOf = (light: THREE.DirectionalLight, position: THREE.Vector3, target: THREE.Vector3): Ahead =>
  ({ light, position: position.clone(), target: target.clone(), roots: [], slices: null, cleared: false });

/** Whether `object` is still in the scene and shown: a world swapped out meanwhile is freed,
 * and drawing it would put its buffers back on the graphics chip for good. */
function isIn(object: THREE.Object3D, scene: THREE.Object3D): boolean {
  let at: THREE.Object3D | null = object;
  while (at && at !== scene) {
    if (!at.visible) return false;
    at = at.parent;
  }
  return !!at;
}

/** The casters under `roots` that `frustum` meets, in STATIC_SHADOW_SLICES lots or fewer of
 * about the same weight. A caster is taken with what hangs under it, as three draws it. */
function slicesOf(roots: readonly THREE.Object3D[], frustum: THREE.Frustum): THREE.Object3D[][] {
  const casters: Array<{ object: THREE.Object3D; weight: number }> = [];
  let total = 0;
  const visit = (object: THREE.Object3D) => {
    if (!object.visible) return;
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) {
      for (const child of object.children) visit(child);
      return;
    }
    if (!object.children.length && (!mesh.castShadow || (mesh.frustumCulled && !frustum.intersectsObject(mesh)))) return;
    const { index, attributes } = mesh.geometry;
    const corners = index?.count ?? attributes.position?.count ?? 0;
    const weight = DRAW_WEIGHT + (corners / 3) * ((mesh as Partial<THREE.InstancedMesh>).count ?? 1);
    total += weight;
    casters.push({ object, weight });
  };
  roots.forEach(visit);
  const slices: THREE.Object3D[][] = [];
  let filled = Infinity;
  for (const { object, weight } of casters) {
    if (filled >= total / STATIC_SHADOW_SLICES) {
      slices.push([]);
      filled = 0;
    }
    slices[slices.length - 1].push(object);
    filled += weight;
  }
  return slices;
}

const _lightWas = new THREE.Matrix4();
const _targetWas = new THREE.Matrix4();
