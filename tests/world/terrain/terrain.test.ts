import { describe, expect, it, vi } from 'vitest';
import {
  areaTerrainHeight,
  buildTerrainIndex,
  computeTerrainClearance,
  DEFAULT_TERRAIN_SETTINGS,
  DRAPE_RAMP_LEVELS,
  insetRing,
  normalizeTerrainSettings,
  TERRAIN_BANK_BANDS,
  terrainBankEnvelope,
  terrainBankEnvelopeDepth,
  terrainBreaksAlongSegment,
  terrainEnvelopeHeightAtXZIndexed,
  terrainHeightAt,
  terrainHeightAtXZIndexed,
  terrainIndexCandidatesAt,
  terrainIndexCandidatesInBox,
  terrainRampProfile,
  terrainRampWidth,
  TERRAIN_SCALE_RANGE,
  WATER_SURFACE_EPSILON,
  waterSurfaceHeightAtIndexed,
  type TerrainClearance,
  type TerrainSettings,
} from '@/world/terrain/terrain';
import type { WorldArea } from '@/world/types';

const square = (size: number) => [
  { x: 0, z: 0 }, { x: size, z: 0 }, { x: size, z: size }, { x: 0, z: size },
];
const area = (id: string, kind: string, size = 200): WorldArea => ({ id, kind, rings: [square(size)] });
const settings = (patch: Partial<TerrainSettings> = {}): TerrainSettings => ({
  ...DEFAULT_TERRAIN_SETTINGS, ...patch,
});

describe('normalizeTerrainSettings', () => {
  it('falls back to the defaults for anything it cannot read', () => {
    expect(normalizeTerrainSettings(null)).toEqual(DEFAULT_TERRAIN_SETTINGS);
    expect(normalizeTerrainSettings({ scale: 'tall' })).toEqual(DEFAULT_TERRAIN_SETTINGS);
    expect(normalizeTerrainSettings({ scale: Number.NaN })).toEqual(DEFAULT_TERRAIN_SETTINGS);
  });

  it('clamps a stored value into the range the sliders offer', () => {
    expect(normalizeTerrainSettings({ scale: 999 }).scale).toBe(TERRAIN_SCALE_RANGE.max);
    // Never 0: a polygon collapsed onto the ground plane z-fights with everything over it.
    expect(normalizeTerrainSettings({ scale: -4 }).scale).toBe(TERRAIN_SCALE_RANGE.min);
    expect(normalizeTerrainSettings({ slope: -1 }).slope).toBe(0);
  });

  it('keeps a setting it recognises', () => {
    expect(normalizeTerrainSettings({ enabled: false, scale: 2.5, slope: 10, reach: 'nature', elevation: 0.5 }))
      .toEqual({ enabled: false, scale: 2.5, slope: 10, reach: 'nature', elevation: 0.5 });
  });

  it('gives a stored setting from before the real ground existed the default, the real ground, and clamps the rest', () => {
    expect(normalizeTerrainSettings({ enabled: true, scale: 2, slope: 6, reach: 'all' }).elevation).toBe(1);
    expect(normalizeTerrainSettings({ elevation: 9 }).elevation).toBe(2);
    expect(normalizeTerrainSettings({ elevation: -1 }).elevation).toBe(0);
  });

  it('keeps every polygon rising for a stored setting from before the reach existed', () => {
    expect(normalizeTerrainSettings({ enabled: true, scale: 2, slope: 6 }).reach).toBe('all');
    expect(normalizeTerrainSettings({ reach: 'everywhere' }).reach).toBe('all');
  });
});

describe('areaTerrainHeight', () => {
  it('reads the height off the mapped kind, canopy standing over lawn over tarmac', () => {
    const wood = areaTerrainHeight(area('a', 'wood'));
    const grass = areaTerrainHeight(area('a', 'grass'));
    const retail = areaTerrainHeight(area('a', 'retail'));
    expect(wood).toBeGreaterThan(grass);
    expect(grass).toBeGreaterThan(retail);
  });

  it('gives two polygons of one kind different heights, so they cannot sit coplanar', () => {
    expect(areaTerrainHeight(area('a', 'park'))).not.toBeCloseTo(areaTerrainHeight(area('b', 'park')), 5);
  });

  it('answers the same for the same polygon every time, so a rebuild does not move the ground', () => {
    expect(areaTerrainHeight(area('stable', 'wood'))).toBe(areaTerrainHeight(area('stable', 'wood')));
  });

  it('scales the whole relief without reordering it', () => {
    const plain = areaTerrainHeight(area('a', 'wood'));
    expect(areaTerrainHeight(area('a', 'wood'), settings({ scale: 3 }))).toBeCloseTo(plain * 3, 6);
  });

  it('flattens to a decal when terrain is switched off, without collapsing onto the plane', () => {
    const off = settings({ enabled: false });
    expect(areaTerrainHeight(area('a', 'wood'), off)).toBeLessThan(0.06);
    expect(areaTerrainHeight(area('a', 'wood'), off)).toBeGreaterThan(0);
    // Still separated per polygon: that is the only job left when the relief is off.
    expect(areaTerrainHeight(area('a', 'wood'), off)).not.toBeCloseTo(areaTerrainHeight(area('b', 'wood'), off), 6);
  });

  it('lays the ground outside its reach flat, and raises the rest as before', () => {
    const flat = areaTerrainHeight(area('a', 'wood'), settings({ enabled: false }));
    const wild = settings({ scale: 3, reach: 'nature' });
    const green = settings({ scale: 3, reach: 'green' });
    // Woods rise whatever the reach.
    expect(areaTerrainHeight(area('a', 'wood'), wild)).toBeCloseTo(areaTerrainHeight(area('a', 'wood'), settings({ scale: 3 })), 6);
    // A town park lies flat when only the wild ground rises, and rises with the green.
    expect(areaTerrainHeight(area('a', 'park'), wild)).toBeLessThan(0.06);
    expect(areaTerrainHeight(area('a', 'park'), green)).toBeGreaterThan(0.25);
    // The built blankets under the street grid rise only with everything.
    expect(areaTerrainHeight(area('a', 'residential'), green)).toBe(areaTerrainHeight(area('a', 'residential'), settings({ enabled: false })));
    expect(areaTerrainHeight(area('a', 'residential'), settings({ scale: 3, reach: 'all' }))).toBeGreaterThan(0.15);
    expect(flat).toBeGreaterThan(0);
  });

  it('ignores the scale slider while it is switched off', () => {
    expect(areaTerrainHeight(area('a', 'wood'), settings({ enabled: false, scale: 8 })))
      .toBe(areaTerrainHeight(area('a', 'wood'), settings({ enabled: false, scale: 1 })));
  });
});

describe('terrainRampWidth', () => {
  it('runs the slope out proportionally to the height it has to climb', () => {
    const ring = square(400);
    expect(terrainRampWidth(ring, 1, settings({ slope: 6 }))).toBeCloseTo(6, 6);
    expect(terrainRampWidth(ring, 2, settings({ slope: 6 }))).toBeCloseTo(12, 6);
  });

  it('is nothing at all with the slope turned down, which is the old vertical wall', () => {
    expect(terrainRampWidth(square(400), 1, settings({ slope: 0 }))).toBe(0);
  });

  it('caps the ramp on a polygon too small to hold it, rather than folding the top face', () => {
    // A 4m square cannot take a 6m inset from every side.
    const ramp = terrainRampWidth(square(4), 1, settings({ slope: 6 }));
    expect(ramp).toBeGreaterThan(0);
    expect(ramp).toBeLessThan(2);
  });
});

describe('terrainHeightAt', () => {
  const clearance = (kind: string, size = 200, patch: Partial<TerrainSettings> = {}) =>
    computeTerrainClearance([area('wood-a', kind, size)], settings(patch));

  it('stands at its full height well inside the polygon', () => {
    const terrain = clearance('wood');
    expect(terrainHeightAt({ x: 100, z: 100 }, terrain)).toBeCloseTo(terrain[0].height, 6);
  });

  it('meets the surrounding ground exactly on the polygon outline', () => {
    const terrain = clearance('wood');
    expect(terrainHeightAt({ x: 100, z: 0.01 }, terrain)).toBeLessThan(0.01);
    expect(terrainHeightAt({ x: 100, z: -1 }, terrain)).toBe(0);
  });

  it('climbs monotonically inward across the bank', () => {
    const terrain = clearance('wood');
    const ramp = terrain[0].ramp;
    let previous = -1;
    for (let step = 0; step <= 10; step += 1) {
      const height = terrainHeightAt({ x: 100, z: (ramp * step) / 10 }, terrain);
      expect(height).toBeGreaterThanOrEqual(previous);
      previous = height;
    }
    expect(previous).toBeCloseTo(terrain[0].height, 6);
  });

  it('never steps: the whole bank is walkable at a bounded gradient', () => {
    // The reason any of this exists. A prism's edge changes by its full height over zero
    // distance, which a wheel meets as a wall; the ramp holds the gradient near 1/slope.
    const terrain = clearance('wood');
    const gradientCap = 1 / settings().slope * 2;
    for (let z = -2; z < terrain[0].ramp + 2; z += 0.25) {
      const here = terrainHeightAt({ x: 100, z }, terrain);
      const next = terrainHeightAt({ x: 100, z: z + 0.25 }, terrain);
      expect(Math.abs(next - here) / 0.25).toBeLessThanOrEqual(gradientCap);
    }
  });

  it('keeps the vertical wall when the slope is turned all the way down', () => {
    const terrain = clearance('wood', 200, { slope: 0 });
    expect(terrainHeightAt({ x: 100, z: 0.01 }, terrain)).toBeCloseTo(terrain[0].height, 6);
  });

  it('takes the tallest polygon where several overlap', () => {
    const terrain = computeTerrainClearance([area('a', 'wood'), area('b', 'grass')]);
    expect(terrainHeightAt({ x: 100, z: 100 }, terrain)).toBeGreaterThan(0.5);
  });

  it('is flat outside every polygon', () => {
    expect(terrainHeightAt({ x: 900, z: 900 }, clearance('wood'))).toBe(0);
  });

  it('does not lift a point that only clips a polygon\'s bounding box', () => {
    // An L: the notch is inside the box and outside the shape.
    const l: WorldArea = {
      id: 'l', kind: 'wood',
      rings: [[{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 40 }, { x: 40, z: 40 }, { x: 40, z: 100 }, { x: 0, z: 100 }]],
    };
    expect(terrainHeightAt({ x: 90, z: 90 }, computeTerrainClearance([l]))).toBe(0);
  });

  it('rises with the height slider, everywhere at once', () => {
    const plain = terrainHeightAt({ x: 100, z: 100 }, clearance('wood'));
    const tall = terrainHeightAt({ x: 100, z: 100 }, clearance('wood', 200, { scale: 4 }));
    expect(tall).toBeCloseTo(plain * 4, 5);
  });
});

describe('buildTerrainIndex / terrainHeightAtXZIndexed (backlog item 3: spatial index)', () => {
  /** A grid of same-size non-overlapping wood squares, the same shape `computeTerrainClearance`
   * would build from a tile's worth of parks — enough polygons (400) that a linear scan and a
   * spatially-indexed one give measurably different, checkable answers about how much work
   * each did. */
  const grid = (cols: number, rows: number, size = 30, gap = 10): TerrainClearance[] => {
    const areas: WorldArea[] = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const ox = col * (size + gap);
        const oz = row * (size + gap);
        areas.push({
          id: `p-${row}-${col}`,
          kind: 'wood',
          rings: [[
            { x: ox, z: oz }, { x: ox + size, z: oz },
            { x: ox + size, z: oz + size }, { x: ox, z: oz + size },
          ]],
        });
      }
    }
    return computeTerrainClearance(areas, settings({ slope: 0 }));
  };

  it('answers identically to the linear scan at every polygon interior, gap and edge', () => {
    const terrain = grid(20, 20);
    const index = buildTerrainIndex(terrain);
    const probes: Array<[number, number]> = [];
    for (let row = 0; row < 20; row += 1) {
      for (let col = 0; col < 20; col += 1) {
        const ox = col * 40;
        const oz = row * 40;
        probes.push([ox + 15, oz + 15]); // polygon interior
        probes.push([ox + 35, oz + 15]); // gap between polygons
      }
    }
    for (const [x, z] of probes) {
      expect(terrainHeightAtXZIndexed(x, z, index)).toBe(terrainHeightAt({ x, z }, terrain));
    }
  });

  it('is flat outside every polygon and off the indexed grid entirely', () => {
    const terrain = grid(5, 5);
    const index = buildTerrainIndex(terrain);
    expect(terrainHeightAtXZIndexed(-500, -500, index)).toBe(0);
    expect(terrainHeightAtXZIndexed(50_000, 50_000, index)).toBe(0);
  });

  it('takes the tallest polygon where several overlap, same as the linear scan', () => {
    const terrain = computeTerrainClearance([area('a', 'wood'), area('b', 'grass')]);
    const index = buildTerrainIndex(terrain);
    expect(terrainHeightAtXZIndexed(100, 100, index)).toBeGreaterThan(0.5);
    expect(terrainHeightAtXZIndexed(100, 100, index)).toBe(terrainHeightAt({ x: 100, z: 100 }, terrain));
  });

  it('regression threshold: an interior query only rescans a small fraction of a large terrain set', () => {
    // This is the whole point of the index: `terrainHeightAtXZ` (the linear scan) always
    // walks every one of `terrain.length` polygons. A working spatial index should let a
    // single-cell query touch only the handful of polygons whose bounding box overlaps that
    // cell. Asserted as a bucket-size bound, not wall-clock time, so it is not sensitive to
    // CI host speed the way a timing assertion would be.
    const terrain = grid(20, 20); // 400 polygons
    const index = buildTerrainIndex(terrain);
    const candidates = terrainIndexCandidatesAt(215, 215, index);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.length).toBeLessThan(terrain.length / 10);
  });

  it('reports bare ground off the index instead of wrapping into another row of cells', () => {
    // The buckets are keyed by a flat `row * columns + column` integer, so a query one
    // column left of the extent arithmetically lands on the last column of the row below
    // it. Left unguarded that reports a polygon from the far side of the world as the
    // ground underfoot — the failure this range check exists to prevent. The linear scan
    // is the oracle: it has no cells to wrap through.
    const terrain = grid(20, 20);
    const index = buildTerrainIndex(terrain);
    const offIndex: Array<[number, number]> = [
      [-index.cellSize / 2, index.cellSize * 1.5], // one column left, one row down
      [-5_000, 250],
      [250, -5_000],
      [50_000, 50_000],
    ];
    for (const [x, z] of offIndex) {
      expect(terrainHeightAtXZIndexed(x, z, index)).toBe(terrainHeightAt({ x, z }, terrain));
      expect(terrainHeightAtXZIndexed(x, z, index)).toBe(0);
    }
  });

  it('still answers for a polygon too large to file, on and off the indexed extent', () => {
    // A polygon spanning more cells than the filing cap is held aside and checked against
    // every query (see TerrainIndex.everywhere). It has to keep answering both inside the
    // indexed extent and outside it, where the range check short-circuits the cell lookup.
    const sprawl: WorldArea = { id: 'sprawl', kind: 'wood', rings: [square(4_000)] };
    const terrain = computeTerrainClearance([sprawl], settings({ slope: 0 }));
    const index = buildTerrainIndex(terrain);
    expect(index.everywhere).toHaveLength(1);
    expect(index.cells.size).toBe(0);
    for (const [x, z] of [[10, 10], [2_000, 2_000], [3_999, 3_999]] as const) {
      expect(terrainHeightAtXZIndexed(x, z, index)).toBe(terrainHeightAt({ x, z }, terrain));
      expect(terrainHeightAtXZIndexed(x, z, index)).toBeGreaterThan(0);
    }
    expect(terrainHeightAtXZIndexed(-100, -100, index)).toBe(0);
  });

  it('files a non-finite polygon nowhere rather than looping forever over its cells', () => {
    // `Math.floor(Infinity)` is `Infinity`, so a bound that isn't a number would make the
    // fill loop non-terminating. computeTerrainClearance drops these, so this guards a
    // hand-built profile.
    const broken: TerrainClearance = {
      minX: 0, maxX: Number.POSITIVE_INFINITY, minZ: 0, maxZ: 10,
      height: 1, ramp: 0, ring: square(10),
    };
    const index = buildTerrainIndex([broken]);
    expect(index.cells.size).toBe(0);
    expect(index.everywhere).toHaveLength(0);
    expect(terrainHeightAtXZIndexed(5, 5, index)).toBe(0);
  });
});

describe('waterSurfaceHeightAtIndexed', () => {
  it('sits just above the flat ground datum when nothing raises the ground nearby', () => {
    const index = buildTerrainIndex([]);
    const ring = square(50);
    expect(waterSurfaceHeightAtIndexed(ring, index)).toBeCloseTo(WATER_SURFACE_EPSILON, 5);
  });

  it('clears a landuse mound the water polygon borders, instead of a fixed absolute height', () => {
    // A tall forest mound sits right where the water ring's own vertices are, standing
    // in for a pond at the edge of a wood — the case the backlog (docs/todo/play.md) called out as broken
    // ("a pond inside a wood is drawn flat at its own height over a mound that does not
    // know it is there").
    const forest = area('forest-1', 'forest', 40);
    const clearance = computeTerrainClearance([forest], settings({ slope: 0 }));
    const index = buildTerrainIndex(clearance);
    const groundUnderRing = Math.max(...square(40).map((p) => terrainHeightAtXZIndexed(p.x, p.z, index)));
    expect(groundUnderRing).toBeGreaterThan(0);

    const height = waterSurfaceHeightAtIndexed(square(40), index);
    expect(height).toBeCloseTo(groundUnderRing + WATER_SURFACE_EPSILON, 5);
    expect(height).toBeGreaterThan(WATER_SURFACE_EPSILON);
  });

  it('is a pure function of the ring and index: same input, same output across calls', () => {
    const index = buildTerrainIndex(computeTerrainClearance([area('p', 'park', 30)]));
    const ring = square(30);
    expect(waterSurfaceHeightAtIndexed(ring, index)).toEqual(waterSurfaceHeightAtIndexed(ring, index));
  });
});

describe('insetRing', () => {
  it('pulls every edge in by the offset, whichever way the ring is wound', () => {
    const clockwise = square(100);
    const anticlockwise = clockwise.slice().reverse();
    for (const ring of [clockwise, anticlockwise]) {
      const inset = insetRing(ring, 10);
      const xs = inset.map((point) => point.x);
      const zs = inset.map((point) => point.z);
      expect(Math.min(...xs)).toBeCloseTo(10, 5);
      expect(Math.max(...xs)).toBeCloseTo(90, 5);
      expect(Math.min(...zs)).toBeCloseTo(10, 5);
      expect(Math.max(...zs)).toBeCloseTo(90, 5);
    }
  });

  it('leaves the ring alone when there is nothing to inset by', () => {
    expect(insetRing(square(10), 0)).toEqual(square(10));
  });

  it('pushes every edge out by a negative offset, whichever way the ring is wound', () => {
    // The shore band round an island runs outward from it into the water.
    const clockwise = square(20);
    const anticlockwise = clockwise.slice().reverse();
    for (const ring of [clockwise, anticlockwise]) {
      const outset = insetRing(ring, -3);
      ring.forEach((point, index) => {
        expect(Math.abs(outset[index].x - point.x)).toBeCloseTo(3, 9);
        expect(Math.abs(outset[index].z - point.z)).toBeCloseTo(3, 9);
        expect(Math.abs(outset[index].x - 10)).toBeGreaterThan(Math.abs(point.x - 10));
      });
    }
  });

  it('offsets a ring that repeats its first point to close itself as if it did not', () => {
    // Every ring from the tiles arrives closed. The repeat is a zero-length edge with no
    // normal, which threw the corner beside it four offsets out along the other edge's: a
    // 28m wedge off a 7m shore band, a fin up a mound's bank.
    const ring = square(20);
    const matches = (actual: { x: number; z: number }[], expected: { x: number; z: number }[]) => {
      expect(actual).toHaveLength(expected.length);
      actual.forEach((point, index) => {
        expect(point.x).toBeCloseTo(expected[index].x, 9);
        expect(point.z).toBeCloseTo(expected[index].z, 9);
      });
    };
    for (const distance of [2, -2]) {
      const open = insetRing(ring, distance);
      matches(insetRing([...ring, { x: 0, z: 0 }], distance), [...open, open[0]]);
      // And a point repeated mid-ring offsets with the corner it sits on.
      matches(insetRing([ring[0], ring[1], { ...ring[1] }, ring[2], ring[3]], distance), [open[0], open[1], open[1], open[2], open[3]]);
    }
  });

  it('moves a sharp corner the whole way up its point where the point holds it', () => {
    // A grass gore's 7-degree point under a motorway lane: clamped at four offsets, the
    // bank topped out a quarter of the way up the point from where the ground physics and
    // the road drape read reaches full height, and the drawn grass stood through the road.
    const wedge = [{ x: 0, z: 0 }, { x: 100, z: 6 }, { x: 100, z: -6 }];
    const half = Math.atan2(6, 100);
    for (const ring of [wedge, wedge.slice().reverse()]) {
      const inset = insetRing(ring, 1);
      const tip = inset[ring.findIndex((point) => point.x === 0)];
      expect(tip.x).toBeCloseTo(1 / Math.sin(half), 6);
      expect(tip.z).toBeCloseTo(0, 6);
    }
  });

  it('still blunts a notch cut into a polygon, whose miter would run out across it', () => {
    const notched = [
      { x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }, { x: 52, z: 100 },
      { x: 50, z: 40 }, { x: 48, z: 100 }, { x: 0, z: 100 },
    ];
    for (const ring of [notched, notched.slice().reverse()]) {
      const inset = insetRing(ring, 2);
      const tip = inset[ring.findIndex((point) => point.z === 40)];
      expect(Math.hypot(tip.x - 50, tip.z - 40)).toBeLessThanOrEqual(8 + 1e-9);
    }
  });

  it('blunts a needle-sharp corner instead of throwing it across the polygon', () => {
    // A sliver: mitering this corner exactly would put the offset vertex metres away.
    const sliver = [{ x: 0, z: 0 }, { x: 100, z: 1 }, { x: 100, z: -1 }];
    for (const point of insetRing(sliver, 2)) {
      expect(Math.abs(point.x)).toBeLessThan(110);
      expect(Math.abs(point.z)).toBeLessThan(20);
    }
  });
});

describe('terrainBankEnvelope', () => {
  const chord = (t: number) => {
    const band = Math.min(TERRAIN_BANK_BANDS - 1, Math.floor(t * TERRAIN_BANK_BANDS));
    const low = terrainRampProfile(band / TERRAIN_BANK_BANDS);
    const high = terrainRampProfile((band + 1) / TERRAIN_BANK_BANDS);
    return low + (high - low) * (t * TERRAIN_BANK_BANDS - band);
  };

  it('is the taller of the solved smoothstep and the chord the bank mesh draws', () => {
    for (let step = 0; step <= 200; step += 1) {
      const t = step / 200;
      expect(terrainBankEnvelope(t)).toBeCloseTo(Math.max(terrainRampProfile(t), chord(t)), 12);
    }
  });

  it('parts measurably from the smoothstep, which is why a road has to clear both', () => {
    // The drawn bank stands 3.5% of the mound height over the smoothstep on its lower half.
    // A road clearing the physics surface alone has the bank showing through it there.
    let gap = 0;
    for (let step = 0; step <= 200; step += 1) gap = Math.max(gap, terrainBankEnvelope(step / 400) - terrainRampProfile(step / 400));
    expect(gap).toBeGreaterThan(0.03);
  });
});

describe('DRAPE_RAMP_LEVELS', () => {
  it('puts a road vertex on every band contour the mesh draws on the half where its chord is the taller surface', () => {
    for (let band = 0; band <= TERRAIN_BANK_BANDS / 2; band += 1) {
      expect(DRAPE_RAMP_LEVELS).toContain(band / TERRAIN_BANK_BANDS);
    }
  });

  it('keeps a road drawn straight between consecutive levels within 0.35% of the mound height of the bank', () => {
    let worst = 0;
    for (let index = 0; index < DRAPE_RAMP_LEVELS.length - 1; index += 1) {
      const a = DRAPE_RAMP_LEVELS[index];
      const b = DRAPE_RAMP_LEVELS[index + 1];
      for (let step = 0; step <= 100; step += 1) {
        const t = a + ((b - a) * step) / 100;
        const straight = terrainBankEnvelope(a) + ((terrainBankEnvelope(b) - terrainBankEnvelope(a)) * step) / 100;
        worst = Math.max(worst, terrainBankEnvelope(t) - straight);
      }
    }
    expect(worst).toBeLessThan(0.0035);
  });
});

describe('terrainBankEnvelopeDepth', () => {
  it('inverts the drawn-or-solved bank, on both halves of the slope', () => {
    for (let step = 0; step <= 40; step += 1) {
      const depth = step / 40;
      expect(terrainBankEnvelopeDepth(terrainBankEnvelope(depth))).toBeCloseTo(depth, 9);
    }
    expect(terrainBankEnvelopeDepth(-1)).toBe(0);
    expect(terrainBankEnvelopeDepth(2)).toBe(1);
  });
});

describe('terrainBreaksAlongSegment', () => {
  // A 40m wood: its ramp is capped well inside the polygon (area / perimeter = 10m).
  const wood = (ring = square(40)): TerrainClearance[] => computeTerrainClearance([{ id: 'wood-a', kind: 'wood', rings: [ring] }]);
  const breaksFor = (terrain: TerrainClearance[], a: [number, number], b: [number, number], halfWidth = 0) => {
    const out: number[] = [];
    terrainBreaksAlongSegment(a[0], a[1], b[0], b[1], halfWidth, buildTerrainIndex(terrain), out);
    return out.sort((x, y) => x - y);
  };

  it('puts a break on both outline crossings and on every contour up each bank', () => {
    const terrain = wood();
    const { ramp } = terrain[0];
    // Straight across the middle, from x = -20 to x = 60: the outline is at 20m and 60m of
    // an 80m run, and each bank climbs `ramp` metres inward from there.
    const along = breaksFor(terrain, [-20, 20], [60, 20]).map((t) => t * 80);
    for (const level of DRAPE_RAMP_LEVELS) {
      expect(along.some((x) => Math.abs(x - (20 + level * ramp)) < 1e-6)).toBe(true);
      expect(along.some((x) => Math.abs(x - (60 - level * ramp)) < 1e-6)).toBe(true);
    }
    // Inside only: nothing is placed out on the bare ground, where there is no bank.
    expect(along.every((x) => x >= 20 - 1e-6 && x <= 60 + 1e-6)).toBe(true);
  });

  it('adds the contour where the bank rises past a floor, the bend a road leaves its base at', () => {
    const terrain = wood();
    const { ramp, height } = terrain[0];
    const floor = 0.072;
    const out: number[] = [];
    terrainBreaksAlongSegment(-20, 20, 60, 20, 0, buildTerrainIndex(terrain), out, floor);
    const depth = terrainBankEnvelopeDepth(floor / height) * ramp;
    const along = out.map((t) => t * 80);
    expect(along.some((x) => Math.abs(x - (20 + depth)) < 1e-6)).toBe(true);
    expect(along.some((x) => Math.abs(x - (60 - depth)) < 1e-6)).toBe(true);
    // A floor the mound never reaches is no contour at all.
    const without = breaksFor(terrain, [-20, 20], [60, 20]);
    const above: number[] = [];
    terrainBreaksAlongSegment(-20, 20, 60, 20, 0, buildTerrainIndex(terrain), above, height + 1);
    expect(above.sort((x, y) => x - y)).toEqual(without);
  });

  it('finds the same breaks whichever way the ring is wound', () => {
    const forward = breaksFor(wood(), [-20, 20], [60, 20]);
    const backward = breaksFor(wood(square(40).reverse()), [-20, 20], [60, 20]);
    expect(backward).toEqual(forward);
  });

  it('searches both kerbs, which meet an oblique bank before the centreline does', () => {
    const terrain = wood();
    const centreOnly = breaksFor(terrain, [-20, -10], [60, 70]);
    const withKerbs = breaksFor(terrain, [-20, -10], [60, 70], 4);
    expect(withKerbs.length).toBeGreaterThan(centreOnly.length);
    expect(withKerbs[0]).toBeLessThan(centreOnly[0]);
  });

  it('places nothing along a road entirely off the wood, or entirely on its plateau', () => {
    const terrain = wood();
    expect(breaksFor(terrain, [-50, -30], [100, -30])).toEqual([]);
    expect(breaksFor(terrain, [15, 15], [25, 25], 2)).toEqual([]);
  });

  it('pairs the breaks either side of a vertical-sided mound\'s outline', () => {
    const [cliff] = computeTerrainClearance([{ id: 'wood-a', kind: 'wood', rings: [square(40)] }], settings({ slope: 0 }));
    expect(cliff.ramp).toBe(0);
    const along = breaksFor([cliff], [-20, 20], [60, 20]).map((t) => t * 80);
    expect(along).toHaveLength(4);
    expect(along[0]).toBeLessThan(20);
    expect(along[1]).toBeGreaterThan(20);
  });

  it('follows the arcs a reflex corner draws its contours as', () => {
    // An L: the reflex corner is at (20, 20), and a road leaving the wedge behind it climbs
    // onto the plateau with no straight edge nearer than the corner itself.
    const ell = [
      { x: 0, z: 0 }, { x: 60, z: 0 }, { x: 60, z: 20 }, { x: 20, z: 20 }, { x: 20, z: 60 }, { x: 0, z: 60 },
    ];
    const terrain = wood(ell);
    const { ramp } = terrain[0];
    // Along the diagonal out of the notch: depth there is the distance to the corner.
    const start: [number, number] = [40, 40];
    const end: [number, number] = [10, 10];
    const length = Math.hypot(30, 30);
    const fromCorner = breaksFor(terrain, start, end).map((t) => t * length - Math.hypot(20, 20));
    for (const level of DRAPE_RAMP_LEVELS.slice(1)) {
      expect(fromCorner.some((x) => Math.abs(x - level * ramp) < 1e-6)).toBe(true);
    }
  });

  it('puts a vertex on the ridge where a road cuts across a convex corner', () => {
    // Crossing the corner at (0, 0) diagonally, 3m in: the ground rises up one bank and
    // down the other, and the top of that is on the corner's bisector, the line x = z.
    const terrain = wood();
    const along = breaksFor(terrain, [-2, 8], [8, -2]);
    expect(along.some((t) => Math.abs(t - 0.5) < 1e-9)).toBe(true);
  });

  it('sees a corner behind a ring that repeats its first vertex to close itself', () => {
    const closed = [...square(40), { x: 0, z: 0 }];
    const along = breaksFor(wood(closed), [-2, 8], [8, -2]);
    expect(along.some((t) => Math.abs(t - 0.5) < 1e-9)).toBe(true);
  });
});

describe('terrainIndexCandidatesInBox', () => {
  it('never wraps a box hanging off the index onto another row of cells', () => {
    // Two polygons: one in the first column of the second row, one in the last column of
    // the first. A box one column left of the extent, on the second row, keys (without the
    // range check) onto exactly that last column — the far side of the world.
    const near = { id: 'near', kind: 'grass', rings: [[{ x: 5, z: 45 }, { x: 15, z: 45 }, { x: 15, z: 55 }, { x: 5, z: 55 }]] };
    const far = { id: 'far', kind: 'grass', rings: [[{ x: 405, z: 5 }, { x: 415, z: 5 }, { x: 415, z: 15 }, { x: 405, z: 15 }]] };
    const terrain = computeTerrainClearance([near, far]);
    const index = buildTerrainIndex(terrain);
    expect(index.columns).toBe(11);
    // The overlap test would throw the far polygon out again, so the answers alone cannot
    // tell a wrapped key from none: what the range check keeps out is the lookup itself.
    const lookups = vi.spyOn(index.cells, 'get');
    expect([...terrainIndexCandidatesInBox(-30, -20, 45, 55, index)]).toEqual([]);
    expect(lookups).not.toHaveBeenCalled();
    expect([...terrainIndexCandidatesInBox(-30, 10, 45, 55, index)]).toEqual([terrain[0]]);
    expect(lookups.mock.calls.map(([key]) => key)).toEqual([index.columns]);
  });

  it('hands each polygon back once however many cells the box covers', () => {
    const terrain = computeTerrainClearance([area('big', 'grass', 150)]);
    const index = buildTerrainIndex(terrain);
    expect(terrainIndexCandidatesInBox(0, 150, 0, 150, index)).toHaveLength(1);
  });

  it('finds the district-sized polygons too big to file exactly where a scan of all of them would', () => {
    // Too big for the fine grid, so these are the unfiled ones, and big enough to span
    // several of the coarse cells kept for them.
    const blankets = [
      { id: 'west', kind: 'residential', rings: [[{ x: -900, z: -700 }, { x: 300, z: -700 }, { x: 300, z: 600 }, { x: -900, z: 600 }]] },
      { id: 'east', kind: 'residential', rings: [[{ x: 700, z: 100 }, { x: 2_100, z: 100 }, { x: 2_100, z: 1_900 }, { x: 700, z: 1_900 }]] },
      { id: 'strip', kind: 'grass', rings: [[{ x: -1_000, z: 900 }, { x: 2_000, z: 900 }, { x: 2_000, z: 960 }, { x: -1_000, z: 960 }]] },
    ];
    const terrain = computeTerrainClearance(blankets);
    const index = buildTerrainIndex(terrain);
    expect(index.everywhere).toHaveLength(3);
    const boxes: [number, number, number, number][] = [
      [-50, 10, -50, 10], [250, 800, 50, 950], [-3_000, -2_000, 0, 10], [-3_000, 5_000, -3_000, 5_000],
      [2_090, 2_200, 1_890, 2_000], [1_000, 1_010, 930, 940],
    ];
    for (const [minX, maxX, minZ, maxZ] of boxes) {
      const found = [...terrainIndexCandidatesInBox(minX, maxX, minZ, maxZ, index)];
      const expected = terrain.filter((bounds) => bounds.maxX >= minX && bounds.minX <= maxX && bounds.maxZ >= minZ && bounds.minZ <= maxZ);
      expect(found).toHaveLength(expected.length);
      expect(new Set(found)).toEqual(new Set(expected));
    }
    // And a ground query answers exactly what a scan of the whole set does, on the
    // blankets, between them, and off the index altogether.
    for (let x = -1_200; x <= 2_400; x += 97) {
      for (let z = -900; z <= 2_100; z += 89) {
        expect(terrainHeightAtXZIndexed(x, z, index)).toBe(terrainHeightAt({ x, z }, terrain));
        expect(terrainEnvelopeHeightAtXZIndexed(x, z, index)).toBeGreaterThanOrEqual(terrainHeightAt({ x, z }, terrain));
      }
    }
  });
});

describe('ground under a many-sided polygon', () => {
  it('answers exactly what walking every edge answers', () => {
    // A 64-sided wavy wood, big enough that its outline is skipped a run of edges at a time.
    const ring = Array.from({ length: 64 }, (_, vertex) => {
      const angle = (vertex / 64) * Math.PI * 2;
      const radius = 40 + 6 * Math.sin(angle * 5);
      return { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius };
    });
    const terrain = computeTerrainClearance([{ id: 'wavy', kind: 'wood', rings: [ring] }]);
    const { height, ramp } = terrain[0];
    const walked = (x: number, z: number) => {
      let inside = false;
      for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
        const a = ring[index];
        const b = ring[previous];
        if (((a.z > z) !== (b.z > z)) && x < ((b.x - a.x) * (z - a.z)) / ((b.z - a.z) || Number.EPSILON) + a.x) inside = !inside;
      }
      if (!inside) return 0;
      let best = ramp;
      for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
        const a = ring[previous];
        const b = ring[index];
        const ex = b.x - a.x;
        const ez = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / (ex * ex + ez * ez)));
        best = Math.min(best, Math.hypot(x - (a.x + ex * t), z - (a.z + ez * t)));
      }
      return height * terrainRampProfile(best / ramp);
    };
    for (let x = -50; x <= 50; x += 1.7) {
      for (let z = -50; z <= 50; z += 1.3) {
        expect(terrainHeightAt({ x, z }, terrain)).toBeCloseTo(walked(x, z), 9);
      }
    }
  });
});

describe('terrainEnvelopeHeightAtXZIndexed', () => {
  it('never stands below the solved ground, and above it where the drawn bank does', () => {
    const terrain = computeTerrainClearance([{ id: 'wood-a', kind: 'wood', rings: [square(40)] }]);
    const index = buildTerrainIndex(terrain);
    const { ramp, height } = terrain[0];
    let above = 0;
    for (let x = -2; x <= 22; x += 0.1) {
      const solved = terrainHeightAtXZIndexed(x, 20, index);
      const envelope = terrainEnvelopeHeightAtXZIndexed(x, 20, index);
      expect(envelope).toBeGreaterThanOrEqual(solved - 1e-12);
      above = Math.max(above, envelope - solved);
    }
    expect(above).toBeGreaterThan(0.03 * height);
    expect(terrainEnvelopeHeightAtXZIndexed(ramp + 5, 20, index)).toBeCloseTo(height, 12);
  });
});
