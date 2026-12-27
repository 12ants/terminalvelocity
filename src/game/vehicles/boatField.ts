/**
 * Where boats lie: a pure function of the map, so the same quay has the same boats however
 * the player came to it, as the parked cars have their streets (trafficVehicles.ts).
 *
 * The world is cut into BOAT_CELL squares. One with a jetty or a shore in it may have a short
 * row of boats moored alongside; one of open water may have a single boat at anchor. Whether
 * a hull really floats at a place is asked of the runtime (`waterAt`), which knows the depth
 * and what is built over the water.
 */
import type { WorldArea, WorldData, WorldRoad } from '@/world/types';
import { BOAT_MODELS, mooredModelIndex } from './boatCatalog';
import { boatFloatsAt, type BoatWorld } from './boatMotion';
import { leftoverFuel } from './fuel';
import { trafficHash } from './trafficVehicles';

export const BOAT_CELL = 70;
/** How many lie round the player at once, and how near and far they are kept, metres. Seen
 * from further off than a parked car: there is nothing on the water to hide them. */
export const BOAT_TARGET = 9;
export const BOAT_SPAWN_RADIUS = 230;
export const BOAT_DESPAWN_RADIUS = 300;
export const BOAT_MIN_PLAYER_DISTANCE = 12;
export const BOAT_SPAWN_INTERVAL_MS = 500;

/** Share of the squares, out of a hundred, with boats: by a jetty, by a shore, on open water. */
const JETTY_CHANCE = 85;
const SHORE_CHANCE = 40;
const ANCHOR_CHANCE = 14;
const MOST_IN_ROW = 3;
const PLACES_TRIED = 6;
/** Between the hull and what it is moored to, metres. The bed shelves from nothing at a
 * shore, so a boat there lies far enough out to float, and near enough to step aboard. */
const JETTY_GAP = 0.45;
const SHORE_GAP = 1.5;
/** Open water this far round a boat at anchor. */
const ANCHOR_ROOM = 9;
/** Shorter than this, metres, an edge is a corner and not a quay. */
const LEAST_EDGE = 5;
/** Smaller than this, m^2, a water is a pool or a fountain. A piece cut at a tile's edge is
 * let through: how big the whole is cannot be seen from it. */
const LEAST_WATER = 5000;
const EDGES_A_STEP = 3000;

export interface BoatSpot {
  key: string;
  x: number;
  z: number;
  heading: number;
  surface: number;
  modelIndex: number;
  paint: number;
  fuel: number;
}

interface Edge { ax: number; az: number; ux: number; uz: number; length: number; gap: number }

export interface BoatMap {
  jetties: Map<string, Edge[]>;
  shores: Map<string, Edge[]>;
}

export const boatCellKey = (cellX: number, cellZ: number): string => `${cellX}:${cellZ}`;

function ringArea(ring: ReadonlyArray<{ x: number; z: number }>): number {
  let twice = 0;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    twice += ring[previous].x * ring[index].z - ring[index].x * ring[previous].z;
  }
  return Math.abs(twice) / 2;
}

const boatable = (area: WorldArea) => !/pool|fountain|basin/.test(area.kind)
  && (area.rings[0]?.length ?? 0) >= 3
  && (area.seams?.[0]?.some(Boolean) || ringArea(area.rings[0]) >= LEAST_WATER);

/** Files the map's jetties and shores by square, in slices: the Baltic alone is thousands of
 * edges, and this comes round with every snapshot while the player is on the move. */
export function* gatherMooringsJob(data: Pick<WorldData, 'roads' | 'water'>): Generator<void, BoatMap, void> {
  const map: BoatMap = { jetties: new Map(), shores: new Map() };
  let gone = 0;
  const file = (into: Map<string, Edge[]>, a: { x: number; z: number }, b: { x: number; z: number }, gap: number) => {
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < LEAST_EDGE) return;
    const ux = (b.x - a.x) / length;
    const uz = (b.z - a.z) / length;
    // A long quay is one edge, and belongs to every square it runs through.
    const parts = Math.ceil(length / BOAT_CELL);
    for (let part = 0; part < parts; part += 1) {
      const from = (part / parts) * length;
      const edge = { ax: a.x + ux * from, az: a.z + uz * from, ux, uz, length: length / parts, gap };
      const key = boatCellKey(
        Math.floor((edge.ax + ux * edge.length / 2) / BOAT_CELL), Math.floor((edge.az + uz * edge.length / 2) / BOAT_CELL),
      );
      const filed = into.get(key);
      if (filed) filed.push(edge);
      else into.set(key, [edge]);
    }
  };
  const pier = (road: WorldRoad) => road.kind === 'pier';
  for (const road of data.roads) {
    gone += 1;
    if (gone % EDGES_A_STEP === 0) yield;
    if (!pier(road)) continue;
    for (let at = 1; at < road.points.length; at += 1) {
      file(map.jetties, road.points[at - 1], road.points[at], road.width / 2 + JETTY_GAP);
    }
  }
  for (const area of data.water) {
    if (!boatable(area)) continue;
    for (const [ringIndex, ring] of area.rings.entries()) {
      const seams = area.seams?.[ringIndex];
      for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
        gone += 1;
        if (gone % EDGES_A_STEP === 0) yield;
        if (!seams?.[previous]) file(map.shores, ring[previous], ring[index], SHORE_GAP);
      }
    }
  }
  return map;
}

/** The boats of one square, which are mostly none. */
export function boatsInCell(map: BoatMap, cellX: number, cellZ: number, waterAt: BoatWorld['waterAt']): BoatSpot[] {
  const roll = (salt: number) => trafficHash(cellX, cellZ, 700 + salt) / 4294967296;
  const key = boatCellKey(cellX, cellZ);
  const jetties = map.jetties.get(key);
  const edges = jetties ?? map.shores.get(key);
  const spots: BoatSpot[] = [];
  const add = (x: number, z: number, heading: number, modelIndex: number, room: number) => {
    const surface = boatFloatsAt(BOAT_MODELS[modelIndex], x, z, heading, waterAt, room);
    if (surface === null) return false;
    const index = spots.length;
    spots.push({
      key: `${key}:${index}`, x, z, heading, surface, modelIndex,
      paint: Math.floor(roll(40 + index) * BOAT_MODELS[modelIndex].colors.length),
      fuel: leftoverFuel(roll(50 + index), 'boat'),
    });
    return true;
  };
  const modelFor = (index: number) => mooredModelIndex(roll(30 + index));

  if (!edges) {
    if (roll(0) * 100 >= ANCHOR_CHANCE) return spots;
    add((cellX + 0.15 + roll(1) * 0.7) * BOAT_CELL, (cellZ + 0.15 + roll(2) * 0.7) * BOAT_CELL,
      roll(3) * Math.PI * 2, modelFor(0), ANCHOR_ROOM);
    return spots;
  }
  if (roll(0) * 100 >= (jetties ? JETTY_CHANCE : SHORE_CHANCE)) return spots;
  const row = 1 + Math.floor(roll(1) * MOST_IN_ROW);
  for (let attempt = 0; attempt < PLACES_TRIED && !spots.length; attempt += 1) {
    const edge = edges[Math.floor(roll(4 + attempt) * edges.length)];
    // Which side is the water is not known from an edge: the first that floats a boat.
    const first = roll(12 + attempt) < 0.5 ? 1 : -1;
    for (const side of [first, -first]) {
      let along = 0;
      for (let index = 0; index < row; index += 1) {
        const modelIndex = modelFor(index);
        const model = BOAT_MODELS[modelIndex];
        if (along + model.length > edge.length + 1.5) continue;
        // A row fills its edge from a place of its own; one boat lies anywhere along it.
        const start = index === 0 ? roll(20 + attempt) * Math.max(0, edge.length - model.length) * (row > 1 ? 0.3 : 1) : 0;
        const middle = along + start + model.length / 2;
        const out = edge.gap + model.beam / 2;
        const x = edge.ax + edge.ux * middle - edge.uz * out * side;
        const z = edge.az + edge.uz * middle + edge.ux * out * side;
        const heading = Math.atan2(edge.ux, edge.uz) + (roll(60 + index) < 0.5 ? Math.PI : 0);
        add(x, z, heading, modelIndex, 0.1);
        along = middle + model.length / 2 + 1.2;
      }
      if (spots.length) break;
    }
  }
  return spots;
}
