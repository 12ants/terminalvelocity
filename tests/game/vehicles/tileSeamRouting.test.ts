/**
 * Joining the two copies of a way that neighbouring vector tiles each clip ~19.5m past
 * their shared edge (see SEAM_JOIN_TOLERANCE in busRouting.ts).
 *
 * The synthetic cases pin the rule: overlapping copies join, roads that merely lie near
 * each other do not, and a one-way road stays one-way through the join. The shipped-tile
 * cases are the reason it exists: the x 9019/9020 tile edge at 18.1934E cut Skuru,
 * Ektorp and Björknäs off the road graph, and the tile corner beside the start cut off
 * Saltsjöbadsleden's outbound carriageway. Neither shows on synthetic data.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { resolveBusRoute } from '@/game/vehicles/busCorridor';
import { buildRoadGraph, findRoute, pathLength, WRONG_WAY_COST, type RoadGraph } from '@/game/vehicles/busRouting';
import { START_LOCATION, TELEPORT_LOCATIONS } from '@/game/config';
import { lngLatToLocal } from '@/world/geo';
import { createMapLibreProvider } from '@/world/providers/maplibreProvider';
import { resetTileSource } from '@/world/providers/vectorTileSource';
import type { LngLat, LocalPoint, WorldRoad } from '@/world/types';

function road(id: string, points: Array<[number, number]>, extra: Partial<WorldRoad> = {}): WorldRoad {
  return { id, kind: 'primary', width: 12, points: points.map(([x, z]) => ({ x, z })), ...extra };
}

/** Number of junctions reachable from the one nearest `from`, links followed either way. */
function componentSize(graph: RoadGraph, from: LocalPoint): number {
  let start = -1;
  let nearest = Infinity;
  graph.forEachNode((node) => {
    const distance = Math.hypot(node.data.x - from.x, node.data.z - from.z);
    if (distance < nearest) {
      nearest = distance;
      start = node.id as number;
    }
  });
  const seen = new Set<number>([start]);
  const stack = [start];
  while (stack.length) {
    graph.forEachLinkedNode(stack.pop()!, (node) => {
      if (seen.has(node.id as number)) return;
      seen.add(node.id as number);
      stack.push(node.id as number);
    });
  }
  return seen.size;
}

/**
 * A tile edge at x = 200. The west tile's copy runs to 219.5 and the east tile's from
 * 180.5, the way OpenMapTiles clips with its buffer, and no vertex of one lies within the
 * 2m snap of the other's. The east copy's start sits 0.1m off the west copy's line, about
 * what the shipped tiles show.
 */
const westCopy = (extra: Partial<WorldRoad> = {}) => road('west', [[0, 0], [100, 0], [219.5, 0]], extra);
const eastCopy = (extra: Partial<WorldRoad> = {}) => road('east', [[180.5, 0.1], [250, 0.1], [400, 0]], extra);

/** Across the seam from both starts, on the shipped tiles. */
const RYSSBERGEN = TELEPORT_LOCATIONS.find((place) => place.label === 'Ryssbergen South')!;

describe('joining the copies of a way at a tile seam', () => {
  it('routes across two overlapping clipped copies', () => {
    const graph = buildRoadGraph([westCopy(), eastCopy()]);
    const path = findRoute(graph, { x: 0, z: 0 }, { x: 400, z: 0 });
    expect(path).not.toBeNull();
    // Along the road, not out to either clipped end and back.
    expect(pathLength(path!)).toBeLessThan(401);
    expect(componentSize(graph, { x: 0, z: 0 })).toBe(6);
  });

  it('joins whichever way round the copies list their points', () => {
    const reversed = road('east', [[400, 0], [250, 0.1], [180.5, 0.1]]);
    const graph = buildRoadGraph([westCopy(), reversed]);
    expect(findRoute(graph, { x: 0, z: 0 }, { x: 400, z: 0 })).not.toBeNull();
  });

  it('joins at a tile corner, where two copies share each clipped end', () => {
    // Where a way crosses near a tile corner, both tiles of a column clip their copies at
    // the same edge, so on each side the clipped end is shared and has two neighbours,
    // both behind it: not a dead end by degree. Saltsjöbadsleden beside the start.
    const north = road('north', [[0, 0], [100, 0], [219.5, 0]]);
    const south = road('south', [[160, 0.5], [219.5, 0]]);
    const eastNorth = road('east-north', [[180.5, 0.1], [240, -0.3]]);
    const eastSouth = road('east-south', [[180.5, 0.1], [250, 0.1], [400, 0]]);
    const graph = buildRoadGraph([north, south, eastNorth, eastSouth]);
    expect(findRoute(graph, { x: 0, z: 0 }, { x: 400, z: 0 })).not.toBeNull();
  });

  it('does not join a dead end to a parallel road beside it', () => {
    // Two streets of one kind, side by side, 3m apart where they overlap: a cul-de-sac
    // next to a frontage road, or two carriageways.
    const graph = buildRoadGraph([road('a', [[0, 0], [219.5, 0]]), road('b', [[180.5, 3], [400, 3]])]);
    expect(findRoute(graph, { x: 0, z: 0 }, { x: 400, z: 3 })).toBeNull();
  });

  it('does not join a dead end that stops just short of a crossing road', () => {
    // 0.8m short of the crossing road's line, but at right angles to it: a junction the
    // map does not have.
    const graph = buildRoadGraph([road('main', [[0, 0], [400, 0]]), road('side', [[200, -100], [200.3, -0.8]])]);
    expect(findRoute(graph, { x: 200, z: -100 }, { x: 0, z: 0 })).toBeNull();
  });

  it('does not join roads that differ in kind, structure or layer', () => {
    for (const extra of [{ kind: 'service' }, { structure: 'bridge' as const, layer: 1 }, { layer: 1 }]) {
      const graph = buildRoadGraph([westCopy(), eastCopy(extra)]);
      expect(findRoute(graph, { x: 0, z: 0 }, { x: 400, z: 0 })).toBeNull();
    }
  });

  it('does not join one-way roads whose traffic runs opposite ways', () => {
    const graph = buildRoadGraph([
      westCopy({ oneway: 1 }),
      road('east', [[400, 0], [250, 0.1], [180.5, 0.1]], { oneway: 1 }),
    ]);
    expect(findRoute(graph, { x: 0, z: 0 }, { x: 400, z: 0 })).toBeNull();
  });

  it('keeps a one-way road one-way through the join', () => {
    const graph = buildRoadGraph([westCopy({ oneway: 1 }), eastCopy({ oneway: 1 })]);
    let links = 0;
    graph.forEachLink((link) => {
      const from = graph.getNode(link.fromId)!.data;
      const to = graph.getNode(link.toId)!.data;
      // Every link, the split halves included, is priced by which way it runs.
      expect(link.data.weight).toBe(to.x > from.x ? 1 : WRONG_WAY_COST);
      links += 1;
    });
    // The copies' 4 segments, each twin segment split where the other's end lies on it,
    // and the 39m overlap between the two ends shared by both splits: 5 segments.
    expect(links).toBe(10);
    const path = findRoute(graph, { x: 0, z: 0 }, { x: 400, z: 0 })!;
    expect(path.map((point) => point.x)).toEqual([...path.map((point) => point.x)].sort((a, b) => a - b));
  });
});

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const TILE_INDEX_URL = 'https://tiles.openfreemap.org/planet';
const NETWORK_TEMPLATE = 'https://tiles.invalid/{z}/{x}/{y}.pbf';

/** The x 9019/9020 tile edge. */
const SEAM_LNG = 18.193359375;
/** A vertex of Värmdöleden's westbound carriageway in Skuru, east of the seam. */
const SKURU: LngLat = { lng: 18.205301, lat: 59.31621 };
/** A vertex of Saltsjöbadsleden's outbound (eastbound) carriageway, 44m from the start. */
const SALTSJOBADSLEDEN_OUTBOUND: LngLat = { lng: 18.214436, lat: 59.292751 };

describe('tile seams on the shipped tiles', () => {
  let networkRequests = 0;

  beforeAll(() => {
    resetTileSource();
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      if (input === TILE_INDEX_URL) return { ok: true, status: 200, json: async () => ({ tiles: [NETWORK_TEMPLATE] }) };
      if (input === '/worldcache/tiles/manifest.json') {
        const manifest = JSON.parse(readFileSync(resolve(rootDir, 'vendor/worldcache/tiles/manifest.json'), 'utf8')) as unknown;
        return { ok: true, status: 200, json: async () => manifest };
      }
      const local = /^\/worldcache\/tiles\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(input);
      if (local) {
        try {
          const bytes = readFileSync(resolve(rootDir, 'vendor/worldcache/tiles', local[1], local[2], `${local[3]}.pbf`));
          const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          return { ok: true, status: 200, arrayBuffer: async () => body };
        } catch {
          // Not shipped: falls through to the network, which this test does not have.
        }
      }
      networkRequests += 1;
      return { ok: false, status: 404 };
    }));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    resetTileSource();
  });

  it('routes from Värmdöleden in Skuru across the 18.1934E seam into the city', async () => {
    const route = await resolveBusRoute(SKURU, RYSSBERGEN, new AbortController().signal, createMapLibreProvider());
    expect(networkRequests).toBe(0);
    if (!route.ok) throw new Error(`no route: ${route.reason}`);
    const pick = lngLatToLocal(START_LOCATION, SKURU);
    const seamX = lngLatToLocal(START_LOCATION, { lng: SEAM_LNG, lat: SKURU.lat }).x;
    // Boarded on Värmdöleden itself, not on a street the router could still reach.
    expect(Math.hypot(route.path[0].x - pick.x, route.path[0].z - pick.z)).toBeLessThan(3);
    expect(route.path.some((point) => point.x < seamX - 100)).toBe(true);
    // 3.6km in a straight line; the drive is not a detour round some other way across.
    expect(route.lengthMeters).toBeLessThan(6_000);
  }, 30_000);

  it("routes from Saltsjöbadsleden's outbound carriageway beside the start", async () => {
    const route = await resolveBusRoute(
      SALTSJOBADSLEDEN_OUTBOUND, RYSSBERGEN, new AbortController().signal, createMapLibreProvider(),
    );
    expect(networkRequests).toBe(0);
    if (!route.ok) throw new Error(`no route: ${route.reason}`);
    const pick = lngLatToLocal(START_LOCATION, SALTSJOBADSLEDEN_OUTBOUND);
    // On the outbound carriageway itself, not the inbound one 14m away, which always routed.
    expect(Math.hypot(route.path[0].x - pick.x, route.path[0].z - pick.z)).toBeLessThan(3);
    expect(route.lengthMeters).toBeLessThan(6_000);
  }, 30_000);
});
