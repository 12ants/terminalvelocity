/**
 * What grows where, for the grass round the player (grassPatches.ts): a world build's
 * answer, asked a point at a time as the player moves.
 *
 * Nothing grows on what is drawn over the ground: a road or a path, the paving, a square,
 * a building, water, or what the caller adds (a cutting's walls, the track, a pavement).
 * Elsewhere the polygon drawn on top says how tall the tufts stand and how many
 * (SurfacePattern.tufts), and its lawn patches grow a lawn's blades; where no polygon is
 * drawn, the bare ground's do. The colour is the ground's under the tufts, as its pattern
 * paints it there (surfaceColorAt), so a tuft stands out of its own patch of ground rather
 * than out of a polygon's flat colour.
 */
import * as THREE from 'three';

import { createRingIndex, type RingIndex } from '@/world/ringIndex';
import { isInAnyWater, isInsideAnyBuilding, isPointOnAnyRoad } from '@/world/roads/roadClearance';
import { boundsOfPoints, createSpatialGrid, type Bounds, type SpatialGrid } from '@/world/spatialGrid';
import type { WorldArea, WorldBuilding, WorldPlaza, WorldRoad } from '@/world/types';
import { groundBlendAt, type GroundBlend, type GroundTone } from './groundBlend';
import {
  groundPattern,
  LAWN_TUFTS,
  lawnInTown,
  surfaceColorAt,
  surfaceNoiseAt,
  surfacePatternFor,
  type SurfaceNoise,
  type SurfacePattern,
} from './surfacePattern';

export interface GrassSample {
  /** The ground's height, metres. */
  height: number;
  /** Metres, how tall the tufts stand here; 0 where nothing grows. */
  tuft: number;
  /** Share of the tufts' places with one standing in it, 0..1. */
  density: number;
  /** The tufts' colour, linear: the ground's under them. */
  color: THREE.Color;
}

/** What grows at (x, z), written into `out`. */
export type GrassGround = (x: number, z: number, out: GrassSample) => void;

export interface GrassGroundInputs {
  /** The landuse drawn. */
  areas: readonly WorldArea[];
  /** The colour a polygon is drawn in, linear, before its pattern. */
  areaColor(area: WorldArea): THREE.Color;
  /** The share of the city a polygon takes on (groundTone.ts's landuseCityShare), which
   * thins its lawn as it greys its colour. */
  areaCityShare(area: WorldArea): number;
  /** The ground's map (groundBlend.ts), where there is one, and whether a polygon is drawn
   * in it. */
  blend?: GroundBlend | null;
  areaBlends?(area: WorldArea): boolean;
  /** How high a polygon's mound stands (areaTerrainHeight): of two drawn over one spot,
   * the higher is the one seen. */
  areaHeight(area: WorldArea): number;
  /** The bare ground between the polygons, when it is drawn: its colour (linear, into
   * `out`) and its share of the city at a point. */
  bareGround: { colorAt(x: number, z: number, out: THREE.Color): void; cityShareAt(x: number, z: number): number } | null;
  /** The ground's height (terrainHeightAtXZIndexed). */
  groundAt(x: number, z: number): number;
  /** Every carriageway, path and paved walk drawn. One array, which the road grid is
   * memoized on. */
  roads: WorldRoad[];
  buildings: WorldBuilding[];
  water: readonly WorldArea[];
  plazas: readonly WorldPlaza[];
  /** Anything else nothing grows on. */
  bare?(x: number, z: number): boolean;
}

/** Metres a tuft keeps off a road's edge: its blades lean out past their root. */
const ROAD_MARGIN = 0.2;
/** Share of the ground's lawn in the bare ground's colour past which a lawn's blades stand
 * on it, all of them past the second. The colour mixes toward the lawn by up to the
 * pattern's lawn; blades on a patch barely green would stand on dust. */
const LAWN_BLADES_FROM = 0.1;
const LAWN_BLADES_FULL = 0.45;
/** Polygons worked through between two yields. */
const AREAS_PER_YIELD = 200;
/** Metres a side of the cells the polygons are filed in: a query is one point. */
const CELL_METERS = 32;

interface FiledArea {
  area: WorldArea;
  bounds: Bounds;
  rings: RingIndex[];
  height: number;
  surface: SurfacePattern;
  lawn: number;
  color: THREE.Color | null;
}

interface FiledPlaza {
  bounds: Bounds;
  rings: RingIndex[];
}

const contains = (x: number, z: number, bounds: Bounds, rings: readonly RingIndex[]) => {
  if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) return false;
  if (!rings[0]?.contains(x, z)) return false;
  for (let index = 1; index < rings.length; index += 1) {
    if (rings[index].contains(x, z)) return false;
  }
  return true;
};

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** The sampler for one build, its polygons filed a few hundred a slice. */
export function* buildGrassGroundJob(inputs: GrassGroundInputs): Generator<void, GrassGround, void> {
  const filed: FiledArea[] = [];
  for (let index = 0; index < inputs.areas.length; index += 1) {
    if (index % AREAS_PER_YIELD === AREAS_PER_YIELD - 1) yield;
    const area = inputs.areas[index];
    const bounds = boundsOfPoints(area.rings[0] ?? []);
    if (!bounds) continue;
    const surface = surfacePatternFor(area.kind, area.cover);
    filed.push({
      area,
      bounds,
      rings: area.rings.map(createRingIndex),
      height: inputs.areaHeight(area),
      surface,
      lawn: surface.lawn * lawnInTown(inputs.areaCityShare(area)),
      color: null,
    });
  }
  yield;
  const areas: SpatialGrid<FiledArea> = createSpatialGrid(filed, (entry) => entry.bounds, { cellMeters: CELL_METERS });
  const plazas: SpatialGrid<FiledPlaza> = createSpatialGrid(
    inputs.plazas.flatMap((plaza) => {
      const bounds = boundsOfPoints(plaza.rings[0] ?? []);
      return bounds ? [{ bounds, rings: plaza.rings.map(createRingIndex) }] : [];
    }),
    (entry) => entry.bounds,
    { cellMeters: CELL_METERS },
  );
  yield;
  return createGrassGround(inputs, areas, plazas);
}

function createGrassGround(inputs: GrassGroundInputs, areas: SpatialGrid<FiledArea>, plazas: SpatialGrid<FiledPlaza>): GrassGround {
  const { roads, buildings, water } = inputs;
  const noise: SurfaceNoise = { spread: 0, clump: 0, warpX: 0, warpZ: 0 };
  const tone: GroundTone = { r: 0, g: 0, b: 0, lawn: 0 };
  const box: Bounds = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  let px = 0;
  let pz = 0;
  let top: FiledArea | null = null;
  const pickTop = (entry: FiledArea) => {
    if ((top === null || entry.height > top.height) && contains(px, pz, entry.bounds, entry.rings)) top = entry;
  };
  const onPlaza = (entry: FiledPlaza) => contains(px, pz, entry.bounds, entry.rings);

  return (x: number, z: number, out: GrassSample) => {
    out.height = inputs.groundAt(x, z);
    out.tuft = 0;
    out.density = 0;
    if (inputs.bare?.(x, z)) return;
    if (buildings.length && isInsideAnyBuilding(x, z, buildings)) return;
    if (water.length && isInAnyWater(x, z, water)) return;
    if (roads.length && isPointOnAnyRoad(x, z, roads, ROAD_MARGIN)) return;
    px = x;
    pz = z;
    box.minX = x;
    box.maxX = x;
    box.minZ = z;
    box.maxZ = z;
    if (plazas.anyNear(box, onPlaza)) return;
    top = null;
    areas.forEachNear(box, pickTop);
    const chosen = top as FiledArea | null;
    let surface: SurfacePattern;
    let lawn: number;
    if (chosen) {
      surface = chosen.surface;
      lawn = chosen.lawn;
      chosen.color ??= inputs.areaColor(chosen.area).clone();
      out.color.copy(chosen.color);
    } else if (inputs.bareGround) {
      surface = groundPattern();
      lawn = surface.lawn * lawnInTown(inputs.bareGround.cityShareAt(x, z));
      inputs.bareGround.colorAt(x, z, out.color);
    } else {
      return;
    }
    surfaceNoiseAt(x, z, noise);
    if (inputs.blend && (!chosen || (inputs.areaBlends?.(chosen.area) ?? true))) {
      groundBlendAt(inputs.blend, x, z, noise.warpX, noise.warpZ, tone);
      out.color.setRGB(tone.r, tone.g, tone.b, THREE.LinearSRGBColorSpace);
      lawn = tone.lawn;
    }
    const lawnShare = surfaceColorAt(surface, lawn, noise, out.color);
    const lawnDensity = lawn > 0 ? smoothstep(LAWN_BLADES_FROM, LAWN_BLADES_FULL, lawnShare) * LAWN_TUFTS.density : 0;
    const planted = surface.tufts;
    const plantedDensity = planted?.density ?? 0;
    const height = lawnDensity > plantedDensity ? LAWN_TUFTS.height : planted?.height ?? 0;
    // Taller in the tussocks, the clumps the ground's colour is broken up by.
    out.tuft = height * (0.75 + 0.5 * smoothstep(-1.5, 1.5, noise.clump));
    out.density = Math.max(lawnDensity, plantedDensity);
  };
}
