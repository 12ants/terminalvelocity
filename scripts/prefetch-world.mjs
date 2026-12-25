#!/usr/bin/env node
// scripts/prefetch-world.mjs
//
// Fetches and commits the vector tiles the game's shipped areas need, and — separately —
// turns committed tiles into precomputed WorldData JSON for those same areas. See
// docs/superpowers/specs/2026-08-05-world-prefetch-design.md for why this exists and the
// two-manifest layout below.
//
// Usage: node scripts/prefetch-world.mjs -- [options]   (see --help)

import { createServer } from 'vite';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { parseOptions, usage } from './lib/prefetchOptions.mjs';
import { areaFileName, roundWorldData, slugify } from './lib/prefetchTransform.mjs';
import { bakeSurfaces } from './lib/surfaceBake.mjs';
import { installWebpDecoding } from './lib/webpDecode.mjs';

const TILE_INDEX_URL = 'https://tiles.openfreemap.org/planet';

// Deviation from the brief: the brief's inline sample used
// `createServer({ server: { middlewareMode: true } })`, which never binds a port. The
// production code this script reuses (vectorTileSource.ts's local-tile-first branch)
// calls `fetch('/worldcache/tiles/.../....pbf')` — a path-only URL that a browser
// resolves against the current page's origin, but Node's fetch has no such origin and
// throws synchronously instead of returning a rejected response. That throw skips past
// the network-fallback branch entirely, so every tile "fails" even when both the local
// file and the network are fine. Running a real, listening dev server and rewriting
// path-only fetch calls against its origin lets the unmodified production code work as
// it does in the browser.
async function loadProductionModules(offline) {
  // This script writes under vendor/worldcache; watched, a new file there reaches Vite while
  // the server is closing and prints an ERR_CLOSED_SERVER into the build log.
  const server = await createServer({ base: '/', appType: 'custom', server: { port: 0, strictPort: false, watch: { ignored: ['**/vendor/worldcache/**'] } } });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('Vite dev server did not bind to a port');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    // The runtime reads the tile manifest once and asks locally only for the tiles it
    // lists; this script writes the manifest last, so the tiles it has just fetched would
    // not be listed yet and would be fetched again (or fail under --offline). Without a
    // manifest the runtime tries every tile locally, which is what this script needs.
    if (input === '/worldcache/tiles/manifest.json') return Promise.resolve(new Response('', { status: 404 }));
    if (typeof input === 'string' && input.startsWith('/')) return originalFetch(`${baseUrl}${input}`, init);
    // A path-only URL above is the local-tile-cache rewrite (or any other local dev-server
    // request) and is always allowed. Anything else reaching here is a real network
    // request — the world-data stage's mapLibreProvider.load falls through to exactly this
    // when a tile isn't in the local cache, same as fetchTiles does in the browser.
    // --offline is supposed to make that impossible; acquireTiles enforces it for the
    // tile-acquisition stage, but the world-data stage never went through acquireTiles at
    // all under --emit world. This is the one chokepoint every fetch in the process passes
    // through, so it is where the constraint actually gets enforced for both stages.
    if (offline) {
      const url = typeof input === 'string' ? input : (input?.url ?? String(input));
      // fetchTiles (vectorTileSource.ts) resolves the tiles.openfreemap.org TileJSON
      // index on the first local miss; a run where a tile is listed but missing on disk
      // would trip the offline guard on this one small, stable document before the real
      // problem. Answer it locally instead of forwarding it or rejecting it:
      // a run with every tile cached stays genuinely network-free, and a run that does hit
      // an actual missing tile still fails here, at the per-tile fetch this template feeds,
      // exactly as intended.
      if (url === TILE_INDEX_URL) {
        return Promise.resolve(new Response(
          JSON.stringify({ tiles: [`${TILE_INDEX_URL}/{z}/{x}/{y}.pbf`] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ));
      }
      return Promise.reject(new Error(`--offline set and a network fetch was attempted: ${url}`));
    }
    return originalFetch(input, init);
  };
  try {
    const config = await server.ssrLoadModule('/src/game/config.ts');
    const geo = await server.ssrLoadModule('/src/world/geo.ts');
    const elevation = await server.ssrLoadModule('/src/world/terrain/elevation.ts');
    const provider = await server.ssrLoadModule('/src/world/providers/maplibreProvider.ts');
    const runtime = await server.ssrLoadModule('/src/game/terminalVelocityRuntime.tsx');
    const elevationSource = await server.ssrLoadModule('/src/world/providers/elevationSource.ts');
    const precomputedGround = await server.ssrLoadModule('/src/world/providers/precomputedGround.ts');
    const gradedStreets = await server.ssrLoadModule('/src/world/terrain/gradedStreets.ts');
    const renderOptions = await server.ssrLoadModule('/src/world/render/renderOptions.ts');
    const areaPacking = await server.ssrLoadModule('/src/world/providers/areaPacking.ts');
    const buildMeta = await server.ssrLoadModule('/build-meta.ts');
    return {
      config, geo, elevation, provider, runtime, buildMeta, areaPacking,
      load: (module) => server.ssrLoadModule(module),
      ground: { elevationSource, precomputedGround, gradedStreets, renderOptions },
      async close() {
        globalThis.fetch = originalFetch;
        await server.close();
      },
    };
  } catch (error) {
    globalThis.fetch = originalFetch;
    await server.close();
    throw error;
  }
}

/** One radial area per TELEPORT_LOCATIONS entry and one where the opening ride leaves from,
 * plus one corridor area for the ride — see the design spec's Areas section. This is the full set of regions the game
 * ships tiles for; not all of them get a precomputed WorldData area (see
 * buildPrecomputedAreaSlugs below). */
function buildTileRegionDescriptors({ config }) {
  const { from, fromName } = config.OPENING_RIDE;
  const radial = [...config.TELEPORT_LOCATIONS, { label: fromName, ...from }].map((location) => ({
    slug: slugify(location.label),
    center: { lng: location.lng, lat: location.lat },
    corridor: undefined,
  }));
  const corridor = {
    slug: `${slugify(config.OPENING_RIDE.destinationName)}-corridor`,
    center: config.OPENING_RIDE.from,
    corridor: {
      from: config.OPENING_RIDE.from,
      to: config.OPENING_RIDE.to,
      padMeters: config.ROUTE_CORRIDOR_PAD_METERS,
    },
  };
  return [...radial, corridor];
}

/**
 * Slugs of tile regions that are also reachable as a precomputed WorldData area: every
 * TELEPORT_LOCATIONS entry and the opening ride's start. Djurgården (the title's) and the
 * ride's start are what loadWorld asks for on a first load, and the presets are what terminalVelocityRuntime.tsx's loadWorldUnder asks for when a map preset is
 * pressed: a load centred on the place itself, from START_LOCATION as origin (all of them are
 * within ORIGIN_REACH_METERS of it), so its worldCacheKey is fixed.
 * tests/game/worldCacheKey.test.ts holds the presets to that.
 *
 * The opening-ride corridor still gets its tiles committed (vectorTileSource.ts reads any
 * committed tile, whatever area it was fetched for) but no area: the bus's legs are centred
 * on a lookahead point moving along the route, so no key written here could match one. The same goes for the streaming discs ahead of the camera.
 */
function buildPrecomputedAreaSlugs({ config }) {
  return new Set([...config.TELEPORT_LOCATIONS.map((location) => location.label), config.OPENING_RIDE.fromName].map(slugify));
}

function tileIndexPath(outputDir, key) {
  return resolve(outputDir, 'tiles', String(key.z), String(key.x), `${key.y}.pbf`);
}

async function readLocalTile(outputDir, key) {
  try {
    return await readFile(tileIndexPath(outputDir, key));
  } catch {
    return null;
  }
}

async function resolveTileTemplate() {
  const response = await fetch(TILE_INDEX_URL);
  if (!response.ok) throw new Error(`Tile index fetch failed (${response.status})`);
  const tileJson = await response.json();
  const template = tileJson.tiles?.[0];
  if (!template) throw new Error('Tile index returned no tile URL');
  return template;
}

/** Fetches (or reads locally) every tile `keys` names, writing any newly-fetched tile to
 * disk. Local-first, same precedence as the runtime's own hook — see the design spec. */
async function acquireTiles(keys, options, tileState) {
  const { outputDir, offline, concurrency, dryRun } = options;
  let next = 0;
  const worker = async () => {
    while (next < keys.length) {
      const key = keys[next];
      next += 1;
      const id = `${key.z}/${key.x}/${key.y}`;
      if (tileState.seen.has(id)) continue;
      tileState.seen.add(id);
      const existing = await readLocalTile(outputDir, key);
      if (existing) {
        tileState.acquired.set(id, existing);
        continue;
      }
      if (offline) throw new Error(`--offline set and tile ${id} is not in the local cache`);
      if (dryRun) {
        tileState.wouldFetch.add(id);
        continue;
      }
      const template = tileState.template ?? (tileState.template = await resolveTileTemplate());
      const url = template.replace('{z}', String(key.z)).replace('{x}', String(key.x)).replace('{y}', String(key.y));
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Tile fetch failed for ${id} (${response.status})`);
      const buffer = Buffer.from(await response.arrayBuffer());
      const path = tileIndexPath(outputDir, key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, buffer);
      tileState.acquired.set(id, buffer);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, keys.length || 1) }, worker));
}

function elevationTilePath(outputDir, key) {
  return resolve(outputDir, 'elevation', String(key.z), String(key.x), `${key.y}.webp`);
}

/**
 * The Mapterhorn terrain tiles a region's snapshot stands on, keyed exactly as the
 * runtime's elevationSource.ts asks for them (the same bounds, lattice and zoom, from the
 * same module), written under elevation/ beside the vector tiles. Local first, like
 * acquireTiles: an existing file is never fetched again.
 */
async function acquireElevationTiles(keys, options, elevationState) {
  const { outputDir, offline, concurrency, dryRun } = options;
  let next = 0;
  const worker = async () => {
    while (next < keys.length) {
      const key = keys[next];
      next += 1;
      const id = `${key.z}/${key.x}/${key.y}`;
      if (elevationState.seen.has(id)) continue;
      elevationState.seen.add(id);
      const path = elevationTilePath(outputDir, key);
      try {
        await readFile(path);
        continue;
      } catch {
        // Not cached yet.
      }
      if (offline) throw new Error(`--offline set and elevation tile ${id} is not in the local cache`);
      if (dryRun) {
        elevationState.wouldFetch.add(id);
        continue;
      }
      const url = elevationState.template.replace('{z}', String(key.z)).replace('{x}', String(key.x)).replace('{y}', String(key.y));
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Elevation tile fetch failed for ${id} (${response.status})`);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, Buffer.from(await response.arrayBuffer()));
      elevationState.fetched += 1;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, keys.length || 1) }, worker));
}

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/** Writes a precomputed area under a name carrying its content hash, and returns the name.
 * Compact, unlike the manifests: pretty-printing the start area made it 12.2 MB against
 * 5.27 MB, all of it whitespace the browser downloads and JSON.parse walks before the
 * first world can build. */
async function writeArea(outputDir, slug, data, packArea) {
  const body = `${JSON.stringify(packArea(data))}\n`;
  const file = areaFileName(slug, body);
  await mkdir(resolve(outputDir, 'areas'), { recursive: true });
  await writeFile(resolve(outputDir, 'areas', file), body, 'utf8');
  return file;
}

/** Removes area files the manifest just written does not name anywhere, the same rule
 * vendor/sw.js retires a player's cached copies by. Every change to an area writes a new
 * file name, and vite copies the whole folder into dist/, so without this a local checkout
 * would ship every area it ever built. */
async function removeUnlistedAreas(outputDir) {
  const root = resolve(outputDir, 'areas');
  const manifest = await readFile(resolve(root, 'manifest.json'), 'utf8');
  for (const file of await readdir(root)) {
    if (file !== 'manifest.json' && file.endsWith('.json') && !manifest.includes(`"${file}"`)) await rm(resolve(root, file));
  }
}

/** Every tile committed under `<outputDir>/tiles/<zoom>/`, as `z/x/y`. The manifest is
 * written from this, not from the run's own areas: a run limited by --areas used to write
 * only its own tiles, and the runtime now skips the local request for any tile the
 * manifest does not list, so a committed tile missing from it went to the network. */
async function committedTiles(outputDir, zoom) {
  const root = resolve(outputDir, 'tiles', String(zoom));
  const tiles = [];
  const columns = await readdir(root).catch(() => []);
  for (const x of columns.sort()) {
    const rows = await readdir(resolve(root, x)).catch(() => []);
    for (const file of rows.sort()) {
      if (file.endsWith('.pbf')) tiles.push(`${zoom}/${x}/${file.slice(0, -'.pbf'.length)}`);
    }
  }
  return tiles;
}

/**
 * Plans a start area's surfaces and writes them beside it, named by their content. Returns what
 * the areas manifest lists them as, which vite.config.ts compiles into the bundle
 * (build-meta.ts), or null. The game plans whatever it has no bake for, so a failure here is
 * a slower first load and not a failed deploy: said, and left at that.
 */
async function writeSurfaceBake(outputDir, area, center, load) {
  const areasDir = resolve(outputDir, 'areas');
  try {
    const bake = await bakeSurfaces(load, area, center);
    if (!bake) throw new Error('no elevation to plan them on');
    const text = JSON.stringify(bake);
    const file = areaFileName('surfaces', text);
    await writeFile(resolve(areasDir, file), text, 'utf8');
    console.log(`Planned ${bake.tiles.length} surface tile(s) into ${file} (${(text.length / 1e6).toFixed(2)} MB)`);
    return file;
  } catch (error) {
    console.warn(`Surfaces not planned ahead, the game will plan them as it loads: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

/** The ground details baked. Ultra is left to the browser: its z14 tiles are not committed,
 * so a build could only make it from their z13 parents, which is not the ground a player
 * on Ultra is given. */
const BAKED_GROUND_DETAILS = ['low', 'coarse', 'fine'];
const GROUND_FILE = /\.ground-[a-z]+\.[0-9a-f]+\.bin$/;

/**
 * One place's ground on each baked grid, graded under `roads` (the very roads the runtime
 * will hold there), written under areas/ with a hash in the name: the service worker keeps
 * these files cache-first, so new ground has to be a new file.
 *
 * A place short of a tile is left out, with a warning, rather than baked over the hole:
 * the browser may be able to fetch what this offline build could not.
 */
async function bakeGrounds({ slug, center, origin, radius, roads, outputDir, ground }) {
  const { elevationSource, precomputedGround, gradedStreets, renderOptions } = ground;
  const streets = gradedStreets.gradingStreets(roads);
  const entries = [];
  for (const groundDetail of BAKED_GROUND_DETAILS) {
    const spec = renderOptions.groundGridSpecFor({ groundDetail, terrain: { elevation: 1 } });
    const { bounds, options } = elevationSource.snapshotElevationArea(origin, center, radius, undefined, spec);
    const before = elevationSource.getElevationSourceDiagnostics();
    const loaded = await elevationSource.loadWorldElevation(origin, bounds, new AbortController().signal, options);
    const after = elevationSource.getElevationSourceDiagnostics();
    if (!loaded || after.failures > before.failures || after.parentFallbacks > before.parentFallbacks) {
      console.warn(`No precomputed ${groundDetail} ground for '${slug}': its elevation tiles are not all committed.`);
      continue;
    }
    const bytes = precomputedGround.encodeGround(gradedStreets.gradeElevationUnderRoads(loaded, roads));
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    const file = `${slug}.ground-${groundDetail}.${hash}.bin`;
    await mkdir(resolve(outputDir, 'areas'), { recursive: true });
    await writeFile(resolve(outputDir, 'areas', file), bytes);
    entries.push({
      key: precomputedGround.groundKey(origin, elevationSource.elevationLatticesFor(bounds, options)),
      streets: precomputedGround.streetsFingerprint(streets),
      file,
    });
  }
  return entries;
}

/** Ground files of earlier builds, which no manifest names any more. */
async function removeStaleGrounds(outputDir, entries) {
  const kept = new Set(entries.map((entry) => entry.file));
  for (const file of await readdir(resolve(outputDir, 'areas')).catch(() => [])) {
    if (GROUND_FILE.test(file) && !kept.has(file)) await rm(resolve(outputDir, 'areas', file));
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--') argv.shift();
  const options = parseOptions(argv);
  if (options.help) {
    console.log(usage());
    return;
  }

  const { config, geo, elevation, provider, runtime, ground, buildMeta, areaPacking, load, close } = await loadProductionModules(options.offline);
  const uninstallWebpDecoding = installWebpDecoding();
  try {
    const origin = options.origin ?? config.START_LOCATION;
    const regions = buildTileRegionDescriptors({ config });
    const precomputedSlugs = buildPrecomputedAreaSlugs({ config });
    const selected = options.areas === 'all' ? regions : regions.filter((region) => options.areas.includes(region.slug));
    if (options.areas !== 'all') {
      const missing = options.areas.filter((slug) => !regions.some((region) => region.slug === slug));
      if (missing.length) throw new Error(`Unknown --areas slug(s): ${missing.join(', ')}`);
    }

    const radius = {
      buildings: options.radiusBuildings ?? config.WORLD_DATA_RADIUS.buildings,
      terrain: options.radiusTerrain ?? config.WORLD_DATA_RADIUS.terrain,
    };
    const runtimeRadius = radius.buildings === config.WORLD_DATA_RADIUS.buildings
      && radius.terrain === config.WORLD_DATA_RADIUS.terrain;
    if (options.emit !== 'tiles' && !runtimeRadius) {
      // The area would be filed under worldCacheKey, which names the runtime's radii, and
      // served for a load that asked for those: a different radius here is wrong data
      // under the right key.
      throw new Error('Precomputed areas must be built with the runtime\'s WORLD_DATA_RADIUS; pass --emit tiles to use other radii');
    }
    const tileState = { seen: new Set(), acquired: new Map(), wouldFetch: new Set(), template: null };
    const elevationState = { seen: new Set(), wouldFetch: new Set(), fetched: 0, template: elevation.ELEVATION_TILE_TEMPLATE };
    const elevationEntries = [];
    const tileEntries = [];
    const areaEntries = [];
    // The two places a first load starts at, each with its area and its surfaces planned
    // ahead: the title's, and the one NEW GAME's bus leaves from.
    const startSlugs = { [slugify(config.START_PLACE_NAME)]: 'title', [slugify(config.OPENING_RIDE.fromName)]: 'intro' };
    const starts = {};
    const surfaces = {};
    const groundEntries = [];

    for (const area of selected) {
      const keys = area.corridor
        ? geo.getCorridorChunkKeys(area.corridor.from, area.corridor.to, area.corridor.padMeters, options.zoom).slice(0, options.corridorMaxTiles)
        : geo.getChunkKeys(area.center, radius.terrain, options.zoom).slice(0, options.maxTiles);

      if (options.emit !== 'world') {
        await acquireTiles(keys, options, tileState);
        for (const key of keys) tileEntries.push(key);
        const local = (point) => geo.lngLatToLocal(origin, point);
        const bounds = elevation.elevationBoundsFor(
          local(area.center),
          radius.terrain,
          area.corridor ? { from: local(area.corridor.from), to: local(area.corridor.to), padMeters: area.corridor.padMeters } : undefined,
        );
        // Every grid a tier loads the area on (renderOptions.ts' groundCellSizeFor): a coarser
        // one snaps further out and smooths over a wider apron, so it can reach a tile more.
        const elevationKeys = [];
        const seenElevation = new Set();
        for (const cellSize of [elevation.ELEVATION_CELL_SIZE, elevation.COARSE_INNER_ELEVATION_CELL_SIZE, elevation.COARSE_ELEVATION_CELL_SIZE, elevation.LOW_ELEVATION_CELL_SIZE]) {
          const lattice = elevation.elevationLattice(bounds, cellSize);
          for (const key of lattice ? elevation.elevationTileKeys(origin, lattice, elevation.ELEVATION_TILE_ZOOM) : []) {
            const id = `${key.z}/${key.x}/${key.y}`;
            if (seenElevation.has(id)) continue;
            seenElevation.add(id);
            elevationKeys.push(key);
          }
        }
        await acquireElevationTiles(elevationKeys, options, elevationState);
        for (const key of elevationKeys) elevationEntries.push(key);
      }

      if (options.emit !== 'tiles' && !options.dryRun && !area.corridor) {
        // Reuses the production pipeline end to end: fetchTiles reads whatever
        // acquireTiles just wrote to disk instead of hitting the network again, because the
        // runtime's own local-tile-first hook (vectorTileSource.ts) checks the same
        // vendor/worldcache/tiles path this script writes to.
        const mapLibreProvider = provider.createMapLibreProvider();
        const data = await mapLibreProvider.load(
          area.center, radius, new AbortController().signal, origin, area.corridor, 'foreground',
        );
        // What the runtime will hold there: the rounded area where one is shipped, else
        // what it reads from the tiles itself.
        let held = data;
        if (precomputedSlugs.has(area.slug)) {
          const rounded = roundWorldData(data, options.precisionCm);
          // Told by its content, for the surfaces planned from it to be matched to.
          held = { ...rounded, areaId: areaFileName(area.slug, JSON.stringify(rounded)) };
          const key = runtime.worldCacheKey('maplibre', area.center, area.corridor);
          const file = await writeArea(options.outputDir, area.slug, held, areaPacking.packArea);
          areaEntries.push({ key, origin, file });
          // The starts' alone: only a first load reads a bake.
          const start = startSlugs[area.slug];
          if (start) {
            starts[start] = file;
            // Read back as the browser will, not as it was in memory: -0 and undefined differ.
            const bake = await writeSurfaceBake(options.outputDir, JSON.parse(JSON.stringify(held)), area.center, load);
            if (bake) surfaces[start] = bake;
          }
        }
        groundEntries.push(...await bakeGrounds({
          slug: area.slug, center: area.center, origin, radius: radius.terrain,
          roads: held.roads, outputDir: options.outputDir, ground,
        }));
      }
    }

    if (options.dryRun) {
      const precomputedCount = options.emit === 'tiles'
        ? 0
        : selected.filter((region) => precomputedSlugs.has(region.slug)).length;
      console.log(
        `Would fetch ${tileState.wouldFetch.size} tile(s) and ${elevationState.wouldFetch.size} elevation tile(s) across ${selected.length} region(s), `
        + `and would generate ${precomputedCount} precomputed area(s).`,
      );
      return;
    }

    if (options.emit !== 'world') {
      await writeJson(resolve(options.outputDir, 'tiles', 'manifest.json'), {
        generatedAt: new Date().toISOString(),
        zoom: options.zoom,
        tiles: await committedTiles(options.outputDir, options.zoom),
      });
      await writeJson(resolve(options.outputDir, 'elevation', 'manifest.json'), {
        generatedAt: new Date().toISOString(),
        source: elevation.ELEVATION_TILE_TEMPLATE,
        attribution: 'Mapterhorn (https://mapterhorn.com/attribution)',
        tiles: [...new Set(elevationEntries.map((key) => `${key.z}/${key.x}/${key.y}`))],
      });
      console.log(`Elevation: ${elevationState.fetched} tile(s) fetched, ${new Set(elevationEntries.map((key) => `${key.z}/${key.x}/${key.y}`)).size} referenced`);
    }
    if (options.emit !== 'tiles') {
      await writeJson(resolve(options.outputDir, 'areas', 'manifest.json'), {
        generatedAt: new Date().toISOString(),
        entries: areaEntries,
        grounds: groundEntries,
        // Both or neither, which is how build-meta.ts reads them.
        ...(surfaces.title && surfaces.intro ? { surfaces: { ...surfaces, source: buildMeta.surfaceBakeSource(process.cwd()) } } : {}),
        // The areas a load from home opens on, for index.html to preload (build-meta.ts).
        ...(starts.title && starts.intro ? { starts } : {}),
      });
      await removeUnlistedAreas(options.outputDir);
      await removeStaleGrounds(options.outputDir, groundEntries);
    }
    console.log(`Wrote ${tileEntries.length} tile reference(s), ${areaEntries.length} area(s) and ${groundEntries.length} ground(s) to ${options.outputDir}`);
  } finally {
    uninstallWebpDecoding();
    await close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
