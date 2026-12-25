import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { createDecodedTileCache } from '@/world/providers/decodedTiles';
import * as normalizer from '@/world/providers/maplibreNormalize';
import { createVectorTileDecodeClient, type DecodeWorkerLike } from '@/world/providers/vectorTileDecodeClient';
import { createDecodeHandler } from '@/world/providers/vectorTileDecodeHandler';
import type { VectorTileDecodeRequest, VectorTileDecodeResponse } from '@/world/providers/vectorTileDecodeProtocol';
import { decodeVectorTile } from '@/world/providers/vectorTileDecoder';
import { addPart, splitWorld } from '@/world/providers/worldParts';

/** The real handler behind the real client, each message copied as a worker's is. */
class LocalWorker implements DecodeWorkerLike {
  onmessage: ((event: MessageEvent<VectorTileDecodeResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly answers: VectorTileDecodeResponse[] = [];
  private readonly handle = createDecodeHandler((response) => {
    this.answers.push(response);
    const data = structuredClone(response);
    queueMicrotask(() => this.onmessage?.({ data } as MessageEvent<VectorTileDecodeResponse>));
  }, Promise.resolve(normalizer));

  postMessage(message: VectorTileDecodeRequest): void {
    this.handle(structuredClone(message));
  }

  terminate(): void {}
}

/** Two shipped tiles, neighbours in town. */
const TILES = join(process.cwd(), 'vendor/worldcache/tiles/14');
const column = readdirSync(TILES).find((name) => readdirSync(join(TILES, name)).length >= 2)!;
const tiles = readdirSync(join(TILES, column)).slice(0, 2).map((name) => {
  const file = readFileSync(join(TILES, column, name));
  return {
    key: { z: 14, x: Number(column), y: Number(name.replace('.pbf', '')) },
    bytes: file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer,
  };
});
const origin = { lng: 18.1, lat: 59.3 };

describe('vector tile decode handler', () => {
  it('hands over the same world as normalizing it whole, in parts, twice alike', async () => {
    const whole = normalizer.normalizeMapLibreFeatures(tiles.flatMap(({ key, bytes }) => decodeVectorTile(key, bytes)), origin);
    const worker = new LocalWorker();
    const client = createVectorTileDecodeClient({ workerFactory: () => worker });

    const first = await client.normalize(tiles, origin);
    expect(first!.normalized).toEqual(structuredClone(whole));
    expect(first!.tiles).toEqual({ decoded: 2, failed: 0 });
    // The page's first world in one piece, any later one in parts.
    expect(worker.answers).toHaveLength(1);
    // From the tiles it kept, which normalizing must not have changed.
    const second = await client.normalize(tiles, origin);
    expect(second!.normalized).toEqual(first!.normalized);
    expect(second!.tiles).toEqual({ decoded: 0, failed: 0 });
    expect(worker.answers.length).toBeGreaterThan(3);
  });

  it('leaves out a tile that does not decode, and fails only when none does', async () => {
    const client = createVectorTileDecodeClient({ workerFactory: () => new LocalWorker() });
    const bad = { key: { z: 14, x: 1, y: 1 }, bytes: new Uint8Array([0x1a, 0xff, 0xff, 0xff]).buffer };
    await expect(client.normalize([tiles[0], bad], origin)).resolves.toMatchObject({ tiles: { decoded: 1, failed: 1 } });
    await expect(client.normalize([bad], origin)).rejects.toThrow(/failed to decode/);
  });
});

describe('splitWorld', () => {
  it('splits lists by what is in them and puts them back in order', () => {
    const world = { source: 'x', roads: Array.from({ length: 50 }, (_, id) => ({ id, points: [{ x: id, z: 0 }] })), water: [], elevation: { cell: 64 } };
    const { head, parts } = splitWorld(world, 40);
    expect(parts.length).toBeGreaterThan(3);
    expect(head).toMatchObject({ source: 'x', roads: [], water: [], elevation: { cell: 64 } });
    for (const part of parts) addPart(head, part);
    expect(head).toEqual(world);
  });
});

describe('decoded tile cache', () => {
  it('drops the tile used longest ago once it holds too much', () => {
    const asked: number[] = [];
    const cache = createDecodedTileCache((key) => {
      asked.push(key.x);
      return Array.from({ length: 10 }, () => ({ layer: 'poi', properties: {}, geometry: { type: 'Point' as const, coordinates: [0, 0] as [number, number] } }));
    }, 20);
    const tile = (x: number) => ({ key: { z: 14, x, y: 1 }, bytes: new ArrayBuffer(0) });
    cache.featuresOf([tile(1), tile(2)]);
    cache.featuresOf([tile(1), tile(3)]);
    cache.featuresOf([tile(1)]);
    expect(asked).toEqual([1, 2, 3]);
    cache.featuresOf([tile(2)]);
    expect(asked).toEqual([1, 2, 3, 2]);
  });
});
