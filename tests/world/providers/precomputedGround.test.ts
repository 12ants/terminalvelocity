import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAreaManifestCache } from '@/world/providers/areaManifestCache';
import { elevationLatticesFor, snapshotElevationArea } from '@/world/providers/elevationSource';
import { createGroundWorkerClient, type GroundWorkerLike } from '@/world/providers/groundWorkerClient';
import type { GroundMessage, GroundResponse } from '@/world/providers/groundProtocol';
import { decodeGround, encodeGround, groundKey, streetsFingerprint } from '@/world/providers/precomputedGround';
import { startPlaceElevation } from '@/world/providers/snapshotGround';
import type { WorldElevation } from '@/world/terrain/elevation';
import { gradingStreets, type GradedRoad } from '@/world/terrain/gradedStreets';
import type { LngLat } from '@/world/types';

const ORIGIN: LngLat = { lng: 18.176857, lat: 59.309383 };
const GRID = { outerCellSize: 32, innerCellSize: 16, innerZoom: 13, innerReach: 96 };
const RADIUS = 200;
const ROADS: GradedRoad[] = [
  { kind: 'residential', width: 8, points: [{ x: -150, z: 10 }, { x: 150, z: 40 }] },
];

const latticesOf = (center = ORIGIN, grid: typeof GRID | { outerCellSize: number } = GRID) => {
  const { bounds, options } = snapshotElevationArea(ORIGIN, center, RADIUS, undefined, grid);
  return elevationLatticesFor(bounds, options)!;
};

function groundOf(height: number): WorldElevation {
  const { outer, inner } = latticesOf();
  const filled = (lattice: typeof outer, base: number) =>
    ({ ...lattice, heights: Float32Array.from({ length: lattice.columns * lattice.rows }, (_, at) => base + at / 7) });
  return { ...filled(outer, height), inner: filled(inner!, height * 2) };
}

const bytesOf = (ground: WorldElevation) => encodeGround(ground).slice().buffer;

const LIVE: WorldElevation = { minX: 0, minZ: 0, cellSize: 32, columns: 2, rows: 1, heights: new Float32Array([1, 2]) };

/** A ground worker that answers every grade with LIVE and records what it was asked. */
function liveClient() {
  const kinds: GroundMessage['kind'][] = [];
  const worker: GroundWorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(message) {
      kinds.push(message.kind);
      if (message.kind !== 'grade') return;
      queueMicrotask(() => worker.onmessage?.({ data: { id: message.id, ok: true, elevation: LIVE } } as MessageEvent<GroundResponse>));
    },
    terminate() {},
  };
  return { kinds, client: createGroundWorkerClient(() => worker) };
}

let files: Record<string, () => Response>;

function ship({ streets = streetsFingerprint(gradingStreets(ROADS)), body = bytesOf(groundOf(30)) as BodyInit, key = groundKey(ORIGIN, latticesOf()) } = {}) {
  files['/worldcache/areas/manifest.json'] = () => Response.json({ generatedAt: '', entries: [], grounds: [{ key, streets, file: 'nacka.bin' }] });
  files['/worldcache/areas/nacka.bin'] = () => new Response(body);
}

beforeEach(() => {
  resetAreaManifestCache();
  files = {};
  vi.stubGlobal('fetch', vi.fn(async (input: string) => files[input]?.() ?? new Response('', { status: 404 })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const attach = (client: ReturnType<typeof liveClient>['client'], center = ORIGIN, roads = ROADS, signal = new AbortController().signal) =>
  startPlaceElevation(ORIGIN, center, RADIUS, undefined, signal, GRID, client)<{ roads: readonly GradedRoad[]; elevation?: WorldElevation }>({ roads });

describe('the precomputed ground file', () => {
  it('comes back the ground it was, to the bit', () => {
    const ground = groundOf(31.7);
    expect(decodeGround(bytesOf(ground), latticesOf())).toEqual(ground);
  });

  it('is refused at another length or with a height that is no number', () => {
    const bytes = bytesOf(groundOf(1));
    expect(decodeGround(bytes.slice(4), latticesOf())).toBeNull();
    new Float32Array(bytes)[5] = Number.NaN;
    expect(decodeGround(bytes, latticesOf())).toBeNull();
  });
});

describe('streetsFingerprint', () => {
  it('changes with a street, and not with the last bit of a coordinate', () => {
    const streets = gradingStreets(ROADS);
    const moved = (by: number) => streets.map((street) => ({ ...street, points: street.points.map(({ x, z }) => ({ x: x + by, z })) }));
    expect(streetsFingerprint(moved(1e-10))).toBe(streetsFingerprint(streets));
    expect(streetsFingerprint(moved(0.01))).not.toBe(streetsFingerprint(streets));
    expect(streetsFingerprint(streets.map((street) => ({ ...street, tier: 0 })))).not.toBe(streetsFingerprint(streets));
    expect(streetsFingerprint([])).not.toBe(streetsFingerprint(streets));
  });
});

describe('startPlaceElevation', () => {
  it('stands a named place on its shipped ground, and starts no live load', async () => {
    ship();
    const { client, kinds } = liveClient();
    expect((await attach(client)).elevation).toEqual(groundOf(30));
    expect(kinds).toEqual([]);
  });

  it.each([
    ['there is no manifest', () => {}],
    ['the manifest is from before grounds were shipped', () => {
      files['/worldcache/areas/manifest.json'] = () => Response.json({ generatedAt: '', entries: [] });
    }],
    ['the file is missing', () => { ship(); delete files['/worldcache/areas/nacka.bin']; }],
    ['the file is a page served in its place', () => ship({ body: '<!doctype html>' })],
    ['the streets have changed since it was graded', () => ship({ streets: 'stale' })],
    ['it is on another grid', () => ship({ key: groundKey(ORIGIN, latticesOf(ORIGIN, { outerCellSize: 64 })) })],
  ])('loads the ground live when %s', async (_, arrange) => {
    arrange();
    const { client, kinds } = liveClient();
    expect((await attach(client)).elevation).toEqual(LIVE);
    expect(kinds).toEqual(['load', 'grade']);
  });

  it('loads live for a centre a cell away, which the map data\'s coarser key would let through', async () => {
    ship();
    const { client } = liveClient();
    expect((await attach(client, { lng: ORIGIN.lng + 0.0009, lat: ORIGIN.lat })).elevation).toEqual(LIVE);
  });

  it('rejects with the abort\'s reason and starts nothing', async () => {
    ship();
    const { client, kinds } = liveClient();
    const controller = new AbortController();
    const reason = new Error('teleported again');
    const attached = attach(client, ORIGIN, ROADS, controller.signal);
    controller.abort(reason);
    await expect(attached).rejects.toBe(reason);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(kinds).toEqual([]);
  });
});
