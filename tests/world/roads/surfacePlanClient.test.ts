import { describe, expect, it } from 'vitest';

import {
  adoptTileSidewalk,
  beginRoadSurfacePlan,
  planRoadSurface,
  planRoadSurfaceJob,
  planTileSidewalk,
  tileSidewalkInputs,
  type RoadSurfacePlan,
  type SurfaceTileOffload,
  type SurfaceWay,
} from '@/world/roads/roadSurface';
import { createSurfacePlanClient, type SurfacePlanWorkerLike } from '@/world/roads/surfacePlanClient';
import {
  answerSurfacePlan,
  packShapes,
  responseTransfers,
  unpackShapes,
  type SurfacePlanMessage,
  type SurfacePlanResponse,
  type SurfaceWorkRequest,
} from '@/world/roads/surfacePlanProtocol';
import type { LocalPoint } from '@/world/types';

/** A worker answering in this thread when told to, through a structured clone as a real
 * one would, so a buffer transferred away is gone from the sender. */
class FakeWorker implements SurfacePlanWorkerLike {
  onmessage: ((event: MessageEvent<SurfacePlanResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly inbox: SurfaceWorkRequest[] = [];
  answered = 0;
  tilesAnswered = 0;
  cancels = 0;
  terminated = false;

  postMessage(message: SurfacePlanMessage, transfer: Transferable[]): void {
    const received = structuredClone(message, { transfer });
    if (received.kind !== 'cancel') {
      this.inbox.push(received);
      return;
    }
    // As the worker does: what it has not started of the plan is dropped unanswered.
    this.cancels += 1;
    for (let at = this.inbox.length - 1; at >= 0; at -= 1) if (this.inbox[at].plan === received.plan) this.inbox.splice(at, 1);
  }

  terminate(): void {
    this.terminated = true;
  }

  /** Answers the oldest batch it has been sent. */
  answerOne(): void {
    const request = this.inbox.shift();
    if (!request) return;
    const response = answerSurfacePlan(request);
    this.answered += 1;
    this.tilesAnswered += request.tiles.length;
    this.onmessage?.({ data: structuredClone(response, { transfer: responseTransfers(response) }) } as MessageEvent<SurfacePlanResponse>);
  }

  /** Answers what it has been sent, and what it is sent meanwhile. */
  answerAll(): void {
    while (this.inbox.length) this.answerOne();
  }

  crash(): void {
    this.onerror?.({ message: 'worker crashed' } as ErrorEvent);
  }
}

const way = (points: LocalPoint[], layer: SurfaceWay['layer'] = 'carriageway', halfWidth = 4, pavement = 2.5): SurfaceWay =>
  ({ points, halfWidth, layer, pavement });

function ring(cx: number, cz: number, radius: number, count = 24): LocalPoint[] {
  const points: LocalPoint[] = [];
  for (let index = 0; index <= count; index += 1) {
    const angle = (index / count) * Math.PI * 2;
    points.push({ x: cx + Math.cos(angle) * radius, z: cz + Math.sin(angle) * radius });
  }
  return points;
}

/** A town over nine tiles: a street grid, a roundabout, a cobbled lane, a gravel path, a street
 * ending at a passage's mouth and one narrowing along itself, so every layer a tile's shapes hold is in it. */
function town(): SurfaceWay[] {
  const ways: SurfaceWay[] = [];
  for (let at = 20; at < 384; at += 70) {
    ways.push(way([{ x: 0, z: at }, { x: 190, z: at + 7 }, { x: 383, z: at }]));
    ways.push(way([{ x: at, z: 0 }, { x: at + 5, z: 200 }, { x: at, z: 383 }], 'carriageway', 3));
  }
  ways.push(way(ring(250, 250, 18), 'carriageway', 4));
  ways.push(way([{ x: 40, z: 300 }, { x: 140, z: 330 }], 'cobble', 3));
  ways.push(way([{ x: 300, z: 40 }, { x: 330, z: 140 }, { x: 370, z: 160 }], 'gravel', 1.5, 0));
  ways.push(way([{ x: 175, z: 120 }, { x: 175, z: 140 }], 'mouth', 5, 0));
  // Drawing in from 6 to 3 along itself (widthTapers.ts).
  ways.push({ ...way([{ x: 100, z: 180 }, { x: 150, z: 185 }], 'carriageway', 6), endHalfWidth: 3 });
  return ways;
}

/** Steps a build to its end, letting the workers answer between its slices as the event
 * loop would between frames. */
function drive(job: Generator<void, RoadSurfacePlan, void>, workers: readonly FakeWorker[], betweenSlices?: (slice: number) => void): RoadSurfacePlan {
  let slice = 0;
  for (let step = job.next(); ; step = job.next()) {
    if (step.done) return step.value;
    betweenSlices?.(slice++);
    for (const worker of workers) worker.answerAll();
  }
}

function offloadTo(client: ReturnType<typeof createSurfacePlanClient>, mustFinishNow = () => false): SurfaceTileOffload & { asked: number } {
  const offload = {
    asked: 0,
    plan: (tiles: Parameters<SurfaceTileOffload['plan']>[0]) => {
      offload.asked += 1;
      return client.plan(tiles);
    },
    mustFinishNow,
    wait: () => {},
  };
  return offload;
}

function expectSamePlan(actual: RoadSurfacePlan, expected: RoadSurfacePlan): void {
  const shapes = (plan: RoadSurfacePlan) => plan.tiles.map(({ box, carriageway, cobble, gravel }) => ({ box, carriageway, cobble, gravel }));
  expect(shapes(actual)).toEqual(shapes(expected));
  // The sidewalk is cut round the closed carriageway, the one shape a tile does not draw.
  expect(actual.tiles.map(planTileSidewalk)).toEqual(expected.tiles.map(planTileSidewalk));
}

/** `count` tiles in a row, a street across each. */
function strip(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    box: { minX: index * 128, minZ: 0, maxX: (index + 1) * 128, maxZ: 128 },
    runs: [way([{ x: index * 128 + 10, z: 60 }, { x: index * 128 + 110, z: 60 }])],
  }));
}

function pool(count: number) {
  const workers: FakeWorker[] = [];
  const client = createSurfacePlanClient({
    poolSize: count,
    batchSize: 2,
    workerFactory: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  });
  return { client, workers };
}

describe('road surface planned by workers', () => {
  it('packs a tile\'s shapes and unpacks them as they were', () => {
    const plan = planRoadSurface(town());
    const tile = plan.tiles.find((candidate) => candidate.carriageway.some((polygon) => polygon.holes.length > 0));
    expect(tile).toBeDefined();
    const shapes = { carriageway: tile!.carriageway, cobble: tile!.cobble, gravel: tile!.gravel, closedCarriageway: [[{ X: 12, Y: -7 }, { X: 1e6 + 1, Y: 3 }]] };
    expect(unpackShapes(packShapes(shapes))).toEqual(shapes);
  });

  it('plans the tiles a worker answers as this thread would have', () => {
    const expected = planRoadSurface(town());
    expect(expected.tiles.length).toBeGreaterThanOrEqual(9);
    const { client, workers } = pool(2);
    const offload = offloadTo(client);
    const actual = drive(planRoadSurfaceJob(town(), { offload }), workers);
    expect(offload.asked).toBe(1);
    expect(workers.reduce((sum, worker) => sum + worker.answered, 0)).toBeGreaterThan(2);
    expectSamePlan(actual, expected);
  });

  it('plans the rest itself when the build must finish now', () => {
    const expected = planRoadSurface(town());
    const { client, workers } = pool(2);
    let flushing = false;
    const actual = drive(planRoadSurfaceJob(town(), { offload: offloadTo(client, () => flushing) }), [], (slice) => {
      // A batch each is answered, then the build is run straight through.
      if (slice === 0) for (const worker of workers) worker.answerOne();
      if (slice === 1) flushing = true;
    });
    expect(workers.map((worker) => worker.answered)).toEqual([1, 1]);
    expectSamePlan(actual, expected);
    // What the workers had not started was dropped from their queues.
    expect(workers.every((worker) => worker.cancels === 1 && worker.inbox.length === 0)).toBe(true);
  });

  it('sends nothing for a build run straight through from the start', () => {
    const { client, workers } = pool(2);
    const offload = offloadTo(client, () => true);
    expectSamePlan(drive(planRoadSurfaceJob(town(), { offload }), workers), planRoadSurface(town()));
    expect(offload.asked).toBe(0);
    expect(workers).toHaveLength(0);
  });

  it('plans a failed worker\'s tiles itself, and stops asking once the pool is gone', () => {
    const expected = planRoadSurface(town());
    const { client, workers } = pool(1);
    const offload = offloadTo(client);
    const actual = drive(planRoadSurfaceJob(town(), { offload }), [], (slice) => {
      if (slice === 0) workers[0].answerOne();
      if (slice === 1) workers[0].crash();
    });
    expect(workers[0].terminated).toBe(true);
    // One batch answered, and the rest it had planned here.
    expect(workers[0].answered).toBe(1);
    expectSamePlan(actual, expected);
    expect(client.plan([{ box: { minX: 0, minZ: 0, maxX: 128, maxZ: 128 }, runs: town() }])).toBeNull();
  });

  it('gives a worker\'s failure to plan the same way as its crash', () => {
    const { client, workers } = pool(1);
    const request = client.plan([{ box: { minX: 0, minZ: 0, maxX: 128, maxZ: 128 }, runs: town() }]);
    expect(request).not.toBeNull();
    workers[0].onmessage?.({ data: { id: workers[0].inbox[0].id, ok: false, error: 'no clipper' } } as MessageEvent<SurfacePlanResponse>);
    expect(request!.settled()).toBe(true);
    expect(request!.take(0)).toBeUndefined();
    expect(workers[0].terminated).toBe(true);
  });

  it('plans while the build does other work, and finishes without waiting', () => {
    const expected = planRoadSurface(town());
    const { client, workers } = pool(2);
    const planning = beginRoadSurfacePlan(town(), { offload: offloadTo(client) });
    // Sent when begun, answered while the build draws something else.
    expect(workers.every((worker) => worker.inbox.length > 0)).toBe(true);
    for (const worker of workers) worker.answerAll();
    let waited = 0;
    const actual = drive(planning.finish(), [], () => { waited += 1; });
    expectSamePlan(actual, expected);
    // Every slice was a tile's unpacking; none was spent waiting on a worker.
    expect(waited).toBe(workers.reduce((sum, worker) => sum + worker.tilesAnswered, 0));
  });

  it('drops what the workers have not planned when a begun plan is given up', () => {
    const { client, workers } = pool(2);
    const planning = beginRoadSurfacePlan(town(), { offload: offloadTo(client) });
    planning.cancel();
    expect(workers.every((worker) => worker.cancels === 1 && worker.inbox.length === 0)).toBe(true);
  });

  it('deals a plan\'s batches round the workers at once', () => {
    const { client, workers } = pool(2);
    client.plan(strip(5));
    expect(workers.map((worker) => worker.inbox.map((request) => request.tiles.length))).toEqual([[2, 1], [2]]);
  });

  it('drops a cancelled plan\'s queue and ignores the answer it was working on', () => {
    const { client, workers } = pool(1);
    const tiles = strip(6);
    const request = client.plan(tiles)!;
    expect(workers[0].inbox).toHaveLength(3);
    // The worker is on the first batch when the cancel arrives.
    const started = workers[0].inbox.shift()!;
    request.cancel();
    expect(workers[0].cancels).toBe(1);
    expect(workers[0].inbox).toHaveLength(0);
    workers[0].onmessage?.({ data: answerSurfacePlan(started) } as MessageEvent<SurfacePlanResponse>);
    expect(request.settled()).toBe(true);
    expect(request.take(0)).toBeUndefined();
    // The worker is free for the next plan.
    const next = client.plan(tiles.slice(0, 1))!;
    workers[0].answerAll();
    expect(next.settled()).toBe(true);
    expect(next.take(0)?.carriageway).toHaveLength(1);
  });

  it('keeps a tile or two at the edge of a snapshot to itself', () => {
    const { client } = pool(1);
    const offload = offloadTo(client);
    const ways = [way([{ x: 10, z: 60 }, { x: 110, z: 60 }])];
    drive(planRoadSurfaceJob(ways, { offload }), []);
    expect(offload.asked).toBe(0);
  });

  it('has no workers to offer without Web Workers', () => {
    expect(typeof Worker).toBe('undefined');
    const client = createSurfacePlanClient();
    expect(client.plan([{ box: { minX: 0, minZ: 0, maxX: 128, maxZ: 128 }, runs: town() }])).toBeNull();
  });

});

describe('sidewalks in the workers', () => {
  const runs = [
    way([{ x: -90, z: 0 }, { x: 90, z: 0 }]),
    way([{ x: 0, z: -90 }, { x: 0, z: 90 }]),
    way([{ x: 10, z: 10 }, { x: 40, z: 30 }], 'paved', 1.5, 0),
    way([{ x: 60, z: 5 }, { x: 80, z: 5 }], 'cut', 4, 0),
  ];

  it('plans the sidewalk a tile would have planned itself', () => {
    const plan = planRoadSurface(runs);
    const tiles = [...plan.tiles];
    expect(tiles.length).toBeGreaterThan(0);
    const worker = new FakeWorker();
    const client = createSurfacePlanClient({ workerFactory: () => worker, batchSize: 2 });
    const inputs = tiles.map((tile) => tileSidewalkInputs(tile)!);
    const request = client.sidewalks(inputs)!;
    worker.answerAll();
    expect(request.settled()).toBe(true);
    const fresh = planRoadSurface(runs);
    tiles.forEach((_tile, index) => {
      expect(request.done(index)).toBe(true);
      expect(request.take(index)).toEqual(planTileSidewalk(fresh.tiles[index]));
      expect(request.take(index)).toBeUndefined();
    });
    client.dispose();
  });

  it('keeps a sidewalk planned first and leaves a cancelled tile for the caller', () => {
    const plan = planRoadSurface(runs);
    const [tile] = plan.tiles;
    const own = planTileSidewalk(tile);
    adoptTileSidewalk(tile, []);
    expect(planTileSidewalk(tile)).toBe(own);
    expect(tileSidewalkInputs(tile)).toBeNull();

    const worker = new FakeWorker();
    const client = createSurfacePlanClient({ workerFactory: () => worker, batchSize: 1 });
    const request = client.sidewalks(plan.tiles.map((t) => ({ box: t.box, runs, areas: [], closedCarriageway: [] })))!;
    request.cancel();
    expect(request.done(0)).toBe(true);
    expect(request.take(0)).toBeUndefined();
    client.dispose();
  });
});
