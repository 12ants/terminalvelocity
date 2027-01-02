#!/usr/bin/env node
// scripts/road-survey.mjs
//
// Builds the world at a set of places in Node, on real ground, and measures what the road
// elevation profiles got wrong: ways that meet at a node at different heights (steps),
// bridge decks humped along their length (bumps) or twisted across it (warps), decks
// drawn sloping steeply across (banks, off the deck meshes rather than the profiles),
// steps under the wheels along a deck (ledges, off the surface physics stands on), one
// bridge's two carriageways at different heights (pairs), and a bridge's footway parted from
// its carriageway (footways),
// street junctions standing off the ground, lifts steeper than a ramp, crossings short of
// clearance, ground ways sunk under the ground, and NaN heights. Every carriageway is then
// driven end to end, at grade or not, on what physics stands on: jolts (a step or a sharp
// break of grade under a wheel) and leans (the road tilted from one wheel track to the other). Each of the profile fixes
// since 2026-12-12 was found by a survey like this one (docs/logs/2026-12-1*-road-*.md),
// and a change to the profile builder should leave its totals no worse.
//
// Places outside the committed tile cache need the network: their vector tiles come from
// openfreemap and their elevation from Mapterhorn, both kept under .cache/road-survey so a
// second run is offline. Elevation tiles are WebP, which Node cannot decode, so they are
// decoded once in Playwright's Chromium and the pixels kept beside them.
//
// Usage: pnpm road:survey -- [set|place|lng,lat ...] [--radius <m>] [--notes <n>] [--played] [--json <file>]
//   set       named (default), grid, north, south, centre, outer, or all
//   place     a key of one of the sets, e.g. slussen
//   --radius  how far from each place to measure, in meters (default 450)
//   --notes   how many of each place's worst findings to print (default 6)
//   --played  the world as the game's default settings make it (no tunnels, no paths)
//             rather than everything on the map
//   --json    also write every place's counts and findings to <file>, to diff two runs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { createServer } from 'vite';

const root = resolve(dirname(new URL(import.meta.url).pathname), '..');
const CACHE = resolve(root, '.cache/road-survey');
const TILE_INDEX_URL = 'https://tiles.openfreemap.org/planet';

/** Places by set. `named` are the interchanges the 2026-12-12 work started from; the rest
 * spread over greater Stockholm, from Södertälje to Arlanda. */
const SETS = {
  named: {
    skvaltan: [18.1676, 59.3114], vikdal: [18.16232, 59.310946], start: [18.176857, 59.309383], sickla: [18.1268, 59.3062],
    slussen: [18.0717, 59.3195], sergel: [18.064672, 59.332438], gamlastan: [18.0717, 59.3257], skanstull: [18.077, 59.3075],
    gullmars: [18.0805, 59.299], danvik: [18.104, 59.315], fridhem: [18.03, 59.332], essingen: [18.004, 59.325],
    hammarby: [18.1, 59.304], tegelbacken: [18.063, 59.33], stadsgarden: [18.088, 59.3175], norrtull: [18.045, 59.346],
  },
  north: {
    haganorra: [18.03, 59.357], vartan: [18.1, 59.348], ropsten: [18.102, 59.357], kista: [17.95, 59.405],
    ulvsunda: [17.97, 59.345], morby: [18.04, 59.396], jarvakrog: [18.005, 59.37], haggvik: [17.93, 59.438],
    hjulsta: [17.89, 59.398], bergshamra: [18.03, 59.38], brommaplan: [17.94, 59.338], frescati: [18.055, 59.365],
    karolinska: [18.027, 59.35], solnastn: [18.01, 59.36], ulriksdal: [18.0, 59.38], akalla: [17.915, 59.414],
    spanga: [17.9, 59.383], vallingby: [17.87, 59.363], lidingo: [18.15, 59.365], barkarby: [17.87, 59.403],
    sollentuna: [17.95, 59.428], taby: [18.07, 59.443], danderydsjh: [18.04, 59.392], tensta: [17.9, 59.395],
    frihamnen: [18.118, 59.342], sundbyberg: [17.97, 59.361], rinkeby: [17.928, 59.388], solvalla: [17.945, 59.37],
    bromma_flyg: [17.942, 59.355], hjorthagen: [18.101, 59.354],
  },
  south: {
    kungenskurva: [17.93, 59.273], liljeholmen: [18.023, 59.31], vastberga: [17.995, 59.295], flemingsberg: [17.945, 59.22],
    farsta: [18.09, 59.244], gudo: [18.17, 59.26], skuru: [18.22, 59.31], alvsjo: [18.0, 59.279],
    skarholmen: [17.907, 59.277], fittja: [17.865, 59.247], bredang: [17.933, 59.295], hagsatra: [18.013, 59.263],
    globen: [18.083, 59.293], arsta: [18.048, 59.299], kvarnholmen: [18.133, 59.32], nackaforum: [18.163, 59.308],
    huddinge: [17.98, 59.237], tyreso: [18.228, 59.244], hammarbyhojden: [18.105, 59.295],
  },
  centre: {
    stureplan: [18.074, 59.3355], odenplan: [18.049, 59.343], strandvagen: [18.09, 59.3325], lindhagen: [18.013, 59.336],
    hornstull: [18.0335, 59.3157], vasterbron: [18.0255, 59.3245], kungsholmstorg: [18.042, 59.329], stadshuset: [18.054, 59.3275],
    djurgardsbron: [18.092, 59.332], gardet: [18.1, 59.344], roslagstull: [18.056, 59.351], sveavagen: [18.059, 59.34],
    hotorget: [18.063, 59.335], nybroplan: [18.077, 59.333], skeppsbron: [18.076, 59.324], medborgarplatsen: [18.073, 59.314],
    ringvagen: [18.064, 59.308], zinkensdamm: [18.05, 59.317], liljeholmsbron: [18.03, 59.312], grondal: [18.008, 59.315],
    marieberg: [18.028, 59.329], kristineberg: [18.004, 59.333],
  },
  outer: {
    kallhall: [17.805, 59.454], upplandsvasby: [17.93, 59.518], arlanda: [17.93, 59.65], norrtalje_e18: [18.09, 59.5],
    vaxholm: [18.35, 59.403], saltsjobaden: [18.295, 59.278], handen: [18.14, 59.168], jordbro: [18.13, 59.145],
    tumba: [17.835, 59.199], norsborg: [17.838, 59.244], ekero: [17.813, 59.29], gustavsberg: [18.388, 59.327],
    sodertalje: [17.627, 59.196],
  },
};

/** The 55-point grid over the committed tile cache's extent. */
function gridPlaces() {
  const places = {};
  for (let lat = 59.286; lat <= 59.346; lat += 0.0135) {
    for (let lng = 17.985; lng <= 18.236; lng += 0.025) places[`g${lng.toFixed(3)},${lat.toFixed(3)}`] = [lng, lat];
  }
  return places;
}

function parseOptions(argv) {
  const options = { targets: [], radius: 450, notes: 6, played: false, json: null };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === '--') continue;
    if (option === '--radius') options.radius = Number(argv[++index]);
    else if (option === '--notes') options.notes = Number(argv[++index]);
    else if (option === '--played') options.played = true;
    else if (option === '--json') options.json = argv[++index];
    else if (option.startsWith('--')) throw new Error(`Unknown option ${option}`);
    else options.targets.push(option);
  }
  if (!(options.radius > 0)) throw new Error('--radius must be a positive number of meters');
  if (!options.targets.length) options.targets.push('named');
  return options;
}

function placesFor(targets) {
  const every = Object.assign({}, ...Object.values(SETS));
  const places = [];
  for (const target of targets) {
    if (target === 'all') for (const set of [...Object.values(SETS), gridPlaces()]) places.push(...Object.entries(set));
    else if (target === 'grid') places.push(...Object.entries(gridPlaces()));
    else if (SETS[target]) places.push(...Object.entries(SETS[target]));
    else if (every[target]) places.push([target, every[target]]);
    else if (/^-?[\d.]+,-?[\d.]+$/.test(target)) places.push([target, target.split(',').map(Number)]);
    else throw new Error(`No set or place called ${target}`);
  }
  return places;
}

/** The body of a cached file, or of `url` fetched and then cached; null for a 404, which is
 * cached too (an empty file), since Mapterhorn answers one wherever it has no tile. */
async function cachedFetch(realFetch, file, url) {
  if (existsSync(file)) {
    const body = readFileSync(file);
    return body.length ? body : null;
  }
  let response;
  for (let attempt = 0; ; attempt += 1) {
    try {
      // A tile server that accepts a connection and never answers would hang the run.
      response = await realFetch(url, { signal: AbortSignal.timeout(20_000) });
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((settle) => setTimeout(settle, 500 * (attempt + 1)));
    }
  }
  if (!response.ok && response.status !== 404) throw new Error(`${url}: ${response.status}`);
  mkdirSync(dirname(file), { recursive: true });
  const body = response.ok ? Buffer.from(await response.arrayBuffer()) : Buffer.alloc(0);
  writeFileSync(file, body);
  return body.length ? body : null;
}

/** Committed tiles first, as the game reads them; anything else from the cache or the
 * network. The tile index is resolved from openfreemap once, for its versioned template. */
async function installFetch() {
  const realFetch = globalThis.fetch;
  const index = await cachedFetch(realFetch, resolve(CACHE, 'tilejson.json'), TILE_INDEX_URL);
  const template = JSON.parse(index.toString()).tiles[0];
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    if (url === TILE_INDEX_URL) return new Response(index);
    const local = url.match(/\/worldcache\/(tiles|elevation)\/(.*)$/);
    if (local) {
      const file = resolve(root, 'vendor/worldcache', local[1], local[2]);
      if (!existsSync(file)) return new Response('', { status: 404 });
      const type = file.endsWith('.json') ? 'application/json' : file.endsWith('.webp') ? 'image/webp' : 'application/x-protobuf';
      return new Response(await readFile(file), { headers: { 'content-type': type } });
    }
    const tile = url.match(/openfreemap\.org\/planet\/[^/]+\/(\d+)\/(\d+)\/(\d+)\.pbf$/);
    if (tile) {
      const body = await cachedFetch(realFetch, resolve(CACHE, 'tiles', tile[1], tile[2], `${tile[3]}.pbf`), template.replace('{z}', tile[1]).replace('{x}', tile[2]).replace('{y}', tile[3]));
      return body ? new Response(body) : new Response('', { status: 404 });
    }
    const elevation = url.match(/mapterhorn\.com\/(\d+)\/(\d+)\/(\d+)\.webp$/);
    if (elevation) {
      const body = await cachedFetch(realFetch, resolve(CACHE, 'elevation', elevation[1], elevation[2], `${elevation[3]}.webp`), url);
      return body ? new Response(body, { headers: { 'content-type': 'image/webp' } }) : new Response('', { status: 404 });
    }
    return new Response('', { status: 404 });
  };
}

/** createImageBitmap and OffscreenCanvas, as far as elevationSource.ts uses them: the WebP is
 * decoded in Chromium, with the same options the game passes, and its pixels kept by hash. */
function installImageDecoding() {
  let page = null;
  let browser = null;
  const pixelsOf = (hash) => resolve(CACHE, 'pixels', `${hash}.rgba`);
  globalThis.createImageBitmap = async (blob) => {
    const bytes = Buffer.from(await blob.arrayBuffer());
    const hash = createHash('sha1').update(bytes).digest('hex');
    if (!existsSync(pixelsOf(hash))) {
      if (!page) {
        const { chromium } = await import('@playwright/test');
        browser = await chromium.launch();
        page = await browser.newPage();
      }
      const base64 = await page.evaluate(async (encoded) => {
        const data = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([data], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(bitmap, 0, 0);
        const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        let text = '';
        for (let at = 0; at < pixels.length; at += 0x8000) text += String.fromCharCode(...pixels.subarray(at, at + 0x8000));
        return btoa(text);
      }, bytes.toString('base64'));
      mkdirSync(dirname(pixelsOf(hash)), { recursive: true });
      writeFileSync(pixelsOf(hash), Buffer.from(base64, 'base64'));
    }
    return { hash, close() {} };
  };
  globalThis.OffscreenCanvas = class {
    getContext() {
      let bitmap = null;
      return {
        drawImage: (drawn) => { bitmap = drawn; },
        getImageData: () => ({ data: new Uint8ClampedArray(readFileSync(pixelsOf(bitmap.hash))) }),
      };
    }
  };
  return () => browser?.close();
}

const distancesOf = (points) => {
  const distances = [0];
  for (let index = 1; index < points.length; index += 1) {
    distances.push(distances[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z));
  }
  return distances;
};

/** One place's counts and findings, worst first within each kind. */
/** A deck sloping more than this across its own way is a bank: a road's cross-fall is 2 to
 * 4%, and the deck sheets' own blends reach 8% where two ways land apart. */
const BANK_SLOPE = 0.15;
/** Banks within a cell of this size are one, metres, and one under this area is a sliver. */
const BANK_CELL = 40;
const BANK_AREA = 4;

/**
 * Where the decks as drawn slope steeply across the way they carry, worst first. Read off
 * the meshes, not the profiles: `warps` compares the profiles of ways that ought to be one
 * sheet and leaves out any two over 0.3 m apart, but a footway is one sheet with its street
 * when it is level with it anywhere, and Västerbron's, 5.3 m under its street along the
 * middle, was blended up to it in a bank `warps` never looked at.
 */
function deckBanks({ scene, roads, near }) {
  const segments = roads.flatMap((road) => road.points.slice(1).map((b, index) => ({ road, a: road.points[index], b })))
    .filter(({ a, b }) => near(a) || near(b) || Math.hypot(b.x - a.x, b.z - a.z) > 100);
  /** What a slope of (gx, gz) is across the ways by a point: the least of them, since of
   * two ways crossing there, one's climb is the other's cross-fall. Null by none. */
  const across = (x, z, gx, gz) => {
    let best = null;
    for (const { road, a, b } of segments) {
      const reach = road.width / 2 + 3;
      if (x < Math.min(a.x, b.x) - reach || x > Math.max(a.x, b.x) + reach || z < Math.min(a.z, b.z) - reach || z > Math.max(a.z, b.z) + reach) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 1e-6) continue;
      const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (length * length)));
      if (Math.hypot(a.x + dx * t - x, a.z + dz * t - z) > reach) continue;
      const slope = Math.abs(gz * dx - gx * dz) / length;
      if (!best || slope < best.slope) best = { road, slope };
    }
    return best;
  };
  const cells = new Map();
  scene.traverse((mesh) => {
    // The deck materials: the road shader's depth-writing variant (roadStyle.ts).
    if (!mesh.isMesh || !mesh.material?.uniforms?.uStructureColor || !mesh.material.depthWrite) return;
    const position = mesh.geometry.getAttribute('position').array;
    const paint = mesh.geometry.getAttribute('aRoadPaint')?.array;
    const index = mesh.geometry.index?.array;
    const count = index ? index.length : position.length / 3;
    for (let face = 0; face < count; face += 3) {
      const [a, b, c] = [0, 1, 2].map((corner) => (index ? index[face + corner] : face + corner) * 3);
      // The side of a low deck, which slopes on purpose (bridgeDecks.ts's paintSlopes).
      if (paint && (paint[a] < 0 || paint[b] < 0 || paint[c] < 0)) continue;
      const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
      const vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
      const ny = uz * vx - ux * vz;
      // The top alone: an underside faces down, and a wall has no area in plan.
      if (ny < 1e-3) continue;
      // The plane's rise per metre along x and along z.
      const gx = -(uy * vz - uz * vy) / ny;
      const gz = -(ux * vy - uy * vx) / ny;
      const steep = Math.hypot(gx, gz);
      if (steep < BANK_SLOPE || steep > 5) continue;
      const point = {
        x: (position[a] + position[b] + position[c]) / 3,
        z: (position[a + 2] + position[b + 2] + position[c + 2]) / 3,
      };
      if (!near(point)) continue;
      const found = across(point.x, point.z, gx, gz);
      if (!found || found.slope < BANK_SLOPE) continue;
      const { slope, road: way } = found;
      // A way's own, so two decks one over the other are not one bank between them.
      const key = `${way.id}|${Math.floor(point.x / BANK_CELL)},${Math.floor(point.z / BANK_CELL)}`;
      let cell = cells.get(key);
      if (!cell) cells.set(key, cell = { kind: way.kind, point, slope: 0, area: 0, low: Infinity, high: -Infinity });
      if (slope > cell.slope) Object.assign(cell, { slope, point, kind: way.kind });
      cell.area += ny / 2;
      for (const corner of [a, b, c]) {
        cell.low = Math.min(cell.low, position[corner + 1]);
        cell.high = Math.max(cell.high, position[corner + 1]);
      }
    }
  });
  return [...cells.values()].filter((cell) => cell.area >= BANK_AREA)
    .map((cell) => ({ ...cell, rise: cell.high - cell.low })).sort((a, b) => b.rise - a.rise);
}

function measure({ world, scene, data, center, radius, modules }) {
  const { getRoadFamily, findRoadCrossings, sampleRoadElevation, sampleRoadLift, roadElevationAtPoint, CROSSING_VERTICAL_CLEARANCE, TOWN_CLEARANCE, elevationSamplerFor, composeGroundHeight, terrainHeightAtXZIndexed, terrain } = modules;
  const ground = elevationSamplerFor(data.elevation, 1);
  const groundAt = (point) => (ground ? ground.heightAt(point.x, point.z) : 0);
  const profiles = world.getRoadElevationProfiles();
  const near = (point) => Math.hypot(point.x - center.x, point.z - center.z) <= radius;
  const onGround = (road) => (road.structure ?? 'ground') === 'ground' && (road.layer ?? 0) === 0;
  const drivable = data.roads.filter((road) => getRoadFamily(road.kind) !== 'path' && road.points.length >= 2 && road.points.some(near));
  const byId = new Map(data.roads.map((road) => [road.id, road]));
  const distances = new Map();
  const distanceAlong = (road) => {
    let found = distances.get(road.id);
    if (!found) distances.set(road.id, found = distancesOf(road.points));
    return found;
  };
  const heightAt = (road, vertex) => {
    const profile = profiles.get(road.id);
    return profile ? sampleRoadElevation(profile, distanceAlong(road)[vertex]) : null;
  };
  const liftAt = (road, vertex) => {
    const profile = profiles.get(road.id);
    if (!profile) return 0;
    const point = road.points[vertex];
    let best = Infinity;
    let lift = 0;
    for (const sample of profile.samples) {
      const distance = Math.hypot(sample.point.x - point.x, sample.point.z - point.z);
      if (distance < best) { best = distance; lift = sample.height - (sample.grade ?? 0); }
    }
    return lift;
  };
  const at = (point) => `${Math.round(point.x)},${Math.round(point.z)}`;
  const counts = { junctions: 0, offGrade: 0, steps: 0, steep: 0, short: 0, buried: 0, nan: 0, bumps: 0, warps: 0, banks: 0, ledges: 0, pairs: 0, footways: 0, driven: 0, jolts: 0, leans: 0, leaning: 0 };
  const findings = [];
  const note = (kind, size, text) => findings.push({ kind, size, text });

  for (const profile of profiles.values()) if (profile.samples.some((sample) => !Number.isFinite(sample.height))) counts.nan += 1;

  // Nodes by the profile builder's own snap; two ways that both run on through one on
  // different levels pass over each other there (roadElevationProfile.ts's `apart`).
  const nodes = new Map();
  for (const road of drivable) {
    road.points.forEach((point, vertex) => {
      if (!near(point)) return;
      const key = `${Math.round(point.x / 0.75)},${Math.round(point.z / 0.75)}`;
      let node = nodes.get(key);
      if (!node) nodes.set(key, node = { point, arms: 0, ways: [] });
      node.arms += vertex === 0 || vertex === road.points.length - 1 ? 1 : 2;
      node.ways.push([road, vertex]);
    });
  }
  const interior = ([road, vertex]) => vertex > 0 && vertex < road.points.length - 1;
  const level = ([road]) => `${road.structure ?? 'ground'}|${road.layer ?? 0}`;
  for (const node of nodes.values()) {
    const passOver = node.ways.length === 2 && node.ways.every(interior) && level(node.ways[0]) !== level(node.ways[1]);
    if (node.ways.length > 1 && !passOver) {
      const heights = node.ways.map(([road, vertex]) => heightAt(road, vertex));
      const known = heights.filter((height) => height !== null);
      let step = 0;
      // A way with no profile lies at its grade, so a profiled one meeting it is off by its lift.
      if (known.length && known.length < heights.length) {
        for (const [road, vertex] of node.ways) if (profiles.has(road.id)) step = Math.max(step, Math.abs(liftAt(road, vertex)));
      } else if (known.length > 1) step = Math.max(...known) - Math.min(...known);
      if (step > 0.15) { counts.steps += 1; note('step', step, `step ${step.toFixed(1)}@${at(node.point)}`); }
    }
    if (node.arms < 3 || !node.ways.every(([road]) => onGround(road))) continue;
    counts.junctions += 1;
    const off = Math.max(...node.ways.map(([road, vertex]) => Math.abs(liftAt(road, vertex))));
    if (off > 0.5) { counts.offGrade += 1; note('junction', off, `junction ${off.toFixed(1)}@${at(node.point)}`); }
  }

  for (const road of drivable) {
    const profile = profiles.get(road.id);
    if (!profile) continue;
    let worst = 0;
    let where = null;
    for (let index = 1; index < profile.samples.length; index += 1) {
      const a = profile.samples[index - 1];
      const b = profile.samples[index];
      const run = b.distanceAlong - a.distanceAlong;
      if (run < 0.5 || !near(b.point)) continue;
      // Only where the profile stands off its grade: a street up a steep hill is the hill.
      if (Math.max(Math.abs(a.height - (a.grade ?? 0)), Math.abs(b.height - (b.grade ?? 0))) < 0.3) continue;
      const grade = Math.abs(b.height - a.height) / run;
      if (grade > worst) { worst = grade; where = b.point; }
    }
    if (worst > 0.11) { counts.steep += 1; note('steep', worst, `steep ${road.kind}/${road.structure ?? 'ground'} ${(worst * 100).toFixed(0)}%@${at(where)}`); }
    if (onGround(road) && !profile.tunnel) {
      const sunk = profile.samples.find((sample) => near(sample.point) && ground && sample.height < groundAt(sample.point) - 0.5);
      if (sunk) { counts.buried += 1; note('buried', groundAt(sunk.point) - sunk.height, `buried ${(groundAt(sunk.point) - sunk.height).toFixed(1)}@${at(sunk.point)}`); }
    }
  }

  // Bridge decks: a bump is the profile standing off its own 40 m running mean along the
  // deck (a crest or a dip the eye reads as a hump, not the deck's long arc); a warp is two
  // side-by-side bridge ways (carriageways, a carriageway and its cycleway) at different
  // heights, which the deck sheet blends into a twist across its width.
  const bridges = data.roads.filter((road) => road.structure === 'bridge' && road.points.length >= 2 && road.points.some(near) && profiles.has(road.id));
  const BUMP_WINDOW = 20;
  for (const road of bridges) {
    const samples = profiles.get(road.id).samples;
    const length = samples[samples.length - 1].distanceAlong;
    if (length < 2 * BUMP_WINDOW) continue;
    let worst = 0;
    let where = null;
    for (let along = BUMP_WINDOW; along <= length - BUMP_WINDOW; along += 2) {
      let sum = 0;
      let count = 0;
      for (let d = -BUMP_WINDOW; d <= BUMP_WINDOW; d += 1) { sum += sampleRoadElevation(profiles.get(road.id), along + d); count += 1; }
      const off = Math.abs(sampleRoadElevation(profiles.get(road.id), along) - sum / count);
      if (off > worst) { worst = off; where = along; }
    }
    if (worst > 0.15) {
      counts.bumps += 1;
      const point = samples.reduce((best, sample) => (Math.abs(sample.distanceAlong - where) < Math.abs(best.distanceAlong - where) ? sample : best)).point;
      note('bump', worst, `bump ${road.kind} ${worst.toFixed(2)}@${at(point)}`);
    }
  }
  const warpSeen = new Set();
  for (const road of bridges) {
    const profile = profiles.get(road.id);
    for (const other of bridges) {
      if (other === road || warpSeen.has(`${other.id}|${road.id}`)) continue;
      warpSeen.add(`${road.id}|${other.id}`);
      const otherProfile = profiles.get(other.id);
      let worst = 0;
      let where = null;
      for (const sample of profile.samples) {
        if (!near(sample.point)) continue;
        let best = Infinity;
        let match = null;
        for (const candidate of otherProfile.samples) {
          const distance = Math.hypot(candidate.point.x - sample.point.x, candidate.point.z - sample.point.z);
          if (distance < best) { best = distance; match = candidate; }
        }
        // Beside it on the same deck: within a deck's width, not one way crossing another.
        if (!match || best > 25 || best < 2) continue;
        const gap = Math.abs(match.height - sample.height);
        // Over bridgeDecks.ts' SAME_LEVEL the two are never one sheet (a ramp over a ramp
        // at a stacked interchange), so nothing is blended between them to twist.
        if (gap > 0.3) continue;
        // Across the deck, as a slope: what the sheet between them tilts by.
        const tilt = gap / best;
        if (tilt > worst) { worst = tilt; where = sample.point; }
      }
      if (worst > 0.04) { counts.warps += 1; note('warp', worst, `warp ${road.kind}~${other.kind} ${(worst * 100).toFixed(0)}%@${at(where)}`); }
    }
  }

  for (const bank of deckBanks({ scene, roads: data.roads.filter((road) => profiles.has(road.id)), near })) {
    counts.banks += 1;
    note('bank', bank.rise, `bank ${bank.kind} ${(bank.slope * 100).toFixed(0)}% rising ${bank.rise.toFixed(1)}m over ${bank.area.toFixed(0)}m2@${at(bank.point)}`);
  }

  // The two carriageways of one bridge, mapped as a way each: one class and layer, within a
  // median of each other and running the same line, more than PAIR_GAP apart in height.
  const PAIR_GAP = 1.5;
  const lineAt = (samples, index) => {
    const a = samples[Math.max(0, index - 1)].point;
    const b = samples[Math.min(samples.length - 1, index + 1)].point;
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return [(b.x - a.x) / length, (b.z - a.z) / length];
  };
  const decks = bridges.filter((road) => getRoadFamily(road.kind) !== 'path' && !road.ramp);
  decks.forEach((road, order) => {
    const { samples } = profiles.get(road.id);
    for (const other of decks.slice(order + 1)) {
      if (other.kind !== road.kind || (other.layer ?? 0) !== (road.layer ?? 0)) continue;
      const theirs = profiles.get(other.id).samples;
      let worst = 0;
      let where = null;
      samples.forEach((sample, index) => {
        if (!near(sample.point)) return;
        let best = 6 + (road.width + other.width) / 2;
        let match = -1;
        theirs.forEach((candidate, at) => {
          const distance = Math.hypot(candidate.point.x - sample.point.x, candidate.point.z - sample.point.z);
          if (distance < best) { best = distance; match = at; }
        });
        if (match < 0 || best < 2) return;
        const [ax, az] = lineAt(samples, index);
        const [bx, bz] = lineAt(theirs, match);
        if (Math.abs(ax * bx + az * bz) < 0.97) return;
        const gap = Math.abs(theirs[match].height - sample.height);
        if (gap > worst) { worst = gap; where = sample.point; }
      });
      if (worst > PAIR_GAP) { counts.pairs += 1; note('pair', worst, `pair ${road.kind} ${worst.toFixed(1)}m@${at(where)}`); }
    }
  });

  // A footway mapped on a bridge right beside a carriageway's, on its layer, off its level: by
  // the metre along it, so a long one parted and a short end are told apart.
  for (const walk of bridges.filter((road) => getRoadFamily(road.kind) === 'path')) {
    const { samples } = profiles.get(walk.id);
    let parted = 0;
    let worst = 0;
    let where = null;
    samples.forEach((sample, index) => {
      if (index === 0 || !near(sample.point)) return;
      const [ax, az] = lineAt(samples, index);
      let gap = Infinity;
      for (const road of decks) {
        if ((road.layer ?? 0) !== (walk.layer ?? 0)) continue;
        const theirs = profiles.get(road.id).samples;
        for (let at = 1; at < theirs.length; at += 1) {
          const a = theirs[at - 1];
          const b = theirs[at];
          const dx = b.point.x - a.point.x;
          const dz = b.point.z - a.point.z;
          const length = Math.hypot(dx, dz);
          if (length < 1e-6) continue;
          const t = ((sample.point.x - a.point.x) * dx + (sample.point.z - a.point.z) * dz) / (length * length);
          if (t < 0 || t > 1) continue;
          const off = Math.hypot(a.point.x + dx * t - sample.point.x, a.point.z + dz * t - sample.point.z);
          if (off > (road.width + walk.width) / 2 + 3 || Math.abs((dx * ax + dz * az) / length) < 0.97) continue;
          gap = Math.min(gap, Math.abs(a.height + (b.height - a.height) * t - sample.height));
        }
      }
      if (gap === Infinity || gap < 1) return;
      parted += sample.distanceAlong - samples[index - 1].distanceAlong;
      if (gap > worst) { worst = gap; where = sample.point; }
    });
    if (parted > 10) { counts.footways += 1; note('footway', worst, `footway ${worst.toFixed(1)}m for ${parted.toFixed(0)}m@${at(where)}`); }
  }

  // Driven, a wheel's track either side of the middle, on what physics stands on: a step up
  // or down between two places LEDGE_STRIDE apart that no grade makes.
  const LEDGE_STRIDE = 0.5;
  const LEDGE = 0.12;
  for (const road of drivable) {
    const profile = profiles.get(road.id);
    if (!profile || profile.tunnel) continue;
    for (const track of [-0.35, 0.35]) {
      let height = null;
      let ledgeAt = -Infinity;
      let along = 0;
      for (let index = 1; index < profile.samples.length; index += 1) {
        const a = profile.samples[index - 1].point;
        const b = profile.samples[index].point;
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        if (length < 1e-6) continue;
        for (let step = 0; step < length; step += LEDGE_STRIDE) {
          const x = a.x + ((b.x - a.x) * step - (b.z - a.z) * track * road.width) / length;
          const z = a.z + ((b.z - a.z) * step + (b.x - a.x) * track * road.width) / length;
          const here = near({ x, z }) && sampleRoadLift(profile, along + step, 0) > 0.5
            ? roadElevationAtPoint(x, z, profiles, 0, (height ?? sampleRoadElevation(profile, along + step)) + 0.6)
            : null;
          if (here !== null && height !== null && Math.abs(here - height) > LEDGE && along + step - ledgeAt > 5) {
            ledgeAt = along + step;
            counts.ledges += 1;
            note('ledge', Math.abs(here - height), `ledge ${road.kind} ${(here - height).toFixed(2)}@${at({ x, z })}`);
          }
          height = here;
        }
        along += length;
      }
    }
  }

  // Every carriageway driven end to end, on the ground too, on what the physics stands on:
  // jolts (a step or a break of grade over a few metres) and leans (the road tilted from one
  // wheel track to the other). The counts above see only decks and profiles.
  const DRIVE_STRIDE = 0.5;
  const JOLT = 0.1;
  const LEAN = 0.08;
  const support = (x, z, from) => composeGroundHeight(
    terrainHeightAtXZIndexed(x, z, terrain), profiles.size ? roadElevationAtPoint(x, z, profiles, 0, from) : null,
    world.getTunnelFootprints()?.at(x, z) ?? null, from);
  for (const road of drivable) {
    const profile = profiles.get(road.id);
    if (road.structure === 'tunnel' || profile?.tunnel) continue;
    const line = [];
    for (let index = 1; index < road.points.length; index += 1) {
      const a = road.points[index - 1];
      const b = road.points[index];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      for (let step = 0; step < length; step += DRIVE_STRIDE) {
        line.push({ x: a.x + ((b.x - a.x) * step) / length, z: a.z + ((b.z - a.z) * step) / length, ax: -(b.z - a.z) / length, az: (b.x - a.x) / length });
      }
    }
    const lifted = (index) => {
      const at = line[index];
      return (roadElevationAtPoint(at.x, at.z, profiles, 0, tracks[1][index] + 0.05) ?? -Infinity) > terrainHeightAtXZIndexed(at.x, at.z, terrain) + 0.05 ? 'raised' : 'ground';
    };
    const tracks = [-0.3, 0, 0.3].map((track) => {
      let last = null;
      return line.map(({ x, z, ax, az }) => {
        const px = x + ax * track * road.width;
        const pz = z + az * track * road.width;
        const from = last ?? (profile ? sampleRoadElevation(profile, 0) : terrainHeightAtXZIndexed(px, pz, terrain));
        last = support(px, pz, from + 0.6);
        return last;
      });
    });
    const REACH = 6;
    let quiet = -Infinity;
    let leaning = -Infinity;
    for (let index = REACH; index < line.length - REACH; index += 1) {
      if (!near(line[index])) continue;
      counts.driven += DRIVE_STRIDE;
      let worst = 0;
      for (const heights of tracks) {
        const step = Math.abs(heights[index] - heights[index - 1]) / DRIVE_STRIDE > 0.3 ? 1 : 0;
        const bend = Math.abs(heights[index + REACH] - 2 * heights[index] + heights[index - REACH]) / (REACH * DRIVE_STRIDE);
        worst = Math.max(worst, step ? Math.abs(heights[index] - heights[index - 1]) + 1 : bend);
      }
      if (worst > JOLT) {
        if (index - quiet > 20) {
          counts.jolts += 1;
          note('jolt', worst, `jolt ${worst > 1 ? `step ${(worst - 1).toFixed(2)}` : `bend ${worst.toFixed(2)}`} ${road.kind}/${road.structure ?? 'ground'} ${lifted(index)}@${at(line[index])}`);
        }
        quiet = index;
      }
      const lean = Math.abs(tracks[2][index] - tracks[0][index]) / (0.6 * road.width);
      if (lean > LEAN) {
        counts.leaning += DRIVE_STRIDE;
        if (index - leaning > 20) {
          counts.leans += 1;
          note('lean', lean, `lean ${lean.toFixed(2)} ${road.kind}/${road.structure ?? 'ground'} ${lifted(index)}@${at(line[index])}`);
        }
        leaning = index;
      }
    }
  }

  const direction = (road, along) => {
    const cumulative = distanceAlong(road);
    let index = 1;
    while (index < cumulative.length - 1 && cumulative[index] < along) index += 1;
    const a = road.points[index - 1];
    const b = road.points[index];
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return [(b.x - a.x) / length, (b.z - a.z) / length];
  };
  for (const crossing of findRoadCrossings(drivable)) {
    if (crossing.resolution !== 'road' || !near(crossing.point)) continue;
    const upper = byId.get(crossing.roadId);
    const lower = byId.get(crossing.otherRoadId);
    if ((lower.layer ?? 0) < 0 && lower.structure !== 'tunnel') continue;
    const upperProfile = profiles.get(upper.id);
    if (!upperProfile) continue;
    // Two ways within 20 degrees of each other are a merge or a pair of carriageways, not a
    // crossing that wants a clearance.
    const [ux, uz] = direction(upper, crossing.distanceAlong);
    const [lx, lz] = direction(lower, crossing.otherDistanceAlong);
    if (Math.abs(ux * lx + uz * lz) > Math.cos((20 * Math.PI) / 180)) continue;
    const lowerProfile = profiles.get(lower.id);
    const gap = sampleRoadElevation(upperProfile, crossing.distanceAlong)
      - (lowerProfile ? sampleRoadElevation(lowerProfile, crossing.otherDistanceAlong) : groundAt(crossing.point));
    // A town's street bridge stands lower over its street than one in the open (townBridges.ts).
    const shortBy = (upperProfile.level ? TOWN_CLEARANCE : CROSSING_VERTICAL_CLEARANCE) - 0.3 - gap;
    if (shortBy > 0) {
      counts.short += 1;
      note('short', shortBy, `short ${shortBy.toFixed(1)}@${at(crossing.point)} ${upper.kind}/${upper.structure ?? 'ground'}>${lower.kind}/${lower.structure ?? 'ground'}`);
    }
  }
  findings.sort((a, b) => b.size - a.size);
  return { counts, findings, roads: drivable.length };
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const places = placesFor(options.targets);
  await installFetch();
  const closeBrowser = installImageDecoding();
  const server = await createServer({ root, appType: 'custom', logLevel: 'error', server: { port: 0, hmr: false, watch: null } });
  const load = (path) => server.ssrLoadModule(path);
  try {
    const config = await load('/src/game/config.ts');
    const geo = await load('/src/world/geo.ts');
    const { originFor } = await load('/src/game/worldOrigin.ts');
    const { createMapLibreProvider } = await load('/src/world/providers/maplibreProvider.ts');
    const { createThreeWorld } = await load('/src/world/threeWorld.ts');
    const { DEFAULT_RENDER_OPTIONS, applyQualityPreset, groundGridSpecFor } = await load('/src/world/render/renderOptions.ts');
    const { startSnapshotElevation } = await load('/src/world/providers/snapshotGround.ts');
    const { getRoadFamily } = await load('/src/world/roads/roadStyle.ts');
    const { findRoadCrossings, sampleRoadElevation, sampleRoadLift, roadElevationAtPoint, CROSSING_VERTICAL_CLEARANCE } = await load('/src/world/roads/roadElevationProfile.ts');
    const { TOWN_CLEARANCE } = await load('/src/world/roads/townBridges.ts');
    const { elevationSamplerFor } = await load('/src/world/terrain/elevation.ts');
    const { composeGroundHeight } = await load('/src/world/roads/tunnelGround.ts');
    const { buildGroundIndex, terrainHeightAtXZIndexed } = await load('/src/world/terrain/terrain.ts');
    const { applyWorldGeneration, DEFAULT_WORLD_GENERATION } = await load('/src/world/worldGeneration.ts');
    const THREE = await load('three');
    const modules = { getRoadFamily, findRoadCrossings, sampleRoadElevation, sampleRoadLift, roadElevationAtPoint, CROSSING_VERTICAL_CLEARANCE, TOWN_CLEARANCE, elevationSamplerFor, composeGroundHeight, terrainHeightAtXZIndexed };
    const totals = { junctions: 0, offGrade: 0, steps: 0, steep: 0, short: 0, buried: 0, nan: 0, bumps: 0, warps: 0, banks: 0, ledges: 0, pairs: 0, footways: 0, driven: 0, jolts: 0, leans: 0, leaning: 0, errors: 0, buildMs: 0 };
    const report = [];
    for (const [name, [lng, lat]] of places) {
      const center = { lng, lat };
      // Far from home a place is played from an origin of its own. Measured from Nacka, east
      // and west in Hong Kong came out at half their length and every grade at twice itself.
      const origin = originFor(center);
      const local = geo.lngLatToLocal(origin, center);
      // On the surveyed ground whatever the game's default: most of what it counts is how
      // roads meet a slope.
      const renderOptions = applyQualityPreset({ ...DEFAULT_RENDER_OPTIONS, terrain: { ...DEFAULT_RENDER_OPTIONS.terrain, elevation: 1 } }, 'balanced');
      const signal = new AbortController().signal;
      let world = null;
      try {
        const attach = startSnapshotElevation(origin, center, config.WORLD_DATA_RADIUS.terrain, undefined, signal, groundGridSpecFor(renderOptions), { load: () => null });
        const mapped = await attach(await createMapLibreProvider().load(center, config.WORLD_DATA_RADIUS, signal, origin, undefined, 'foreground'));
        const data = options.played ? applyWorldGeneration(mapped, DEFAULT_WORLD_GENERATION) : mapped;
        const scene = new THREE.Scene();
        world = createThreeWorld(scene);
        world.setRenderOptions(renderOptions);
        world.setAnchor(local.x, local.z);
        const started = performance.now();
        world.replace(data, { incremental: true });
        while (world.pump(12)) { /* the loading curtain's pump, to completion */ }
        const buildMs = performance.now() - started;
        const terrain = buildGroundIndex(data.parks, data, renderOptions.terrain);
        const result = measure({ world, scene, data, center: local, radius: options.radius, modules: { ...modules, terrain } });
        for (const key of Object.keys(result.counts)) totals[key] += result.counts[key];
        totals.buildMs += buildMs;
        report.push({ name, lng, lat, buildMs: Math.round(buildMs), roads: result.roads, ...result.counts, findings: result.findings.map((finding) => finding.text) });
        const c = result.counts;
        const worst = result.findings.slice(0, options.notes).map((finding) => finding.text).join('  ');
        console.log(`${name.padEnd(18)} ${String(Math.round(buildMs)).padStart(5)}ms ${String(result.roads).padStart(4)} roads  J ${c.junctions} off ${c.offGrade} steps ${c.steps} steep ${c.steep} short ${c.short} buried ${c.buried} nan ${c.nan} bumps ${c.bumps} warps ${c.warps} banks ${c.banks} ledges ${c.ledges} pairs ${c.pairs} footways ${c.footways} jolts ${c.jolts} leans ${c.leans} (${Math.round(c.leaning)} of ${Math.round(c.driven)}m)${data.elevation ? '' : ' (flat: no elevation)'}${worst ? `  | ${worst}` : ''}`);
      } catch (error) {
        totals.errors += 1;
        report.push({ name, lng, lat, error: String(error?.message ?? error) });
        console.log(`${name.padEnd(18)} ERROR ${error?.message ?? error}`);
      } finally {
        world?.dispose();
      }
    }
    totals.buildMs = Math.round(totals.buildMs);
    console.log(`TOTAL ${places.length} places  ${JSON.stringify(totals)}`);
    if (options.json) writeFileSync(options.json, `${JSON.stringify({ totals, places: report }, null, 2)}\n`);
  } finally {
    await server.close();
    await closeBrowser();
  }
}

// Exited rather than left to drain: once Chromium has been launched, something Playwright
// leaves behind holds the event loop open after the browser and the server have closed.
main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
