#!/usr/bin/env node
// scripts/bench-world-build.mjs
//
// Times one world build in Node, against the committed tile cache: the provider's load
// (decode and normalize), then createThreeWorld().replace() pumped to completion the way
// the loading curtain pumps it. No browser, no GPU and no network, so two runs on one
// machine are comparable, which no SwiftShader capture has been (see
// docs/performance/2026-08-04-baseline.md).
//
// It also prints a fingerprint of everything the build produced (every mesh's positions,
// indices and instance matrices, the props and the colliders). A change meant to make the
// build faster without changing it has to leave the fingerprint alone. Then it moves the
// anchor east in legs and times each rebuild of the street layer that follows it, and then
// streams the snapshot in again under that street layer, timing the world's swap and its own.
//
// Usage: pnpm perf:build -- [--location <name>] [--runs <n>] [--quality <tier>] [--no-retro]
//        pnpm perf:build -- --shipped [--runs <n>]
//   --location  a TELEPORT_LOCATIONS label, or part of one (default: the start location)
//   --shipped   the start area as deployed (run `pnpm build:release` first), on real ground at
//               the default settings: each run once planning its surfaces and once taking them
//               from the deploy's bake, whose fingerprints have to agree
//   --runs      builds of the same snapshot, the first of them with a cold JIT (default 3)
//
// Profile it with `node --cpu-prof scripts/bench-world-build.mjs ...`.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { shippedWorld } from './lib/surfaceBake.mjs';

const TILE_INDEX_URL = 'https://tiles.openfreemap.org/planet';
const PUMP_BUDGET_MS = 12;
/** Legs driven after each build, east, each long enough to bring the street layer round. */
const STREET_LEGS = 3;
const STREET_LEG_METERS = 150;

/** The street layer's physics props by kind, most first: what the prop layer has to give
 * bodies to (its cap is the nearest 1600). */
function propSummary(world) {
  const counts = new Map();
  for (const prop of world.getProps()) counts.set(prop.kind, (counts.get(prop.kind) ?? 0) + 1);
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const kinds = [...counts].sort((a, b) => b[1] - a[1]).map(([kind, count]) => `${kind} ${count}`).join(', ');
  return `${total} props (${kinds})`;
}

function parseOptions(argv) {
  const options = { location: null, runs: 3, quality: 'balanced', retro: true, shipped: false };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === '--') continue;
    if (option === '--location') options.location = argv[++index];
    else if (option === '--runs') options.runs = Number(argv[++index]);
    else if (option === '--quality') options.quality = argv[++index];
    else if (option === '--no-retro') options.retro = false;
    else if (option === '--shipped') options.shipped = true;
    else throw new Error(`Unknown option ${option}`);
  }
  if (!(options.runs >= 1)) throw new Error('--runs must be at least 1');
  // Checked here because an unknown tier would otherwise build the default world under the
  // name given, as `--quality` silently did for every tier before 2026-12-06.
  if (!['performance', 'balanced', 'high'].includes(options.quality)) {
    throw new Error('--quality must be performance, balanced or high');
  }
  return options;
}

/** Path-only and tile requests are answered from vendor/worldcache, the index locally, and
 * anything else refused: a run that silently fell back to the network would measure it. */
function serveTilesLocally(root) {
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    if (url === TILE_INDEX_URL) {
      return new Response(JSON.stringify({ tiles: [`${TILE_INDEX_URL}/{z}/{x}/{y}.pbf`] }), { status: 200 });
    }
    const tile = url.match(/\/worldcache\/tiles\/(\d+)\/(\d+)\/(\d+)\.pbf$/);
    if (tile) {
      try {
        return new Response(await readFile(resolve(root, 'vendor/worldcache/tiles', tile[1], tile[2], `${tile[3]}.pbf`)));
      } catch {
        return new Response('', { status: 404 });
      }
    }
    const ground = url.match(/^\/worldcache\/elevation\/[\w/]+\.(webp|json)$/);
    if (ground) {
      try {
        return new Response(await readFile(resolve(root, `vendor${url}`)), { headers: { 'content-type': ground[1] === 'webp' ? 'image/webp' : 'application/json' } });
      } catch {
        return new Response('', { status: 404 });
      }
    }
    if (url.startsWith('/')) return new Response('', { status: 404 });
    throw new Error(`network fetch attempted: ${url}`);
  };
}

function fingerprint(scene, world, layer = null) {
  let hash = 2_166_136_261;
  const mix = (value) => { hash = Math.imul(hash ^ (Math.round(value * 1000) | 0), 16_777_619) >>> 0; };
  // A street leg's fingerprint is its street layer's alone: the skyline cells built in what
  // was left of the leg's last pump depend on how fast that pump ran.
  const from = layer ? scene.getObjectByName(layer) : scene;
  if (!from) return 'none';
  from.traverse((object) => {
    if (!object.isMesh) return;
    for (const char of object.name) mix(char.charCodeAt(0));
    const position = object.geometry.attributes.position;
    if (position) for (let i = 0; i < position.array.length; i += 1) mix(position.array[i]);
    const index = object.geometry.index;
    if (index) for (let i = 0; i < index.array.length; i += 1) mix(index.array[i]);
    if (object.isInstancedMesh) {
      mix(object.count);
      for (let i = 0; i < object.count * 16; i += 1) mix(object.instanceMatrix.array[i]);
    }
  });
  for (const prop of world.getProps()) { mix(prop.x ?? 0); mix(prop.z ?? 0); }
  mix(world.getBridgeColliders().length);
  mix(world.getRoadElevationProfiles().size);
  return hash.toString(16).padStart(8, '0');
}

async function benchShipped(server, root, runs) {
  const load = (module) => server.ssrLoadModule(module);
  const { START_PLACE, START_LOCATION } = await load('/src/game/config.ts');
  const { lngLatToLocal } = await load('/src/world/geo.ts');
  const anchor = lngLatToLocal(START_LOCATION, START_PLACE);
  const { createThreeWorld } = await load('/src/world/threeWorld.ts');
  const { openSurfaceBake } = await load('/src/world/roads/surfaceBake.ts');
  const { unpackArea } = await load('/src/world/providers/areaPacking.ts');
  const areas = resolve(root, 'vendor/worldcache/areas');
  const { start, surfaces } = JSON.parse(await readFile(resolve(areas, 'manifest.json'), 'utf8'));
  if (!surfaces) throw new Error('No surfaces planned ahead: run `pnpm build:release` first');
  const shipped = await shippedWorld(load, unpackArea(JSON.parse(await readFile(resolve(areas, start), 'utf8'))), START_PLACE);
  if (!shipped) throw new Error('No ground for the start area');
  const text = await readFile(resolve(areas, surfaces.file), 'utf8');
  // A bake of another place builds the same world, only planned live: equal fingerprints, no gain.
  if (JSON.parse(text).landuse?.areaId !== shipped.data.areaId) throw new Error(`${surfaces.file} was not planned from ${start}`);
  for (let run = 1; run <= runs; run += 1) {
    const prints = [];
    // Turn about, so neither always has the warmer JIT.
    for (const baked of run % 2 ? [false, true] : [true, false]) {
      const scene = shipped.createScene();
      const world = createThreeWorld(scene);
      world.setRenderOptions(shipped.settings);
      world.setAnchor(anchor.x, anchor.z);
      const started = performance.now();
      if (baked) world.setSurfaceBake(openSurfaceBake(JSON.parse(text)));
      world.replace(shipped.data, { incremental: true });
      while (world.pump(PUMP_BUDGET_MS)) { /* the curtain's loop, without the frames between */ }
      const elapsed = performance.now() - started;
      const { finishedSlices, worstSliceMs } = world.buildDiagnostics();
      while (world.skylinePending() || world.propCellsPending()) world.pump(0);
      prints.push(fingerprint(scene, world));
      console.log(`  build ${run} ${baked ? 'planned at deploy' : 'planned live     '}: ${elapsed.toFixed(0)}ms, ${finishedSlices} slices, `
        + `worst ${worstSliceMs.toFixed(1)}ms, fingerprint ${prints[prints.length - 1]}`);
      world.dispose();
    }
    if (prints[0] !== prints[1]) throw new Error('The deploy\'s surfaces built another world');
  }
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const root = process.cwd();
  const server = await createServer({ root, appType: 'custom', logLevel: 'error', server: { port: 0, hmr: false } });
  const originalFetch = globalThis.fetch;
  serveTilesLocally(root);
  try {
    if (options.shipped) {
      await benchShipped(server, root, options.runs);
      return;
    }
    const config = await server.ssrLoadModule('/src/game/config.ts');
    const geo = await server.ssrLoadModule('/src/world/geo.ts');
    const { createMapLibreProvider } = await server.ssrLoadModule('/src/world/providers/maplibreProvider.ts');
    const { createThreeWorld } = await server.ssrLoadModule('/src/world/threeWorld.ts');
    const { DEFAULT_RENDER_OPTIONS, applyQualityPreset } = await server.ssrLoadModule('/src/world/render/renderOptions.ts');
    const THREE = await server.ssrLoadModule('three');

    const location = options.location
      ? config.TELEPORT_LOCATIONS.find((entry) => entry.label.toLowerCase().includes(options.location.toLowerCase()))
      : { label: config.START_LOCATION_NAME, ...config.START_LOCATION };
    if (!location) throw new Error(`No location matches ${options.location}`);
    const center = { lng: location.lng, lat: location.lat };
    const anchor = geo.lngLatToLocal(config.START_LOCATION, center);

    const loadStarted = performance.now();
    const data = await createMapLibreProvider().load(
      center, config.WORLD_DATA_RADIUS, new AbortController().signal, config.START_LOCATION, undefined, 'foreground',
    );
    console.log(`${location.label}: load ${(performance.now() - loadStarted).toFixed(0)}ms, `
      + `${data.buildings.length} buildings, ${data.roads.length} roads, ${data.water.length} water, `
      + `${data.parks.length} parks, ${data.objects.length} objects`);

    for (let run = 1; run <= options.runs; run += 1) {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      // The tier's whole preset, as pressing it in the menu sets it. Setting only `quality`
      // left every distance and density at Balanced's, so the tiers built nearly the same
      // world and looked to cost the same.
      world.setRenderOptions({ ...applyQualityPreset({ ...DEFAULT_RENDER_OPTIONS }, options.quality), retro: options.retro });
      world.setAnchor(anchor.x, anchor.z);
      const started = performance.now();
      world.replace(data, { incremental: true });
      while (world.pump(PUMP_BUDGET_MS)) { /* the curtain's loop, without the frames between */ }
      const elapsed = performance.now() - started;
      const diagnostics = world.buildDiagnostics();
      // The skyline is built after the world, in what is left of each frame's budget: timed
      // apart from it, a cell a pump, and finished before the fingerprint so that how many
      // cells one pump happened to fit cannot change it.
      const skylineStarted = performance.now();
      let skylineWorst = 0;
      let skylineCells = 0;
      while (world.skylinePending()) {
        const sliceStarted = performance.now();
        world.pump(0);
        skylineWorst = Math.max(skylineWorst, performance.now() - sliceStarted);
        skylineCells += 1;
      }
      const skylineElapsed = performance.now() - skylineStarted;
      console.log(`  build ${run}: ${elapsed.toFixed(0)}ms, ${diagnostics.finishedSlices} slices, `
        + `worst ${diagnostics.worstSliceMs.toFixed(1)}ms, histogram ${JSON.stringify(diagnostics.sliceHistogram)}, `
        + `built ${JSON.stringify(diagnostics.built)}; skyline ${skylineElapsed.toFixed(0)}ms over ${skylineCells} pumps, `
        + `worst ${skylineWorst.toFixed(1)}ms; fingerprint ${fingerprint(scene, world)}`);
      // Then drive on: the street layer follows the anchor on its own (updateStreetDetail),
      // a rebuild every so often, which is the cost a moving player pays between snapshots.
      // After the fingerprint, which describes the snapshot's own build.
      for (let leg = 1; leg <= STREET_LEGS; leg += 1) {
        world.setAnchor(anchor.x + leg * STREET_LEG_METERS, anchor.z);
        const legStarted = performance.now();
        world.updateStreetDetail({ incremental: true });
        if (!world.isBuilding()) {
          console.log(`  street ${run}.${leg}: not rebuilt`);
          continue;
        }
        while (world.pump(PUMP_BUDGET_MS)) { /* as above */ }
        const street = world.buildDiagnostics();
        console.log(`  street ${run}.${leg}: ${(performance.now() - legStarted).toFixed(0)}ms, `
          + `${street.finishedSlices} slices, worst ${street.worstSliceMs.toFixed(1)}ms, `
          + `histogram ${JSON.stringify(street.sliceHistogram)}, ${world.getStreetLamps().length} lamps, `
          + `${propSummary(world)}, fingerprint ${fingerprint(scene, world, 'world:street')}`);
      }
      // Then the next snapshot streams in under the street layer on screen: the world goes
      // in first, and the street layer follows it in the same job. Timed to each swap.
      const revision = world.revision();
      const streamStarted = performance.now();
      world.replace(data, { incremental: true, queue: true });
      let worldIn = null;
      while (world.pump(PUMP_BUDGET_MS)) {
        if (worldIn === null && world.revision() !== revision) worldIn = performance.now() - streamStarted;
      }
      const streamed = world.buildDiagnostics();
      console.log(`  streamed ${run}: world in at ${worldIn === null ? '?' : worldIn.toFixed(0)}ms, `
        + `street in at ${(performance.now() - streamStarted).toFixed(0)}ms, ${streamed.finishedSlices} slices, `
        + `worst ${streamed.worstSliceMs.toFixed(1)}ms`);
      world.dispose();
    }
  } finally {
    globalThis.fetch = originalFetch;
    await server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
