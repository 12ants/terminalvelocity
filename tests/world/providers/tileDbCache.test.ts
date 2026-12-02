import { describe, expect, it } from 'vitest';
import {
  createMemoryTileDbBackend,
  createTileDbCache,
  getTileDbCache,
  setTileDbCache,
} from '@/world/providers/tileDbCache';

function bytesOf(...values: number[]): ArrayBuffer {
  return new Uint8Array(values).buffer;
}

describe('tileDbCache', () => {
  it('stores, retrieves, and evicts oldest vector and elevation tiles by LRU order', async () => {
    const cache = createTileDbCache(createMemoryTileDbBackend(), { vector: 2, elevation: 2 });
    await cache.putVectorTile('14/1/1', bytesOf(1, 2));
    await cache.putVectorTile('14/1/2', bytesOf(3, 4));
    // Touch 14/1/1 so 14/1/2 becomes oldest.
    const hit = await cache.getVectorTile('14/1/1');
    expect(hit ? Array.from(new Uint8Array(hit)) : null).toEqual([1, 2]);

    await cache.putVectorTile('14/1/3', bytesOf(5, 6));
    expect(await cache.getVectorTile('14/1/2')).toBeNull();
    const kept = await cache.getVectorTile('14/1/1');
    expect(kept ? Array.from(new Uint8Array(kept)) : null).toEqual([1, 2]);

    await cache.putElevationTile('12/10/10', bytesOf(9));
    const elev = await cache.getElevationTile('12/10/10');
    expect(elev ? Array.from(new Uint8Array(elev)) : null).toEqual([9]);
  });

  it('degrades to null without throwing when indexedDB is unavailable', async () => {
    setTileDbCache(null);
    const cache = getTileDbCache();
    await expect(cache.getVectorTile('14/0/0')).resolves.toBeNull();
    await expect(cache.putVectorTile('14/0/0', bytesOf(1))).resolves.toBeUndefined();
    await expect(cache.getElevationTile('12/0/0')).resolves.toBeNull();
  });
});
