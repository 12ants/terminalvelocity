import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  createLampLightBinding,
  LAMP_MAP_HEIGHT_RANGE,
  LAMP_MAP_MAX_SIZE,
  LAMP_MAP_RANGE,
  LAMP_MAP_TEXEL,
  LAMP_POOL_RADIUS,
  LIGHT_FADE_SECONDS,
  lampCoverageRadius,
  lampLightRect,
  lampPoolFalloff,
  lampStrike,
  neonSpillSources,
  POOL_FLICKER_REACH,
  shelterLightSources,
  splatLampLight,
  splatLampLightJob,
  streetLampSources,
  type LampLightSource,
} from '@/world/props/lampLightMap';
import { evaluateLightFlicker, MEAN_LIGHT, type FlickerSpec } from '@/world/render/lightFlicker';
import { generateStreetLights } from '@/world/props/streetLights';

const warm = (x: number, z: number, extra: Partial<LampLightSource> = {}): LampLightSource => ({
  x, z, y: 0, radius: LAMP_POOL_RADIUS, r: 1, g: 0.7, b: 0.35, ...extra,
});

/** Texel (column, row) the world point falls in. */
function texelAt(map: ReturnType<typeof splatLampLight>, x: number, z: number) {
  const { rect } = map;
  const texel = rect.extent / rect.size;
  const column = Math.floor((x - (rect.centerX - rect.extent / 2)) / texel);
  const row = Math.floor((z - (rect.centerZ - rect.extent / 2)) / texel);
  return { column, row, index: (row * rect.size + column) * 4 };
}

describe('lampPoolFalloff', () => {
  it('is full at the centre, zero at and past the rim, and falls monotonically between', () => {
    expect(lampPoolFalloff(0, 10)).toBe(1);
    expect(lampPoolFalloff(10, 10)).toBe(0);
    expect(lampPoolFalloff(14, 10)).toBe(0);
    let previous = 1;
    for (let distance = 0.5; distance < 10; distance += 0.5) {
      const value = lampPoolFalloff(distance, 10);
      expect(value).toBeLessThan(previous);
      previous = value;
    }
  });

  it('meets the rim flat, so a pool has no visible edge', () => {
    // Slope just inside the rim is a tiny fraction of the slope at mid-radius.
    const nearRim = lampPoolFalloff(9.9, 10) - lampPoolFalloff(9.95, 10);
    const middle = lampPoolFalloff(5, 10) - lampPoolFalloff(5.05, 10);
    expect(nearRim).toBeLessThan(middle * 0.05);
  });

  it('lights nothing for a degenerate radius', () => {
    expect(lampPoolFalloff(0, 0)).toBe(0);
    expect(lampPoolFalloff(0, Number.NaN)).toBe(0);
  });
});

describe('lampLightRect', () => {
  it('centres on the anchor and covers every pool of every light in reach', () => {
    const rect = lampLightRect({ x: 120, z: -40 }, 500);
    expect([rect.centerX, rect.centerZ]).toEqual([120, -40]);
    expect(rect.extent / 2).toBeGreaterThanOrEqual(500 + LAMP_POOL_RADIUS);
    expect(rect.extent / rect.size).toBeCloseTo(LAMP_MAP_TEXEL, 1);
  });

  it('grows the texel rather than the grid past the size cap', () => {
    const rect = lampLightRect({ x: 0, z: 0 }, 5_000);
    expect(rect.size).toBe(LAMP_MAP_MAX_SIZE);
    expect(rect.extent / rect.size).toBeGreaterThan(LAMP_MAP_TEXEL);
  });
});

describe('splatLampLight', () => {
  it('peaks under the light, falls off with distance, and is dark past the radius', () => {
    const rect = lampLightRect({ x: 0, z: 0 }, 100);
    const map = splatLampLight([warm(0, 0)], rect);
    const centre = texelAt(map, 0, 0).index;
    const near = texelAt(map, 6, 0).index;
    const beyond = texelAt(map, LAMP_POOL_RADIUS + 3, 0).index;
    expect(map.data[centre]).toBeGreaterThan(map.data[near]);
    expect(map.data[near]).toBeGreaterThan(0);
    expect(map.data[beyond]).toBe(0);
    // One full-strength pool sits at 1 / LAMP_MAP_RANGE of the channel, leaving room for
    // an overlap before it clips.
    expect(map.data[centre] / 255).toBeCloseTo(1 / LAMP_MAP_RANGE, 1);
    // Keeps the light's colour: the warm source is redder than it is blue.
    expect(map.data[centre]).toBeGreaterThan(map.data[centre + 2]);
  });

  it('is symmetric about the light', () => {
    const rect = lampLightRect({ x: 0, z: 0 }, 100);
    const texel = rect.extent / rect.size;
    // Centred exactly on a texel centre, so mirror texels are the same distance away.
    const x = (Math.floor(rect.size / 2) + 0.5) * texel - rect.extent / 2;
    const map = splatLampLight([warm(x, x)], rect);
    for (const offset of [2, 4, 6, 10]) {
      const east = texelAt(map, x + offset * texel, x).index;
      const west = texelAt(map, x - offset * texel, x).index;
      const north = texelAt(map, x, x + offset * texel).index;
      expect(map.data[east]).toBe(map.data[west]);
      expect(map.data[east]).toBe(map.data[north]);
    }
  });

  it('lays an oval pool along its own way, and no further across than told', () => {
    const map = splatLampLight([warm(0, 0, { radius: 20, oval: { x: 0, z: 1, across: 10 } })], lampLightRect({ x: 0, z: 0 }, 50));
    const lit = (x: number, z: number) => map.data[texelAt(map, x, z).index];
    expect(lit(0, 14)).toBeGreaterThan(0);
    expect(lit(14, 0)).toBe(0);
    // The same share of the way out is as bright either way (both are a texel's centre).
    expect(lit(6, 0)).toBeGreaterThan(0);
    expect(Math.abs(lit(0, 12) - lit(6, 0))).toBeLessThanOrEqual(1);
  });

  it('saturates where pools overlap instead of wrapping around', () => {
    const rect = lampLightRect({ x: 0, z: 0 }, 100);
    const map = splatLampLight([warm(0, 0), warm(0, 0), warm(0, 0)], rect);
    expect(map.data[texelAt(map, 0, 0).index]).toBe(255);
  });

  it('never writes past the edge of the map onto the next row', () => {
    const rect = lampLightRect({ x: 0, z: 0 }, 40);
    const half = rect.extent / 2;
    // A light straddling the west edge, and one straddling the east edge.
    const map = splatLampLight([warm(-half, 0), warm(half - 0.1, 3)], rect);
    const { size } = rect;
    // The outer ring of texels stays dark: the texture clamps to its edge, and a lit
    // edge would smear light over everything outside the map.
    for (let index = 0; index < size; index += 1) {
      for (const [column, row] of [[0, index], [size - 1, index], [index, 0], [index, size - 1]]) {
        expect(map.data[(row * size + column) * 4]).toBe(0);
      }
    }
    // Something was still written inside, so the edge test is not passing vacuously.
    expect(map.data.some((value) => value > 0)).toBe(true);
  });

  it('ignores a light with no position or no reach, and a light wholly outside the map', () => {
    const rect = lampLightRect({ x: 0, z: 0 }, 40);
    const map = splatLampLight([
      warm(Number.NaN, 0),
      warm(0, 0, { radius: 0 }),
      warm(10_000, 0),
    ], rect);
    expect(map.data.every((value) => value === 0)).toBe(true);
  });

  it('carries the height of the surface the dominant light lands on', () => {
    const rect = lampLightRect({ x: 0, z: 0 }, 100);
    const deck = splatLampLight([warm(0, 0, { y: 12 })], rect);
    const alpha = deck.data[texelAt(deck, 0, 0).index + 3];
    expect((alpha / 255) * LAMP_MAP_HEIGHT_RANGE).toBeCloseTo(12, 0);

    // A faint spill at ground level under a strong deck pool: the deck answers there.
    const mixed = splatLampLight([
      warm(0, 0, { y: 0, r: 0.1, g: 0.1, b: 0.1 }),
      warm(0, 0, { y: 12 }),
    ], rect);
    expect(mixed.data[texelAt(mixed, 0, 0).index + 3]).toBe(alpha);
  });

  it('is a pure function of its input', () => {
    const rect = lampLightRect({ x: 5, z: -5 }, 200);
    const sources = Array.from({ length: 60 }, (_value, index) =>
      warm(Math.sin(index) * 150, Math.cos(index * 1.7) * 150, { y: index % 3 }));
    const first = splatLampLight(sources, rect, 180);
    const second = splatLampLight(sources.map((source) => ({ ...source })), rect, 180);
    expect(Buffer.from(first.data).equals(Buffer.from(second.data))).toBe(true);
    expect(first.coverageRadius).toBe(180);
    // Light adds and clamps per channel, which commutes: the order lamps were placed in
    // cannot change how bright any street is.
    const reversed = splatLampLight([...sources].reverse(), rect, 180);
    for (let index = 0; index < first.data.length; index += 4) {
      expect(reversed.data[index]).toBe(first.data[index]);
    }
  });

  it('yields between batches of lights so a dense snapshot stays inside its build slice', () => {
    const rect = lampLightRect({ x: 0, z: 0 }, 300);
    const sources = Array.from({ length: 400 }, (_value, index) => warm((index % 20) * 25 - 250, Math.floor(index / 20) * 25 - 250));
    const job = splatLampLightJob(sources, rect);
    let yields = 0;
    let step = job.next();
    while (!step.done) {
      yields += 1;
      step = job.next();
    }
    expect(yields).toBeGreaterThanOrEqual(3);
    expect(Buffer.from(step.value.data).equals(Buffer.from(splatLampLight(sources, rect).data))).toBe(true);
  });
});

describe('light sources', () => {
  it('centres each street lamp pool out over the lane the post faces', () => {
    const lamps = generateStreetLights([{
      id: 'road', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 200, z: 0 }],
    }]);
    const pools = streetLampSources(lamps);
    expect(pools).toHaveLength(lamps.length);
    pools.forEach((pool, index) => {
      // Lamps alternate sides of a centreline at z=0; every pool is pulled toward it.
      expect(Math.abs(pool.z)).toBeLessThan(Math.abs(lamps[index].z));
      expect(Math.sign(pool.z)).toBe(Math.sign(lamps[index].z));
      expect(pool.x).toBeCloseTo(lamps[index].x);
      expect(pool.y).toBe(lamps[index].y);
    });
  });

  it('puts a cool pool under each shelter on the surface it stands on', () => {
    const [pool] = shelterLightSources([{ x: 3, z: 4, y: 0.4, yaw: 0 }]);
    expect([pool.x, pool.z, pool.y]).toEqual([3, 4, 0.4]);
    expect(pool.b).toBeGreaterThan(pool.r * 0.8);
    expect(pool.radius).toBeLessThan(LAMP_POOL_RADIUS);
  });

  it('spills each neon sign in its own colour onto the pavement in front of its wall', () => {
    const [spill] = neonSpillSources([{
      x: 10, y: 5.6, z: 0, yaw: Math.PI / 2, width: 2, height: 0.4, color: 0xff3d7f, seed: 0.3,
    }], () => 0.25);
    // Faces +x, so the spill is out along +x, on the ground rather than at sign height.
    expect(spill.x).toBeGreaterThan(10);
    expect(spill.z).toBeCloseTo(0);
    expect(spill.y).toBe(0.25);
    expect(spill.r).toBeGreaterThan(spill.g * 5);
  });
});

describe('lampCoverageRadius', () => {
  const anchor = { x: 0, z: 0 };
  it('speaks for nothing without lamps', () => {
    expect(lampCoverageRadius([], anchor, 10, 500)).toBe(0);
  });

  it('is the whole reach when the cap left every lamp in place', () => {
    expect(lampCoverageRadius([{ x: 10, z: 0 }], anchor, 10, 500)).toBe(500);
  });

  it('stops at the farthest surviving lamp when the cap cut the walk short', () => {
    const lamps = [{ x: 30, z: 40 }, { x: -10, z: 0 }];
    expect(lampCoverageRadius(lamps, anchor, 2, 500)).toBeCloseTo(50);
  });
});

describe('lampStrike', () => {
  it('is off by day, fully on at night, and strikes early in the dusk', () => {
    expect(lampStrike(0)).toBe(0);
    expect(lampStrike(-1)).toBe(0);
    expect(lampStrike(1)).toBe(1);
    expect(lampStrike(0.6)).toBe(1);
    expect(lampStrike(0.25)).toBeCloseTo(0.45);
  });
});

describe('createLampLightBinding', () => {
  it('wraps the map in a linearly filtered, non-colour texture and packs the rect for the shader', () => {
    const rect = lampLightRect({ x: 40, z: -20 }, 60);
    const map = splatLampLight([warm(40, -20)], rect, 55);
    const binding = createLampLightBinding(map);
    const texture = binding.texture as THREE.DataTexture;
    expect(texture).toBeInstanceOf(THREE.DataTexture);
    expect([texture.image.width, texture.image.height]).toEqual([rect.size, rect.size]);
    expect(texture.image.data).toBe(map.data);
    expect(texture.magFilter).toBe(THREE.LinearFilter);
    expect(texture.minFilter).toBe(THREE.LinearFilter);
    expect(texture.generateMipmaps).toBe(false);
    expect(texture.colorSpace).toBe(THREE.NoColorSpace);
    expect(binding.rect.toArray()).toEqual([40, -20, 1 / rect.extent, 55]);
  });

  it('extinguishes a knocked-over source in place without disturbing overlapping pools or coverageRadius', () => {
    const rect = lampLightRect({ x: 0, z: 0 }, 80);
    const a = warm(0, 0, { id: 'street-light:0.00:0.00', y: 12 });
    const b = warm(10, 0, { id: 'street-light:10.00:0.00', y: 2 });
    const map = splatLampLight([a, b], rect, 80);
    const onlyB = splatLampLight([b], rect, 80);
    const binding = createLampLightBinding(map);
    expect(binding.extinguish('street-light:0.00:0.00')).toBe(true);
    expect(binding.extinguish('street-light:0.00:0.00')).toBe(false);
    // Remaining texels match a fresh splat of only the surviving lamp, including alpha height.
    expect(Array.from(map.data)).toEqual(Array.from(onlyB.data));
    expect(map.coverageRadius).toBe(80);
    expect(binding.rect.w).toBe(80);
  });

  describe('fading in', () => {
    const at = (binding: ReturnType<typeof createLampLightBinding>, x: number, z: number) => binding.shown()[texelAt(binding.map, x, z).index];
    const dataOf = (binding: ReturnType<typeof createLampLightBinding>) => (binding.texture as THREE.DataTexture).image.data;
    const mapAround = (x: number, ...lamps: LampLightSource[]) => createLampLightBinding(splatLampLight(lamps, lampLightRect({ x, z: 0 }, 80), 80));

    it('brings a first map up from the dark, and ends on the map itself', () => {
      const binding = mapAround(0, warm(0, 0));
      const full = binding.map.data[texelAt(binding.map, 0, 0).index];
      binding.fadeFrom(null, 10);
      expect(at(binding, 0, 0)).toBe(0);
      let last = 0;
      for (const seconds of [0.5, 1, 1.5]) {
        binding.fade(10 + seconds);
        expect(at(binding, 0, 0)).toBeGreaterThan(last);
        last = at(binding, 0, 0);
      }
      expect(last).toBeLessThan(full);
      expect(dataOf(binding)).toBe(binding.shown());
      binding.fade(10 + LIGHT_FADE_SECONDS);
      expect(dataOf(binding)).toBe(binding.map.data);
    });

    it('leaves a lamp that was lit already as it was, wherever the next map lies', () => {
      const before = mapAround(0, warm(30, 0));
      const next = mapAround(60, warm(30, 0), warm(100, 0));
      next.fadeFrom(before, 0);
      const full = next.map.data[texelAt(next.map, 30, 0).index];
      for (const seconds of [0, 1]) {
        next.fade(seconds);
        // A texel of one map may fall between two of the other's.
        expect(Math.abs(at(next, 30, 0) - full)).toBeLessThan(full * 0.06);
        expect(at(next, 100, 0)).toBeLessThan(full * 0.6);
      }
    });

    it('shows what goes out meanwhile, and gives the whole map up to a clock set back', () => {
      const binding = mapAround(0, warm(0, 0, { id: 'lamp' }));
      binding.fadeFrom(null, 10);
      binding.fade(11);
      expect(at(binding, 0, 0)).toBeGreaterThan(0);
      binding.extinguish('lamp');
      binding.fade(11.5);
      expect(at(binding, 0, 0)).toBe(0);
      binding.fade(3);
      expect(dataOf(binding)).toBe(binding.map.data);
    });
  });

  const failing: FlickerSpec = { seed: 0.37, tier: 3 };
  const peak = (map: ReturnType<typeof splatLampLight>, x: number, z: number) => map.data[texelAt(map, x, z).index];

  it('has a pool follow its own fixture, as a fresh splat of that much light would have it', () => {
    const rect = lampLightRect({ x: 0, z: 0 }, 80);
    const steady = warm(10, 0, { y: 2 });
    const map = splatLampLight([warm(0, 0, { y: 12, flicker: failing }), steady], rect, 80);
    const binding = createLampLightBinding(map);
    const seen = new Set<number>();
    for (let look = 0; look < 160; look += 1) {
      const time = (look + 0.5) / 20;
      binding.flicker(time, 0, 0);
      const level = map.levels[0];
      expect(Math.abs(level - evaluateLightFlicker(time, failing.seed, failing.tier))).toBeLessThan(0.02);
      const fresh = splatLampLight([warm(0, 0, { y: 12, r: level, g: 0.7 * level, b: 0.35 * level }), steady], rect, 80);
      expect(Buffer.compare(Buffer.from(map.data), Buffer.from(fresh.data))).toBe(0);
      seen.add(peak(map, 0, 0));
    }
    expect(Math.max(...seen)).toBeGreaterThan(Math.min(...seen) * 1.3);
  });

  it('leaves steady pools alone, and keeps far ones at the average of their fixture', () => {
    const far = POOL_FLICKER_REACH + 30;
    const map = splatLampLight([warm(0, 0, { flicker: { seed: 0.2, tier: 0 } }), warm(far, 0, { flicker: failing })], lampLightRect({ x: 0, z: 0 }, 200), 200);
    const binding = createLampLightBinding(map);
    const { version } = binding.texture;
    for (let time = 0; time < 5; time += 0.05) binding.flicker(time, 0, 0);
    expect(binding.texture.version).toBe(version);
    expect(map.levels[1]).toBeCloseTo(MEAN_LIGHT[3]);
    // Walked up to, it flickers; left behind, it goes back.
    for (let time = 5; time < 8; time += 0.05) binding.flicker(time, far, 0);
    expect(binding.texture.version).toBeGreaterThan(version);
    binding.flicker(9, 0, 0);
    expect(map.levels[1]).toBeCloseTo(MEAN_LIGHT[3]);
  });
});
