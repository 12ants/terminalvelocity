/**
 * What a tyre is rolling on, as far as the track it leaves goes: ground that gives, which
 * keeps the print of any wheel, or a paved surface, which keeps only the rubber of one that
 * slides.
 *
 * The physics ground does not say. A plain street lies on the terrain with no height of its
 * own there, so it is read from the map: the ways, squares and planted ground near the wheel.
 * Those are gathered once for a patch round the asker and kept until it leaves the patch,
 * since a snapshot holds twenty thousand ways and a car asks a hundred times a second.
 */
import { pointInRing, pointSegmentDistanceSquared } from '@/world/geo';
import { effectiveRoadKind, getRoadStyleKey, isRenderedRoadKind } from '@/world/roads/roadStyle';
import { boundsOfPoints, type Bounds } from '@/world/spatialGrid';
import { buildDensityGrid, cityShare, densityAt, landuseCityShare, type DensityGrid } from '@/world/terrain/groundTone';
import type { LocalPoint, WorldArea, WorldBuilding, WorldData, WorldRoad } from '@/world/types';

/** Half the side of the patch gathered round a point, metres, and how far from its middle a
 * point may be and still be answered from it. */
const PATCH_REACH = 48;
const PATCH_KEEP = 32;
/** Ground this far off the terrain, metres, is a deck, a ramp or a tunnel's floor. */
const OFF_TERRAIN = 0.3;
/** Planted by the map's classes, but nothing a tyre sinks into. */
const HARD_GROUND: ReadonlySet<string> = new Set(['rock', 'bare_rock', 'glacier', 'ice', 'ice_shelf', 'stadium']);

export type TrackSurfaceData = Pick<WorldData, 'roads' | 'buildings' | 'parks' | 'plazas'>;

export interface TrackSurface {
  /**
   * How soft it is at (x, z), 0 paved to 1 open ground. `groundY` is the height of what the
   * wheel stands on and `terrainY` the bare ground's there.
   */
  softnessAt(x: number, z: number, groundY: number, terrainY: number, data: TrackSurfaceData): number;
}

interface Patch {
  data: TrackSurfaceData;
  x: number;
  z: number;
  roads: { road: WorldRoad; bounds: Bounds; soft: boolean }[];
  paved: { rings: LocalPoint[][]; bounds: Bounds }[];
  planted: { rings: LocalPoint[][]; bounds: Bounds }[];
}

const within = (bounds: Bounds, x: number, z: number, by: number) => x >= bounds.minX - by && x <= bounds.maxX + by
  && z >= bounds.minZ - by && z <= bounds.maxZ + by;

function covers({ rings, bounds }: { rings: LocalPoint[][]; bounds: Bounds }, x: number, z: number): boolean {
  if (!within(bounds, x, z, 0)) return false;
  const point = { x, z };
  return pointInRing(point, rings[0]) && !rings.slice(1).some((hole) => pointInRing(point, hole));
}

function isPlanted(area: WorldArea): boolean {
  return landuseCityShare(area.kind, 1) === 0 && !HARD_GROUND.has(area.kind) && !HARD_GROUND.has(area.cover ?? '');
}

function gather(x: number, z: number, data: TrackSurfaceData): Patch {
  const patch: Patch = { data, x, z, roads: [], paved: [], planted: [] };
  for (const road of data.roads) {
    // Decks and tubes are told by their height, and one overhead paves nothing under it.
    if (road.structure === 'bridge' || road.structure === 'tunnel' || !isRenderedRoadKind(road.kind)) continue;
    const bounds = boundsOfPoints(road.points);
    if (!bounds || !within(bounds, x, z, PATCH_REACH + road.width / 2)) continue;
    patch.roads.push({ road, bounds, soft: getRoadStyleKey(effectiveRoadKind(road)) === 'path' });
  }
  for (const { rings } of data.plazas ?? []) {
    const bounds = boundsOfPoints(rings[0] ?? []);
    if (bounds && within(bounds, x, z, PATCH_REACH)) patch.paved.push({ rings, bounds });
  }
  for (const area of data.parks) {
    if (!isPlanted(area)) continue;
    const bounds = boundsOfPoints(area.rings[0] ?? []);
    if (bounds && within(bounds, x, z, PATCH_REACH)) patch.planted.push({ rings: area.rings, bounds });
  }
  return patch;
}

export function createTrackSurface(): TrackSurface {
  let patch: Patch | null = null;
  let density: { of: readonly WorldBuilding[]; grid: DensityGrid | null } | null = null;

  return {
    softnessAt(x, z, groundY, terrainY, data) {
      if (Math.abs(groundY - terrainY) > OFF_TERRAIN) return 0;
      if (!patch || patch.data !== data || Math.abs(x - patch.x) > PATCH_KEEP || Math.abs(z - patch.z) > PATCH_KEEP) {
        patch = gather(x, z, data);
      }
      let onPath = false;
      for (const { road, bounds, soft } of patch.roads) {
        const half = road.width / 2;
        if ((soft && onPath) || !within(bounds, x, z, half)) continue;
        for (let index = 1; index < road.points.length; index += 1) {
          if (pointSegmentDistanceSquared(x, z, road.points[index - 1], road.points[index]) > half * half) continue;
          if (!soft) return 0;
          onPath = true;
          break;
        }
      }
      if (patch.paved.some((square) => covers(square, x, z))) return 0;
      if (!onPath && patch.planted.some((area) => covers(area, x, z))) return 1;
      // Between the polygons, and on a path, the ground is as paved as the city round it is
      // built up: the same share that greys it (groundTone.ts).
      if (density?.of !== data.buildings) density = { of: data.buildings, grid: buildDensityGrid(data.buildings) };
      return 1 - cityShare(densityAt(density.grid, x, z));
    },
  };
}
