/**
 * Persistent IndexedDB cache for live OpenFreeMap vector tiles (.pbf) and Mapterhorn
 * elevation tiles (.webp).
 *
 * Committed areas under /worldcache/ are already served cache-first by the service worker;
 * this cache covers everywhere outside the committed areas so teleporting back to a city
 * or reopening the tab avoids repeated cross-origin fetches. Every error degrades to a
 * silent miss/no-op so private browsing, Node benchmarks, or storage quota pressure never
 * fail a world load.
 */

const DB_NAME = 'terminalvelocity-tile-cache';
const DB_VERSION = 1;
const VECTOR_STORE = 'vectorTiles';
const ELEVATION_STORE = 'elevationTiles';

export const VECTOR_TILE_DB_LIMIT = 256;
export const ELEVATION_TILE_DB_LIMIT = 192;

interface TileRecord {
  id: string;
  bytes: ArrayBuffer;
  accessedAt: number;
}

export interface TileDbCache {
  getVectorTile(id: string): Promise<ArrayBuffer | null>;
  putVectorTile(id: string, bytes: ArrayBuffer): Promise<void>;
  getElevationTile(id: string): Promise<ArrayBuffer | null>;
  putElevationTile(id: string, bytes: ArrayBuffer): Promise<void>;
  reset(): void;
}

export interface TileDbBackend {
  get(store: 'vectorTiles' | 'elevationTiles', id: string): Promise<ArrayBuffer | null>;
  put(store: 'vectorTiles' | 'elevationTiles', id: string, bytes: ArrayBuffer, limit: number): Promise<void>;
  reset(): void;
}

function requestPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
  });
}

function createIndexedDbBackend(): TileDbBackend {
  let dbPromise: Promise<IDBDatabase | null> | null = null;

  const openDb = (): Promise<IDBDatabase | null> => {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === 'undefined') {
      dbPromise = Promise.resolve(null);
      return dbPromise;
    }
    dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          for (const storeName of [VECTOR_STORE, ELEVATION_STORE]) {
            if (!db.objectStoreNames.contains(storeName)) {
              const store = db.createObjectStore(storeName, { keyPath: 'id' });
              store.createIndex('accessedAt', 'accessedAt', { unique: false });
            }
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  };

  return {
    async get(storeName, id) {
      try {
        const db = await openDb();
        if (!db) return null;
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const record = await requestPromise<TileRecord | undefined>(store.get(id));
        if (!record || !(record.bytes instanceof ArrayBuffer)) return null;
        record.accessedAt = Date.now();
        store.put(record);
        await transactionDone(tx);
        return record.bytes;
      } catch {
        return null;
      }
    },
    async put(storeName, id, bytes, limit) {
      try {
        const db = await openDb();
        if (!db) return;
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        store.put({ id, bytes, accessedAt: Date.now() } satisfies TileRecord);
        const count = await requestPromise<number>(store.count());
        let excess = count - limit;
        if (excess > 0) {
          const index = store.index('accessedAt');
          await new Promise<void>((resolve) => {
            const cursorReq = index.openCursor();
            cursorReq.onsuccess = () => {
              const cursor = cursorReq.result;
              if (!cursor || excess <= 0) {
                resolve();
                return;
              }
              const value = cursor.value as TileRecord;
              if (value.id !== id) {
                cursor.delete();
                excess -= 1;
              }
              cursor.continue();
            };
            cursorReq.onerror = () => resolve();
          });
        }
        await transactionDone(tx);
      } catch {
        // Ignore storage quota or private-mode errors.
      }
    },
    reset() {
      const active = dbPromise;
      dbPromise = null;
      if (active) {
        void active.then((db) => db?.close());
      }
    },
  };
}

export function createTileDbCache(
  backend: TileDbBackend = createIndexedDbBackend(),
  limits: { vector?: number; elevation?: number } = {},
): TileDbCache {
  const vectorLimit = limits.vector ?? VECTOR_TILE_DB_LIMIT;
  const elevationLimit = limits.elevation ?? ELEVATION_TILE_DB_LIMIT;
  return {
    getVectorTile(id) {
      return backend.get(VECTOR_STORE, id);
    },
    putVectorTile(id, bytes) {
      return backend.put(VECTOR_STORE, id, bytes, vectorLimit);
    },
    getElevationTile(id) {
      return backend.get(ELEVATION_STORE, id);
    },
    putElevationTile(id, bytes) {
      return backend.put(ELEVATION_STORE, id, bytes, elevationLimit);
    },
    reset() {
      backend.reset();
    },
  };
}

/** In-memory LRU backend useful for tests and environments without IndexedDB. */
export function createMemoryTileDbBackend(): TileDbBackend {
  const stores: Record<'vectorTiles' | 'elevationTiles', Map<string, ArrayBuffer>> = {
    vectorTiles: new Map(),
    elevationTiles: new Map(),
  };
  return {
    async get(storeName, id) {
      const store = stores[storeName];
      const hit = store.get(id);
      if (!hit) return null;
      store.delete(id);
      store.set(id, hit);
      return hit.slice(0);
    },
    async put(storeName, id, bytes, limit) {
      const store = stores[storeName];
      store.delete(id);
      store.set(id, bytes.slice(0));
      while (store.size > limit) {
        const oldest = store.keys().next().value;
        if (oldest === undefined || oldest === id) break;
        store.delete(oldest);
      }
    },
    reset() {
      stores.vectorTiles.clear();
      stores.elevationTiles.clear();
    },
  };
}

let activeCache: TileDbCache = createTileDbCache();

export function getTileDbCache(): TileDbCache {
  return activeCache;
}

/** Test hook to swap the persistent tile cache implementation. */
export function setTileDbCache(cache: TileDbCache | null): void {
  activeCache.reset();
  activeCache = cache ?? createTileDbCache();
}
