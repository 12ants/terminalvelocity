/**
 * Where the wild animals are: a pure function of the map, square by square, as the horses'
 * fields are (vehicles/horseField.ts). Gulls keep to the water near a shore, deer to the
 * grass along a wood's edge, and foxes to wherever is not built on.
 */
import { pointSegmentDistanceSquared } from '@/world/geo';
import type { LocalPoint, WorldData, WorldRoad } from '@/world/types';
import { horseChance as chance } from '@/game/vehicles/horseCoats';

export const WILD_CELL = 130;

const GREEN: ReadonlySet<string> = new Set([
  'grass', 'grassland', 'meadow', 'park', 'farmland', 'recreation_ground', 'pasture', 'heath', 'village_green',
]);
const WOODED: ReadonlySet<string> = new Set(['wood', 'forest']);
/** Green on the map but fenced or played on: no place for a deer to be met. */
const SHUT: ReadonlySet<string> = new Set(['pitch', 'playground', 'allotments', 'plant_nursery', 'flowerbed']);

const DEER_CHANCE = 0.6;
const FOX_CHANCE = 0.3;
const GULL_CHANCE = 0.75;
const TRIES = 8;
/** How near the trees a deer grazes, and how near the shore gulls gather, metres. */
const WOOD_EDGE = 24;
const SHORE = 45;

export type WildData = Pick<WorldData, 'roads' | 'buildings' | 'parks' | 'water'>;

export interface WildMap {
  water(x: number, z: number): boolean;
  built(x: number, z: number): boolean;
  wood(x: number, z: number): boolean;
  /** Grass or wood with no road, water or house on it: where a deer goes of its own will. */
  green(x: number, z: number): boolean;
}

export interface WildSpot { key: string; x: number; z: number; seed: number }

interface Box { minX: number; maxX: number; minZ: number; maxZ: number }
/** An area as its edges, four numbers each, by the BAND of z they run through: a wood or a
 * bay has thousands of corners, and an animal picking its way asks of dozens of points. */
interface Outline extends Box { bands: Map<number, number[]> }
const BAND = 16;
const CORNERS_A_STEP = 4000;

/** Even-odd over all the rings at once, so a hole is out of it. */
const inside = (areas: readonly Outline[], x: number, z: number) => {
  const band = Math.floor(z / BAND);
  return areas.some(({ bands, minX, maxX, minZ, maxZ }) => {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return false;
    const edges = bands.get(band);
    if (!edges) return false;
    let within = false;
    for (let k = 0; k < edges.length; k += 4) {
      const az = edges[k + 1];
      const bz = edges[k + 3];
      if (az > z !== bz > z && x < ((edges[k + 2] - edges[k]) * (z - az)) / (bz - az) + edges[k]) within = !within;
    }
    return within;
  });
};

/** The map within `reach` of (x, z), a slice at a time: all of a snapshot's ways and houses
 * in one go is a frame of a phone's time. */
export function* gatherWildsJob(data: WildData, x: number, z: number, reach: number): Generator<void, WildMap, void> {
  let gone = 0;
  const boxOf = (points: readonly LocalPoint[]) => {
    const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (const point of points) {
      box.minX = Math.min(box.minX, point.x);
      box.maxX = Math.max(box.maxX, point.x);
      box.minZ = Math.min(box.minZ, point.z);
      box.maxZ = Math.max(box.maxZ, point.z);
    }
    return box;
  };
  const near = (box: Box, by: number) => box.minX - by <= x + reach && box.maxX + by >= x - reach
    && box.minZ - by <= z + reach && box.maxZ + by >= z - reach;
  const outlines = function* outlines(areas: ReadonlyArray<{ rings: LocalPoint[][] }>, wanted: (index: number) => boolean = () => true) {
    const found: Outline[] = [];
    for (let k = 0; k < areas.length; k += 1) {
      const { rings } = areas[k];
      if ((rings[0]?.length ?? 0) < 3 || !wanted(k)) continue;
      gone += rings[0].length;
      if (gone > CORNERS_A_STEP) { gone = 0; yield; }
      const box = boxOf(rings[0]);
      if (!near(box, 0)) continue;
      const bands = new Map<number, number[]>();
      const [least, most] = [Math.floor((z - reach) / BAND), Math.floor((z + reach) / BAND)];
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i += 1) {
          const from = ring[i];
          const to = ring[(i + 1) % ring.length];
          const last = Math.min(most, Math.floor(Math.max(from.z, to.z) / BAND));
          for (let band = Math.max(least, Math.floor(Math.min(from.z, to.z) / BAND)); band <= last; band += 1) {
            const edges = bands.get(band);
            if (edges) edges.push(from.x, from.z, to.x, to.z);
            else bands.set(band, [from.x, from.z, to.x, to.z]);
          }
        }
      }
      found.push({ bands, ...box });
    }
    return found;
  };
  const { parks } = data;
  const wooded = (k: number) => WOODED.has(parks[k].kind) || WOODED.has(parks[k].cover ?? '');
  const shut = (k: number) => SHUT.has(parks[k].kind) || SHUT.has(parks[k].cover ?? '');
  const water = yield* outlines(data.water);
  const buildings = yield* outlines(data.buildings);
  const woods = yield* outlines(parks, wooded);
  const grass = yield* outlines(parks, (k) => GREEN.has(parks[k].kind) && !shut(k));
  const closed = yield* outlines(parks, shut);
  const roads: Array<{ road: WorldRoad; half: number } & Box> = [];
  if (woods.length || grass.length) {
    for (const road of data.roads) {
      if (road.structure === 'tunnel') continue;
      gone += road.points.length;
      if (gone > CORNERS_A_STEP) { gone = 0; yield; }
      const half = road.width / 2 + 1;
      const box = boxOf(road.points);
      if (near(box, half)) roads.push({ road, half, ...box });
    }
  }
  const onRoad = (px: number, pz: number) => roads.some(({ road, half, minX, maxX, minZ, maxZ }) => {
    if (px < minX - half || px > maxX + half || pz < minZ - half || pz > maxZ + half) return false;
    for (let k = 1; k < road.points.length; k += 1) {
      if (pointSegmentDistanceSquared(px, pz, road.points[k - 1], road.points[k]) < half * half) return true;
    }
    return false;
  });
  return {
    water: (px, pz) => inside(water, px, pz),
    built: (px, pz) => inside(buildings, px, pz),
    wood: (px, pz) => inside(woods, px, pz),
    green: (px, pz) => (inside(grass, px, pz) || inside(woods, px, pz)) && !inside(closed, px, pz)
      && !inside(water, px, pz) && !inside(buildings, px, pz) && !onRoad(px, pz),
  };
}

/** Whether `test` holds at any (or every) one of eight points `radius` round (x, z). */
function around(x: number, z: number, radius: number, how: 'some' | 'every', test: (x: number, z: number) => boolean): boolean {
  for (let k = 0; k < 8; k += 1) {
    if (test(x + Math.sin((k * Math.PI) / 4) * radius, z + Math.cos((k * Math.PI) / 4) * radius) === (how === 'some')) return how === 'some';
  }
  return how === 'every';
}

const cellSeed = (cellX: number, cellZ: number, salt: number) => Math.imul(cellX, 0x2545f491) ^ Math.imul(cellZ, 0x6c078965) ^ salt;

function find(cellX: number, cellZ: number, seed: number, share: number, fits: (x: number, z: number) => boolean): LocalPoint | null {
  if (chance(seed, 0) >= share) return null;
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const x = (cellX + chance(seed, 1 + attempt * 2)) * WILD_CELL;
    const z = (cellZ + chance(seed, 2 + attempt * 2)) * WILD_CELL;
    if (fits(x, z)) return { x, z };
  }
  return null;
}

/** One to three deer on the grass of a wood's edge. */
export function deerInCell(map: WildMap, cellX: number, cellZ: number): WildSpot[] {
  const seed = cellSeed(cellX, cellZ, 0xdee4);
  const home = find(cellX, cellZ, seed, DEER_CHANCE, (x, z) => map.green(x, z) && !map.wood(x, z)
    && (around(x, z, WOOD_EDGE, 'some', map.wood) || around(x, z, WOOD_EDGE / 2, 'some', map.wood))
    && around(x, z, 14, 'every', (px, pz) => !map.built(px, pz)));
  if (!home) return [];
  const count = 1 + Math.floor(chance(seed, 40) * 3);
  return Array.from({ length: count }, (_, k) => {
    const angle = (k / count + chance(seed, 50 + k) * 0.2) * Math.PI * 2;
    const out = k === 0 ? 0 : 4 + chance(seed, 60 + k) * 4;
    return { key: `deer:${cellX},${cellZ},${k}`, x: home.x + Math.sin(angle) * out, z: home.z + Math.cos(angle) * out, seed: Math.imul(seed ^ (k + 1), 0x2c1b3c6d) };
  }).filter(({ x, z }) => map.green(x, z));
}

/** One fox, in town or out of it. */
export function foxInCell(map: WildMap, cellX: number, cellZ: number): WildSpot[] {
  const seed = cellSeed(cellX, cellZ, 0xf0c5);
  const at = find(cellX, cellZ, seed, FOX_CHANCE, (x, z) => !map.water(x, z) && !map.built(x, z)
    && around(x, z, 3, 'every', (px, pz) => !map.water(px, pz) && !map.built(px, pz)));
  return at ? [{ key: `fox:${cellX},${cellZ}`, ...at, seed }] : [];
}

export interface GullSpot extends WildSpot {
  /** The middle of the flock's circling, and how wide this one's circle may be. */
  home: LocalPoint;
  radius: number;
  /** Stands on the shore rather than floating. */
  ashore: boolean;
}

/** A flock on the water off a shore, about half of it standing on the shore itself. */
export function gullsInCell(map: WildMap, cellX: number, cellZ: number): GullSpot[] {
  const seed = cellSeed(cellX, cellZ, 0x6011);
  const home = find(cellX, cellZ, seed, GULL_CHANCE, (x, z) => map.water(x, z) && around(x, z, 6, 'every', map.water)
    && (around(x, z, SHORE / 2, 'some', (px, pz) => !map.water(px, pz)) || around(x, z, SHORE, 'some', (px, pz) => !map.water(px, pz))));
  if (!home) return [];
  // As wide a circle as clears the houses on the quay.
  const radius = [30, 22, 14, 8].find((r) => around(home.x, home.z, r + 3, 'every', (x, z) => !map.built(x, z))) ?? 6;
  const flock: GullSpot[] = [];
  const count = 3 + Math.floor(chance(seed, 40) * 5);
  for (let k = 0; k < count; k += 1) {
    const each = Math.imul(seed ^ (k + 1), 0x2c1b3c6d);
    const angle = chance(each, 1) * Math.PI * 2;
    const spot: GullSpot = { key: `gull:${cellX},${cellZ},${k}`, seed: each, home, radius, ashore: false, x: home.x, z: home.z };
    if (chance(each, 2) < 0.55) {
      for (let out = 4; out < SHORE + 6; out += 2) {
        const x = home.x + Math.sin(angle) * out;
        const z = home.z + Math.cos(angle) * out;
        if (map.water(x, z)) continue;
        // A step in from the edge, and not into a wall.
        spot.x = x + Math.sin(angle) * 1.5;
        spot.z = z + Math.cos(angle) * 1.5;
        spot.ashore = !map.water(spot.x, spot.z) && !map.built(spot.x, spot.z) && !map.built(x, z);
        break;
      }
    }
    if (!spot.ashore) {
      const out = 1.5 + chance(each, 3) * 4;
      spot.x = home.x + Math.sin(angle) * out;
      spot.z = home.z + Math.cos(angle) * out;
    }
    flock.push(spot);
  }
  return flock;
}
