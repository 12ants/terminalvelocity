/**
 * The starting area's surface planning done at deploy (scripts/lib/surfaceBake.mjs) and
 * handed to the first build, which would otherwise do it while the player waits: each road
 * surface tile's outlines and sidewalk, the paving grown to the doors (doorPaving.ts) and
 * the landuse's levels (terrain/landuseLevels.ts).
 *
 * Nothing in a bake is taken on trust. A tile carries the signature of the ways and squares
 * it was planned from (roadSurface.ts), the door paving a key over everything it was worked
 * out from, the levels the id of the area file whose polygons they number. What does not match
 * is planned live, a tile at a time, so other graphics settings, a stale file or no file at
 * all cost speed and never change the world.
 *
 * Outlines are the clipper's whole centimetres, kept as differences from point to point: a
 * fraction of the size of the metres they stand for, and the same numbers back exactly.
 *
 * Pure: no three.js, no fetching (providers/surfaceBakeSource.ts).
 */
import type { LocalPoint, WorldArea, WorldData } from '@/world/types';
import type { ClipAnswers } from './clipAnswers';
import type { IntPoint } from './clipperNative';
import type { KerbDrop } from './kerbDrops';
import type { Polygon } from './polygonOps';
import type { SurfaceLayer, SurfaceWay, TileShapes } from './roadSurface';

/** Centimetres in a metre: polygonOps.ts' clipper units. */
const SCALE = 100;

/** A ring or path: x and y of its first point, then each point's step from the last. */
type PackedRing = number[];
/** Per polygon its outer ring, then its holes. */
type PackedPolygons = PackedRing[][];

export interface BakedTile {
  key: string;
  signature: number;
  carriageway: PackedPolygons;
  cobble: PackedPolygons;
  gravel: PackedPolygons;
  sidewalk: PackedPolygons;
  drops: KerbDrop[];
}

export interface SurfaceBakeFile {
  tiles: BakedTile[];
  /** Every way any of the builds laid, once, and which of them each laid, in its order. */
  doorPaving: { ways: SurfaceWay[]; plans: Array<{ key: string; ways: number[] }> };
  /** By the area file's own order of its parks; -1 for one without a level. */
  landuse: { areaId: string; levels: number[] } | null;
  /** What a build that goes by all of the above still asks the clipper. */
  clips?: ClipAnswers;
}

/** Everything a tile is drawn from. Without its closed carriageway, half the file again:
 * that is only what the sidewalk and the kerb's drops are planned from, and they are here. */
export type PlannedShapes = Omit<TileShapes, 'closedCarriageway'>;

export interface BakedTileShapes {
  shapes: PlannedShapes;
  drops: KerbDrop[];
  /** Unpacked when the street layer asks for it: most tiles' never are. */
  sidewalk(): Polygon[];
}

/** What a build asks of a bake. */
export interface SurfaceBake {
  /** The area it was planned from. */
  areaId: string | null;
  /** For clipAnswers.ts. */
  clips: ClipAnswers | null;
  tile(key: string, signature: number): BakedTileShapes | null;
  doorPaving(key: string): SurfaceWay[] | null;
  landuseLevels(data: WorldData): Map<WorldArea, number> | null;
}

const unitsOf = (metres: number): number => {
  const units = Math.round(metres * SCALE);
  if (units / SCALE !== metres) throw new Error(`${metres} m is not in whole centimetres`);
  return units;
};

function packRing(points: ReadonlyArray<IntPoint>): PackedRing {
  const ring: PackedRing = [];
  let lastX = 0;
  let lastY = 0;
  for (const { X, Y } of points) {
    ring.push(X - lastX, Y - lastY);
    lastX = X;
    lastY = Y;
  }
  return ring;
}

function unpackRing(ring: PackedRing): LocalPoint[] {
  const points: LocalPoint[] = [];
  let x = 0;
  let y = 0;
  for (let at = 0; at < ring.length; at += 2) {
    x += ring[at];
    y += ring[at + 1];
    points.push({ x: x / SCALE, z: y / SCALE });
  }
  return points;
}


/** Throws on an outline that is not in whole centimetres, which would not come back as it left. */
const packPolygons = (polygons: readonly Polygon[]): PackedPolygons => polygons.map(({ outer, holes }) =>
  [outer, ...holes].map((ring) => packRing(ring.map((point) => ({ X: unitsOf(point.x), Y: unitsOf(point.z) })))));

const unpackPolygons = (packed: PackedPolygons): Polygon[] => packed.map(([outer, ...holes]) => ({
  outer: unpackRing(outer),
  holes: holes.map(unpackRing),
}));

export function bakeTile(key: string, signature: number, shapes: PlannedShapes, sidewalk: readonly Polygon[], drops: KerbDrop[]): BakedTile {
  return {
    key,
    signature,
    carriageway: packPolygons(shapes.carriageway),
    cobble: packPolygons(shapes.cobble),
    gravel: packPolygons(shapes.gravel),
    sidewalk: packPolygons(sidewalk),
    drops,
  };
}

export function bakeLanduseLevels(data: WorldData, levels: ReadonlyMap<WorldArea, number>): SurfaceBakeFile['landuse'] {
  return data.areaId ? { areaId: data.areaId, levels: data.parks.map((park) => levels.get(park) ?? -1) } : null;
}

/** One bake of several builds' (the render budget's distances): what they share, once. */
export function mergeSurfaceBakes(files: readonly SurfaceBakeFile[]): SurfaceBakeFile {
  const tiles = new Map<string, BakedTile>();
  const ways: SurfaceWay[] = [];
  const known = new Map<string, number>();
  const plans: SurfaceBakeFile['doorPaving']['plans'] = [];
  for (const file of files) {
    for (const tile of file.tiles) tiles.set(`${tile.key}:${tile.signature}`, tile);
    const at = file.doorPaving.ways.map((way) => {
      const text = JSON.stringify(way);
      let index = known.get(text);
      if (index === undefined) {
        index = ways.push(way) - 1;
        known.set(text, index);
      }
      return index;
    });
    for (const plan of file.doorPaving.plans) {
      if (!plans.some((other) => other.key === plan.key)) plans.push({ key: plan.key, ways: plan.ways.map((index) => at[index]) });
    }
  }
  return { tiles: [...tiles.values()], doorPaving: { ways, plans }, landuse: files.find((file) => file.landuse)?.landuse ?? null };
}

export function openSurfaceBake(file: SurfaceBakeFile): SurfaceBake {
  const idOf = (key: string, signature: number) => `${key}:${signature}`;
  const tiles = new Map(file.tiles.map((tile) => [idOf(tile.key, tile.signature), tile]));
  return {
    areaId: file.landuse?.areaId ?? null,
    clips: file.clips ?? null,
    tile(key, signature) {
      const tile = tiles.get(idOf(key, signature));
      if (!tile) return null;
      return {
        shapes: {
          carriageway: unpackPolygons(tile.carriageway),
          cobble: unpackPolygons(tile.cobble),
          gravel: unpackPolygons(tile.gravel),
        },
        drops: tile.drops,
        sidewalk: () => unpackPolygons(tile.sidewalk),
      };
    },
    doorPaving(key) {
      const plan = file.doorPaving.plans.find((candidate) => candidate.key === key);
      return plan ? plan.ways.map((index) => file.doorPaving.ways[index]) : null;
    },
    landuseLevels(data) {
      const baked = file.landuse;
      if (!baked || baked.areaId !== data.areaId || baked.levels.length !== data.parks.length) return null;
      const levels = new Map<WorldArea, number>();
      baked.levels.forEach((level, index) => { if (level >= 0) levels.set(data.parks[index], level); });
      return levels;
    },
  };
}

/** Tenths of a millimetre: finer than anything the paving can tell apart, and coarser than
 * the last bits two browsers' Math.sin may differ by. */
const KEY_RESOLUTION = 10_000;

const LAYER_CODES: Readonly<Record<SurfaceLayer, number>> = {
  carriageway: 1, cobble: 2, paved: 3, gravel: 4, cut: 5, mouth: 6, walk: 7, ramp: 8,
};

/** What the door paving is worked out from beyond the area file itself (threeWorld.ts'
 * doorPavingFor): the ways it grows to, the lifted roads doors are not opened onto, the
 * ground the walls stand on, and the settings that decide any of it. */
export interface DoorPavingInputs {
  data: WorldData;
  ways: readonly SurfaceWay[];
  focus: { x: number; z: number; radius: number };
  profiles: ReadonlyMap<string, {
    tunnel?: string;
    samples: ReadonlyArray<{ distanceAlong: number; height: number; grade?: number }>;
  }>;
  /** Every setting the snapshot or the doors depend on, in a fixed order. */
  settings: readonly unknown[];
}

/** The key the door paving is baked under, or null for a snapshot that is no shipped area's:
 * its buildings are in no key. Two hashes over the same numbers, so 64 bits of it. */
export function doorPavingKey({ data, ways, focus, profiles, settings }: DoorPavingInputs): string | null {
  if (!data.areaId) return null;
  let a = 2_166_136_261;
  let b = 5_381;
  const mix = (value: number) => {
    const word = Math.round(value * KEY_RESOLUTION) | 0;
    a = Math.imul(a ^ word, 16_777_619);
    b = (Math.imul(b, 33) + word) | 0;
  };
  for (const way of ways) {
    mix(LAYER_CODES[way.layer]);
    mix(way.halfWidth);
    mix(way.pavement);
    mix(way.points.length);
    for (const point of way.points) { mix(point.x); mix(point.z); }
  }
  mix(focus.x);
  mix(focus.z);
  mix(focus.radius);
  for (const [id, profile] of profiles) {
    for (let at = 0; at < id.length; at += 1) mix(id.charCodeAt(at));
    mix(profile.tunnel ? 1 : 0);
    for (const sample of profile.samples) {
      mix(sample.distanceAlong);
      mix(sample.height);
      mix(sample.grade ?? -1);
    }
  }
  const { elevation } = data;
  for (const grid of [elevation, elevation?.inner]) {
    if (!grid) {
      mix(-1);
      continue;
    }
    mix(grid.minX);
    mix(grid.minZ);
    mix(grid.cellSize);
    mix(grid.columns);
    for (const height of grid.heights) mix(height);
  }
  return [data.areaId, (a >>> 0).toString(16), (b >>> 0).toString(16), JSON.stringify(settings)].join(':');
}
