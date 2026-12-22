// scripts/lib/surfaceBake.mjs
//
// Plans the starting area's surfaces at deploy, by building the world the game would and
// keeping what the build planned (src/world/roads/surfaceBake.ts). On the ground the game
// stands it on, at the game's default settings: the plan depends on both.

/** The render budget's scales a first build is caught at: each step pulls in how far paths
 * and doors are planned, down to a floor (renderOptions.ts' MIN_DISTANCE_SCALE), and a slow
 * machine has taken a step or two while it was still loading. */
const BUDGET_SCALES = [1, 0.85, 0.7];

/** Heights are the pixels of WebP tiles, which Node cannot decode: sharp stands in for the
 * two browser APIs elevationSource.ts decodes with, for as long as `run` takes. The tiles
 * are lossless, so the bytes are the browser's own. */
export async function withElevationDecoder(run) {
  const { default: sharp } = await import('sharp');
  const had = { createImageBitmap: globalThis.createImageBitmap, OffscreenCanvas: globalThis.OffscreenCanvas };
  globalThis.createImageBitmap = async (blob) => {
    const pixels = await sharp(Buffer.from(await blob.arrayBuffer())).ensureAlpha().raw().toBuffer();
    return { pixels, close() {} };
  };
  globalThis.OffscreenCanvas = class {
    getContext() {
      let drawn;
      return {
        drawImage(bitmap) { drawn = bitmap.pixels; },
        getImageData: () => ({ data: new Uint8ClampedArray(drawn) }),
      };
    }
  };
  try {
    return await run();
  } finally {
    Object.assign(globalThis, had);
  }
}

/** `area` as the game builds it at its default settings: on its ground, generated, and in a
 * scene with the game's fog, which is what says how far the roads are built
 * (effectiveRoadDrawReach). Null without the ground. */
export async function shippedWorld(load, area, center) {
  const options = await load('/src/world/render/renderOptions.ts');
  const { startSnapshotElevation } = await load('/src/world/providers/snapshotGround.ts');
  const { applyWorldGeneration } = await load('/src/world/worldGeneration.ts');
  const { WORLD_ORIGIN } = await load('/src/game/worldOrigin.ts');
  const { WORLD_DATA_RADIUS } = await load('/src/game/config.ts');
  // The copy threeWorld.ts itself runs on: Vite leaves a dependency to Node, and fog is told
  // by its class.
  const THREE = await import('three');
  const settings = { ...options.DEFAULT_RENDER_OPTIONS };
  const grounded = await withElevationDecoder(() => startSnapshotElevation(
    WORLD_ORIGIN, center, WORLD_DATA_RADIUS.terrain, undefined, new AbortController().signal, options.groundGridSpecFor(settings),
  )(area));
  if (!grounded.elevation) return null;
  const quality = options.resolveEffectiveRenderQuality(settings, 1);
  return {
    settings,
    data: applyWorldGeneration(grounded, settings.world),
    createScene() {
      const scene = new THREE.Scene();
      scene.fog = new THREE.FogExp2(0, options.fogDensityFor(quality.skylineDistance, quality.retro));
      return scene;
    },
  };
}

/**
 * The bake of `area` (the area file as the browser will parse it), or null without its
 * ground: a bake of the flat world would match next to nothing of the real one.
 *
 * `load` is a Vite server's ssrLoadModule, `center` where the area is.
 */
export async function bakeSurfaces(load, area, center) {
  const { createThreeWorld } = await load('/src/world/threeWorld.ts');
  const { mergeSurfaceBakes } = await load('/src/world/roads/surfaceBake.ts');
  const shipped = await shippedWorld(load, area, center);
  if (!shipped) return null;
  return mergeSurfaceBakes(BUDGET_SCALES.map((scale) => {
    const world = createThreeWorld(shipped.createScene());
    world.setRenderOptions(shipped.settings);
    world.setRenderBudgetScale(scale);
    world.setAnchor(0, 0);
    world.replace(shipped.data);
    const bake = world.surfaceBakeFile();
    world.dispose();
    return bake;
  }));
}
