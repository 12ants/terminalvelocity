/**
 * Scene layer that streams Mapbox 3D landmark tiles over the loaded environment,
 * snaps each landmark onto the active terrain profile, and notifies consumers whenever
 * the active landmark set changes so overlapping procedural buildings can be suppressed
 * and landmark colliders kept in sync.
 *
 * A landmark stands where a plain building already does, so it is never urgent: nothing is
 * asked for while the layer is held (setHeld), and what an area's tiles hold goes in
 * together.
 */
import * as THREE from 'three';
import { getChunkKeys, ringBounds } from '@/world/geo';
import { INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';
import {
  footprintGround,
  terrainHeightAtXZIndexed,
  type TerrainIndex,
} from '@/world/terrain/terrain';
import { waterHeightAtXZ, type WaterIndex } from '@/world/terrain/waterIndex';
import type { ChunkKey, LngLat, LocalPoint } from '@/world/types';
import {
  LANDMARK_TILE_EXTENT,
  LANDMARK_TILE_ZOOM,
  tileExtentToLocal,
  type LandmarkRecord,
} from './landmarkGeometry';
import { landmarkPlaceAt } from './landmarkPlaces';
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
  /** Held, the layer asks for no new tiles: on while a world is loading from nothing. Tiles
   * that leave the area still go. Let go, it asks for what the last area wants. */
  setHeld(held: boolean): void;
  setShadows(enabled: boolean): void;
  setTerrain(terrain: TerrainIndex | null, water?: WaterIndex | null): void;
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

/** The tiles that reach within `radiusMeters` of `center`, nearest first. getChunkKeys gives
 * whole rows and columns, nearly twice as many, each a download and a parse. */
export function landmarkTilesWithin(center: LngLat, radiusMeters: number): ChunkKey[] {
  return getChunkKeys(center, radiusMeters, LANDMARK_TILE_ZOOM).filter((tile) => {
    const a = tileExtentToLocal(tile, 0, 0, center);
    const b = tileExtentToLocal(tile, LANDMARK_TILE_EXTENT, LANDMARK_TILE_EXTENT, center);
    const dx = Math.max(Math.min(a.x, b.x), 0, -Math.max(a.x, b.x));
    const dz = Math.max(Math.min(a.z, b.z), 0, -Math.max(a.z, b.z));
    return Math.hypot(dx, dz) <= radiusMeters;
  }).slice(0, MAX_LANDMARK_TILES);
}

/** What the world inspector reads off a landmark: what is written down of it
 * (landmarkPlaces.ts), and what the model itself says. */
export function landmarkInspection(
  record: Pick<LandmarkRecord, 'id' | 'footprints' | 'maxY'>,
  origin: LngLat,
): WorldInspectionRecord {
  const { minX, maxX, minZ, maxZ } = ringBounds(record.footprints.flat());
  const place = landmarkPlaceAt({ x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 }, origin);
  return {
    id: `landmark:${record.id}`,
    category: 'landmark',
    title: place?.name ?? 'Landmark',
    source: 'runtime',
    properties: {
      height: Math.round(record.maxY),
      ...(place && {
        name: place.name,
        kind: place.kind,
        ...(place.built && { built: place.built }),
        ...(place.architect && { architect: place.architect }),
        ...(place.also && { also: place.also }),
      }),
    },
    rings: record.footprints,
  };
}

function snapLandmarkToTerrain(record: LandmarkRecord, terrain: TerrainIndex | null, water: WaterIndex | null): void {
  if (!terrain) {
    record.group.position.y = 0;
    return;
  }
  // Af Chapman lies in the water: on the ground, which runs on under the water there, she
  // stood as high as the quay, over the surface.
  const surface = water && waterHeightAtXZ(record.anchor.x, record.anchor.z, water);
  if (typeof surface === 'number') {
    record.group.position.y = surface;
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
  /** Loaded, and waiting for the rest of the area: every change of the set has the buildings
   * under it and the skyline built again, once a tile while each went in as it came. */
  const waitingTiles = new Map<LandmarkTileKey, LandmarkRecord[]>();
  let desiredKeys = new Set<LandmarkTileKey>();
  let enabled = true;
  let held = false;
  let shadowsEnabled = true;
  let terrain: TerrainIndex | null = null;
  let water: WaterIndex | null = null;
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

  const dropWaiting = (key: LandmarkTileKey) => {
    disposeLandmarkRecords(waitingTiles.get(key) ?? []);
    waitingTiles.delete(key);
  };

  /** Mounts what has loaded, once nothing more is on its way. */
  const mountWaiting = () => {
    if (inFlightTiles.size || !waitingTiles.size) return;
    let changed = false;
    const origin = lastArea?.origin;
    for (const [key, records] of waitingTiles) {
      for (const record of records) {
        if (origin) record.group.userData[INSPECTION_USER_DATA_KEY] = landmarkInspection(record, origin);
        snapLandmarkToTerrain(record, terrain, water);
        root.add(record.group);
      }
      applyShadowsToRecords(records, shadowsEnabled);
      loadedTiles.set(key, records);
      changed ||= records.length > 0;
    }
    waitingTiles.clear();
    if (changed) notify();
  };

  const syncArea = () => {
    if (disposed || !enabled || !lastArea || isLandmarkSourceUnavailable()) return;
    const { center, radiusMeters, origin } = lastArea;
    const keys = landmarkTilesWithin(center, radiusMeters);
    const nextDesired = new Set<LandmarkTileKey>(keys.map(landmarkTileKey));
    desiredKeys = nextDesired;

    // Abort in-flight tiles that moved out of range.
    for (const [key, controller] of inFlightTiles) {
      if (!nextDesired.has(key)) {
        controller.abort();
        inFlightTiles.delete(key);
      }
    }

    for (const key of [...waitingTiles.keys()]) if (!nextDesired.has(key)) dropWaiting(key);

    // Evict mounted tiles that moved out of range.
    let changed = false;
    for (const key of [...loadedTiles.keys()]) {
      if (!nextDesired.has(key)) {
        if (evictTile(key)) changed = true;
      }
    }
    if (changed) notify();
    if (held) return;

    // Start loading tiles not yet cached or in-flight.
    for (const tile of keys) {
      const key = landmarkTileKey(tile);
      if (loadedTiles.has(key) || waitingTiles.has(key) || inFlightTiles.has(key)) continue;
      const controller = new AbortController();
      inFlightTiles.set(key, controller);
      void loadLandmarkTile(tile, origin, controller.signal, options.fetchImpl)
        .then((records) => {
          // Another load of the tile may have taken this one's place since it was aborted.
          if (inFlightTiles.get(key) === controller) inFlightTiles.delete(key);
          if (disposed || !enabled || !desiredKeys.has(key) || controller.signal.aborted
            || loadedTiles.has(key) || waitingTiles.has(key)) {
            disposeLandmarkRecords(records);
          } else {
            waitingTiles.set(key, records);
          }
        })
        .catch(() => {
          if (inFlightTiles.get(key) === controller) inFlightTiles.delete(key);
        })
        .then(() => {
          if (!disposed) mountWaiting();
        });
    }
    // An area that lost its last tile on the way has nothing left to wait for.
    mountWaiting();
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
        for (const key of [...waitingTiles.keys()]) dropWaiting(key);
        if (countMounted() > 0) notify();
        return;
      }
      if (countMounted() > 0) notify();
      syncArea();
    },
    setHeld(nextHeld) {
      if (held === nextHeld) return;
      held = nextHeld;
      if (!held) syncArea();
    },
    setShadows(nextShadows) {
      if (shadowsEnabled === nextShadows) return;
      shadowsEnabled = nextShadows;
      for (const records of loadedTiles.values()) {
        applyShadowsToRecords(records, shadowsEnabled);
      }
    },
    setTerrain(nextTerrain, nextWater = null) {
      terrain = nextTerrain;
      water = nextWater;
      for (const records of loadedTiles.values()) {
        for (const record of records) snapLandmarkToTerrain(record, terrain, water);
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
      for (const key of [...waitingTiles.keys()]) dropWaiting(key);
      for (const key of [...loadedTiles.keys()]) evictTile(key);
      scene.remove(root);
    },
  };
}
