/**
 * Scene layer that streams Mapbox 3D landmark tiles over the loaded environment,
 * snaps each landmark onto the active terrain profile, and notifies consumers whenever
 * the active landmark set changes so overlapping procedural buildings can be suppressed
 * and landmark colliders kept in sync.
 */
import * as THREE from 'three';
import { getChunkKeys } from '@/world/geo';
import {
  footprintGround,
  terrainHeightAtXZIndexed,
  type TerrainIndex,
} from '@/world/terrain/terrain';
import type { LngLat, LocalPoint } from '@/world/types';
import {
  LANDMARK_TILE_ZOOM,
  type LandmarkRecord,
} from './landmarkGeometry';
import {
  disposeLandmarkRecords,
  isLandmarkSourceUnavailable,
  landmarkTileKey,
  loadLandmarkTile,
  type LandmarkTileKey,
} from './landmarkSource';

const MAX_LANDMARK_TILES = 16;

export interface LandmarkLayer {
  readonly root: THREE.Group;
  setEnabled(enabled: boolean): void;
  setShadows(enabled: boolean): void;
  setTerrain(terrain: TerrainIndex | null): void;
  /** Requests z14 landmark tiles covering `radiusMeters` around `center` in `origin`'s frame. */
  setArea(center: LngLat, radiusMeters: number, origin: LngLat): void;
  /** Currently active (enabled & mounted) landmarks. Empty when disabled. */
  activeLandmarks(): LandmarkRecord[];
  /** Flattened footprint rings of all active landmarks, in local world meters. */
  activeFootprints(): LocalPoint[][];
  dispose(): void;
}

export interface LandmarkLayerOptions {
  onChange?: () => void;
  fetchImpl?: typeof fetch;
}

function snapLandmarkToTerrain(record: LandmarkRecord, terrain: TerrainIndex | null): void {
  if (!terrain) {
    record.group.position.y = 0;
    return;
  }
  const outer = record.footprints[0];
  const baseY = outer && outer.length >= 3
    ? footprintGround(outer, record.anchor, terrain).low
    : terrainHeightAtXZIndexed(record.anchor.x, record.anchor.z, terrain);
  record.group.position.y = baseY;
}

function applyShadowsToRecords(records: readonly LandmarkRecord[], enabled: boolean): void {
  for (const record of records) {
    record.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = enabled;
        obj.receiveShadow = enabled;
      }
    });
  }
}

export function createLandmarkLayer(
  scene: THREE.Scene,
  options: LandmarkLayerOptions = {},
): LandmarkLayer {
  const root = new THREE.Group();
  root.name = 'mapbox-landmarks';
  scene.add(root);

  const loadedTiles = new Map<LandmarkTileKey, LandmarkRecord[]>();
  const inFlightTiles = new Map<LandmarkTileKey, AbortController>();
  let desiredKeys = new Set<LandmarkTileKey>();
  let enabled = true;
  let shadowsEnabled = true;
  let terrain: TerrainIndex | null = null;
  let lastArea: { center: LngLat; radiusMeters: number; origin: LngLat } | null = null;
  let disposed = false;

  const notify = () => {
    if (!disposed) options.onChange?.();
  };

  const countMounted = (): number => {
    let total = 0;
    for (const list of loadedTiles.values()) total += list.length;
    return total;
  };

  const evictTile = (key: LandmarkTileKey): boolean => {
    const records = loadedTiles.get(key);
    if (!records) return false;
    loadedTiles.delete(key);
    for (const record of records) root.remove(record.group);
    disposeLandmarkRecords(records);
    return records.length > 0;
  };

  const abortAllInFlight = () => {
    for (const controller of inFlightTiles.values()) controller.abort();
    inFlightTiles.clear();
  };

  const syncArea = () => {
    if (disposed || !enabled || !lastArea || isLandmarkSourceUnavailable()) return;
    const { center, radiusMeters, origin } = lastArea;
    const keys = getChunkKeys(center, radiusMeters, LANDMARK_TILE_ZOOM).slice(0, MAX_LANDMARK_TILES);
    const nextDesired = new Set<LandmarkTileKey>(keys.map(landmarkTileKey));
    desiredKeys = nextDesired;

    // Abort in-flight tiles that moved out of range.
    for (const [key, controller] of inFlightTiles) {
      if (!nextDesired.has(key)) {
        controller.abort();
        inFlightTiles.delete(key);
      }
    }

    // Evict mounted tiles that moved out of range.
    let changed = false;
    for (const key of [...loadedTiles.keys()]) {
      if (!nextDesired.has(key)) {
        if (evictTile(key)) changed = true;
      }
    }
    if (changed) notify();

    // Start loading tiles not yet cached or in-flight.
    for (const tile of keys) {
      const key = landmarkTileKey(tile);
      if (loadedTiles.has(key) || inFlightTiles.has(key)) continue;
      const controller = new AbortController();
      inFlightTiles.set(key, controller);
      void loadLandmarkTile(tile, origin, controller.signal, options.fetchImpl)
        .then((records) => {
          inFlightTiles.delete(key);
          if (disposed || !enabled || !desiredKeys.has(key) || controller.signal.aborted) {
            disposeLandmarkRecords(records);
            return;
          }
          // Avoid leaking if another load raced.
          if (loadedTiles.has(key)) {
            disposeLandmarkRecords(records);
            return;
          }
          for (const record of records) {
            snapLandmarkToTerrain(record, terrain);
            root.add(record.group);
          }
          applyShadowsToRecords(records, shadowsEnabled);
          loadedTiles.set(key, records);
          if (records.length > 0) notify();
        })
        .catch(() => {
          inFlightTiles.delete(key);
        });
    }
  };

  const activeLandmarks = (): LandmarkRecord[] => {
    if (!enabled) return [];
    const all: LandmarkRecord[] = [];
    for (const records of loadedTiles.values()) all.push(...records);
    return all;
  };

  return {
    root,
    setEnabled(nextEnabled) {
      if (enabled === nextEnabled) return;
      enabled = nextEnabled;
      root.visible = enabled;
      if (!enabled) {
        abortAllInFlight();
        if (countMounted() > 0) notify();
        return;
      }
      if (countMounted() > 0) notify();
      syncArea();
    },
    setShadows(nextShadows) {
      if (shadowsEnabled === nextShadows) return;
      shadowsEnabled = nextShadows;
      for (const records of loadedTiles.values()) {
        applyShadowsToRecords(records, shadowsEnabled);
      }
    },
    setTerrain(nextTerrain) {
      terrain = nextTerrain;
      for (const records of loadedTiles.values()) {
        for (const record of records) snapLandmarkToTerrain(record, terrain);
      }
    },
    setArea(center, radiusMeters, origin) {
      lastArea = { center, radiusMeters, origin };
      syncArea();
    },
    activeLandmarks,
    activeFootprints() {
      if (!enabled) return [];
      const rings: LocalPoint[][] = [];
      for (const records of loadedTiles.values()) {
        for (const record of records) rings.push(...record.footprints);
      }
      return rings;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      abortAllInFlight();
      for (const key of [...loadedTiles.keys()]) evictTile(key);
      scene.remove(root);
    },
  };
}
