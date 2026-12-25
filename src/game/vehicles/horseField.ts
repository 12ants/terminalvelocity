/**
 * Which fields have horses in them, and where: a pure function of the map, so the same
 * meadow has the same horses however the player came to it (as staminaItems.ts does it).
 *
 * The world is cut into FIELD_CELL squares and each draws a few places from a hash of its own
 * indices. The first of them out on open grass, with room round it, is where a small band
 * stands. Most squares have no such ground, being streets, woods or water, so nearly every
 * square that has it keeps horses.
 */
import { pointInRing, pointSegmentDistanceSquared } from '@/world/geo';
import type { LocalPoint, WorldArea, WorldData, WorldRoad } from '@/world/types';
import { horseChance } from './horseCoats';

export const FIELD_CELL = 130;
/** Share of the squares with room for horses that have some. */
const FIELD_CHANCE = 0.8;
/** Open grass this far round a band's middle, metres: a meadow, not a verge or a lawn. */
const FIELD_ROOM = 24;
const PLACES_TRIED = 7;
const MOST_IN_BAND = 4;
/** Off the edge of a road by this much, metres. */
const ROAD_CLEARANCE = 2.5;

const GRASS: ReadonlySet<string> = new Set([
  'grass', 'grassland', 'meadow', 'park', 'farmland', 'recreation_ground', 'pasture', 'heath', 'village_green',
]);
/** Grass by its class, but planted, fenced or played on. */
const NOT_GRAZED: ReadonlySet<string> = new Set([
  'garden', 'flowerbed', 'allotments', 'golf_course', 'cemetery', 'scrub', 'wood', 'forest', 'orchard', 'vineyard', 'wetland',
  'pitch', 'playground', 'plant_nursery',
]);

/** Names of whole districts, which say nothing of the ground in them. */
const DISTRICTS: ReadonlySet<string> = new Set(['suburb', 'quarter', 'neighbourhood', 'neighborhood']);

export type FieldData = Pick<WorldData, 'roads' | 'buildings' | 'parks' | 'water' | 'plazas'>;

export interface HorseSpot {
  key: string;
  x: number;
  z: number;
  heading: number;
  seed: number;
  /** The middle of its band, which it wanders round. */
  home: LocalPoint;
}

export interface FieldMap {
  /** Open grass at (x, z): in a field and off the roads, the water and whatever is built. */
  open(x: number, z: number): boolean;
}

interface Outline { rings: LocalPoint[][]; minX: number; maxX: number; minZ: number; maxZ: number }

const inside = ({ rings, minX, maxX, minZ, maxZ }: Outline, x: number, z: number) => {
  if (x < minX || x > maxX || z < minZ || z > maxZ) return false;
  const point = { x, z };
  if (!pointInRing(point, rings[0])) return false;
  for (let hole = 1; hole < rings.length; hole += 1) if (pointInRing(point, rings[hole])) return false;
  return true;
};

/** Shapes gone through between two yields of gatherFieldsJob. */
const SHAPES_A_STEP = 500;

/** The ground within `reach` of (x, z), gathered once: a snapshot holds twenty thousand
 * ways, and a wandering horse asks about a few dozen points at a time. Going through them
 * all is a frame of a phone's time, and it comes round every few hundred metres of a drive. */
export function* gatherFieldsJob(data: FieldData, x: number, z: number, reach: number): Generator<void, FieldMap, void> {
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  const near = (points: readonly LocalPoint[], by: number) => {
    box.minX = box.minZ = Infinity;
    box.maxX = box.maxZ = -Infinity;
    for (const point of points) {
      if (point.x < box.minX) box.minX = point.x;
      if (point.x > box.maxX) box.maxX = point.x;
      if (point.z < box.minZ) box.minZ = point.z;
      if (point.z > box.maxZ) box.maxZ = point.z;
    }
    return box.minX - by <= x + reach && box.maxX + by >= x - reach && box.minZ - by <= z + reach && box.maxZ + by >= z - reach;
  };
  let gone = 0;
  const outlines = function* outlines(areas: ReadonlyArray<{ rings: LocalPoint[][] }>) {
    const found: Outline[] = [];
    for (const { rings } of areas) {
      gone += 1;
      if (gone % SHAPES_A_STEP === 0) yield;
      if ((rings[0]?.length ?? 0) >= 3 && near(rings[0], 0)) found.push({ rings, ...box });
    }
    return found;
  };
  const grazed = (area: WorldArea) => GRASS.has(area.kind) && !NOT_GRAZED.has(area.cover ?? '');
  const fields = yield* outlines(data.parks.filter(grazed));
  const shut = [
    ...yield* outlines(data.parks.filter((area) => !grazed(area) && !DISTRICTS.has(area.kind))),
    ...yield* outlines(data.water), ...yield* outlines(data.buildings), ...yield* outlines(data.plazas ?? []),
  ];
  const roads: Array<{ road: WorldRoad; half: number; minX: number; maxX: number; minZ: number; maxZ: number }> = [];
  if (fields.length) {
    for (const road of data.roads) {
      gone += 1;
      if (gone % SHAPES_A_STEP === 0) yield;
      if (road.structure === 'tunnel') continue;
      const half = road.width / 2 + ROAD_CLEARANCE;
      if (near(road.points, half)) roads.push({ road, half, ...box });
    }
  }
  return {
    open(px, pz) {
      if (!fields.some((field) => inside(field, px, pz)) || shut.some((area) => inside(area, px, pz))) return false;
      for (const { road, half, minX, maxX, minZ, maxZ } of roads) {
        if (px < minX - half || px > maxX + half || pz < minZ - half || pz > maxZ + half) continue;
        for (let index = 1; index < road.points.length; index += 1) {
          if (pointSegmentDistanceSquared(px, pz, road.points[index - 1], road.points[index]) < half * half) return false;
        }
      }
      return true;
    },
  };
}

const cellSeed = (cellX: number, cellZ: number) => Math.imul(cellX, 0x1f123bb5) ^ Math.imul(cellZ, 0x5f356495) ^ 0x40125e;

/** Paths may cross a band's ground, so the room asked for is most of the circle, not all. */
function roomAt(map: FieldMap, x: number, z: number): boolean {
  if (!map.open(x, z)) return false;
  let open = 0;
  for (let k = 0; k < 12; k += 1) {
    const angle = (k / 12) * Math.PI * 2;
    const radius = k % 2 ? FIELD_ROOM : FIELD_ROOM / 2;
    if (map.open(x + Math.sin(angle) * radius, z + Math.cos(angle) * radius)) open += 1;
  }
  return open >= 10;
}

/** The horses of one square, which may be none. */
export function horsesInCell(map: FieldMap, cellX: number, cellZ: number): HorseSpot[] {
  const seed = cellSeed(cellX, cellZ);
  if (horseChance(seed, 0) >= FIELD_CHANCE) return [];
  for (let attempt = 0; attempt < PLACES_TRIED; attempt += 1) {
    const home = {
      x: (cellX + horseChance(seed, 1 + attempt * 2)) * FIELD_CELL,
      z: (cellZ + horseChance(seed, 2 + attempt * 2)) * FIELD_CELL,
    };
    if (!roomAt(map, home.x, home.z)) continue;
    const band: HorseSpot[] = [];
    const count = 1 + Math.floor(horseChance(seed, 40) * MOST_IN_BAND);
    for (let index = 0; index < count; index += 1) {
      // Spread round the middle, a few lengths apart.
      const angle = (index / count + horseChance(seed, 50 + index) * 0.15) * Math.PI * 2;
      const out = count === 1 ? 0 : 5 + horseChance(seed, 60 + index) * 6;
      const x = home.x + Math.sin(angle) * out;
      const z = home.z + Math.cos(angle) * out;
      if (!map.open(x, z)) continue;
      band.push({ key: `${cellX},${cellZ},${index}`, x, z, heading: horseChance(seed, 70 + index) * Math.PI * 2, seed: Math.imul(seed ^ (index + 1), 0x2c1b3c6d), home });
    }
    return band;
  }
  return [];
}
