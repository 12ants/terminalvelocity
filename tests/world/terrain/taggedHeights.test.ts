import { describe, expect, it } from 'vitest';
import type { WorldArea, WorldHeightTag } from '@/world/types';
import { elevationLattice, elevationSamplerFor, waterLevelAt, type WorldElevation } from '@/world/terrain/elevation';
import { taggedElevationJob } from '@/world/terrain/taggedHeights';

const LATTICE = elevationLattice({ minX: -1_280, maxX: 1_280, minZ: -1_280, maxZ: 1_280 }, 64)!;
const tag = (x: number, z: number, ele: number): WorldHeightTag => ({ id: `${x}:${z}`, point: { x, z }, ele });
const box = (kind: string, minX: number, maxX: number, minZ: number, maxZ: number): WorldArea => ({
  id: kind, kind, rings: [[{ x: minX, z: minZ }, { x: maxX, z: minZ }, { x: maxX, z: maxZ }, { x: minX, z: maxZ }]],
});

function raise(heights: WorldHeightTag[], water: WorldArea[] = []): WorldElevation | null {
  const job = taggedElevationJob(LATTICE, heights, water);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value?.elevation ?? null;
}
const groundOf = (elevation: WorldElevation | null) => elevationSamplerFor(elevation, 1)!;

describe('taggedElevationJob', () => {
  it('stands a tagged point at its height and leaves the ground past its foot flat', () => {
    const ground = groundOf(raise([tag(0, 0, 50)]));
    expect(ground.heightAt(0, 0)).toBeCloseTo(50, 5);
    expect(ground.heightAt(256, 0)).toBeGreaterThan(10);
    expect(ground.heightAt(256, 0)).toBeLessThan(40);
    expect(ground.heightAt(640, 0)).toBe(0);
  });

  it('has the tagged height at the tag itself, between the nodes too', () => {
    expect(groundOf(raise([tag(30, -21, 50)])).heightAt(30, -21)).toBeCloseTo(50, 4);
  });

  it('is steepest at the top and gentler all the way down', () => {
    const ground = groundOf(raise([tag(32, 32, 80)]));
    const heights = [64, 128, 192, 256, 320, 384, 448, 512, 576, 640].map((x) => ground.heightAt(x, 32));
    const slopes = heights.slice(1).map((height, index) => (heights[index] - height) / 64);
    slopes.slice(1).forEach((slope, index) => expect(slope).toBeLessThan(slopes[index]));
    expect(slopes[0]).toBeGreaterThan(0.25);
    expect(slopes[slopes.length - 1]).toBeLessThan(0.08);
  });

  it('gives each of two close tops its own height', () => {
    const ground = groundOf(raise([tag(0, 0, 60), tag(256, 0, 40)]));
    expect(ground.heightAt(0, 0)).toBeCloseTo(60, 5);
    expect(ground.heightAt(256, 0)).toBeCloseTo(40, 5);
  });

  it('holds the sea and its shore at 0 beside a hill that keeps its height', () => {
    const sea = box('ocean', 128, 1_200, -1_200, 1_200);
    const ground = groundOf(raise([tag(0, 0, 50)], [sea]));
    expect(ground.heightAt(0, 0)).toBeCloseTo(50, 5);
    for (const x of [130, 200, 400]) expect(ground.heightAt(x, 10)).toBe(0);
    expect(waterLevelAt(sea.rings[0], ground)).toBe(0);
  });

  it('does not sink a pond on a hill to the sea', () => {
    expect(groundOf(raise([tag(0, 0, 50)], [box('lake', 100, 160, -30, 30)])).heightAt(128, 0)).toBeGreaterThan(30);
  });

  it('is no ground at all without a tag that raises it', () => {
    expect(raise([])).toBeNull();
    expect(raise([tag(0, 0, 0), tag(0, 0, -4), tag(9_000, 0, 50)])).toBeNull();
  });
});
