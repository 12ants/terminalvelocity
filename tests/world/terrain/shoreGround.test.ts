import { describe, expect, it } from 'vitest';
import { elevationSamplerFor, type WorldElevation } from '@/world/terrain/elevation';
import { layShoresJob } from '@/world/terrain/shoreGround';
import type { WorldArea } from '@/world/types';

const CELL = 64;
const SIDE = 17;
const MIN = -512;
/** Ground rising inland (north) of a shore at z = 20, as means of 64 m cells have it: well
 * over the sea already at the shoreline. */
const survey = (cellSize = CELL): WorldElevation => ({
  minX: MIN, minZ: MIN, cellSize, columns: SIDE, rows: SIDE,
  heights: new Float32Array(SIDE * SIDE).map((_, at) => {
    const z = MIN + Math.floor(at / SIDE) * cellSize;
    return z > 60 ? 0 : z > -10 ? 3 : 5 + -z * 0.03;
  }),
});
const sea: WorldArea = { id: 'sea', kind: 'ocean', rings: [[{ x: -500, z: 20 }, { x: 500, z: 20 }, { x: 500, z: 500 }, { x: -500, z: 500 }]] };
const lay = (elevation: WorldElevation, water: WorldArea[]) => {
  const job = layShoresJob(elevation, water);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
};
const at = (elevation: WorldElevation, x: number, z: number) => elevationSamplerFor(elevation, 1)!.heightAt(x, z);

describe('layShoresJob', () => {
  it('brings the ground at a shore down to a quay over the water, and says where the water is', () => {
    const before = survey();
    const after = lay(before, [sea]);
    expect(at(before, 10, 20)).toBeGreaterThan(2);
    expect(at(after, 10, 20)).toBeLessThan(at(before, 10, 20) - 0.7);
    expect(at(after, 10, 20)).toBeGreaterThan(0.9);
    expect(after.waterLevels?.get('sea')).toBe(0);
  });

  it('only ever lowers, leaves the land away from the shore, and does not touch what it was given', () => {
    const before = survey();
    const kept = before.heights.slice();
    const after = lay(before, [sea]);
    expect(before.heights).toEqual(kept);
    for (let node = 0; node < kept.length; node += 1) expect(after.heights[node]).toBeLessThanOrEqual(kept[node]);
    expect(at(after, 10, -200)).toBe(at(before, 10, -200));
  });

  it('keeps a cliff a cliff', () => {
    const cliff = survey();
    cliff.heights.forEach((height, node) => { if (height > 0) cliff.heights[node] = 30; });
    const after = lay(cliff, [sea]);
    expect(at(after, 0, -5)).toBeGreaterThan(20);
  });

  it('leaves the ground under a landmark by the water level', () => {
    const hall = { centre: { x: 10, z: -30 }, along: { x: 1, z: 0 }, halfWidth: 40, halfDepth: 25 };
    const job = layShoresJob(survey(), [sea], [hall]);
    let step = job.next();
    while (!step.done) step = job.next();
    const heights = [-1, 0, 1].flatMap((u) => [-1, 0, 1].map((v) => at(step.value!, 10 + u * 40, -30 + v * 25)));
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.05);
    expect(Math.min(...heights)).toBeGreaterThan(0.5);
  });

  it('leaves a finer grid, and ground without water, as they are', () => {
    const fine = survey(16);
    expect(lay(fine, [sea])).toBe(fine);
    const dry = survey();
    expect(lay(dry, [])).toBe(dry);
  });
});
