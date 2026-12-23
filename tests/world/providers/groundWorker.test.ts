import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetElevationSource } from '@/world/providers/elevationSource';
import {
  packStreets,
  unpackStreets,
  type GroundMessage,
  type GroundResponse,
} from '@/world/providers/groundProtocol';
import { createGroundWorkerClient, type GroundWorkerLike } from '@/world/providers/groundWorkerClient';
import { createGroundWorkerHandler } from '@/world/providers/groundWorkerHandler';
import { startSnapshotElevation } from '@/world/providers/snapshotGround';
import { ELEVATION_TILE_SIZE, elevationSamplerFor, type WorldElevation } from '@/world/terrain/elevation';
import type { GradedRoad } from '@/world/terrain/gradedStreets';
import type { LngLat, WorldHeightTag } from '@/world/types';

/** What the snapshot's attach is given and gives back. */
type Snapshot = { roads: readonly GradedRoad[]; elevation?: WorldElevation };

const ORIGIN: LngLat = { lng: 18.176857, lat: 59.309383 };
const GRID = { outerCellSize: 32, innerCellSize: 16, innerZoom: 13, innerReach: 96 };

/** A tile rising a decimetre a pixel eastward, with a ripple north-south: ground a street
 * across it has to be graded level on. */
function slopedTerrariumPixels(): Uint8ClampedArray {
  const data = new Uint8ClampedArray(ELEVATION_TILE_SIZE * ELEVATION_TILE_SIZE * 4);
  for (let y = 0; y < ELEVATION_TILE_SIZE; y += 1) {
    for (let x = 0; x < ELEVATION_TILE_SIZE; x += 1) {
      const value = 20 + x * 0.1 + Math.sin(y / 9) * 3 + 32768;
      const r = Math.floor(value / 256);
      const g = Math.floor(value - r * 256);
      const at = (y * ELEVATION_TILE_SIZE + x) * 4;
      data[at] = r;
      data[at + 1] = g;
      data[at + 2] = Math.round((value - r * 256 - g) * 256);
      data[at + 3] = 255;
    }
  }
  return data;
}

function stubDecoderAndTiles(): void {
  const pixels = slopedTerrariumPixels();
  vi.stubGlobal('createImageBitmap', async () => ({ close: vi.fn() }));
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() {
      return { drawImage: () => {}, getImageData: () => ({ data: pixels }) };
    }
  });
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (url.startsWith('/worldcache/')) return new Response('not found', { status: 404 });
    if (url.includes('/13/')) return new Response('z13', { status: 200, headers: { 'content-type': 'image/webp' } });
    return new Response('missing', { status: 404 });
  }));
}

const ROADS: GradedRoad[] = [
  { kind: 'residential', width: 8, points: [{ x: -150, z: 10 }, { x: 0, z: 12 }, { x: 150, z: 40 }] },
  { kind: 'primary', width: 14, points: [{ x: 20, z: -160 }, { x: 25, z: 160 }] },
  // Not graded: a path follows the ground, a bridge stands off it.
  { kind: 'footway', width: 2, points: [{ x: -50, z: -50 }, { x: 50, z: 50 }] },
  { kind: 'secondary', width: 10, structure: 'bridge', points: [{ x: -80, z: 90 }, { x: 80, z: 90 }] },
];

/** A worker that runs the real handler in this thread, its messages cloned as posting
 * would. */
class InProcessWorker implements GroundWorkerLike {
  onmessage: ((event: MessageEvent<GroundResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly posted: GroundMessage[] = [];
  readonly answers: GroundResponse[] = [];
  terminated = false;
  private readonly handle = createGroundWorkerHandler((response) => {
    this.answers.push(response);
    setTimeout(() => this.onmessage?.({ data: structuredClone(response) } as MessageEvent<GroundResponse>), 0);
  });

  constructor(private readonly failOn: GroundMessage['kind'] | null = null) {}

  postMessage(message: GroundMessage): void {
    this.posted.push(message);
    if (message.kind === this.failOn) {
      setTimeout(() => this.onerror?.({ message: 'worker crashed', preventDefault() {} } as ErrorEvent), 0);
      return;
    }
    this.handle(structuredClone(message));
  }

  terminate(): void {
    this.terminated = true;
  }
}

const noWorker = () => createGroundWorkerClient(() => {
  throw new Error('no workers here');
});

async function snapshotGround(client: ReturnType<typeof createGroundWorkerClient>, signal = new AbortController().signal) {
  const attach = startSnapshotElevation(ORIGIN, ORIGIN, 200, undefined, signal, GRID, client);
  const data = await attach<Snapshot>({ roads: ROADS });
  return data.elevation;
}

/** A grid as plain numbers: a clone that crossed a message is typed arrays of another realm. */
const plain = (grid: Omit<WorldElevation, 'inner'> | undefined) => grid && ({
  minX: grid.minX, minZ: grid.minZ, cellSize: grid.cellSize, columns: grid.columns, rows: grid.rows,
  heights: Array.from(grid.heights),
});

function expectSameGround(a: WorldElevation | undefined, b: WorldElevation | undefined): void {
  expect(a).toBeDefined();
  expect(b?.inner).toBeDefined();
  expect(plain(a)).toEqual(plain(b));
  expect(plain(a!.inner)).toEqual(plain(b!.inner));
}

afterEach(() => {
  resetElevationSource();
  vi.unstubAllGlobals();
});

describe('the ground worker protocol', () => {
  it('packs streets so they come back the numbers they left as', () => {
    const streets = [
      { points: [{ x: 0.1, z: -3.3333333333333335 }, { x: 1e-9, z: 12345.678901234 }], width: 7.25, tier: 2 },
      { points: [{ x: -5, z: 5 }, { x: 6, z: 6 }, { x: 7, z: 7.000000000000001 }], width: 13.999999999999998, tier: 0 },
    ];
    expect(unpackStreets(packStreets(streets))).toEqual(streets);
    expect(unpackStreets(packStreets([]))).toEqual([]);
  });
});

describe('the ground worker', () => {
  it('loads and grades the very ground the main thread does, in one load and one grade', async () => {
    stubDecoderAndTiles();
    const onMainThread = await snapshotGround(noWorker());
    resetElevationSource();
    const worker = new InProcessWorker();
    const inWorker = await snapshotGround(createGroundWorkerClient(() => worker));

    expectSameGround(inWorker, onMainThread);
    expect(worker.posted.map((message) => message.kind)).toEqual(['load', 'grade']);
    const grade = worker.posted[1] as Extract<GroundMessage, { kind: 'grade' }>;
    // The footway and the bridge are left to the main thread's classing: two streets go.
    expect(Array.from(grade.streets!.tiers)).toEqual([2, 1]);

    // And the grading did something, so the comparison above compared graded ground.
    resetElevationSource();
    const ungraded = await startSnapshotElevation(ORIGIN, ORIGIN, 200, undefined, new AbortController().signal, GRID, noWorker())<Snapshot>({ roads: [] });
    expect(Array.from(ungraded.elevation!.heights)).not.toEqual(Array.from(inWorker!.heights));
  });

  it('falls back to the main thread when the worker fails, and keeps it for later loads', async () => {
    stubDecoderAndTiles();
    const onMainThread = await snapshotGround(noWorker());
    resetElevationSource();
    const worker = new InProcessWorker('grade');
    const client = createGroundWorkerClient(() => worker);
    expectSameGround(await snapshotGround(client), onMainThread);
    expect(worker.terminated).toBe(true);
    // The worker is let go: the next snapshot is the main thread's from the start.
    expect(client.load(ORIGIN, { minX: 0, maxX: 1, minZ: 0, maxZ: 1 }, GRID)).toBeNull();
  });

  it('falls back to the main thread when the worker cannot decode a WebP', async () => {
    stubDecoderAndTiles();
    const onMainThread = await snapshotGround(noWorker());
    resetElevationSource();
    const worker = new InProcessWorker();
    // The worker's answer is read with no decoder; the main thread's fallback has one back.
    const decoder = globalThis.OffscreenCanvas;
    vi.stubGlobal('OffscreenCanvas', undefined);
    const attach = startSnapshotElevation(ORIGIN, ORIGIN, 200, undefined, new AbortController().signal, GRID, createGroundWorkerClient(() => worker));
    const answered = attach<Snapshot>({ roads: ROADS });
    await vi.waitFor(() => expect(worker.answers).toHaveLength(1));
    vi.stubGlobal('OffscreenCanvas', decoder);
    expect(worker.answers[0].ok).toBe(false);
    expectSameGround((await answered).elevation, onMainThread);
  });

  it('cancels a load whose snapshot is abandoned, and answers nothing for it', async () => {
    stubDecoderAndTiles();
    const worker = new InProcessWorker();
    const controller = new AbortController();
    const attach = startSnapshotElevation(ORIGIN, ORIGIN, 200, undefined, controller.signal, GRID, createGroundWorkerClient(() => worker));
    const reason = new Error('teleported again');
    controller.abort(reason);
    await expect(attach<Snapshot>({ roads: ROADS })).rejects.toBe(reason);
    expect(worker.posted.map((message) => message.kind)).toEqual(['load', 'cancel']);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(worker.answers).toEqual([]);
  });

  it('answers a grade for a load it does not hold as a failure', () => {
    const answers: GroundResponse[] = [];
    const handle = createGroundWorkerHandler((response) => answers.push(response));
    handle({ kind: 'grade', id: 7, streets: null });
    expect(answers).toEqual([{ id: 7, ok: false, error: 'no such load' }]);
  });
});

describe('ground raised from the height tags in the map', () => {
  it('asks for no tiles, and keeps a top at its tag under the streets graded over it', async () => {
    const client = { load: vi.fn(() => null), dispose: vi.fn() };
    const start = () => startSnapshotElevation(ORIGIN, ORIGIN, 200, undefined, new AbortController().signal, { outerCellSize: 32, tagged: true }, client);
    const roads = [{ id: 'r', kind: 'residential', width: 8, points: [{ x: -300, z: 5 }, { x: 300, z: 5 }] }];
    const tagged = await start()<Snapshot & { heights: WorldHeightTag[] }>({ roads, heights: [{ id: 'p', point: { x: 10, z: 10 }, ele: 40 }] });
    expect(elevationSamplerFor(tagged.elevation, 1)!.heightAt(10, 10)).toBeCloseTo(40, 4);
    // A place with no tag is the flat world.
    expect((await start()<Snapshot>({ roads })).elevation).toBeUndefined();
    expect(client.load).not.toHaveBeenCalled();
  });
});
