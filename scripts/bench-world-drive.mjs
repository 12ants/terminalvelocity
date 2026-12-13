#!/usr/bin/env node
// scripts/bench-world-drive.mjs
//
// A drive at a fixed speed, simulated frame by frame in Node against the committed tile
// cache, to see whether the world keeps up: the runtime's cadence without a browser. Each
// frame pumps the world builder for the runtime's budget at that speed
// (worldBuildBudget.ts), then advances a clock by the frame that would have made: a fixed
// draw cost plus what the pump took, never under a 60fps frame. The anchor moves round a
// loop inside the start snapshot, the visibility check runs every 250 ms, and every 520 m
// of travel the same snapshot is streamed in again, queued as the runtime queues it.
//
// It prints how many snapshots were asked for and swapped in, the time from a request to
// its world going in, how far the player got from the middle of the street layer on
// screen, and the frame times the build cost.
//
// Usage: pnpm perf:drive -- [--speed <m/s>] [--seconds <n>] [--draw <ms>] [--budget <ms>] [--location <name>]
//   --speed    metres a second round the loop (default 60; the car's boost tops out at 150)
//   --seconds  simulated seconds of driving (default 45)
//   --draw     milliseconds a frame takes before the builder's share (default 8)
//   --budget   a fixed builder budget instead of the runtime's, by speed
//   --location a TELEPORT_LOCATIONS label, or part of one, to drive round (default: the start
//              location); a dense place like Sergels Torg is where the build is slowest
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'vite';

const TILE_INDEX_URL = 'https://tiles.openfreemap.org/planet';
const FRAME_MS = 1000 / 60;
/** Inside the start snapshot's 1300 m of buildings, so every lap stays on its data. */
const LOOP_RADIUS = 600;
const VISIBILITY_CHECK_MS = 250;
const STREAM_CHECK_MS = 1000;
const RESTREAM_METERS = 520;

function parseOptions(argv) {
  const options = { speed: 60, seconds: 45, draw: 8, budget: null, location: null };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === '--') continue;
    if (option === '--location') { options.location = argv[++index]; continue; }
    const value = Number(argv[++index]);
    if (!Number.isFinite(value)) throw new Error(`${option} needs a number`);
    if (option === '--speed') options.speed = value;
    else if (option === '--seconds') options.seconds = value;
    else if (option === '--draw') options.draw = value;
    else if (option === '--budget') options.budget = value;
    else throw new Error(`Unknown option ${option}`);
  }
  return options;
}

/** As bench-world-build.mjs: tiles from vendor/worldcache, and no network at all. */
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
    if (url.startsWith('/')) return new Response('', { status: 404 });
    throw new Error(`network fetch attempted: ${url}`);
  };
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const root = process.cwd();
  const server = await createServer({ root, appType: 'custom', logLevel: 'error', server: { port: 0, hmr: false } });
  const originalFetch = globalThis.fetch;
  serveTilesLocally(root);
  try {
    const config = await server.ssrLoadModule('/src/game/config.ts');
    const geo = await server.ssrLoadModule('/src/world/geo.ts');
    const { createMapLibreProvider } = await server.ssrLoadModule('/src/world/providers/maplibreProvider.ts');
    const { createThreeWorld } = await server.ssrLoadModule('/src/world/threeWorld.ts');
    const { DEFAULT_RENDER_OPTIONS, resolveEffectiveRenderQuality } = await server.ssrLoadModule('/src/world/render/renderOptions.ts');
    const { worldBuildBudgetMs } = await server.ssrLoadModule('/src/game/worldBuildBudget.ts');
    const THREE = await server.ssrLoadModule('three');

    const place = options.location
      ? config.TELEPORT_LOCATIONS.find((entry) => entry.label.toLowerCase().includes(options.location.toLowerCase()))
      : config.START_LOCATION;
    if (!place) throw new Error(`No location matches ${options.location}`);
    const center = { lng: place.lng, lat: place.lat };
    const middle = geo.lngLatToLocal(config.START_LOCATION, center);
    const data = await createMapLibreProvider().load(
      center, config.WORLD_DATA_RADIUS, new AbortController().signal, config.START_LOCATION, undefined, 'foreground',
    );
    const budget = options.budget ?? worldBuildBudgetMs(options.speed);
    const along = (distance) => ({
      x: middle.x + LOOP_RADIUS * Math.cos(distance / LOOP_RADIUS),
      z: middle.z + LOOP_RADIUS * Math.sin(distance / LOOP_RADIUS),
    });

    const world = createThreeWorld(new THREE.Scene());
    world.setRenderOptions({ ...DEFAULT_RENDER_OPTIONS });
    let player = along(0);
    world.setAnchor(player.x, player.z);
    world.replace(data, { incremental: true });
    while (world.pump(12)) { /* the first world, behind the curtain */ }
    while (world.skylinePending()) world.pump(0);
    // How far a street layer reaches round what it was built round (its building distance).
    const reach = resolveEffectiveRenderQuality(DEFAULT_RENDER_OPTIONS, 1).buildingDistance;

    // The world reports what it starts and swaps in; read back each frame.
    let now = 0;
    const lines = [];
    world.setLogSink((_category, message) => lines.push(message));
    const spotOf = (text) => {
      const match = /\((-?\d+), (-?\d+)\)/.exec(text);
      return match ? { x: Number(match[1]), z: Number(match[2]) } : null;
    };

    let travelled = 0;
    let restreamedAt = 0;
    let visibilityAt = 0;
    let streamCheckAt = 0;
    const requests = [];
    let building = null;
    const latencies = [];
    let swapped = 0;
    let street = { ...player };
    let worstGap = 0;
    let framesPastReach = 0;
    let frames = 0;
    let frameTotal = 0;
    let worstFrame = 0;
    while (now < options.seconds * 1000) {
      const pumpStarted = performance.now();
      world.pump(budget);
      const frame = Math.max(FRAME_MS, options.draw + performance.now() - pumpStarted);
      frames += 1;
      frameTotal += frame;
      worstFrame = Math.max(worstFrame, frame);
      now += frame;
      travelled += options.speed * frame / 1000;
      player = along(travelled);
      world.setAnchor(player.x, player.z);
      world.setTravelSpeed(options.speed);
      if (now - visibilityAt > VISIBILITY_CHECK_MS) {
        visibilityAt = now;
        world.updateVisibleBuildings({ incremental: true });
        world.updateStreetDetail({ incremental: true });
      }
      if (now - streamCheckAt > STREAM_CHECK_MS) {
        streamCheckAt = now;
        if (travelled - restreamedAt > RESTREAM_METERS) {
          restreamedAt = travelled;
          requests.push(now);
          world.replace(data, { incremental: true, queue: true });
        }
      }
      for (const line of lines.splice(0)) {
        // A queued snapshot is the newest asked for when it starts.
        if (line.startsWith('full rebuild started')) building = requests[requests.length - 1] ?? null;
        if (line.startsWith('full rebuild swapped in')) {
          swapped += 1;
          if (building !== null) latencies.push(now - building);
          const own = line.split('street round')[1];
          if (own) street = spotOf(own) ?? street;
        }
        if (line.startsWith('street layer swapped in')) street = spotOf(line) ?? street;
      }
      const gap = Math.hypot(player.x - street.x, player.z - street.z);
      worstGap = Math.max(worstGap, gap);
      if (gap > reach) framesPastReach += 1;
    }
    latencies.sort((a, b) => a - b);
    const seconds = (ms) => (ms === undefined ? '-' : `${(ms / 1000).toFixed(1)} s`);
    console.log(`${options.speed} m/s, ${options.draw} ms draw, builder ${budget.toFixed(1)} ms a frame: `
      + `${requests.length} snapshots asked for, ${swapped} swapped in, `
      + `request to swap median ${seconds(latencies[Math.floor(latencies.length / 2)])}, worst ${seconds(latencies[latencies.length - 1])}; `
      + `street layer's middle up to ${Math.round(worstGap)} m from the player, past its ${reach} m reach in `
      + `${(100 * framesPastReach / frames).toFixed(0)}% of frames; frames mean ${(frameTotal / frames).toFixed(1)} ms, `
      + `worst ${worstFrame.toFixed(1)} ms`);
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
