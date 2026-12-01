import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createGrassField, type GrassGround } from '@/world/terrain/grassField';

const SIZE = 16;
const TEXEL = 0.5;

/** Grass as tall as x is far east, on ground as high as z is far south. */
const sloping: GrassGround = (x, z, out) => {
  out.height = z;
  out.tuft = Math.abs(x) / 100;
  out.density = 0.5;
  out.color.setRGB(0.1, 0.3, 0.05);
};

const half = THREE.DataUtils.fromHalfFloat;

function at(field: ReturnType<typeof createGrassField>, ix: number, iz: number) {
  const slot = (((iz % SIZE) + SIZE) % SIZE) * SIZE + (((ix % SIZE) + SIZE) % SIZE);
  return {
    height: half(field.values[slot * 4]) + field.base(),
    tuft: half(field.values[slot * 4 + 1]),
    density: half(field.values[slot * 4 + 2]),
    rgb: Array.from(field.colors.subarray(slot * 4, slot * 4 + 3)),
  };
}

function filled(ground: GrassGround = sloping, x = 0, z = 0) {
  const field = createGrassField({ size: SIZE, texel: TEXEL });
  field.moveTo(x, z);
  field.setGround(ground);
  field.fill(Infinity);
  return field;
}

describe('createGrassField', () => {
  it('works out every texel of the square round the player, wrapped into its slot', () => {
    const field = filled(sloping, 101, -37);
    expect(field.pending()).toBe(0);
    // The texel holding (101.2, -36.8): column 202, row -74.
    const texel = at(field, 202, -74);
    expect(texel.tuft).toBeCloseTo(101.25 / 100, 2);
    expect(texel.height).toBeCloseTo(-36.75, 1);
    expect(texel.density).toBe(0.5);
    // sRGB bytes of the linear colour.
    const srgb = new THREE.Color().setRGB(0.1, 0.3, 0.05).getHexString();
    expect(texel.rgb.map((byte) => byte.toString(16).padStart(2, '0')).join('')).toBe(srgb);
  });

  it('works out the texels nearest the player first', () => {
    const field = createGrassField({ size: SIZE, texel: TEXEL });
    const asked: Array<[number, number]> = [];
    field.moveTo(0.1, 0.1);
    field.setGround((x, z, out) => {
      asked.push([x, z]);
      sloping(x, z, out);
    });
    // A clock already past the deadline: one group of texels, then it stops.
    let time = 0;
    const done = field.fill(1, () => (time += 10));
    expect(done).toBe(16);
    expect(field.pending()).toBe(SIZE * SIZE - 16);
    const farthest = Math.max(...asked.map(([x, z]) => Math.hypot(x, z)));
    expect(farthest).toBeLessThan(1.5);
  });

  it('moving a texel empties and queues only the strip coming in, keeping the rest', () => {
    const field = filled();
    field.takeChanged();
    field.moveTo(TEXEL * 1.2, 0);
    expect(field.pending()).toBe(SIZE);
    expect(field.takeChanged()).toBe(true);
    // The column that came in, on the east side, holds nothing until it is worked out.
    expect(at(field, SIZE / 2, 0).tuft).toBe(0);
    // One that was there already is as it was.
    expect(at(field, 3, 2).tuft).toBeCloseTo(1.75 / 100, 3);
    field.fill(Infinity);
    expect(at(field, SIZE / 2, 0).tuft).toBeCloseTo(4.25 / 100, 3);
  });

  it('moving diagonally takes the incoming column and row once each', () => {
    const field = filled();
    field.moveTo(TEXEL * 1.2, -TEXEL * 0.8);
    expect(field.pending()).toBe(SIZE * 2 - 1);
  });

  it('starts over after a jump further than the square, holding nothing of where it was', () => {
    const field = filled();
    field.moveTo(500, 500);
    expect(field.pending()).toBe(SIZE * SIZE);
    expect(at(field, 1000, 1000).tuft).toBe(0);
  });

  it('a new ground is worked out again over what was there, which stays until it is', () => {
    const field = filled();
    field.setGround((x, z, out) => {
      sloping(x, z, out);
      out.tuft = 0.3;
    });
    expect(field.pending()).toBe(SIZE * SIZE);
    expect(at(field, 3, 2).tuft).toBeCloseTo(0.0175, 3);
    field.fill(Infinity);
    expect(at(field, 3, 2).tuft).toBeCloseTo(0.3, 3);
  });

  it('counts the texels with grass in them, as they are worked out, emptied and moved past', () => {
    const field = filled();
    // Grass in every texel: tufts as tall as x is far east, at half density.
    expect(field.grassy()).toBe(SIZE * SIZE);
    field.setGround((x, z, out) => { sloping(x, z, out); out.density = x < 0 ? 0 : 0.5; });
    field.fill(Infinity);
    expect(field.grassy()).toBe(SIZE * SIZE / 2);
    // A texel west: the grassy column on the east side is left behind, and the one that
    // comes in on the west, emptied at once, has none when it is worked out.
    field.moveTo(-TEXEL * 0.8, 0);
    expect(field.grassy()).toBe(SIZE * SIZE / 2 - SIZE);
    field.fill(Infinity);
    expect(field.grassy()).toBe(SIZE * SIZE / 2 - SIZE);
    field.setGround(null);
    expect(field.grassy()).toBe(0);
  });

  it('says how high the ground is where it has been worked out, and nothing elsewhere', () => {
    const field = filled(sloping, 3, 3);
    expect(field.heightAt(3.1, 2.2)).toBeCloseTo(2.25, 1);
    expect(Number.isNaN(field.heightAt(300, 3))).toBe(true);
    field.moveTo(3 + TEXEL * 1.2, 3);
    expect(Number.isNaN(field.heightAt(3 + SIZE / 2 * TEXEL, 3))).toBe(true);
  });

  it('no ground empties the square', () => {
    const field = filled();
    field.setGround(null);
    expect(at(field, 3, 2).tuft).toBe(0);
    expect(field.fill(Infinity)).toBe(0);
  });

  it('measures the heights again from the ground once the player has climbed far from it', () => {
    const field = createGrassField({ size: SIZE, texel: TEXEL });
    field.moveTo(0, 0);
    field.setGround((x, z, out) => {
      sloping(x, z, out);
      out.height = x * 10;
    });
    field.fill(Infinity);
    // From the first texel worked out, the player's own: 2.5 m, rounded.
    expect(field.base()).toBe(3);
    // Five texels east and the ground under the player is 25 m higher than the base.
    field.moveTo(2.6, 0);
    field.fill(Infinity);
    expect(field.base()).toBeGreaterThan(20);
    expect(at(field, 3, 0).height).toBeCloseTo(17.5, 1);
    expect(at(field, 8, 0).height).toBeCloseTo(42.5, 1);
  });
});
