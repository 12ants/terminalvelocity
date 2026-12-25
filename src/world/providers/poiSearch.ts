/**
 * Finds the nearest places of a type straight from the vector tiles, past the edge of the
 * loaded world: a snapshot reaches a kilometre or two, and its label list is cut at 500, so
 * in a city centre a filling station four streets away was often in neither.
 *
 * Tiles are read nearest first and only as far as it takes, at the background priority of
 * fetchTiles, so a search never holds up the world the player is driving into. Only the
 * tiles' `poi` layer is decoded, under a millisecond a tile, on this thread.
 */
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

import { getChunkKeys, greatCircleMeters } from '@/world/geo';
import type { ChunkKey, LngLat } from '@/world/types';
import { fetchTiles } from './vectorTileSource';

/** What the tiles say a place is. */
export interface PoiKind {
  class: string;
  subclass: string;
}

export interface FoundPlace extends PoiKind, LngLat {
  id: string;
  /** Null for the many things the map draws and nobody named: a car park, a playground. */
  name: string | null;
  /** Metres from where the search was made. */
  distance: number;
}

type TilePoi = Omit<FoundPlace, 'distance'>;

const TILE_ZOOM = 14;
export const SEARCH_RADIUS = 4000;
export const SEARCH_LIMIT = 8;
const TILES_AT_ONCE = 4;
/** Two of one name nearer than this are one place: the stops either side of a street, or a
 * place in the overlap of two tiles, which each carries. */
const SAME_PLACE = 60;
/** Without a name there is only the spot to go by, and two car parks can be neighbours. */
const SAME_UNNAMED = 5;

/** Each tile's places, so looking again a few streets on, or for something else, reads
 * nothing twice. Cleared whole when it is full: a search fills it again from the caches. */
const TILES_KEPT = 160;
const read = new Map<string, TilePoi[]>();

export function resetPoiSearch(): void {
  read.clear();
}

const tileId = (key: ChunkKey) => `${key.z}/${key.x}/${key.y}`;

function readPois(key: ChunkKey, bytes: ArrayBuffer): TilePoi[] {
  const layer = new VectorTile(new PbfReader(new Uint8Array(bytes))).layers.poi;
  const pois: TilePoi[] = [];
  for (let index = 0; layer && index < layer.length; index += 1) {
    const feature = layer.feature(index);
    const geometry = feature.toGeoJSON(key.x, key.y, key.z).geometry;
    if (geometry.type !== 'Point') continue;
    const { class: kind, subclass, name } = feature.properties;
    pois.push({
      id: `${tileId(key)}:${feature.id ?? index}`,
      name: typeof name === 'string' && name.trim() ? name.trim() : null,
      class: String(kind ?? ''),
      subclass: String(subclass ?? ''),
      lng: geometry.coordinates[0],
      lat: geometry.coordinates[1],
    });
  }
  return pois;
}

/** Metres from `from` to the nearest part of a tile, 0 inside it. */
function distanceToTile(from: LngLat, key: ChunkKey): number {
  const scale = 2 ** key.z;
  const latOf = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / scale))) * 180 / Math.PI;
  const lngOf = (x: number) => x / scale * 360 - 180;
  const within = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
  return greatCircleMeters(from, {
    lng: within(from.lng, lngOf(key.x), lngOf(key.x + 1)),
    lat: within(from.lat, latOf(key.y + 1), latOf(key.y)),
  });
}

function nearest(pois: Iterable<TilePoi>, from: LngLat): FoundPlace[] {
  const kept: FoundPlace[] = [];
  const sorted = [...pois]
    .map((poi) => ({ ...poi, distance: greatCircleMeters(from, poi) }))
    .filter((place) => place.distance <= SEARCH_RADIUS)
    .sort((a, b) => a.distance - b.distance);
  for (const place of sorted) {
    if (kept.length === SEARCH_LIMIT) break;
    const apart = place.name ? SAME_PLACE : SAME_UNNAMED;
    if (kept.some((other) => other.name === place.name && greatCircleMeters(other, place) < apart)) continue;
    kept.push(place);
  }
  return kept;
}

/**
 * The nearest places `wanted` takes, nearest first. `onFound` hears of them as they come in,
 * which on a phone's connection can be seconds before the last tile is read. Rejects only
 * when no tile at all could be had, or on abort.
 */
export async function searchPlaces(
  from: LngLat,
  wanted: (kind: PoiKind) => boolean,
  signal: AbortSignal,
  onFound?: (places: FoundPlace[]) => void,
): Promise<FoundPlace[]> {
  const tiles = getChunkKeys(from, SEARCH_RADIUS, TILE_ZOOM)
    .map((key) => ({ key, distance: distanceToTile(from, key) }))
    .filter((tile) => tile.distance <= SEARCH_RADIUS)
    .sort((a, b) => a.distance - b.distance);
  const matches: TilePoi[] = [];
  let places: FoundPlace[] = [];
  let reached = false;
  let failure: unknown = null;
  for (let start = 0; start < tiles.length; start += TILES_AT_ONCE) {
    // Enough of them nearer than any tile left could offer.
    if (places.length === SEARCH_LIMIT && places[SEARCH_LIMIT - 1].distance <= tiles[start].distance) break;
    const batch = tiles.slice(start, start + TILES_AT_ONCE).map((tile) => tile.key);
    const unread = batch.filter((key) => !read.has(tileId(key)));
    try {
      for (const { key, bytes } of await fetchTiles(unread, signal, 'background')) {
        if (read.size >= TILES_KEPT) read.clear();
        try {
          read.set(tileId(key), readPois(key, bytes));
        } catch {
          // One tile that will not decode is one hole in the search, as it is in the world.
          read.set(tileId(key), []);
        }
      }
    } catch (error) {
      if (signal.aborted) throw error;
      failure = error;
    }
    if (signal.aborted) throw signal.reason;
    for (const key of batch) {
      const pois = read.get(tileId(key));
      if (!pois) continue;
      reached = true;
      for (const poi of pois) if (wanted(poi)) matches.push(poi);
    }
    places = nearest(matches, from);
    if (places.length) onFound?.(places);
  }
  if (!reached && failure) throw failure;
  return places;
}
