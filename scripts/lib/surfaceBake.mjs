// scripts/lib/surfaceBake.mjs
//
// Plans a starting area's surfaces at deploy, by building the world the game would and
// keeping what the build planned (src/world/roads/surfaceBake.ts). On the ground the game
// stands it on, at the game's default settings: the plan depends on both.

import { installWebpDecoding } from './webpDecode.mjs';

/** The render budget's scales a first build is caught at: each step pulls in how far paths
 * and doors are planned, down to a floor (renderOptions.ts' MIN_DISTANCE_SCALE), and a slow
 * machine has taken a step or two while it was still loading. */
const BUDGET_SCALES = [1, 0.85, 0.7];

/** `area` as the game builds it at its default settings: on its ground, generated, and in a
 * scene with the game's fog, which is what says how far the roads are built
 * (effectiveRoadDrawReach). Null when that ground could not be had. */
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
  const grid = options.groundGridSpecFor(settings);
  let grounded = area;
  // None where the default is the flat world: planned as it is.
  if (grid) {
    const uninstallWebpDecoding = installWebpDecoding();
    try {
      grounded = await startSnapshotElevation(
        WORLD_ORIGIN, center, WORLD_DATA_RADIUS.terrain, undefined, new AbortController().signal, grid,
      )(area);
    } finally {
      uninstallWebpDecoding();
    }
    if (!grounded.elevation) return null;
  }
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
 * The bake of `area` (the area file as the browser will parse it), or null without the
 * ground the defaults ask for: a bake of the flat world matches next to nothing of the real
 * one.
 *
 * `load` is a Vite server's ssrLoadModule, `center` where the area is.
 */
export async function bakeSurfaces(load, area, center) {
  const { createThreeWorld } = await load('/src/world/threeWorld.ts');
  const { WORLD_ORIGIN } = await load('/src/game/worldOrigin.ts');
  const { lngLatToLocal } = await load('/src/world/geo.ts');
  const anchor = lngLatToLocal(WORLD_ORIGIN, center);
  const { mergeSurfaceBakes, openSurfaceBake } = await load('/src/world/roads/surfaceBake.ts');
  const { recordClipAnswers } = await load('/src/world/roads/clipAnswers.ts');
  const shipped = await shippedWorld(load, area, center);
  if (!shipped) return null;
  const build = (scale, bake) => {
    const world = createThreeWorld(shipped.createScene());
    world.setRenderOptions(shipped.settings);
    world.setRenderBudgetScale(scale);
    world.setSurfaceBake(bake);
    world.setAnchor(anchor.x, anchor.z);
    // Its own copy of the water: the opening over it is kept by it, and would be asked for once.
    world.replace({ ...shipped.data, water: [...shipped.data.water] });
    const file = world.surfaceBakeFile();
    world.dispose();
    return file;
  };
  const planned = mergeSurfaceBakes(BUDGET_SCALES.map((scale) => build(scale, null)));
  // Again by what was planned, for what the clipper is asked even so.
  const clips = {};
  for (const scale of BUDGET_SCALES) Object.assign(clips, recordClipAnswers(() => build(scale, openSurfaceBake(planned))));
  return { ...planned, clips };
}
