import { describe, expect, it } from 'vitest';

import {
  crossingIslandFor,
  ISLAND_GAP,
  ISLAND_HEIGHT,
  ISLAND_LENGTH,
  ISLAND_POST_OFFSET,
  ISLAND_WIDTH,
  islandOutlines,
  islandSidewalkPieceJob,
} from '@/world/roads/crossingIslands';
import { CROSSING_WIDTH } from '@/world/roads/roadCrossings';
import { type SidewalkPiece } from '@/world/roads/sidewalks';
import type { WorldRoad } from '@/world/types';

const street = (kind: string, width: number): WorldRoad => ({
  id: `${kind}-${width}`, kind, width, points: [{ x: -50, z: 0 }, { x: 50, z: 0 }],
});

function runJob<T>(job: Generator<void, T, void>): T {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

describe('crossingIslandFor', () => {
  it('puts an island in every primary, secondary and tertiary street at its mapped width', () => {
    for (const [kind, width] of [['primary', 8.8], ['secondary', 8.4], ['tertiary', 8.2]] as const) {
      const island = crossingIslandFor('i', street(kind, width), 10, 0, 1, 0);
      expect(island).not.toBeNull();
      expect(island!.length).toBe(ISLAND_LENGTH);
      expect(island!.width).toBe(ISLAND_WIDTH);
      expect([island!.x, island!.z]).toEqual([10, 0]);
    }
  });

  it('leaves each carriageway of a divided road without, whose median is the halfway point', () => {
    expect(crossingIslandFor('i', { ...street('secondary', 8.4), oneway: 1 }, 10, 0, 1, 0)).toBeNull();
  });

  it('leaves a street too narrow for two lanes beside one without', () => {
    expect(crossingIslandFor('i', street('secondary', 7.6), 10, 0, 1, 0)).toBeNull();
  });
});

describe('islandOutlines', () => {
  const island = crossingIslandFor('i', street('secondary', 8.4), 10, 0, 1, 0)!;

  it('lies on the centreline, longer along the street than across it', () => {
    const ring = islandOutlines(island).flatMap((half) => half.outer);
    const xs = ring.map((point) => point.x);
    const zs = ring.map((point) => point.z);
    expect(Math.min(...xs)).toBeCloseTo(10 - ISLAND_LENGTH / 2);
    expect(Math.max(...xs)).toBeCloseTo(10 + ISLAND_LENGTH / 2);
    expect(Math.max(...zs.map(Math.abs))).toBeCloseTo(ISLAND_WIDTH / 2);
  });

  it('leaves the walking line across it level with the road, raised only either side', () => {
    const halves = islandOutlines(island);
    expect(halves).toHaveLength(2);
    expect(ISLAND_GAP).toBeGreaterThanOrEqual(CROSSING_WIDTH);
    for (const { outer } of halves) {
      for (const point of outer) expect(Math.abs(point.x - 10)).toBeGreaterThanOrEqual(ISLAND_GAP / 2 - 1e-9);
    }
    expect(halves.map(({ outer }) => Math.sign(outer[0].x - 10)).sort()).toEqual([-1, 1]);
  });

  it('tapers each end to a nose', () => {
    const ring = islandOutlines(island).flatMap((half) => half.outer);
    const tip = ring.filter((point) => Math.abs(point.x - (10 + ISLAND_LENGTH / 2)) < 1e-9);
    expect(Math.max(...tip.map((point) => Math.abs(point.z))) * 2).toBeCloseTo(0.8);
  });

  it('turns with the street', () => {
    const turned = crossingIslandFor('i', street('secondary', 8.4), 0, 0, 0, 1)!;
    const ring = islandOutlines(turned).flatMap((half) => half.outer);
    expect(Math.max(...ring.map((point) => point.z))).toBeCloseTo(ISLAND_LENGTH / 2);
    expect(Math.max(...ring.map((point) => Math.abs(point.x)))).toBeCloseTo(ISLAND_WIDTH / 2);
  });
});

describe('islandSidewalkPieceJob', () => {
  // A street climbing at 5% along x, so the island cannot be one level plate.
  const roadAt = (x: number) => 0.05 * x;
  const island = crossingIslandFor('i', street('secondary', 8.4), 10, 0, 1, 0)!;
  const piece: SidewalkPiece = runJob(islandSidewalkPieceJob(island, roadAt))!;

  it('stands its height over the road it lies on, everywhere, on a slope too', () => {
    const { x, y } = piece.top;
    expect(x.length).toBeGreaterThan(0);
    for (let index = 0; index < x.length; index += 1) expect(y[index]).toBeCloseTo(roadAt(x[index]) + ISLAND_HEIGHT, 3);
  });

  it('is left out where the ground is paved already, a half at a time', () => {
    expect(runJob(islandSidewalkPieceJob(island, roadAt, () => true))).toBeNull();
    const half = runJob(islandSidewalkPieceJob(island, roadAt, (x) => x < 10))!;
    expect(Math.min(...half.top.x)).toBeGreaterThan(10);
    // A corner over a kerb is still an island.
    expect(runJob(islandSidewalkPieceJob(island, roadAt, (_x, z) => z > 0.7))!.top.x).toHaveLength(piece.top.x.length);
  });

  it('is kerbed all the way round', () => {
    expect(piece.kerbFaces).toBeGreaterThan(0);
    expect(piece.faces.length / 8).toBe(piece.kerbFaces);
  });
});

describe('the post on an island', () => {
  it('stands past the gap people walk through and short of the nose', () => {
    expect(ISLAND_POST_OFFSET).toBeGreaterThan(ISLAND_GAP / 2 + 0.3);
    expect(ISLAND_POST_OFFSET).toBeGreaterThan(CROSSING_WIDTH / 2 + 0.3);
    expect(ISLAND_POST_OFFSET).toBeLessThan(ISLAND_LENGTH / 2);
  });
});
