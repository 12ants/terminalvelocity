/**
 * The opening ride, routed the way the game routes it: resolveBusRoute over the real
 * MapLibre provider, fed the corridor's own tiles from the shipped cache in
 * vendor/worldcache, so whatever CORRIDOR_PADDING and the provider's tile cap leave out
 * is left out here too.
 *
 * It exists because an earlier route started by snapping onto the Södra länken tunnel
 * ramp 6m from the start and rode the tunnel for 760m: on screen the bus crossed grass,
 * passed through houses and named its street 'UNNAMED ROAD'. That is a property of
 * real data, which a synthetic graph cannot reproduce.
 *
 * It also holds the ride to its brief: all of it on Djurgården, through woods and open ground,
 * ending with a meadow on the door side and a horse out on the grass.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { resolveBusRoute, type BusRouteResult } from '@/game/vehicles/busCorridor';
import { BUS_DIMENSIONS, BUS_SCALE } from '@/game/vehicles/busGeometry';
import {
  advanceRideSpeed, BUS_SPEED, buildRideProfile, describeInfeasibility, easeRideProfile, profileSpeedLimit, sampleRide,
} from '@/game/vehicles/busRouting';
import { wrapAngle } from '@/world/angle';
import { OPENING_RIDE, START_LOCATION } from '@/game/config';
import { isSafeSpawnPoint } from '@/game/randomSpawn';
import { isBusDrivableKind, PIER_KIND } from '@/world/roads/roadStyle';
import { lngLatToLocal, localToLngLat, pointInRing, pointSegmentDistanceSquared, ringBounds } from '@/world/geo';
import { createMapLibreProvider } from '@/world/providers/maplibreProvider';
import { resetTileSource } from '@/world/providers/vectorTileSource';
import { createSpatialGrid } from '@/world/spatialGrid';
import { isSurfaceVisible } from '@/world/roads/surfaceVisibility';
import type { LocalPoint, WorldBuilding, WorldData, WorldDataProvider, WorldRoad } from '@/world/types';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
/** vectorTileSource's TileJSON index. The template it hands back is never reached: every
 * corridor tile is in the cache, and the test fails if one is not. */
const TILE_INDEX_URL = 'https://tiles.openfreemap.org/planet';
const NETWORK_TEMPLATE = 'https://tiles.invalid/{z}/{x}/{y}.pbf';

/** Half a carriageway, but never under the 2.5m the router's path simplification may
 * move the line, so a straightened bend on a narrow street is not read as off-road. */
const ON_ROAD_TOLERANCE = 3;

/** Södra Djurgården, between the bridge to the city and Blockhusudden. The water round it is
 * the other side of these on all but the canal's. */
const DJURGARDEN = { west: 18.09, east: 18.16, south: 59.318, north: 59.3315 };

const PROFILE_STEP = 100;
/** "Sparse" counts the buildings within about a block of the bus. */
const SPARSE_RADIUS = 80;
/** Open grass round the horse, metres: room to mount it and ride off. */
const MEADOW_RADIUS = 30;

/** Metres of `path`, sampled every metre up to `untilMeters`, for which `test` holds at
 * the sample, given the unit direction of travel there. */
function metresWhere(
  path: LocalPoint[],
  test: (point: LocalPoint, dx: number, dz: number) => boolean,
  untilMeters = Infinity,
): number {
  let metres = 0;
  let travelled = 0;
  for (let index = 1; index < path.length && travelled < untilMeters; index += 1) {
    const a = path[index - 1];
    const b = path[index];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length <= 0) continue;
    const dx = (b.x - a.x) / length;
    const dz = (b.z - a.z) / length;
    for (let along = 0.5; along < length && travelled + along < untilMeters; along += 1) {
      if (test({ x: a.x + dx * along, z: a.z + dz * along }, dx, dz)) metres += Math.min(1, length - along + 0.5);
    }
    travelled += length;
  }
  return metres;
}

interface Segment { a: LocalPoint; b: LocalPoint; reach: number; road: WorldRoad }

function drawnSegmentGrid(data: WorldData, tolerance = ON_ROAD_TOLERANCE) {
  const segments: Segment[] = [];
  for (const road of data.roads) {
    if (!isBusDrivableKind(road.kind) || road.kind === PIER_KIND || !isSurfaceVisible(road)) continue;
    const reach = Math.max(road.width / 2, tolerance);
    for (let index = 1; index < road.points.length; index += 1) {
      segments.push({ a: road.points[index - 1], b: road.points[index], reach, road });
    }
  }
  return createSpatialGrid(segments, ({ a, b, reach }) => ({
    minX: Math.min(a.x, b.x) - reach, maxX: Math.max(a.x, b.x) + reach,
    minZ: Math.min(a.z, b.z) - reach, maxZ: Math.max(a.z, b.z) + reach,
  }), { cellMeters: 25 });
}

const under = (point: LocalPoint) => ({ minX: point.x, maxX: point.x, minZ: point.z, maxZ: point.z });
const covers = (point: LocalPoint, { a, b, reach }: Segment) =>
  pointSegmentDistanceSquared(point.x, point.z, a, b) <= reach * reach;

/** True where a drawn, drivable road's carriageway lies under the point. */
function onDrawnRoad(data: WorldData): (point: LocalPoint) => boolean {
  const grid = drawnSegmentGrid(data);
  return (point) => grid.anyNear(under(point), (segment) => covers(point, segment));
}

/** Cosine above which a carriageway under the bus counts as the one it is driving along
 * rather than one it is crossing: within about 45 degrees. */
const ALONG_COSINE = 0.7;

/**
 * True where the bus is driving along a one-way carriageway against its traffic, and no
 * carriageway under it in that direction allows it. Only the second half makes this a
 * wrong-way test rather than a one-way test: where a two-way street meets the end of a
 * one-way one, both are under the bus, and that is not wrong.
 */
function againstTraffic(data: WorldData): (point: LocalPoint, dx: number, dz: number) => boolean {
  const grid = drawnSegmentGrid(data);
  return (point, dx, dz) => {
    let along = false;
    const allowed = grid.anyNear(under(point), (segment) => {
      if (!covers(point, segment)) return false;
      const sx = segment.b.x - segment.a.x;
      const sz = segment.b.z - segment.a.z;
      const cosine = (sx * dx + sz * dz) / (Math.hypot(sx, sz) || 1);
      if (Math.abs(cosine) < ALONG_COSINE) return false;
      along = true;
      const oneway = segment.road.oneway;
      return !oneway || Math.sign(cosine) === oneway;
    });
    return along && !allowed;
  };
}

function distanceToRing(point: LocalPoint, ring: LocalPoint[]): number {
  if (pointInRing(point, ring)) return 0;
  let nearest = Infinity;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    nearest = Math.min(nearest, pointSegmentDistanceSquared(point.x, point.z, ring[previous], ring[index]));
  }
  return Math.sqrt(nearest);
}

/** How many building footprints come within `radius` of the point. */
function buildingsNear(buildings: WorldBuilding[], radius: number): (point: LocalPoint) => number {
  const footprints = buildings.map((building) => building.rings[0] ?? []).filter((ring) => ring.length >= 3);
  const grid = createSpatialGrid(footprints, ringBounds, { cellMeters: 50 });
  return (point) => {
    const near = new Set<LocalPoint[]>();
    grid.forEachNear(
      { minX: point.x - radius, maxX: point.x + radius, minZ: point.z - radius, maxZ: point.z + radius },
      (ring) => { if (distanceToRing(point, ring) <= radius) near.add(ring); },
    );
    return near.size;
  };
}

function insideBuilding(buildings: WorldBuilding[]): (point: LocalPoint) => boolean {
  const footprints = buildings.map((building) => building.rings[0] ?? []).filter((ring) => ring.length >= 3);
  const grid = createSpatialGrid(footprints, ringBounds, { cellMeters: 50 });
  return (point) => grid.anyNear(
    { minX: point.x, maxX: point.x, minZ: point.z, maxZ: point.z },
    (ring) => pointInRing(point, ring),
  );
}

describe('the opening ride on the shipped tiles', () => {
  let route: BusRouteResult;
  let fetched: WorldData;
  let networkRequests = 0;

  beforeAll(async () => {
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

    const real = createMapLibreProvider();
    // resolveBusRoute asks for a nominal building radius, since routing ignores them;
    // this widens only that, so the route can be checked against every footprint in the
    // tiles it was planned over. The roads it routes on are exactly the ones it asked for.
    const provider: WorldDataProvider = {
      source: 'maplibre',
      async load(center, radius, signal, origin, corridor, priority) {
        fetched = await real.load(center, { ...radius, buildings: 1e6 }, signal, origin, corridor, priority);
        return fetched;
      },
    };
    route = await resolveBusRoute(OPENING_RIDE.from, OPENING_RIDE.to, new AbortController().signal, provider);
  }, 30_000);

  afterAll(() => {
    vi.unstubAllGlobals();
    resetTileSource();
  });

  it('routes inside the corridor fetch, every tile of it shipped', () => {
    expect(networkRequests).toBe(0);
    expect(route.ok).toBe(true);
  });

  it('stays on roads the player can see', () => {
    if (!route.ok) throw new Error('no route');
    const drawn = onDrawnRoad(fetched);
    // Was 895m, the first 760 of them up the tunnel ramp and along the tunnel.
    expect(metresWhere(route.path, (point) => !drawn(point))).toBeLessThan(50);
    expect(drawn(route.path[0])).toBe(true);
  });

  it('never drives through a building', () => {
    if (!route.ok) throw new Error('no route');
    // Was 79m.
    expect(metresWhere(route.path, insideBuilding(fetched.buildings))).toBe(0);
  });

  it('stays on Djurgården, past few buildings', () => {
    if (!route.ok) throw new Error('no route');
    const near = buildingsNear(fetched.buildings, SPARSE_RADIUS);
    const buildings: number[] = [];
    for (let travelled = 0; travelled < route.lengthMeters; travelled += PROFILE_STEP) {
      const { point } = sampleRide(route.path, travelled);
      const { lng, lat } = localToLngLat(START_LOCATION, point);
      expect(lng).toBeGreaterThan(DJURGARDEN.west);
      expect(lng).toBeLessThan(DJURGARDEN.east);
      expect(lat).toBeGreaterThan(DJURGARDEN.south);
      expect(lat).toBeLessThan(DJURGARDEN.north);
      buildings.push(near(point));
    }
    expect(buildings.reduce((sum, count) => sum + count, 0) / buildings.length).toBeLessThanOrEqual(4);
    expect(Math.max(...buildings)).toBeLessThanOrEqual(8);
  });

  it('drives on drawn carriageways, with the traffic, round corners it can take', () => {
    if (!route.ok) throw new Error('no route');
    const drawn = onDrawnRoad(fetched);
    expect(metresWhere(route.path, (point) => !drawn(point))).toBeLessThan(5);
    expect(metresWhere(route.path, againstTraffic(fetched))).toBeLessThan(5);
    // One tight corner, taken wide and at walking pace; the rest is within the bus's lock.
    const tight = buildRideProfile(route.path).infeasible;
    expect(tight.length).toBeLessThanOrEqual(6);
    for (const { radius } of tight) expect(radius).toBeGreaterThan(6);
  });

  it('keeps all four wheels on the asphalt, and never jumps sideways or snatches', () => {
    if (!route.ok) throw new Error('no route');
    const { path } = route;
    const drawn = drawnSegmentGrid(fetched, 0);
    const profile = easeRideProfile(buildRideProfile(path));
    const wheelbase = BUS_DIMENSIONS.wheelbase * BUS_SCALE;
    const track = (BUS_DIMENSIONS.track * BUS_SCALE) / 2;
    const dt = 1 / 30;
    let speed = 0;
    let offRoad = 0;
    let sideways = 0;
    let hardest = 0;
    let yawRate = 0;
    let brakings = 0;
    let braking = false;
    let last: { x: number; z: number; heading: number } | null = null;
    for (let travelled = 0; travelled < profile.length - 0.3;) {
      const next = advanceRideSpeed(speed, profileSpeedLimit(profile, travelled), dt);
      hardest = Math.max(hardest, (speed - next) / dt);
      if (next < speed - 0.35 * dt && !braking) brakings += 1;
      braking = next < speed - 0.35 * dt;
      speed = next;
      travelled += speed * dt;
      if (travelled < wheelbase) continue;
      const front = sampleRide(path, travelled).point;
      const rear = sampleRide(path, travelled - wheelbase).point;
      const heading = Math.atan2(front.x - rear.x, front.z - rear.z);
      const [cos, sin] = [Math.cos(heading), Math.sin(heading)];
      const centre = { x: (front.x + rear.x) / 2, z: (front.z + rear.z) / 2, heading };
      const wheels = [front, rear].flatMap((axle) => [track, -track].map((side) => ({ x: axle.x + cos * side, z: axle.z - sin * side })));
      if (!wheels.every((wheel) => drawn.anyNear(under(wheel), (segment) => covers(wheel, segment)))) offRoad += speed * dt;
      if (last) {
        sideways = Math.max(sideways, Math.abs((centre.x - last.x) * cos - (centre.z - last.z) * sin));
        yawRate = Math.max(yawRate, Math.abs(wrapAngle(heading - last.heading)) / dt);
      }
      last = centre;
    }
    // Was 1130m, with jumps of up to 0.57m in a thirtieth of a second.
    expect(offRoad).toBeLessThan(2);
    expect(sideways).toBeLessThan(0.05);
    expect(yawRate).toBeLessThan(0.7);
    expect(hardest).toBeLessThan(1.4);
    // The bends worth slowing for, not a dab of the brakes for every point in them.
    expect(brakings).toBeLessThanOrEqual(12);
  });

  it('ends with the horse out in a meadow on the door side', () => {
    if (!route.ok) throw new Error('no route');
    const horse = lngLatToLocal(START_LOCATION, OPENING_RIDE.horse);
    const stop = sampleRide(route.path, route.lengthMeters);
    const dx = horse.x - stop.point.x;
    const dz = horse.z - stop.point.z;
    // The kerb side is the negated +x one (terminalVelocityRuntime's `basis`).
    expect(-dx * Math.cos(stop.heading) + dz * Math.sin(stop.heading)).toBeGreaterThan(10);
    // Ahead, where the player set down is looking.
    expect(dx * Math.sin(stop.heading) + dz * Math.cos(stop.heading)).toBeGreaterThan(15);
    expect(Math.hypot(dx, dz)).toBeLessThan(45);
    const inside = (areas: WorldData['parks'], point: LocalPoint) => areas.some(({ rings }) =>
      pointInRing(point, rings[0]) && !rings.slice(1).some((hole) => pointInRing(point, hole)));
    const grass = fetched.parks.filter((park) => park.kind === 'grass');
    const wood = fetched.parks.filter((park) => park.kind === 'wood');
    for (let step = 0; step < 24; step += 1) {
      const angle = (step / 24) * Math.PI * 2;
      for (const radius of [0, 2, MEADOW_RADIUS / 2, MEADOW_RADIUS]) {
        const point = { x: horse.x + Math.cos(angle) * radius, z: horse.z + Math.sin(angle) * radius };
        expect(isSafeSpawnPoint(point, fetched)).toBe(true);
        expect(inside(wood, point)).toBe(false);
        if (radius <= 2) expect(inside(grass, point)).toBe(true);
      }
    }
  });

  it('is long enough to walk to the driver, and short enough to arrive', () => {
    if (!route.ok) throw new Error('no route');
    // 1.6km, a little over two minutes at cruise.
    expect(route.lengthMeters).toBeGreaterThan(1_500);
    expect(route.lengthMeters).toBeLessThan(6_000);
  });

  it('starts the player clear of water and buildings, beside the street the bus boards on', () => {
    if (!route.ok) throw new Error('no route');
    const start = lngLatToLocal(START_LOCATION, OPENING_RIDE.from);
    expect(isSafeSpawnPoint(start, fetched)).toBe(true);
    // Every drivable kind, hidden or not, so a tunnel or a driveway nearer than the street
    // is caught rather than skipped.
    let nearest: { road: WorldRoad; distance: number } | null = null;
    for (const road of fetched.roads) {
      if (!isBusDrivableKind(road.kind) || road.kind === PIER_KIND) continue;
      for (let index = 1; index < road.points.length; index += 1) {
        const distance = Math.sqrt(pointSegmentDistanceSquared(start.x, start.z, road.points[index - 1], road.points[index]));
        if (!nearest || distance < nearest.distance) nearest = { road, distance };
      }
    }
    if (!nearest) throw new Error('no street');
    expect(isSurfaceVisible(nearest.road)).toBe(true);
    expect(nearest.road.kind).not.toBe('service');
    expect(nearest.road.kind).not.toMatch(/_construction$/);
    // Off the carriageway, and a short walk from it.
    expect(nearest.distance).toBeGreaterThan(10);
    expect(nearest.distance).toBeLessThan(30);
    // The bus the opening films is the one beside the player, not one a street away.
    expect(Math.hypot(route.path[0].x - start.x, route.path[0].z - start.z)).toBeLessThan(50);
  });

  it('still quotes an ETA, signal stops and a ride profile', () => {
    if (!route.ok) throw new Error('no route');
    expect(Number.isFinite(route.etaSeconds)).toBe(true);
    expect(route.etaSeconds).toBeGreaterThan(route.lengthMeters / BUS_SPEED);
    for (const stop of route.signalStops) {
      expect(stop.traveledMeters).toBeGreaterThanOrEqual(0);
      expect(stop.traveledMeters).toBeLessThanOrEqual(route.lengthMeters);
    }
    const profile = buildRideProfile(route.path);
    expect(profile.length).toBeCloseTo(route.lengthMeters, 6);
    expect(typeof describeInfeasibility(profile.infeasible)).toBe('string');
  });
});
