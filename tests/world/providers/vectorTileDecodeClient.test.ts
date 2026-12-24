import { describe, expect, it, vi } from 'vitest';

import {
  createVectorTileDecodeClient,
  type DecodeWorkerLike,
} from '@/world/providers/vectorTileDecodeClient';
import type {
  VectorTileDecodeRequest,
  VectorTileDecodeResponse,
} from '@/world/providers/vectorTileDecodeProtocol';

class FakeWorker implements DecodeWorkerLike {
  onmessage: ((event: MessageEvent<VectorTileDecodeResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly posts: VectorTileDecodeRequest[] = [];
  readonly transfers: Transferable[][] = [];
  terminated = false;

  postMessage(message: VectorTileDecodeRequest, transfer: Transferable[]): void {
    this.posts.push(message);
    this.transfers.push(transfer);
  }

  terminate(): void {
    this.terminated = true;
  }

  respond(response: VectorTileDecodeResponse): void {
    this.onmessage?.({ data: response } as MessageEvent<VectorTileDecodeResponse>);
  }

  crash(): void {
    this.onerror?.({ message: 'worker crashed' } as ErrorEvent);
  }
}

const origin = { lng: 18.1, lat: 59.3 };
const tile = (x: number) => ({ key: { z: 14, x, y: 4818 }, bytes: new ArrayBuffer(4) });
const nothing = { roads: [], buildings: [], water: [], parks: [], labels: [], objects: [] };
const tiles = { decoded: 1, failed: 0 };

describe('vector tile decode client', () => {
  it('correlates out-of-order responses, and keeps the tiles for the next snapshot', async () => {
    const worker = new FakeWorker();
    const client = createVectorTileDecodeClient({ workerFactory: () => worker });

    const first = client.normalize([tile(1)], origin);
    const second = client.normalize([tile(2)], origin);
    worker.respond({ id: worker.posts[1].id, ok: true, head: { name: 'second' }, parts: 0, tiles });
    worker.respond({ id: worker.posts[0].id, ok: true, head: { name: 'first' }, parts: 0, tiles });

    await expect(first).resolves.toEqual({ normalized: { name: 'first' }, tiles });
    await expect(second).resolves.toEqual({ normalized: { name: 'second' }, tiles });
    // Transferred, the bytes would be gone from the tile cache they came from.
    expect(worker.transfers).toEqual([[], []]);
  });

  it('asks for a world a few parts at a time', async () => {
    const worker = new FakeWorker();
    const client = createVectorTileDecodeClient({ workerFactory: () => worker });
    const answer = client.normalize([tile(1)], origin);
    const { id } = worker.posts[0];
    const asked = () => worker.posts.filter((post) => post.kind === 'next').length;
    worker.respond({ id, ok: true, head: { ...nothing, roads: [] }, parts: 5, tiles });
    expect(asked()).toBe(3);
    const items = ['a', 'b', 'c', 'd', 'e'];
    const askedAfter = items.map((item) => {
      worker.respond({ id, ok: true, part: { key: 'roads', items: [item] } });
      return asked();
    });
    // Never more than there are.
    expect(askedAfter).toEqual([4, 5, 5, 5, 5]);
    await expect(answer).resolves.toMatchObject({ normalized: { roads: items, water: [] } });
  });

  it('has the worker drop the parts of a load that was aborted', async () => {
    const worker = new FakeWorker();
    const client = createVectorTileDecodeClient({ workerFactory: () => worker });
    const controller = new AbortController();
    const answer = client.normalize([tile(1)], origin, undefined, controller.signal);
    const { id } = worker.posts[0];
    worker.respond({ id, ok: true, head: nothing, parts: 2, tiles });
    controller.abort(new Error('moved on'));
    await expect(answer).rejects.toThrow('moved on');
    expect(worker.posts.at(-1)).toEqual({ kind: 'drop', id });
    // One already on its way is nobody's.
    worker.respond({ id, ok: true, part: { key: 'roads', items: ['a'] } });
    expect(worker.posts.at(-1)).toEqual({ kind: 'drop', id });
  });

  it('rejects an individual bad answer without disabling the worker', async () => {
    const worker = new FakeWorker();
    const client = createVectorTileDecodeClient({ workerFactory: () => worker });
    const failed = client.normalize([tile(1)], origin);
    worker.respond({ id: worker.posts[0].id, ok: false, error: 'bad tile' });

    await expect(failed).rejects.toThrow('bad tile');
    void client.normalize([tile(2)], origin);
    expect(worker.posts).toHaveLength(2);
  });

  it('answers null once worker construction is unavailable, and parses on this thread', async () => {
    const factory = vi.fn(() => { throw new Error('unsupported'); });
    const client = createVectorTileDecodeClient({ workerFactory: factory });
    await expect(client.normalize([tile(1)], origin)).resolves.toBeNull();
    const bytes = new TextEncoder().encode(JSON.stringify({ source: 'maplibre', ...nothing })).buffer;
    await expect(client.parseAreaJson(bytes)).resolves.toEqual({ source: 'maplibre', ...nothing });
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('rejects pending work after a fatal crash and answers null thereafter', async () => {
    const worker = new FakeWorker();
    const client = createVectorTileDecodeClient({ workerFactory: () => worker });
    const pending = client.normalize([tile(1)], origin);

    worker.crash();

    await expect(pending).rejects.toThrow('worker crashed');
    await expect(client.normalize([tile(2)], origin)).resolves.toBeNull();
    expect(worker.terminated).toBe(true);
  });

  it('terminates and rejects pending work on reset', async () => {
    const worker = new FakeWorker();
    const client = createVectorTileDecodeClient({ workerFactory: () => worker });
    const pending = client.normalize([tile(1)], origin);

    client.reset();

    await expect(pending).rejects.toThrow(/reset/i);
    expect(worker.terminated).toBe(true);
  });

  it('gives concurrent work to the least busy worker, and one after another to the first', async () => {
    const workers = [new FakeWorker(), new FakeWorker()];
    let index = 0;
    const client = createVectorTileDecodeClient({ workerFactory: () => workers[index++], poolSize: 2 });

    const first = client.normalize([tile(1)], origin);
    const second = client.normalize([tile(2)], origin);
    expect(workers.map((worker) => worker.posts.length)).toEqual([1, 1]);
    for (const worker of workers) worker.respond({ id: worker.posts[0].id, ok: true, head: nothing, parts: 0, tiles });
    await Promise.all([first, second]);
    // The first holds the tiles the last snapshot decoded.
    void client.normalize([tile(1)], origin);
    expect(workers.map((worker) => worker.posts.length)).toEqual([2, 1]);
  });

  it('transfers an area file to be parsed', async () => {
    const worker = new FakeWorker();
    const client = createVectorTileDecodeClient({ workerFactory: () => worker });
    const payload = new ArrayBuffer(8);
    const parsed = client.parseAreaJson(payload);
    expect(worker.posts[0]).toMatchObject({ kind: 'parseAreaJson' });
    expect(worker.transfers[0]).toEqual([payload]);
    worker.respond({ id: worker.posts[0].id, ok: true, head: { source: 'maplibre', ...nothing }, parts: 0 });
    await expect(parsed).resolves.toEqual({ source: 'maplibre', ...nothing });
  });
});
