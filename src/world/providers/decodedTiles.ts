/**
 * The decoded features of the tiles last used, wherever they are normalized: in the decode
 * worker, or on the main thread where there is none.
 *
 * They stay on the side that reads them. Decoded in a worker, kept on the main thread and
 * handed back to a worker to normalize, a town's features were copied twice on the main
 * thread for every snapshot, each copy one uninterruptible task: 230 ms of a desktop's time
 * to send them, and longer than any frame to receive a tile of them.
 *
 * Bounded by feature count rather than tile count: an empty water tile and a downtown tile
 * differ by three orders of magnitude in what they hold. Insertion order is the eviction
 * order (Map preserves it) and a hit re-inserts, which makes this a plain LRU. The budget is
 * a dense inner-city neighbourhood's worth of tiles, more than one stream update needs, so
 * consecutive updates overlap in it rather than evicting each other.
 */
import type { ChunkKey } from '@/world/types';
import { decodeVectorTile, type MapLibreFeature } from './vectorTileDecoder';

const FEATURE_BUDGET = 240_000;

/** A tile as it came over the wire. */
export interface TileBytes {
  key: ChunkKey;
  bytes: ArrayBuffer;
}

export interface DecodedTiles {
  /** The features of every tile that decodes, in order. One bad tile is a hole in the world
   * rather than no world: only when none decodes does this throw. */
  features: MapLibreFeature[];
  /** How many had to be decoded for it, and how many could not be. */
  decoded: number;
  failed: number;
}

export function createDecodedTileCache(decode: typeof decodeVectorTile = decodeVectorTile, budget = FEATURE_BUDGET) {
  const cache = new Map<string, MapLibreFeature[]>();
  let held = 0;
  return {
    featuresOf(tiles: readonly TileBytes[]): DecodedTiles {
      const parts: MapLibreFeature[][] = [];
      let decoded = 0;
      let failed = 0;
      let lastError: unknown = null;
      for (const { key, bytes } of tiles) {
        const id = `${key.z}/${key.x}/${key.y}`;
        let features = cache.get(id);
        if (features) {
          cache.delete(id);
          cache.set(id, features);
        } else {
          try {
            features = decode(key, bytes);
          } catch (error) {
            lastError = error;
            failed += 1;
            continue;
          }
          decoded += 1;
          cache.set(id, features);
          held += features.length;
          for (const [oldest, evicted] of cache) {
            if (held <= budget || oldest === id) break;
            cache.delete(oldest);
            held -= evicted.length;
          }
        }
        parts.push(features);
      }
      if (tiles.length && failed === tiles.length) {
        throw new Error(`Every vector tile failed to decode: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
      }
      return { features: parts.flat(), decoded, failed };
    },
    clear() {
      cache.clear();
      held = 0;
    },
  };
}
