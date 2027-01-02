/**
 * Interprets MapLibre/OpenFreeMap vector tiles as WorldData: orchestrates tile fetches
 * (vectorTileSource.ts) and runs normalization in the decode worker pool when available,
 * falling back to sliced main-thread normalization (maplibreNormalize.ts).
 */
import {
  getChunkKeys,
  getCorridorChunkKeys,
  lngLatToLocal,
} from '@/world/geo';
import { mergeWithPreview } from '@/world/previewWorld';
import type {
  LngLat,
  WorldData,
  WorldDataCorridor,
  WorldDataProvider,
  WorldDataRadius,
} from '@/world/types';
import {
  clipBuildingsToArea,
  normalizeMapLibreFeatures,
  normalizeMapLibreFeaturesInSlices,
  type BuildingClipArea,
} from './maplibreNormalize';
import { vectorTileDecodeClient } from './vectorTileDecodeClient';
import { decodeTilesHere, fetchTiles, noteWorkerDecodes } from './vectorTileSource';

export type { MapLibreFeature } from './vectorTileSource';
export {
  clipBuildingsToArea,
  normalizeMapLibreFeatures,
  type BuildingClipArea,
};

/** Fetches up to this many nearest tiles for the terrain radius. */
const MAX_TILE_FETCHES = 32;

/** A corridor is a thin ribbon rather than a disc, so it can afford more tiles. Enough for
 * the widest auto drive asks for, round by the bridges in town (busCorridor.ts). */
const MAX_CORRIDOR_TILE_FETCHES = 96;

/** Zoom the world is built from. OpenFreeMap's planet tiles top out here. */
const TILE_ZOOM = 14;

function tileKeysFor(center: LngLat, radius: WorldDataRadius, corridor?: WorldDataCorridor) {
  if (corridor) {
    return getCorridorChunkKeys(corridor.from, corridor.to, corridor.padMeters, TILE_ZOOM)
      .slice(0, MAX_CORRIDOR_TILE_FETCHES);
  }
  return getChunkKeys(center, radius.terrain, TILE_ZOOM).slice(0, MAX_TILE_FETCHES);
}

export function createMapLibreProvider(): WorldDataProvider {
  return {
    source: 'maplibre',
    async load(center, radius, signal, origin = center, corridor, priority = corridor ? 'background' : 'foreground'): Promise<WorldData> {
      const tiles = await fetchTiles(
        tileKeysFor(center, radius, corridor),
        signal,
        priority,
      );
      const centerLocal = lngLatToLocal(origin, center);
      const corridorLocal = corridor
        ? { from: lngLatToLocal(origin, corridor.from), to: lngLatToLocal(origin, corridor.to) }
        : null;
      const clipArea: BuildingClipArea = {
        center: centerLocal,
        corridor: corridorLocal,
        radiusMeters: radius.buildings,
      };
      // Prefer off-thread normalization in the browser worker pool so large snapshots do
      // not contend with frame rendering; degrade to sliced main-thread work if workers
      // are unavailable or fail mid-request.
      let workerNormalized: Omit<WorldData, 'source'> | null = null;
      try {
        const answer = await vectorTileDecodeClient.normalize(tiles, origin, clipArea, signal);
        if (answer) {
          noteWorkerDecodes(answer.tiles);
          workerNormalized = answer.normalized;
        }
      } catch (error) {
        if (signal.aborted) throw error;
      }
      if (workerNormalized) {
        return mergeWithPreview('maplibre', workerNormalized);
      }
      const normalized = await normalizeMapLibreFeaturesInSlices(decodeTilesHere(tiles), origin, signal);
      const buildings = clipBuildingsToArea(normalized.buildings, clipArea);
      const kept = new Set(buildings.flatMap((building) => (building.place ? [building.id] : [])));
      return mergeWithPreview('maplibre', {
        ...normalized,
        buildings,
        places: normalized.places?.filter((place) => kept.has(place.buildingId)),
      });
    },
  };
}
