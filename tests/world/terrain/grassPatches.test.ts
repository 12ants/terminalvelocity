import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import type { GrassGround } from '@/world/terrain/grassGround';
import {
  createGrassPatches, GRASS_FULL, GRASS_REACH, grassShare, MOST_TUFTS, PATCH_METERS, TALLEST_TUFT,
} from '@/world/terrain/grassPatches';

/** A meadow on a slope, with a road along x = 2..5 that nothing grows on. */
const meadow: GrassGround = (x, z, out) => {
  out.height = 40 + x * 0.1 - z * 0.05;
  out.tuft = x > 2 && x < 5 ? 0 : 0.3;
  out.density = 1;
  out.color.setRGB(0.04, 0.16, 0.01, THREE.LinearSRGBColorSpace);
};

function cameraAt(x: number, y: number, z: number, yaw = 0, pitch = -1) {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2500);
  camera.position.set(x, y, z);
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
  camera.updateMatrixWorld();
  return camera;
}

function planted(ground: GrassGround = meadow, x = 0, z = 0) {
  const patches = createGrassPatches();
  patches.setGround(ground);
  patches.plant(x, 42, z, Infinity);
  // Long since come up.
  patches.gather(cameraAt(x, 42, z), x, z, 1, 0);
  patches.gather(cameraAt(x, 42, z), x, z, 1, 100);
  return patches;
}

const tuftsOf = (patches: ReturnType<typeof createGrassPatches>) => Array.from({ length: patches.drawn() }, (_, index) => ({
  x: patches.out.roots[index * 3], y: patches.out.roots[index * 3 + 1], z: patches.out.roots[index * 3 + 2],
  rank: patches.out.shapes[index * 4 + 1] / 255, height: patches.out.shapes[index * 4] / 255 * TALLEST_TUFT,
}));

describe('grassShare', () => {
  it('is all of the tufts close to, fewer the further off, and none past the reach', () => {
    expect(grassShare(0, 1)).toBeGreaterThan(1);
    expect(grassShare(GRASS_FULL, 1)).toBeGreaterThan(1);
    let before = Infinity;
    for (let distance = GRASS_FULL; distance <= GRASS_REACH; distance += 1) {
      const share = grassShare(distance, 1);
      expect(share).toBeLessThan(before);
      before = share;
    }
    expect(grassShare(GRASS_REACH, 1)).toBe(0);
    expect(grassShare(GRASS_REACH * 0.5, 0.5)).toBe(0);
  });
});

describe('createGrassPatches', () => {
  it('stands the tufts on the ground, and none on the road through it', () => {
    const tufts = tuftsOf(planted());
    expect(tufts.length).toBeGreaterThan(300);
    for (const { x, y, z, height } of tufts) {
      expect(y).toBeCloseTo(40 + x * 0.1 - z * 0.05, 2);
      expect(x > 2 && x < 5).toBe(false);
      expect(height).toBeGreaterThan(0.2);
      expect(height).toBeLessThan(0.7);
    }
    // In patches, some taller and some shorter, not one height all over.
    const heights = tufts.map(({ height }) => height);
    expect(Math.max(...heights)).toBeGreaterThan(2 * Math.min(...heights));
  });

  it('gathers only what is in view, thinned with distance', () => {
    const patches = planted();
    const tufts = tuftsOf(patches);
    // Looking down -z from the origin: a little behind the camera's sides for the margin.
    expect(tufts.every(({ z }) => z < 3)).toBe(true);
    // Of those gathered for a step to come, the ones the shader stands up now.
    const standing = tufts.filter(({ x, z, rank }) => rank < grassShare(Math.hypot(x, z), 1));
    expect(standing.length).toBeGreaterThan(tufts.length / 3);
    // Out along the view, how many stand on a square metre.
    patches.gather(cameraAt(0, 42, 0, 0, -0.4), 0, 0, 1, 100);
    const per = (from: number, to: number) => tuftsOf(patches).filter(({ x, z, rank }) => (
      -z > from && -z < to && Math.abs(x) < 1.5 && rank < grassShare(Math.hypot(x, z), 1)
    )).length / (3 * (to - from));
    const near = per(3, GRASS_FULL);
    const far = per(10, 13);
    expect(far).toBeGreaterThan(0);
    expect(far).toBeLessThan(near / 2);
    // Every tuft the shader would draw is there: those whose place in the order is under the share.
    for (const { x, z, rank } of tufts) expect(rank).toBeLessThan(grassShare(Math.max(0, Math.hypot(x, z) - 0.5), 1) + 1e-6);

    expect(patches.gather(cameraAt(0, 42, 0, Math.PI), 0, 0, 1, 100)).toBe(true);
    expect(tuftsOf(patches).every(({ z }) => z > -3)).toBe(true);
  });

  it('stands round the player wherever the camera is, and goes as the camera leaves', () => {
    const patches = planted();
    // Six metres behind them, looking over them.
    patches.gather(cameraAt(0, 44, 6), 0, 0, 1, 100);
    const behind = tuftsOf(patches);
    expect(behind.some(({ z }) => z > 0.8)).toBe(true);
    expect(behind.some(({ z }) => z < -0.8)).toBe(true);
    expect(behind.every(({ x, z }) => Math.hypot(x, z) < GRASS_REACH + 0.5)).toBe(true);
    expect(patches.reach()).toBe(1);
    patches.gather(cameraAt(0, 44, 31), 0, 0, 1, 100);
    expect(patches.reach()).toBeLessThan(0.6);
    patches.gather(cameraAt(0, 44, 40), 0, 0, 1, 100);
    expect(patches.drawn()).toBe(0);
    patches.gather(cameraAt(0, 44, 6), 0, 0, 1, 100);
    expect(patches.drawn()).toBe(behind.length);
  });

  it('grows as a whole with its size, as many tufts at any', () => {
    const patches = planted();
    const camera = cameraAt(0, 60, 0, 0, -Math.PI / 2);
    camera.fov = 140;
    camera.updateProjectionMatrix();
    const at = (size: number) => {
      patches.setSize(size);
      expect(patches.pending()).toBeGreaterThan(0);
      patches.plant(0, 46, 0, Infinity);
      patches.gather(camera, 0, 0, 1, 200 * size);
      patches.gather(camera, 0, 0, 1, 200 * size + 100);
      const tufts = tuftsOf(patches);
      for (const { x, y, z } of tufts) {
        expect(y).toBeCloseTo(40 + x * 0.1 - z * 0.05, 2);
        // Off the road still, its patches being larger: a question's half width at the most.
        expect(x > 2.2 && x < 4.8).toBe(false);
      }
      return { count: tufts.length, reach: patches.reach(), out: Math.max(...tufts.map(({ x, z }) => Math.hypot(x, z))) };
    };
    const small = at(0.5);
    const large = at(3);
    expect(small.reach).toBeCloseTo(0.5);
    expect(large.reach).toBeCloseTo(3);
    expect(small.out).toBeLessThan(GRASS_REACH * 0.5 + 0.3);
    expect(large.out).toBeGreaterThan(GRASS_REACH * 2.5);
    expect(large.count).toBeLessThan(MOST_TUFTS);
    expect(large.count).toBeGreaterThan(small.count * 0.4);
  });

  it('copies nothing again until the camera has turned or moved, or the reach has changed', () => {
    const patches = planted();
    expect(patches.gather(cameraAt(0, 42, 0), 0, 0, 1, 101)).toBe(false);
    expect(patches.gather(cameraAt(0.1, 42, 0, 0.02), 0.1, 0, 1, 101)).toBe(false);
    expect(patches.gather(cameraAt(0.8, 42, 0), 0.8, 0, 1, 101)).toBe(true);
    expect(patches.gather(cameraAt(0.8, 42, 0, 0.2), 0.8, 0, 1, 101)).toBe(true);
    const all = patches.drawn();
    expect(patches.gather(cameraAt(0.8, 42, 0, 0.2), 0.8, 0, 0.5, 101)).toBe(true);
    expect(patches.drawn()).toBeLessThan(all * 0.6);
  });

  it('asks the ground once a patch, and only for the strip that comes into reach', () => {
    let asked = 0;
    const patches = createGrassPatches();
    patches.setGround((x, z, out) => { asked += 1; meadow(x, z, out); });
    patches.plant(1.1, 42, 1.1, Infinity);
    const all = asked;
    patches.plant(1.8, 42, 1.8, Infinity);
    expect(asked).toBe(all);
    patches.plant(1.1 + PATCH_METERS, 42, 1.1, Infinity);
    expect(asked - all).toBeGreaterThan(0);
    expect(asked - all).toBeLessThan(all / 5);
    expect(patches.pending()).toBe(0);
  });

  it('keeps to its budget, nearest patches first, and picks up where it left', () => {
    const patches = createGrassPatches();
    const places: number[] = [];
    patches.setGround((x, z, out) => { places.push(Math.hypot(x + 10, z)); meadow(x, z, out); });
    let clock = 0;
    const slow = () => { clock += 1; return clock; };
    const asked: number[] = [];
    for (let frame = 0; frame < 6; frame += 1) asked.push(patches.plant(-10, 42, 0, 3, slow));
    expect(Math.max(...asked)).toBeLessThanOrEqual(32);
    expect(patches.pending()).toBeGreaterThan(0);
    const first = places.length;
    patches.plant(-10, 42, 0, Infinity);
    expect(patches.pending()).toBe(0);
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    expect(mean(places.slice(0, first))).toBeLessThan(mean(places.slice(first)) * 0.7);
    // Each place once: nothing asked again for having stopped in the middle.
    expect(places.length - 1).toBe(asked.reduce((sum, value) => sum + value, 0) + (places.length - first));
  });

  it('plants nothing for a camera far over the ground', () => {
    const patches = createGrassPatches();
    patches.setGround(meadow);
    expect(patches.plant(0, 140, 0, Infinity)).toBe(0);
    expect(patches.plant(0, 42, 0, Infinity)).toBeGreaterThan(0);
  });

  it('keeps what stands while a new ground is asked, and clears it with none', () => {
    const patches = planted();
    const before = patches.drawn();
    patches.setGround((x, z, out) => { meadow(x, z, out); out.density = 0; });
    patches.gather(cameraAt(0, 42, 0, 0.5), 0, 0, 1, 101);
    expect(patches.drawn()).toBeGreaterThan(before / 2);
    patches.plant(0, 42, 0, Infinity);
    expect(patches.gather(cameraAt(0, 42, 0, 0.5), 0, 0, 1, 101)).toBe(true);
    expect(patches.drawn()).toBe(0);
    patches.setGround(meadow);
    patches.plant(0, 42, 0, Infinity);
    patches.setGround(null);
    patches.gather(cameraAt(0, 42, 0), 0, 0, 1, 102);
    expect(patches.drawn()).toBe(0);
    expect(patches.plant(0, 42, 0, Infinity)).toBe(0);
  });

  it('lets a patch planted in view fill in rather than appear', () => {
    const patches = createGrassPatches();
    patches.setGround(meadow);
    patches.gather(cameraAt(0, 42, 0), 0, 0, 1, 50);
    patches.plant(0, 42, 0, Infinity);
    const counts = [50, 50.2, 50.4, 51].map((seconds) => { patches.gather(cameraAt(0, 42, 0), 0, 0, 1, seconds); return patches.drawn(); });
    expect(counts[0]).toBe(0);
    expect(counts[1]).toBeGreaterThan(0);
    expect(counts[2]).toBeGreaterThan(counts[1]);
    expect(counts[3]).toBeGreaterThan(counts[2]);
  });

  it('never draws more than its buffers hold', () => {
    const patches = planted();
    const down = cameraAt(0, 46, 0, 0, -Math.PI / 2);
    down.fov = 120;
    down.updateProjectionMatrix();
    patches.gather(down, 0, 0, 1, 100);
    expect(patches.drawn()).toBeLessThanOrEqual(MOST_TUFTS);
    expect(patches.out.roots.length).toBe(MOST_TUFTS * 3);
  });

  it('stands as many tufts on the same ground as it is asked for, as tall as it is asked for', () => {
    const at = (density: number, height: number) => {
      const patches = createGrassPatches();
      patches.setGrowth(density, height);
      patches.setGround(meadow);
      patches.plant(0, 42, 0, Infinity);
      patches.gather(cameraAt(0, 42, 0), 0, 0, 1, 100);
      patches.gather(cameraAt(0, 42, 0), 0, 0, 1, 101);
      return patches.drawn();
    };
    const usual = at(1, 1);
    expect(at(2, 1) / usual).toBeGreaterThan(1.7);
    expect(at(2, 1) / usual).toBeLessThan(2.3);
    expect(at(0.2, 1) / usual).toBeLessThan(0.3);
    expect(at(1, 10)).toBeGreaterThanOrEqual(usual);
  });

  it('covers as wide a circle as asked for, all of it, with room for what is in view', () => {
    const at = (area: number, density = 1) => {
      const patches = createGrassPatches();
      patches.setArea(area);
      patches.setGrowth(density, 1);
      patches.setGround(meadow);
      patches.plant(0, 42, 0, Infinity);
      patches.gather(cameraAt(0, 42, 0, 0, -0.2), 0, 0, 1, 100);
      patches.gather(cameraAt(0, 42, 0, 0, -0.2), 0, 0, 1, 101);
      const { roots } = patches.out;
      let out = 0;
      for (let index = 0; index < patches.drawn(); index += 1) out = Math.max(out, Math.hypot(roots[index * 3], roots[index * 3 + 2]));
      return { patches, out, count: patches.drawn(), full: patches.full() };
    };
    // As it was made, all of it stands as far out as ever.
    expect(at(1).full).toBeCloseTo(GRASS_FULL);
    for (const [area, density] of [[0.1, 1], [2, 1], [3, 1], [3, 5]]) {
      const { out, count, full } = at(area, density);
      expect(out).toBeGreaterThan(GRASS_REACH * area * 0.85);
      expect(out).toBeLessThan(GRASS_REACH * area + 1.5);
      expect(count).toBeLessThan(MOST_TUFTS);
      expect(full).toBeGreaterThan(area < 1 ? 0.5 : 2.5);
    }
    // Back again, over what was planted for the wide one.
    const { patches } = at(3);
    patches.setArea(1);
    patches.plant(0, 42, 0, Infinity);
    patches.gather(cameraAt(0, 42, 0, 0, -0.2), 0, 0, 1, 200);
    patches.gather(cameraAt(0, 42, 0, 0, -0.2), 0, 0, 1, 201);
    expect(patches.drawn()).toBe(at(1).count);
  });
});
