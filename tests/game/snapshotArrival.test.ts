import { describe, expect, it } from 'vitest';
import { arriveNow, arriveOverFrames } from '@/game/snapshotArrival';
import { DEFAULT_RENDER_OPTIONS } from '@/world/render/renderOptions';
import { buildGroundIndex, terrainHeightAtXZIndexed } from '@/world/terrain/terrain';
import { waterSampleAtXZ } from '@/world/terrain/waterIndex';
import type { WorldArea, WorldData } from '@/world/types';

const box = (x: number, side: number) => [
  { x, z: 0 }, { x: x + side, z: 0 }, { x: x + side, z: side }, { x, z: side },
];
const lakes: WorldArea[] = Array.from({ length: 40 }, (_, at) => ({ id: `lake-${at}`, kind: 'lake', rings: [box(at * 30, 20)] }));
const snapshot = {
  origin: { lng: 18, lat: 59 }, buildings: [], roads: [], railways: [], water: lakes,
  parks: [{ id: 'park', kind: 'park', rings: [box(0, 400)] }],
  trees: [], objects: [], labels: [],
} as unknown as WorldData;

describe('a snapshot worked in over frames', () => {
  it('comes to the same as one worked in at once', async () => {
    const now = arriveNow(snapshot, DEFAULT_RENDER_OPTIONS);
    let frames = 0;
    let clock = 0;
    // Every slice takes longer than the budget, so each has a frame of its own.
    const later = await arriveOverFrames(
      { ...snapshot, parks: [...snapshot.parks] }, DEFAULT_RENDER_OPTIONS, () => true,
      async () => { frames += 1; }, () => (clock += 10),
    );
    expect(frames).toBeGreaterThan(4);
    for (let x = -5; x < 1210; x += 7) expect(waterSampleAtXZ(x, 10, later!.water)).toEqual(waterSampleAtXZ(x, 10, now.water));
    expect(waterSampleAtXZ(10, 10, now.water)).not.toBeNull();
    for (const x of [-10, 5, 200, 390]) {
      expect(terrainHeightAtXZIndexed(x, 50, later!.ground)).toBe(terrainHeightAtXZIndexed(x, 50, now.ground));
    }
  });

  it('is dropped when a newer load takes over on the way', async () => {
    let frames = 0;
    let clock = 0;
    const dropped = await arriveOverFrames(
      { ...snapshot, parks: [...snapshot.parks] }, DEFAULT_RENDER_OPTIONS, () => frames < 3,
      async () => { frames += 1; }, () => (clock += 10),
    );
    expect(dropped).toBeNull();
    expect(frames).toBe(3);
  });
});

describe('the ground of a snapshot', () => {
  it('is built once for all who ask under the same settings', () => {
    const { parks, terrain } = DEFAULT_RENDER_OPTIONS;
    const first = buildGroundIndex(parks, snapshot, terrain);
    expect(buildGroundIndex(parks, snapshot, { ...terrain })).toBe(first);
    expect(buildGroundIndex(parks, snapshot, { ...terrain, scale: terrain.scale + 1 })).not.toBe(first);
  });
});
