#!/usr/bin/env node
// scripts/bench-world-stream.mjs
//
// A drive in a straight line out of the start area at a fixed speed, in real time, through
// the whole of what a streamed world goes through in the game: the runtime's preload ahead
// and its restream every 520 m, each snapshot's vector tiles (the shipped cache, else
// OpenFreeMap) and its ground (Mapterhorn's WebP tiles, decoded here by sharp), the
// snapshot cache, and the world builder pumped for the runtime's budget at that speed.
// Unlike perf:drive, which streams the same snapshot round a loop, every snapshot here is
// new ground, so what a player driving out of Nacka waits on is in it.
//
// A frame pumps the builder, then takes `--draw` milliseconds on the main thread for the
// scene, then lets the event loop run until the next 60 Hz tick: whatever tasks the loads
// have queued (tile normalisation, the elevation resample) run there, as they would between
// two animation frames, and make the frame late if they overrun it.
//
// It prints, per snapshot, the time from the request to its data and to its world going
// in; and per frame how far the player has got from what the world on screen was built
// round. The build log says how far from that point its roads reach, so a player past
// `reach - sight` of it sees where they stop; "edge in sight" counts those frames, at the
// default tier's sight line.
//
// Usage: pnpm perf:stream -- [--speed <m/s>] [--draw <ms>] [--to <lng,lat>] [--seconds <n>]
//   --speed    metres a second (default 60; the car's boost tops out at 150)
//   --draw     milliseconds of main-thread time a frame's drawing takes (default 6)
//   --to       where to drive towards (default Sergels torg, 6.7 km west of Nacka)
//   --from     where to start (default the start location, in Nacka)
//   --seconds  stop after this long even if not there (default: the whole way)
//   --budget   a fixed builder budget instead of the runtime's, by speed
//   --offline  no network: tiles not shipped are missing, ground not shipped is flat
//   --legacy   stream as terminalVelocityRuntime did before 2026-11-29's fast-driving pass (420 m
//              ahead, preload 520 m ahead only while no world builds), to compare
//   --accel    metres a second squared from standstill up to --speed (default 15; 0 starts
//              at full speed on a first world built round the player standing still)
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'vite';

// Not a dependency of its own: a native module added for one benchmark is a heavy install
// for everyone else. Add it for a run with `pnpm add -D sharp` (and drop it afterwards).
async function loadSharp() {
  try {
    return (await import('sharp')).default;
  } catch {
    console.error('bench-world-stream needs sharp to decode elevation tiles: pnpm add -D sharp');
    process.exit(1);
  }
}
const sharp = await loadSharp();

const FRAME_MS = 1000 / 60;
const VISIBILITY_CHECK_MS = 250;
const STREAM_CHECK_MS = 1000;
/** terminalVelocityRuntime's STREAM_RESTREAM_DISTANCE, its look-ahead and PRELOAD_MIN_SPEED. */
const RESTREAM_METERS = 520;
const AHEAD_METERS = 420;
const PRELOAD_MIN_SPEED = 2;
const PRELOAD_SNAP_DISTANCE = 200;
const WORLD_CACHE_GRID_DEGREES = 0.002;
const SERGELS_TORG = { lng: 18.0647, lat: 59.3324 };

function parseOptions(argv) {
  const options = { speed: 60, draw: 6, to: SERGELS_TORG, seconds: Infinity, budget: null, offline: false, legacy: false, accel: 15 };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === '--') continue;
    if (option === '--offline' || option === '--legacy') {
      options[option.slice(2)] = true;
      continue;
    }
    const raw = argv[++index];
    if (option === '--to' || option === '--from') {
      const [lng, lat] = String(raw).split(',').map(Number);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) throw new Error(`${option} needs lng,lat`);
      options[option.slice(2)] = { lng, lat };
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new Error(`${option} needs a number`);
    if (option === '--speed') options.speed = value;
    else if (option === '--draw') options.draw = value;
    else if (option === '--seconds') options.seconds = value;
    else if (option === '--budget') options.budget = value;
    else if (option === '--accel') options.accel = value;
    else throw new Error(`Unknown option ${option}`);
  }
  return options;
}

const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
function busy(ms) {
  const until = performance.now() + ms;
  while (performance.now() < until) { /* the scene being drawn */ }
}

/** Shipped files from vendor/worldcache; the two tile hosts from the network unless offline. */
function serveWorldCache(root, originalFetch, offline, counts) {
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    const local = url.match(/^\/worldcache\/(.+)$/);
    if (local) {
      try {
        const body = await readFile(resolve(root, 'vendor/worldcache', local[1]));
        counts.local += 1;
        const type = local[1].endsWith('.webp') ? 'image/webp' : local[1].endsWith('.json') ? 'application/json' : 'application/x-protobuf';
        return new Response(body, { status: 200, headers: { 'content-type': type } });
      } catch {
        return new Response('', { status: 404 });
      }
    }
    if (url.startsWith('/')) return new Response('', { status: 404 });
    if (offline) return new Response('', { status: 404 });
    if (!/^https:\/\/tiles\.(openfreemap\.org|mapterhorn\.com)\//.test(url)) throw new Error(`unexpected fetch: ${url}`);
    counts.network += 1;
    return originalFetch(input, init);
  };
}

/** Enough of createImageBitmap and OffscreenCanvas for elevationSource's decodeTile. */
function decodeWebpWithSharp() {
  globalThis.createImageBitmap = async (blob) => {
    const { data, info } = await sharp(Buffer.from(await blob.arrayBuffer())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { width: info.width, height: info.height, pixels: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), close() {} };
  };
  globalThis.OffscreenCanvas = class {
    constructor(width, height) {
      this.width = width;
      this.height = height;
    }
    getContext() {
      let drawn = null;
      return {
        drawImage(bitmap) { drawn = bitmap; },
        getImageData: () => ({ data: drawn.pixels, width: drawn.width, height: drawn.height }),
      };
    }
  };
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const root = process.cwd();
  const server = await createServer({ root, appType: 'custom', logLevel: 'error', server: { port: 0, hmr: false } });
  const originalFetch = globalThis.fetch;
  const fetches = { local: 0, network: 0 };
  serveWorldCache(root, originalFetch, options.offline, fetches);
  decodeWebpWithSharp();
  try {
    const load = (path) => server.ssrLoadModule(path);
    const config = await load('/src/game/config.ts');
    const geo = await load('/src/world/geo.ts');
    const { createMapLibreProvider } = await load('/src/world/providers/maplibreProvider.ts');
    const { startSnapshotElevation } = await load('/src/world/providers/snapshotGround.ts');
    const { lookupPrecomputedArea } = await load('/src/world/providers/areaManifestCache.ts');
    const { createWorldDataCache } = await load('/src/world/worldDataCache.ts');
    const { hasMapData } = await load('/src/world/previewWorld.ts');
    const { applyWorldGeneration } = await load('/src/world/worldGeneration.ts');
    const { buildGroundIndex } = await load('/src/world/terrain/terrain.ts');
    const { buildWaterIndex } = await load('/src/world/terrain/waterIndex.ts');
    const prediction = await load('/src/world/streamPrediction.ts');
    const { predictStreamCenter } = prediction;
    const streamLeadMeters = options.legacy || !prediction.streamLeadMeters ? () => 0 : prediction.streamLeadMeters;
    const { createThreeWorld, MAX_TERRAIN_DRAW_DISTANCE } = await load('/src/world/threeWorld.ts');
    const { DEFAULT_RENDER_OPTIONS, fogDensityFor, groundCellSizeFor, resolveEffectiveRenderQuality } = await load('/src/world/render/renderOptions.ts');
    const { worldBuildBudgetMs } = await load('/src/game/worldBuildBudget.ts');
    // Node's own, which is the one the world is given: Vite's load of it is another module,
    // whose fog the world does not know for one.
    const THREE = await import('three');

    const origin = config.START_LOCATION;
    const renderOptions = { ...DEFAULT_RENDER_OPTIONS };
    const groundCell = groundCellSizeFor(renderOptions);
    const effective = resolveEffectiveRenderQuality(renderOptions, 1);
    const sight = effective.skylineDistance;
    const from = options.from ?? origin;
    const start = geo.lngLatToLocal(origin, from);
    const end = geo.lngLatToLocal(origin, options.to);
    const length = Math.hypot(end.x - start.x, end.z - start.z);
    const direction = { x: (end.x - start.x) / length, z: (end.z - start.z) / length };
    const heading = Math.atan2(direction.x, direction.z);
    const at = (distance) => ({ x: start.x + direction.x * distance, z: start.z + direction.z * distance });

    const quantize = (value) => Math.round(value / WORLD_CACHE_GRID_DEGREES) * WORLD_CACHE_GRID_DEGREES;
    const cacheKeyOf = (center) => ['maplibre', quantize(center.lng).toFixed(3), quantize(center.lat).toFixed(3),
      config.WORLD_DATA_RADIUS.buildings, config.WORLD_DATA_RADIUS.terrain].join(':');
    const snapshotKeyOf = (key) => (groundCell === null ? `${key}:flat` : groundCell === 8 ? key : `${key}:ground${groundCell}`);
    const resolveWorldData = async (key, center, signal) => {
      const withElevation = groundCell !== null
        ? startSnapshotElevation(origin, center, config.WORLD_DATA_RADIUS.terrain, undefined, signal, groundCell)
        : async (data) => data;
      const precomputed = await lookupPrecomputedArea(key, origin, signal);
      const data = precomputed ?? await createMapLibreProvider().load(center, config.WORLD_DATA_RADIUS, signal, origin, undefined, 'foreground');
      if (!hasMapData(data)) throw new Error('insufficient map data');
      return withElevation(data);
    };
    const cache = createWorldDataCache();

    // With the game's fog: how far the roads are built follows it.
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0xffffff, fogDensityFor(effective.skylineDistance, renderOptions.retro));
    const world = createThreeWorld(scene);
    world.setRenderOptions(renderOptions);
    const lines = [];
    world.setLogSink((_category, message) => lines.push(message));
    const spotOf = (text) => {
      const match = /\((-?\d+), (-?\d+)\)/.exec(text);
      return match ? { x: Number(match[1]), z: Number(match[2]) } : null;
    };

    // The first world, behind the curtain, as the game loads it.
    let player = at(0);
    world.setAnchor(player.x, player.z);
    const firstAt = performance.now();
    const first = await cache.load(snapshotKeyOf(cacheKeyOf(from)), (signal) => resolveWorldData(cacheKeyOf(from), from, signal), new AbortController().signal);
    const firstData = applyWorldGeneration(first, renderOptions.world);
    buildWaterIndex(firstData.water, buildGroundIndex(renderOptions.parks, firstData, renderOptions.terrain));
    world.replace(firstData, { incremental: true });
    while (world.pump(12)) await sleep(0);
    while (world.skylinePending()) world.pump(0);
    console.log(`first world in ${Math.round(performance.now() - firstAt)} ms (${first.elevation ? `${groundCell} m ground` : 'flat'}); `
      + `driving ${(length / 1000).toFixed(1)} km at ${options.speed} m/s, sight line ${Math.round(sight)} m`);
    const reachOf = (line) => Number(/out to (\d+) m/.exec(line ?? '')?.[1] ?? MAX_TERRAIN_DRAW_DISTANCE);
    let roadReach = reachOf(lines.find((line) => line.startsWith('surfaces round')));
    lines.length = 0;

    let surfaces = { ...player };
    let pendingReach = roadReach;
    let pendingSurfaces = null;
    let data = { x: player.x, z: player.z };
    let street = { ...player };
    const snapshots = [];
    let generation = 0;
    let active = null;
    let preloadController = null;
    let lastPreloadKey = '';
    let worldReady = true;
    let pendingRequest = null;
    let streamAnchor = { ...player };
    let preloads = 0;
    let preloadCenter = null;
    let snapped = 0;

    const loadWorld = (focus) => {
      const request = ++generation;
      worldReady = false;
      active?.abort();
      const controller = new AbortController();
      active = controller;
      const center = geo.localToLngLat(origin, focus);
      const key = cacheKeyOf(center);
      const snapshot = { request, focus, asked: performance.now(), cached: cache.has(snapshotKeyOf(key)), data: null, swapped: null, dropped: false, sync: 0 };
      snapshots.push(snapshot);
      cache.load(snapshotKeyOf(key), (signal) => resolveWorldData(key, center, signal), controller.signal).then((loaded) => {
        if (request !== generation) {
          snapshot.dropped = true;
          return;
        }
        snapshot.data = performance.now();
        const generated = applyWorldGeneration(loaded, renderOptions.world);
        const ground = buildGroundIndex(renderOptions.parks, generated, renderOptions.terrain);
        buildWaterIndex(generated.water, ground);
        world.replace(generated, { incremental: true, queue: true });
        snapshot.sync = performance.now() - snapshot.data;
        snapshot.center = loaded.center ?? focus;
        pendingRequest = request;
      }).catch(() => { snapshot.dropped = true; });
    };

    let speed = options.accel > 0 ? 0 : options.speed;
    let budget = options.budget ?? worldBuildBudgetMs(speed);
    const frameTimes = [];
    let travelled = 0;
    let lastFrame = performance.now();
    const began = lastFrame;
    let visibilityAt = 0;
    let streamCheckAt = 0;
    let worstLead = 0;
    let worstBehind = 0;
    let edgeShown = false;
    let edgeFrames = 0;
    let worstStreet = 0;
    let streetPast = 0;
    let worstData = 0;
    let dataPast = 0;
    let buildingSnapshot = null;
    while (travelled < length && performance.now() - began < options.seconds * 1000) {
      const frameStart = performance.now();
      const dt = (frameStart - lastFrame) / 1000;
      if (frameTimes.length || dt > 0) frameTimes.push(frameStart - lastFrame);
      lastFrame = frameStart;
      speed = options.accel > 0 ? Math.min(options.speed, speed + options.accel * dt) : options.speed;
      budget = options.budget ?? worldBuildBudgetMs(speed);
      travelled = Math.min(length, travelled + speed * dt);
      player = at(travelled);
      world.setAnchor(player.x, player.z);
      world.setTravelSpeed(speed);
      const now = frameStart - began;

      const building = world.pump(budget);
      if (!building && pendingRequest === generation) {
        pendingRequest = null;
        worldReady = true;
      }
      if (now - visibilityAt > VISIBILITY_CHECK_MS) {
        visibilityAt = now;
        world.updateVisibleBuildings({ incremental: true });
        world.updateStreetDetail({ incremental: true });
      }
      if (now - streamCheckAt > STREAM_CHECK_MS) {
        streamCheckAt = now;
        // As terminalVelocityRuntime streams: round a point further ahead the faster the player goes,
        // the preload aimed at the next restream's centre and running while a world builds.
        const ahead = AHEAD_METERS + streamLeadMeters(speed);
        const focus = { x: player.x + direction.x * ahead, z: player.z + direction.z * ahead };
        let sinceRestream = Math.hypot(streamAnchor.x - focus.x, streamAnchor.z - focus.z);
        if (options.legacy) {
          // The preload first, 520 m ahead and only between builds; the restream at the
          // point 420 m ahead, whatever was preloaded.
          if (worldReady && speed >= PRELOAD_MIN_SPEED) {
            const predicted = predictStreamCenter(player, heading, RESTREAM_METERS);
            const center = geo.localToLngLat(origin, predicted);
            const key = snapshotKeyOf(cacheKeyOf(center));
            if (key !== lastPreloadKey && !cache.has(key)) {
              lastPreloadKey = key;
              preloads += 1;
              preloadController?.abort();
              preloadController = new AbortController();
              cache.load(key, (signal) => resolveWorldData(cacheKeyOf(center), center, signal), preloadController.signal).catch(() => {});
            }
          }
          if (sinceRestream > RESTREAM_METERS) {
            streamAnchor = focus;
            loadWorld(focus);
          }
        } else if (sinceRestream > RESTREAM_METERS) {
          const near = preloadCenter && Math.hypot(preloadCenter.x - focus.x, preloadCenter.z - focus.z) <= PRELOAD_SNAP_DISTANCE;
          if (near) snapped += 1;
          streamAnchor = focus;
          loadWorld(near ? preloadCenter : focus);
          // Measured from the new anchor: the preload below is for the restream after this.
          sinceRestream = 0;
        }
        if (!options.legacy && speed >= PRELOAD_MIN_SPEED) {
          const predicted = predictStreamCenter(player, heading,
            ahead + Math.max(0, RESTREAM_METERS - sinceRestream) + speed * STREAM_CHECK_MS / 2000);
          const center = geo.localToLngLat(origin, predicted);
          const key = snapshotKeyOf(cacheKeyOf(center));
          preloadCenter = predicted;
          if (key !== lastPreloadKey && !cache.has(key)) {
            lastPreloadKey = key;
            preloads += 1;
            preloadController?.abort();
            preloadController = new AbortController();
            cache.load(key, (signal) => resolveWorldData(cacheKeyOf(center), center, signal), preloadController.signal).catch(() => {});
          }
        }
      }

      for (const line of lines.splice(0)) {
        if (process.env.STREAM_LOG) console.log(`  [${(now / 1000).toFixed(1)} s, ${Math.round(travelled)} m] ${line}`);
        if (line.startsWith('surfaces round')) {
          pendingSurfaces = spotOf(line);
          pendingReach = reachOf(line);
        }
        if (line.startsWith('full rebuild started')) {
          // Round where the build began, unless it says otherwise (surfaces round, next).
          pendingSurfaces = spotOf(line.split(' round ').pop());
          buildingSnapshot = snapshots.findLast((snapshot) => snapshot.data !== null && snapshot.swapped === null) ?? null;
        }
        if (line.startsWith('full rebuild swapped in')) {
          if (pendingSurfaces) surfaces = pendingSurfaces;
          roadReach = pendingReach;
          if (buildingSnapshot) {
            buildingSnapshot.swapped = performance.now();
            data = buildingSnapshot.center ?? buildingSnapshot.focus;
          }
          const own = line.split('street round')[1];
          if (own) street = spotOf(own) ?? street;
        }
        if (line.startsWith('street layer swapped in')) street = spotOf(line) ?? street;
      }

      // How far ahead of the player the roads and landuse on screen still reach.
      const lead = (player.x - surfaces.x) * direction.x + (player.z - surfaces.z) * direction.z;
      worstLead = Math.max(worstLead, lead);
      worstBehind = Math.max(worstBehind, -lead);
      if (lead > roadReach - sight) {
        edgeFrames += 1;
        if (process.env.STREAM_LOG && !edgeShown) console.log(`  [${(now / 1000).toFixed(1)} s, ${Math.round(travelled)} m] edge in sight: ${Math.round(lead)} m past ${Math.round(surfaces.x)},${Math.round(surfaces.z)}`);
        edgeShown = true;
      } else edgeShown = false;
      const fromStreet = Math.hypot(player.x - street.x, player.z - street.z);
      worstStreet = Math.max(worstStreet, fromStreet);
      if (fromStreet > effective.buildingDistance) streetPast += 1;
      const fromData = (player.x - data.x) * direction.x + (player.z - data.z) * direction.z;
      worstData = Math.max(worstData, fromData);
      if (fromData > config.WORLD_DATA_RADIUS.buildings - sight) dataPast += 1;

      busy(options.draw);
      // Until the next tick: the loads' queued tasks run here, and make it late if long.
      const next = frameStart + FRAME_MS;
      await sleep(Math.max(0, next - performance.now()));
    }

    const frames = frameTimes.length;
    frameTimes.sort((a, b) => a - b);
    const pct = (part) => `${(100 * part / Math.max(1, frames)).toFixed(0)}%`;
    const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
    const elapsed = performance.now() - began;
    console.log(`${options.speed} m/s${options.accel > 0 ? ` (from standstill at ${options.accel} m/s²)` : ''}, builder ${budget.toFixed(1)} ms a frame at it, ${options.draw} ms drawing: `
      + `${(travelled / 1000).toFixed(1)} km in ${seconds(elapsed)}; ${snapshots.length} snapshots asked for, ${preloads} preloads, ${snapped} restreams onto one; `
      + `fetches ${fetches.local} local, ${fetches.network} network`);
    for (const snapshot of snapshots) {
      const data = snapshot.data === null ? (snapshot.dropped ? 'dropped' : 'never') : `data ${seconds(snapshot.data - snapshot.asked)}${snapshot.cached ? ' (cached)' : ''}`;
      const swap = snapshot.swapped === null ? 'not swapped in' : `in at ${seconds(snapshot.swapped - snapshot.asked)}`;
      console.log(`  #${snapshot.request} at ${Math.round(snapshot.focus.x)},${Math.round(snapshot.focus.z)}: ${data}, ${swap}`
        + (snapshot.data !== null ? `, ${Math.round(snapshot.sync)} ms on arrival` : ''));
    }
    console.log(`  roads: player up to ${Math.round(worstLead)} m past the point they were built round, `
      + `their edge in sight (past ${Math.round(roadReach - sight)} m) in ${pct(edgeFrames)} of frames; `
      + `up to ${Math.round(worstBehind)} m short of it`);
    console.log(`  snapshot data: up to ${Math.round(worstData)} m past its middle, past ${Math.round(config.WORLD_DATA_RADIUS.buildings - sight)} m in ${pct(dataPast)} of frames`);
    console.log(`  street layer: middle up to ${Math.round(worstStreet)} m away, past its ${effective.buildingDistance} m reach in ${pct(streetPast)} of frames`);
    console.log(`  frames: median ${frameTimes[Math.floor(frames / 2)].toFixed(1)} ms, p95 ${frameTimes[Math.floor(frames * 0.95)].toFixed(1)}, `
      + `worst ${frameTimes[frames - 1].toFixed(0)}; over 50 ms: ${frameTimes.filter((time) => time > 50).length}, over 100 ms: ${frameTimes.filter((time) => time > 100).length}`);
    world.dispose();
  } finally {
    globalThis.fetch = originalFetch;
    await server.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
