import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';

import { carriedOnDecks, createDeckSheetCache, footwayDeckWays, paintSlopes, planDeckSheetsJob, type DeckFootway, type DeckSheetCache, type DeckWay } from '@/world/roads/bridgeDecks';
import { RAILING_NEED_LIFT } from '@/world/roads/bridgeRailings';
import { SLOPE_ON_ROAD_WEIGHT, SLOPE_WEIGHT } from '@/world/roads/roadStyle';
import { buildSidewalkIndex, KERB_HEIGHT } from '@/world/roads/sidewalks';
import type { LocalPoint } from '@/world/types';

function plan(ways: DeckWay[], footways: DeckFootway[] = [], cache?: DeckSheetCache, slopeAt?: (x: number, z: number) => boolean, roadAt?: (x: number, z: number) => boolean, pavedAt?: (x: number, z: number) => boolean) {
  const job = planDeckSheetsJob(ways, { footways, cache, slopeAt, roadAt, pavedAt });
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** A level deck way `height` up, `lift` off the ground. */
const deck = (id: string, points: LocalPoint[], height: number, lift = height, width = 10): DeckWay => ({
  road: { id, kind: 'primary', width, structure: 'bridge', points },
  points,
  heightAt: () => height,
  liftAt: () => lift,
  thicknessAt: () => 0.4,
});

/** Whether any triangle of the geometry facing up covers (x, z), and the height there. */
function topAt(geometry: THREE.BufferGeometry, x: number, z: number): number | null {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  let best: number | null = null;
  for (let at = 0; at < index.count; at += 3) {
    const [a, b, c] = [index.getX(at), index.getX(at + 1), index.getX(at + 2)];
    const det = (position.getZ(b) - position.getZ(c)) * (position.getX(a) - position.getX(c))
      + (position.getX(c) - position.getX(b)) * (position.getZ(a) - position.getZ(c));
    if (Math.abs(det) < 1e-9) continue;
    const u = ((position.getZ(b) - position.getZ(c)) * (x - position.getX(c)) + (position.getX(c) - position.getX(b)) * (z - position.getZ(c))) / det;
    const v = ((position.getZ(c) - position.getZ(a)) * (x - position.getX(c)) + (position.getX(a) - position.getX(c)) * (z - position.getZ(c))) / det;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const y = u * position.getY(a) + v * position.getY(b) + (1 - u - v) * position.getY(c);
    if (best === null || y > best) best = y;
  }
  return best;
}

describe('deck sheets', () => {
  it('makes two carriageways side by side one deck, railed round its outside only', () => {
    // Kerbs 3m apart.
    const sheets = plan([
      deck('east', [{ x: -60, z: 0 }, { x: 60, z: 0 }], 6),
      deck('west', [{ x: 60, z: 13 }, { x: -60, z: 13 }], 6),
    ]);
    expect(sheets).toHaveLength(1);
    const [sheet] = sheets;
    expect(sheet.ways.map((way) => way.road.id).sort()).toEqual(['east', 'west']);
    // The seam between them is deck, at the decks' height, with a slab under it.
    expect(topAt(sheet.geometry, 0, 6.5)).toBeCloseTo(6, 2);
    expect(sheet.heightAt(0, 6.5)).toBeCloseTo(6, 6);
    sheet.geometry.computeBoundingBox();
    expect(sheet.geometry.boundingBox!.min.y).toBeCloseTo(5.6, 2);
    // The surface physics is given is the top, in pairs of triangles.
    expect(sheet.surface.length % 18).toBe(0);
    expect(sheet.surface.length).toBeGreaterThan(0);
    // The parapet's line runs round the outside: nothing of it down the middle.
    const rail = sheet.railingLines.flat();
    expect(rail.length).toBeGreaterThan(8);
    expect(rail.filter((point) => point.z > 1 && point.z < 12 && Math.abs(point.x) < 50)).toEqual([]);
    expect(rail.some((point) => point.z < -4)).toBe(true);
    expect(rail.some((point) => point.z > 17)).toBe(true);
    for (const point of rail) expect(point.lift).toBeGreaterThanOrEqual(RAILING_NEED_LIFT);
  });

  it('leaves two level bridges with an open gap between them two, and paves nothing across it', () => {
    // Kerbs 4.3m apart at one end and 8m at the other: the closing would fill the near end.
    const sheets = plan([
      deck('east', [{ x: -60, z: 0 }, { x: 60, z: 0 }], 6),
      deck('west', [{ x: 60, z: 18 }, { x: -60, z: 14.3 }], 6),
    ]);
    expect(sheets).toHaveLength(2);
    for (const sheet of sheets) expect(topAt(sheet.geometry, -50, 7.2)).toBeNull();
  });

  it('turns the slab\'s sides and underside away from the sky, where the shader draws concrete, kept or not', () => {
    const cache = createDeckSheetCache();
    const ways = () => [deck('span', [{ x: -60, z: 0 }, { x: 60, z: 0 }], 6)];
    for (const [sheet] of [plan(ways(), [], cache), plan(ways(), [], cache)]) {
      const { geometry } = sheet;
      const normal = geometry.getAttribute('normal');
      const paint = geometry.getAttribute('aRoadPaint');
      let tops = 0;
      let undersides = 0;
      let walls = 0;
      for (let vertex = 0; vertex < normal.count; vertex += 1) {
        // One shade throughout: concrete or asphalt is the normal's to say (roadStyle.ts).
        expect(paint.getZ(vertex)).toBe(1);
        const y = normal.getY(vertex);
        if (y > 0.9) tops += 1;
        else if (y < -0.9) undersides += 1;
        else if (Math.abs(y) < 0.3) walls += 1;
        else throw new Error(`a slab face neither up, down nor across: normal y ${y}`);
      }
      expect(tops).toBeGreaterThan(0);
      expect(undersides).toBeGreaterThan(0);
      expect(walls).toBeGreaterThan(0);
    }
  });

  it('rails a long bridge end to end however low it lies, and leaves a culvert bare', () => {
    const pair = (length: number) => plan([
      deck('east', [{ x: -length / 2, z: 0 }, { x: length / 2, z: 0 }], 0.6, 0.5, 6),
      deck('west', [{ x: length / 2, z: 13 }, { x: -length / 2, z: 13 }], 0.6, 0.5, 6),
    ]);
    const long = pair(120).flatMap((sheet) => sheet.railingLines.flat());
    expect(long.length).toBeGreaterThan(0);
    for (const point of long) expect(point.lift).toBeGreaterThanOrEqual(RAILING_NEED_LIFT);
    const short = pair(10).flatMap((sheet) => sheet.railingLines.flat());
    expect(short.filter((point) => point.lift >= RAILING_NEED_LIFT)).toEqual([]);
  });

  it('slopes a low deck\'s sides down to the ground, for wheels too, and walls a high one\'s', () => {
    const ramp = (height: number): DeckWay => ({
      ...deck('ramp', [{ x: -30, z: 0 }, { x: 30, z: 0 }], height), road: { id: 'ramp', kind: 'primary_link', width: 10, points: [{ x: -30, z: 0 }, { x: 30, z: 0 }] },
    });
    const [low] = plan([ramp(0.3)]);
    // Half a metre out from the kerb the slope is part of the way down, and it ends in the ground.
    const beside = topAt(low.geometry, 0, 5.5)!;
    expect(beside).toBeGreaterThan(0.05);
    expect(beside).toBeLessThan(0.25);
    low.geometry.computeBoundingBox();
    expect(low.geometry.boundingBox!.min.y).toBeLessThan(0);
    expect(low.geometry.boundingBox!.max.z).toBeLessThan(7);
    const zs = low.surface.filter((_, index) => index % 3 === 2);
    expect(Math.max(...zs)).toBeGreaterThan(5.5);
    expect(low.surface.length % 18).toBe(0);

    // Nor where it is told a pavement comes up to it, from the cache or not.
    const cache = createDeckSheetCache();
    for (const [slopes, side] of [[true, 5.5], [false, 5.1], [true, 5.5]] as const) {
      const [sheet] = plan([ramp(0.3)], [], cache, () => slopes);
      sheet.geometry.computeBoundingBox();
      if (slopes) expect(sheet.geometry.boundingBox!.max.z).toBeGreaterThan(side);
      else expect(sheet.geometry.boundingBox!.max.z).toBeLessThan(side);
    }

    const [high] = plan([ramp(1.5)]);
    high.geometry.computeBoundingBox();
    expect(high.geometry.boundingBox!.max.z).toBeCloseTo(5, 1);
  });

  it('lays the slope of a low deck in gravel, and in asphalt where it lands on a road', () => {
    const [sheet] = plan([{
      ...deck('ramp', [{ x: -30, z: 0 }, { x: 30, z: 0 }], 0.3), road: { id: 'ramp', kind: 'primary_link', width: 10, points: [{ x: -30, z: 0 }, { x: 30, z: 0 }] },
    }]);
    paintSlopes(sheet, (_x, z) => z > 0);
    const position = sheet.geometry.getAttribute('position');
    const paint = sheet.geometry.getAttribute('aRoadPaint');
    const weightsOf = (side: number) => new Set([...sheet.slopeFeet.keys()]
      .filter((at) => Math.abs(position.getX(at)) < 20 && position.getZ(at) * side > 4).map((at) => paint.getX(at)));
    expect([...weightsOf(1)]).toEqual([Math.fround(SLOPE_ON_ROAD_WEIGHT)]);
    expect([...weightsOf(-1)]).toEqual([SLOPE_WEIGHT]);
    // The deck itself is asphalt.
    for (let at = 0; at < position.count; at += 1) if (!sheet.slopeFeet.has(at)) expect(paint.getX(at)).toBe(0);
  });

  it('keeps a footway in the deck it runs along where the last of it is half a metre off', () => {
    // Slussen's: level with the street all the way but for its last few metres.
    const footway: DeckWay = {
      ...deck('footway', [{ x: -60, z: 7 }, { x: 60, z: 7 }], 6, 6, 2), footway: true,
      heightAt: (along) => 6 + Math.max(0, along - 115) * 0.1,
    };
    expect(plan([deck('street', [{ x: -60, z: 0 }, { x: 60, z: 0 }], 6), footway])).toHaveLength(1);
  });

  it('gives decks that carry each other on one railing, whichever comes first', () => {
    const far = deck('b-far', [{ x: 0, z: 0 }, { x: 60, z: 0 }], 6.25);
    const near = deck('a-near', [{ x: -60, z: 0 }, { x: 0, z: 0 }], 6);
    // Kept out of one sheet by a way that passes over the one and beside the other.
    const over = deck('over', [{ x: -30, z: -60 }, { x: -30, z: 60 }], 12);
    for (const ways of [[far, near, over], [over, near, far]]) {
      const leads = plan(ways).filter((sheet) => sheet.ways.some((way) => way.road.id !== 'over')).map((sheet) => sheet.lead.id);
      expect(new Set(leads)).toEqual(new Set(['a-near']));
    }
  });

  it('keeps a way apart from one it crosses over', () => {
    const sheets = plan([
      deck('low', [{ x: -60, z: 0 }, { x: 60, z: 0 }], 2),
      deck('high', [{ x: 0, z: -60 }, { x: 0, z: 60 }], 8),
    ]);
    expect(sheets).toHaveLength(2);
    const low = sheets.find((sheet) => sheet.ways[0].road.id === 'low')!;
    const high = sheets.find((sheet) => sheet.ways[0].road.id === 'high')!;
    expect(topAt(low.geometry, 0, 0)).toBeCloseTo(2, 2);
    expect(topAt(high.geometry, 0, 0)).toBeCloseTo(8, 2);
  });

  it('never joins two ways that pass one over the other, whatever joins each to a third', () => {
    // A ramp leaves the low road at its height and loops round to cross over it.
    const ramp: DeckWay = {
      ...deck('ramp', [{ x: 40, z: 6 }, { x: 80, z: 30 }, { x: 40, z: 60 }, { x: 0, z: 30 }, { x: 0, z: -30 }], 2),
      heightAt: (along) => 2 + Math.min(6, along / 20),
      liftAt: (along) => 2 + Math.min(6, along / 20),
    };
    const sheets = plan([deck('low', [{ x: -60, z: 0 }, { x: 60, z: 0 }], 2), ramp]);
    expect(sheets).toHaveLength(2);
  });

  it('falls smoothly from one way to the next across the seam between them', () => {
    const sheets = plan([
      deck('east', [{ x: -60, z: 0 }, { x: 60, z: 0 }], 6),
      deck('west', [{ x: 60, z: 13 }, { x: -60, z: 13 }], 6.25),
    ]);
    expect(sheets).toHaveLength(1);
    const { heightAt } = sheets[0];
    // Each way's own height down its middle, to within a centimetre...
    expect(heightAt(0, 0)).toBeCloseTo(6, 1);
    expect(heightAt(0, 13)).toBeCloseTo(6.25, 1);
    // ...half way between them in the middle of the seam, and no step on the way across.
    expect(heightAt(0, 6.5)).toBeCloseTo(6.125, 2);
    let last = heightAt(0, 0);
    for (let z = 0.25; z <= 13; z += 0.25) {
      const here = heightAt(0, z);
      expect(here - last).toBeGreaterThanOrEqual(-1e-9);
      expect(here - last).toBeLessThan(0.05);
      last = here;
    }
  });

  it('lays its top on the heights it blends across a seam, not straight from kerb to kerb', () => {
    // Two carriageways sampled as profiles are, a little apart and one of them climbing.
    // Their cells (one each for every other stretch) cancel where they overlap over the
    // seam, and pieces ran from one way's kerb to the other's: taken for planes, they stood
    // more than a metre off the heights between, as at Tegelbacken (with ways further apart
    // than are one sheet since 2026-12-15).
    const line = (z: number, from: number, to: number, stretches: number): LocalPoint[] => Array.from(
      { length: stretches + 1 },
      (_, index) => ({ x: from + ((to - from) * index) / stretches, z }),
    );
    const west: DeckWay = { ...deck('west', line(13, 60, -60, 37), 6.1), heightAt: (along) => 6.1 + along * 0.0015 };
    const [sheet, ...others] = plan([deck('east', line(0, -60, 60, 30), 6), west]);
    expect(others).toHaveLength(0);
    // The physics surface, which is the top's triangles.
    const surfaceAt = (x: number, z: number): number | null => {
      const t = sheet.surface;
      let best: number | null = null;
      for (let at = 0; at < t.length; at += 9) {
        const det = (t[at + 5] - t[at + 8]) * (t[at] - t[at + 6]) + (t[at + 6] - t[at + 3]) * (t[at + 2] - t[at + 8]);
        if (Math.abs(det) < 1e-10) continue;
        const u = ((t[at + 5] - t[at + 8]) * (x - t[at + 6]) + (t[at + 6] - t[at + 3]) * (z - t[at + 8])) / det;
        const v = ((t[at + 8] - t[at + 2]) * (x - t[at + 6]) + (t[at] - t[at + 6]) * (z - t[at + 8])) / det;
        if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
        const y = u * t[at + 1] + v * t[at + 4] + (1 - u - v) * t[at + 7];
        if (best === null || y > best) best = y;
      }
      return best;
    };
    let worst = 0;
    for (let x = -50; x <= 50; x += 5) {
      for (let z = -4; z <= 17; z += 0.5) {
        const top = surfaceAt(x, z);
        expect(top).not.toBeNull();
        worst = Math.max(worst, Math.abs(top! - sheet.heightAt(x, z)));
      }
    }
    expect(worst).toBeLessThan(0.15);
  });

  it('stands on a way\'s own height behind the joint it carries on from, not held up to the end before it', () => {
    // Level to x=0, then falling 1 in 10.
    const falling: DeckWay = { ...deck('falls', [{ x: 0, z: 0 }, { x: 60, z: 0 }], 10), heightAt: (along) => 10 - along / 10 };
    const [sheet] = plan([
      { ...deck('rises', [{ x: -60, z: 0 }, { x: 0, z: 0 }], 10), heightAt: (along) => 16 - along / 10 },
      falling,
    ]);
    for (const x of [1, 3, 5, 8]) expect(sheet.heightAt(x, 0)).toBeCloseTo(10 - x / 10, 2);
  });

  it('paves a scrap of a gap between two level ways, and leaves one that is as large as a yard', () => {
    // Two ways parting from one point and meeting again, `gap` between their kerbs midway.
    const round = (gap: number) => {
      const bow = (sign: number) => [{ x: -60, z: 0 }, { x: -14, z: 0 }, { x: -5, z: sign * (5 + gap / 2) }, { x: 5, z: sign * (5 + gap / 2) }, { x: 14, z: 0 }, { x: 60, z: 0 }];
      return plan([deck('one', bow(-1), 8), deck('two', bow(1), 8)]);
    };
    const [scrap] = round(7);
    expect(topAt(scrap.geometry, 0, 0)).toBeCloseTo(8, 6);
    const [yard] = round(30);
    expect(topAt(yard.geometry, 0, 0)).toBeNull();
  });

  it('makes level bridges with other decks in the gap between them one deck', () => {
    // As at Gullmarsplan: a ramp outside either carriageway, 9 m apart, and the two
    // carriageways between them a hand apart. Kept from each other, the ramps kept the
    // carriageways two decks as well, with a slot between them.
    const along = (z: number): LocalPoint[] => [{ x: -60, z }, { x: 60, z }];
    const ways = [deck('in', along(0), 6, 6, 4), deck('a', along(4.2), 6, 6, 4), deck('b', along(8.8), 6, 6, 4), deck('out', along(13), 6, 6, 4)];
    const sheets = plan(ways);
    expect(sheets).toHaveLength(1);
    expect(topAt(sheets[0].geometry, 0, 6.5)).toBeCloseTo(6, 2);
    // With nothing between them they are two bridges still.
    expect(plan([ways[0], ways[2]])).toHaveLength(2);
  });

  it('makes two decks one for as long as they are level, though the one passes under the other further on', () => {
    // Side by side for 90 m, a hand apart; then the one dives and crosses below.
    const main = deck('main', [{ x: -100, z: 0 }, { x: 150, z: 0 }], 12, 12, 9);
    const line = [{ x: -100, z: 9.2 }, { x: -10, z: 9.2 }, { x: 30, z: 9 }, { x: 70, z: 0 }, { x: 110, z: -20 }];
    const falling = (at: number) => 12 - Math.max(0, Math.min(5, (at - 90) * 0.08));
    const sheets = plan([main, { ...deck('under', line, 12, 12, 9), heightAt: falling, liftAt: falling }]);
    const beside = sheets.filter((sheet) => topAt(sheet.geometry, -60, 4.6) !== null);
    expect(beside).toHaveLength(1);
    expect(beside[0].ways.map((way) => way.road.id).sort()).toEqual(['main', 'under']);
    // Where they cross they are two, each at its own height.
    const heights = sheets.map((sheet) => topAt(sheet.geometry, 70, 0)).filter((height) => height !== null).sort((a, b) => a - b);
    expect(heights).toHaveLength(2);
    expect(heights[1] - heights[0]).toBeGreaterThan(3);
  });

  it('keeps two carriageways whose heights do not line up as decks of their own', () => {
    // A metre apart: blended, the deck tilted one in thirteen across its width.
    const sheets = plan([
      deck('east', [{ x: -60, z: 0 }, { x: 60, z: 0 }], 6),
      deck('west', [{ x: 60, z: 13 }, { x: -60, z: 13 }], 7),
    ]);
    expect(sheets).toHaveLength(2);
  });

  describe('a slip road that leaves a deck and falls beside it', () => {
    // Level with the motorway for 60 m, a metre from its kerb, then down 8 m in 100.
    const line = (z: number): LocalPoint[] => Array.from({ length: 61 }, (_, index) => ({ x: -150 + index * 5, z }));
    const main = () => deck('main', line(0), 12, 12, 12);
    const down = (along: number) => 12 - Math.max(0, Math.min(8, (along - 60) * 0.08));
    const slip = (): DeckWay => ({ ...deck('slip', line(10), 12, 12, 6), heightAt: down, liftAt: down });
    /** The steepest a sheet's top is across the ways, which run along x. */
    const steepestAcross = (surface: number[]) => {
      let worst = 0;
      for (let at = 0; at < surface.length; at += 9) {
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = surface.slice(at, at + 9);
        const plan = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        if (Math.abs(plan) < 0.05) continue;
        worst = Math.max(worst, Math.abs(((by - ay) * (cx - ax) - (bx - ax) * (cy - ay)) / plan));
      }
      return worst;
    };

    it('is one deck with it while the two are level, and one of its own from there', () => {
      const sheets = plan([main(), slip()]);
      expect(sheets).toHaveLength(2);
      const [joined, own] = sheets[0].ways.length === 2 ? sheets : [sheets[1], sheets[0]];
      expect(joined.ways.map((way) => way.road.id).sort()).toEqual(['main', 'slip']);
      expect(own.ways.map((way) => way.road.id)).toEqual(['slip']);
      // The slip road's, end to end: the one stretch from where the other stops.
      const cut = own.ways[0].stretch!.from;
      expect(joined.ways.find((way) => way.road.id === 'slip')!.stretch!.to).toBe(cut);
      expect(cut).toBeGreaterThan(50);
      expect(cut).toBeLessThan(75);
      // Not stretched from one to the other, as the one sheet was at four in five.
      for (const sheet of sheets) expect(steepestAcross(sheet.surface)).toBeLessThan(0.15);
      expect(topAt(joined.geometry, 100, 0)).toBeCloseTo(12, 1);
      expect(topAt(own.geometry, 100, 10)).toBeCloseTo(4, 1);
    });

    it('has no step along it where the one deck hands it to the other, and no parapet across', () => {
      const sheets = plan([main(), slip()]);
      const top = (x: number, z: number) => Math.max(...sheets.map((sheet) => topAt(sheet.geometry, x, z) ?? -Infinity));
      const cut = -150 + sheets.flatMap((sheet) => sheet.ways).find((way) => way.stretch?.cutStart)!.stretch!.from;
      for (const z of [8, 10, 12]) {
        for (let x = cut - 20; x < cut + 20; x += 0.5) expect(Math.abs(top(x + 0.5, z) - top(x, z))).toBeLessThan(0.08);
      }
      const across = sheets.flatMap((sheet) => sheet.railingLines.flat())
        .filter((point) => Math.abs(point.x - cut) < 0.45 && point.z > 7.5 && point.z < 12.5);
      // Along the edges, right up to the cut from either side: none turns across the road.
      expect(across.length).toBeGreaterThan(0);
      for (const point of across) expect(Math.abs(point.z - 10)).toBeGreaterThan(1);
    });

    it('has no wall across the road at the cut, and the deck run on under the other instead', () => {
      const sheets = plan([main(), slip()]);
      const cut = -150 + sheets.flatMap((sheet) => sheet.ways).find((way) => way.stretch?.cutStart)!.stretch!.from;
      let tongues = 0;
      for (const { geometry } of sheets) {
        const position = geometry.getAttribute('position');
        const normal = geometry.getAttribute('normal');
        const index = geometry.getIndex()!;
        for (let at = 0; at < index.count; at += 3) {
          const corners = [0, 1, 2].map((corner) => index.getX(at + corner));
          const mean = (of: (vertex: number) => number) => (of(corners[0]) + of(corners[1]) + of(corners[2])) / 3;
          const z = mean((vertex) => position.getZ(vertex));
          if (corners.some((vertex) => Math.abs(position.getX(vertex) - cut) > 0.5) || z < 8 || z > 12) continue;
          // Lit as a floor, so drawn as asphalt: a wall is drawn as concrete.
          expect(Math.abs(mean((vertex) => normal.getY(vertex)))).toBeGreaterThan(0.9);
          tongues += 1;
        }
      }
      expect(tongues).toBeGreaterThan(0);
    });

    it('gives physics the deck run on at the cut too, so no wheel falls through the line', () => {
      const sheets = plan([main(), slip()]);
      const cut = -150 + sheets.flatMap((sheet) => sheet.ways).find((way) => way.stretch?.cutStart)!.stretch!.from;
      // Each sheet by itself reaches in under the other.
      for (const { surface } of sheets) {
        const xs = surface.filter((_, at) => at % 3 === 0 && Math.abs(surface[at + 2] - 10) < 3.1 && Math.abs(surface[at] - cut) < 0.6);
        expect(Math.max(...xs) - cut).toBeGreaterThanOrEqual(-1e-6);
        expect(Math.min(...xs) - cut).toBeLessThanOrEqual(1e-6);
        expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.35);
      }
    });

    it('leaves no wedge open on the outside of a bend where one deck runs on into another', () => {
      const turn = (10 * Math.PI) / 180;
      const on = (along: number, across: number) => ({ x: along * Math.cos(turn) - across * Math.sin(turn), z: along * Math.sin(turn) + across * Math.cos(turn) });
      // The spur is level with the second and passes over the first: the two are two sheets.
      const spur = [on(80, -10), on(30, -10), { x: 0, z: -30 }, { x: -40, z: -20 }, { x: -50, z: 20 }];
      const climbing = (along: number) => 6 + Math.max(0, Math.min(6, (along - 50) * 0.2));
      const [before, after] = [[{ x: -80, z: 0 }, { x: 0, z: 0 }], [on(0, 0), on(80, 0)]];
      const sheets = plan([
        { ...deck('first', before, 6), sidewalks: [before] },
        { ...deck('second', after, 6), sidewalks: [after] },
        { ...deck('spur', spur, 6, 6, 6), heightAt: climbing, liftAt: climbing },
      ]);
      const sheetOf = (id: string) => sheets.find((sheet) => sheet.ways.some((way) => way.road.id === id))!;
      expect(sheetOf('first')).not.toBe(sheetOf('second'));
      const covers = (surface: number[], x: number, z: number) => {
        for (let at = 0; at < surface.length; at += 9) {
          const [ax, , az, bx, , bz, cx, , cz] = surface.slice(at, at + 9);
          const sides = [(bx - ax) * (z - az) - (bz - az) * (x - ax), (cx - bx) * (z - bz) - (cz - bz) * (x - bx), (ax - cx) * (z - cz) - (az - cz) * (x - cx)];
          if (sides.every((side) => side >= -1e-9) || sides.every((side) => side <= 1e-9)) return true;
        }
        return false;
      };
      const holes: string[] = [];
      for (let z = -4.8; z < 4.8; z += 0.2) {
        for (let x = -1.5; x < 1.5; x += 0.05) {
          if (![sheetOf('first'), sheetOf('second')].some((sheet) => covers(sheet.surface, x, z))) holes.push(`${x.toFixed(2)},${z.toFixed(1)}`);
        }
      }
      expect(holes).toEqual([]);
      // Nor in the sidewalk round it, where it was a dark slot across the paving.
      const walk = buildSidewalkIndex(sheets.flatMap((sheet) => (sheet.sidewalk ? [sheet.sidewalk] : [])));
      for (const z of [-5.3, -6, -6.8]) for (let x = -1.5; x < 1.5; x += 0.05) if (walk.topAt(x, z) === null) holes.push(`${x.toFixed(2)},${z}`);
      expect(holes).toEqual([]);
    });

    it('is planned the same again out of the cache', () => {
      const cache = createDeckSheetCache();
      const first = plan([main(), slip()], [], cache);
      const again = plan([main(), slip()], [], cache);
      expect(again.map((sheet) => sheet.surface)).toEqual(first.map((sheet) => sheet.surface));
      expect(cache.sheets.size).toBe(2);
    });
  });

  describe('a ramp that comes round beside its own start', () => {
    // Out along z = 0, round a half circle, and back a metre from its own kerb, falling 6 in 100.
    const RADIUS = 3.5;
    const out = (length: number): LocalPoint[] => Array.from({ length: length / 5 + 1 }, (_, index) => ({ x: index * 5, z: 0 }));
    const round = (length: number): LocalPoint[] => [
      ...out(length),
      ...Array.from({ length: 11 }, (_, index) => {
        const turn = ((index + 1) / 12) * Math.PI;
        return { x: length + RADIUS * Math.sin(turn), z: RADIUS * (1 - Math.cos(turn)) };
      }),
      ...out(length).reverse().map(({ x }) => ({ x, z: 2 * RADIUS })),
    ];
    const ramp = (length: number): DeckWay => ({ ...deck('ramp', round(length), 8, 8, 6), heightAt: (along) => 8 - along * 0.06, liftAt: (along) => 8 - along * 0.06 });

    it('is two decks, each at its own height, and no wall between', () => {
      const sheets = plan([ramp(40)]);
      expect(sheets).toHaveLength(2);
      const length = 80 + RADIUS * Math.PI;
      const tops = (x: number, z: number) => sheets.map((sheet) => topAt(sheet.geometry, x, z)).filter((y): y is number => y !== null);
      for (const x of [2, 10, 20]) {
        for (const z of [-2, 0, 2]) expect(Math.max(...tops(x, z))).toBeCloseTo(8 - x * 0.06, 1);
        for (const z of [5, 7, 9]) expect(Math.min(...tops(x, z))).toBeCloseTo(8 - (length - x) * 0.06, 0);
      }
      // Cut half way round, where it is furthest from itself, and driven over without a step.
      const cut = sheets.flatMap((sheet) => sheet.ways).find((way) => way.stretch?.cutStart)!.stretch!.from;
      expect(Math.abs(cut - length / 2)).toBeLessThan(4);
    });

    it('is one deck where it bends back at one height', () => {
      const level: DeckWay = { ...ramp(40), heightAt: () => 8, liftAt: () => 8 };
      expect(plan([level])).toHaveLength(1);
    });
  });

  it('does not chain two decks level nowhere into one by the ways between them', () => {
    // Two carriageways 5 m apart in height, and a ramp level with each at one end.
    const ramp: DeckWay = {
      ...deck('ramp', Array.from({ length: 41 }, (_, index) => ({ x: -100 + index * 5, z: 6.5 })), 10, 10, 3),
      heightAt: (along) => 10 + Math.max(0, Math.min(5, (along - 60) / 16)),
    };
    const sheets = plan([
      deck('low', [{ x: -100, z: 0 }, { x: 100, z: 0 }], 10, 10, 8),
      deck('high', [{ x: -100, z: 13 }, { x: 100, z: 13 }], 15, 15, 8),
      ramp,
    ]);
    const together = sheets.filter((sheet) => sheet.ways.some((way) => way.road.id === 'low') && sheet.ways.some((way) => way.road.id === 'high'));
    expect(together).toEqual([]);
  });

  it('joins two carriageways that each land on a ramp falling away from their end', () => {
    // Each deck's end compared with its own ramp a few metres down it stood apart by the
    // ramp's grade times the distance, and the bridge was two decks with a slit between.
    const ramp = (id: string, points: LocalPoint[]): DeckWay => ({
      ...deck(id, points, 6),
      heightAt: (along: number) => 6 - 0.06 * along,
      liftAt: (along: number) => 6 - 0.06 * along,
    });
    const sheets = plan([
      deck('east', [{ x: -60, z: 0 }, { x: 0, z: 0 }], 6),
      ramp('east-ramp', [{ x: 0, z: 0 }, { x: 60, z: 0 }]),
      deck('west', [{ x: 0, z: 13 }, { x: -60, z: 13 }], 6),
      ramp('west-ramp', [{ x: 0, z: 13 }, { x: 60, z: 13 }]),
    ]);
    expect(sheets).toHaveLength(1);
    expect(sheets[0].railingLines.flat().filter((point) => point.z > 1 && point.z < 12 && point.x < -5 && point.x > -55)).toEqual([]);
  });

  it('gives a ramp no slab and no parapet where it lies on the ground', () => {
    const points = [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 80, z: 0 }];
    const ramp: DeckWay = {
      road: { id: 'ramp', kind: 'primary', width: 10, points },
      points,
      heightAt: (along) => along * 0.05,
      liftAt: (along) => along * 0.05,
      thicknessAt: (along) => Math.min(0.4, along * 0.05 * 0.27),
    };
    const [sheet] = plan([ramp]);
    expect(topAt(sheet.geometry, 60, 0)).toBeCloseTo(3, 1);
    // Round the outline, the deck is off the ground only toward its far end.
    const rail = sheet.railingLines.flat();
    expect(rail.some((point) => point.lift >= RAILING_NEED_LIFT)).toBe(true);
    expect(rail.some((point) => point.lift < RAILING_NEED_LIFT)).toBe(true);
    for (const point of rail) if (point.x < 15) expect(point.lift).toBeLessThan(RAILING_NEED_LIFT);
    expect(plan([])).toEqual([]);
  });

  it('has an underside only where the slab is thick, so a ramp\'s foot casts no shadow on itself', () => {
    const points = [{ x: 0, z: 0 }, { x: 80, z: 0 }];
    const [sheet] = plan([{
      road: { id: 'ramp', kind: 'primary', width: 10, points }, points,
      heightAt: (along) => along * 0.05, liftAt: (along) => along * 0.05, thicknessAt: (along) => along * 0.005,
    }]);
    const position = sheet.geometry.getAttribute('position');
    const index = sheet.geometry.getIndex()!;
    const downAt: number[] = [];
    for (let at = 0; at < index.count; at += 3) {
      const [a, b, c] = [index.getX(at), index.getX(at + 1), index.getX(at + 2)];
      const up = (position.getZ(b) - position.getZ(a)) * (position.getX(c) - position.getX(a)) - (position.getX(b) - position.getX(a)) * (position.getZ(c) - position.getZ(a));
      if (up < -1e-3) downAt.push((position.getX(a) + position.getX(b) + position.getX(c)) / 3);
    }
    expect(downAt.length).toBeGreaterThan(0);
    expect(Math.min(...downAt)).toBeGreaterThan(50);
  });

  describe('sidewalks', () => {
    /** A 10m street deck 6m up from x = 0 to 80, bent a little at x = 40 so its outline
     * has corners mid-span, with a sidewalk along it from `from` to `to`. */
    const line = (from: number, to: number) => [{ x: from, z: 0 }, { x: 40, z: 0.6 }, { x: to, z: 0 }];
    const street = (from = 0, to = 80): DeckWay => ({
      ...deck('street', line(0, 80), 6),
      road: { id: 'street', kind: 'residential', width: 10, structure: 'bridge', points: line(0, 80) },
      sidewalks: [line(from, to)],
    });

    it('lays one outside each edge of a street deck\'s lanes, a kerb over it', () => {
      const [sheet] = plan([street()]);
      expect(sheet.sidewalk).not.toBeNull();
      const walk = buildSidewalkIndex([sheet.sidewalk!]);
      // Flat a kerb over the deck, which is that much wider than its lanes.
      for (const z of [6, 7.2, -5, -6.2]) expect(walk.topAt(30, z), `${z}`).toBeCloseTo(6 + KERB_HEIGHT, 6);
      for (const z of [7.2, -6.2]) expect(topAt(sheet.geometry, 30, z), `${z}`).toBeCloseTo(6, 6);
      // The lanes keep their whole width: the kerb is where the street's own is.
      for (const z of [0.3, 5.3, -4.4]) expect(walk.topAt(30, z), `${z}`).toBeNull();
      // The parapet stands on it, at the corners mid-span.
      const posts = sheet.railingLines.flat().filter((point) => Math.abs(point.x - 40) < 1);
      expect(posts.length).toBeGreaterThanOrEqual(2);
      for (const post of posts) expect(post.y).toBeCloseTo(6 + KERB_HEIGHT, 6);
    });

    it('starts square where the street leaves the ground, not round the deck\'s end', () => {
      // Off the ground from x = 20 on: the ground's sidewalk stops there (surfaceWays.ts).
      const [sheet] = plan([street(20, 80)]);
      const walk = buildSidewalkIndex([sheet.sidewalk!]);
      expect(walk.topAt(25, 6.4)).not.toBeNull();
      expect(walk.topAt(15, 6.4)).toBeNull();
      // And none across the deck's own round end at x = 80 either.
      expect(walk.topAt(82, 0)).toBeNull();
    });

    it('ends square where a pavement carries on, and further in where a road lies beside the end', () => {
      // On the ground, asphalt beside the end on the north side as far as x = 30: the gap
      // between two roads, not yet open.
      const roadAt = (x: number, z: number) => z > 5 && x < 30;
      const cache = createDeckSheetCache();
      // Landing: 0.4m off the ground.
      const landing = { ...street(20, 80), liftAt: () => 0.4 };
      const [open] = plan([landing], [], cache);
      const [closed] = plan([landing], [], cache, undefined, roadAt);
      const [before, after] = [open, closed].map((sheet) => buildSidewalkIndex([sheet.sidewalk!]));
      // Into its corners, on either side: rounded, each left a notch of deck.
      for (const z of [-6.55, -5.05, 6.9, 5.5]) expect(before.topAt(20.3, z), `${z}`).not.toBeNull();
      expect(after.topAt(20.3, -6.5)).not.toBeNull();
      expect(after.topAt(24, 6.4)).toBeNull();
      expect(after.topAt(28, 6.4)).toBeNull();
      expect(after.topAt(42, 6.5)).not.toBeNull();
      expect(closed.paved.length).toBeGreaterThan(0);
    });

    it('is whole to its end where the deck is still in the air, whatever lies on the ground under it', () => {
      const [sheet] = plan([street()], [], undefined, undefined, (x, z) => z > 5 && x < 30);
      const walk = buildSidewalkIndex([sheet.sidewalk!]);
      for (const x of [2, 10, 24]) expect(walk.topAt(x, 6.3), `${x}`).not.toBeNull();
    });

    it('comes in at a slant where it begins part way along', () => {
      // Landing, with asphalt beside it on the north side as far as x = 30.
      const [sheet] = plan([{ ...street(), liftAt: () => 0.4 }], [], undefined, undefined, (x, z) => z > 5 && x < 30);
      const walk = buildSidewalkIndex([sheet.sidewalk!]);
      // The first metre with any of it, by the lanes and by the railing.
      const from = (z: number) => Array.from({ length: 60 }, (_, step) => 10 + step).find((x) => walk.topAt(x, z) !== null)!;
      expect(from(5.7) + 2).toBeLessThan(from(7));
      expect(from(7) - from(5.7)).toBeLessThan(12);
    });

    it('begins square on the pavement of the street it lands on, with no railing across', () => {
      const way = { ...street(), liftAt: () => 0.4 };
      const roadAt = (x: number, z: number) => z > 5 && x < 30;
      const [slant] = plan([way], [], undefined, undefined, roadAt);
      const [square] = plan([way], [], undefined, undefined, roadAt, (x, z) => z > 5 && x < 40);
      const from = (sheet: typeof square, z: number) => {
        const walk = buildSidewalkIndex([sheet.sidewalk!]);
        return Array.from({ length: 60 }, (_, step) => 10 + step).find((x) => walk.topAt(x, z) !== null)!;
      };
      expect(from(square, 7)).toBeLessThanOrEqual(from(square, 5.7) + 1);
      expect(from(slant, 7)).toBeGreaterThan(from(square, 7) + 2);
      // Between kerb and railing nothing stands where the pavement begins.
      const start = from(square, 6);
      const across = square.railingLines.flatMap((points) => points.slice(1).map((b, index) => [points[index], b]))
        .filter(([a, b]) => Math.max(a.z, b.z) > 6.8 && Math.min(a.z, b.z) < 6 && Math.abs(a.x - start) < 3);
      expect(across).toEqual([]);
    });

    it('has no railing across where one deck\'s goes on as the next one\'s, in a bend as well', () => {
      // The spur is level with the second and passes over the first: the two are two sheets.
      const spur = [{ x: 80, z: -10 }, { x: 30, z: -10 }, { x: 0, z: -30 }, { x: -40, z: -20 }, { x: -50, z: 20 }];
      const climbing = (along: number) => 6 + Math.max(0, Math.min(6, (along - 50) * 0.2));
      for (const by of [0, 0.02, 0.04, 0.06, 0.08, 0.1]) {
        // Bending off at once: the outline has its corners a few centimetres off the cut.
        const bend = (to: number) => Array.from({ length: 41 }, (_, step) => ({ x: to * step * 2, z: by * Math.min(step, 4) ** 2 + by * 8 * Math.max(0, step - 4) }));
        const walked = (id: string, points: LocalPoint[]): DeckWay => ({ ...deck(id, points, 6), sidewalks: [points] });
        const sheets = plan([
          walked('first', bend(-1).reverse()), walked('second', bend(1)),
          { ...deck('spur', spur, 6, 6, 6), heightAt: climbing, liftAt: climbing },
        ]);
        expect(sheets.length).toBeGreaterThan(1);
        const across = sheets.flatMap((sheet) => sheet.railingLines).flatMap((points) => points.slice(1).map((b, index) => [points[index], b]))
          .filter(([a, b]) => Math.abs(a.x) < 1.5 && Math.abs(b.x) < 1.5 && Math.abs(a.z - b.z) > 1.5);
        expect(across, `${by}`).toEqual([]);
      }
    });

    it('lies along the outside of a bridge\'s two one-way carriageways, not between them', () => {
      // Kerbs 1m apart, each its own way, both with houses along them.
      const oneWay = (id: string, points: LocalPoint[]): DeckWay => ({
        ...deck(id, points, 6), road: { id, kind: 'residential', width: 10, structure: 'bridge', points, oneway: 1 }, sidewalks: [points],
      });
      const sheets = plan([
        oneWay('north', [{ x: 80, z: 0 }, { x: 0, z: 0 }]),
        oneWay('south', [{ x: 0, z: 11 }, { x: 80, z: 11 }]),
      ]);
      const walk = buildSidewalkIndex(sheets.flatMap((sheet) => (sheet.sidewalk ? [sheet.sidewalk] : [])));
      expect(walk.topAt(40, -6)).not.toBeNull();
      expect(walk.topAt(40, 17)).not.toBeNull();
      for (const z of [4.2, 5.2, 5.8, 6.8]) expect(walk.topAt(40, z), `${z}`).toBeNull();
    });

    it('goes on along the outside of both halves of a road where they run together', () => {
      const half = (id: string, points: LocalPoint[]): DeckWay => ({
        ...deck(id, points, 6, 6, 6), road: { id, kind: 'residential', width: 6, structure: 'bridge', points, oneway: 1 }, sidewalks: [points],
      });
      // Two one-way halves that part at x = 0, over each other for the first metres.
      const walk = buildSidewalkIndex(plan([
        half('north', [{ x: 60, z: -8 }, { x: 0, z: 0 }]),
        half('south', [{ x: 0, z: 0 }, { x: 60, z: 8 }]),
      ]).flatMap((sheet) => (sheet.sidewalk ? [sheet.sidewalk] : [])));
      for (const x of [4, 8, 16, 40]) for (const side of [1, -1]) expect(walk.topAt(x, side * ((x * 8) / 60 + 4)), `${x},${side}`).not.toBeNull();
    });

    it('goes on past the loops of ramps beside its bridge, which leave a hole between them', () => {
      const along = [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 80, z: 0 }, { x: 100, z: 0 }];
      const loop = [{ x: 20, z: 0 }, { x: 20, z: 25 }, { x: 80, z: 25 }, { x: 80, z: 0 }];
      const [sheet] = plan([{ ...deck('street', along, 6), sidewalks: [along] }, deck('loop', loop, 6, 6, 6)]);
      const walk = buildSidewalkIndex([sheet.sidewalk!]);
      for (const x of [5, 32, 50, 68, 95]) expect(walk.topAt(x, 6), `${x}`).not.toBeNull();
      // Open where the ramp comes in, and none round the ramp.
      expect(walk.topAt(20, 6)).toBeNull();
      expect(walk.topAt(50, 21)).toBeNull();
    });

    it('is not cut off by another deck beside it that leaves it room, and is by one that does not', () => {
      const rail = (z: number): DeckWay => {
        const points = [{ x: 0, z }, { x: 80, z }];
        return { ...deck('rail', points, 6), road: { id: 'rail', kind: 'secondary', width: 6, structure: 'bridge', points } };
      };
      const walkBeside = (z: number) => buildSidewalkIndex(plan([street(), rail(z)]).flatMap((sheet) => (sheet.sidewalk ? [sheet.sidewalk] : [])));
      // Kerbs 9m apart, as Hammarby's tram has it, and 1m.
      expect(walkBeside(17.6).topAt(30, 6.4)).not.toBeNull();
      expect(walkBeside(9.6).topAt(30, 5.9)).toBeNull();
      expect(walkBeside(9.6).topAt(30, -5.6)).not.toBeNull();
    });

    it('lays a short one only where it carries on at one of its ends', () => {
      const across = [{ x: 0, z: 0 }, { x: 18, z: 0 }];
      const short: DeckWay = { ...deck('short', across, 6), sidewalks: [across], liftAt: () => 0.4 };
      expect(plan([short])[0].sidewalk).not.toBeNull();
      // Asphalt beside its far end, as where a ramp comes in to a street at a slant.
      const [ramp] = plan([short], [], undefined, undefined, (x) => x > 14);
      const walk = buildSidewalkIndex([ramp.sidewalk!]);
      expect(walk.topAt(4, 5.4)).not.toBeNull();
      expect(walk.topAt(16, 5.4)).toBeNull();
      // And beside both: between two roads that meet it, from nowhere to nowhere.
      const [stub] = plan([short], [], undefined, undefined, (x) => x > 14 || x < 4);
      expect(stub.sidewalk).toBeNull();
      expect(stub.paved).toHaveLength(0);
    });

    it('goes on over a joint between two ways of the street, whatever road lies beside it there', () => {
      // A street 0.4 m up, cut in two at a tile's border, with asphalt beside the cut alone.
      const half = (id: string, from: number, to: number): DeckWay => {
        const along = [{ x: from, z: 0 }, { x: to, z: 0 }];
        return { ...deck(id, along, 6), sidewalks: [along], liftAt: () => 0.4 };
      };
      const [sheet] = plan([half('west', -60, 0), half('east', 0, 60)], [], undefined, undefined, (x) => Math.abs(x) < 6);
      const walk = buildSidewalkIndex([sheet.sidewalk!]);
      for (let x = -20; x <= 20; x += 2) for (const z of [-6.2, 6.2]) expect(walk.topAt(x, z), `${x},${z}`).not.toBeNull();
    });

    it('comes round the corner where a street joins a bridge, on both of them', () => {
      const across = [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 80, z: 0 }];
      const up = [{ x: 40, z: 0 }, { x: 40, z: 30 }, { x: 40, z: 60 }];
      // The street comes down from the bridge: level with it for its first metres only.
      const joins: DeckWay = { ...deck('up', up, 6), heightAt: (along) => 6 - Math.max(0, along - 14) * 0.08, sidewalks: [up] };
      const sheets = plan([{ ...deck('across', across, 6), sidewalks: [across] }, joins]);
      const walk = buildSidewalkIndex(sheets.flatMap((sheet) => (sheet.sidewalk ? [sheet.sidewalk] : [])));
      for (const side of [1, -1]) {
        for (const [x, z] of [[20, 6], [10, 6], [6.6, 6], [6, 6.6], [6, 10], [6, 30]]) {
          expect(walk.topAt(40 + side * x, z), `${side * x},${z}`).not.toBeNull();
        }
      }
      // And none across the street's mouth, nor a break in the other side of the bridge.
      expect(walk.topAt(40, 6)).toBeNull();
      expect(walk.topAt(40, -6)).not.toBeNull();
    });

    it('stays on its own part of a way that is cut where it climbs away from another', () => {
      // A slip road level beside the bridge for 60 m, and then up and away from it: two sheets,
      // the slip road cut between them. The one with its start had the pavement of all of it,
      // with no road there to take a height from, and it hung in spikes down to 0.
      const points = Array.from({ length: 41 }, (_, step) => ({ x: step * 5 - 60, z: 11 + Math.max(0, step * 5 - 60) ** 2 / 900 }));
      const climb = (along: number) => 20 + Math.max(0, along - 60) * 0.07;
      const sheets = plan([
        deck('main', [{ x: -60, z: 0 }, { x: 140, z: 0 }], 20, 20, 12),
        { ...deck('slip', points, 20, 20, 8), heightAt: climb, sidewalks: [points] },
      ]);
      expect(sheets.length).toBeGreaterThan(1);
      for (const sheet of sheets) {
        sheet.geometry.computeBoundingBox();
        expect(sheet.geometry.boundingBox!.min.y).toBeGreaterThan(19);
      }
    });

    it('lays none on a deck with no sidewalk, nor beside a footway on a deck of its own', () => {
      const [plain] = plan([deck('road', [{ x: 0, z: 0 }, { x: 80, z: 0 }], 6)]);
      expect(plain.sidewalk).toBeNull();
      // A footway mapped along the south edge: the north edge keeps its sidewalk.
      const [sheet] = plan([street()], [{ points: [{ x: 0, z: -7 }, { x: 80, z: -7 }], halfWidth: 1.5 }]);
      const walk = buildSidewalkIndex([sheet.sidewalk!]);
      expect(walk.topAt(40, 6.4)).not.toBeNull();
      expect(walk.topAt(40, -5.2)).toBeNull();
    });
  });

  describe('a footway on a deck of its own beside a street\'s', () => {
    /** A 10m street deck 6m up along z = 0, and a 3m footway deck along z = -7.5: kerbs 1m
     * apart, as a bridge's footway is mapped beside its carriageway. */
    const streetLine = [{ x: 0, z: 0 }, { x: 80, z: 0 }];
    const footLine = [{ x: 0, z: -7.5 }, { x: 80, z: -7.5 }];
    const street = (): DeckWay => ({
      ...deck('street', streetLine, 6),
      road: { id: 'street', kind: 'residential', width: 10, structure: 'bridge', points: streetLine },
      sidewalks: [streetLine],
    });
    const footway = (height = 6): DeckWay => ({
      ...deck('foot', footLine, height),
      road: { id: 'foot', kind: 'path', width: 3, structure: 'bridge', points: footLine },
      footway: true,
    });

    it('is gathered beside the street, and a footbridge of its own or one far over it is not', () => {
      const streets = [street()];
      const wayFor = (height: number) => () => footway(height);
      const foot = footway().road;
      expect(footwayDeckWays([foot], streets, wayFor(6)).map((way) => way.road.id)).toEqual(['foot']);
      expect(footwayDeckWays([foot], streets, wayFor(6))[0].footway).toBe(true);
      // Over it by a storey: a footbridge crossing above, not its footway.
      expect(footwayDeckWays([foot], streets, wayFor(11))).toEqual([]);
      // Far off: a footbridge of its own.
      const far = { ...foot, points: [{ x: 0, z: -40 }, { x: 80, z: -40 }] };
      expect(footwayDeckWays([far], streets, () => ({ ...footway(), points: far.points }))).toEqual([]);
      // No deck to stand on.
      expect(footwayDeckWays([foot], streets, () => null)).toEqual([]);
    });

    it('makes one deck with the street, railed round the outside of the two and not between them', () => {
      const sheets = plan([street(), footway()], [{ points: footLine, halfWidth: 1.5 }]);
      expect(sheets).toHaveLength(1);
      const [sheet] = sheets;
      expect(topAt(sheet.geometry, 40, -5.5)).toBeCloseTo(6, 2);
      // Where the parapet's lines cross x = 40, mid-span.
      const crossings: number[] = [];
      for (const line of sheet.railingLines) {
        for (let index = 1; index < line.length; index += 1) {
          const a = line[index - 1];
          const b = line[index];
          if ((a.x - 40) * (b.x - 40) > 0 || a.x === b.x) continue;
          crossings.push(a.z + ((40 - a.x) / (b.x - a.x)) * (b.z - a.z));
        }
      }
      // Outside the footway's edge (z = -9) and the street's own sidewalk (z = 7.5), and nowhere between.
      expect(crossings.length).toBe(2);
      expect(Math.min(...crossings)).toBeCloseTo(-9 + 0.3, 1);
      expect(Math.max(...crossings)).toBeCloseTo(7.5 - 0.3, 1);
    });

    it('is the street\'s sidewalk there, a kerb over the deck from the carriageway\'s edge out', () => {
      const [sheet] = plan([street(), footway()], [{ points: footLine, halfWidth: 1.5 }]);
      expect(sheet.sidewalk).not.toBeNull();
      const walk = buildSidewalkIndex([sheet.sidewalk!]);
      // On the footway, and on the deck between it and the carriageway.
      expect(walk.topAt(40, -7.5)).toBeCloseTo(6 + KERB_HEIGHT, 6);
      expect(walk.topAt(40, -5.5)).toBeCloseTo(6 + KERB_HEIGHT, 6);
      // Not on the carriageway.
      expect(walk.topAt(40, -4.5)).toBeNull();
      expect(walk.topAt(40, 0)).toBeNull();
      // The far side keeps the street's own sidewalk.
      expect(walk.topAt(40, 6)).toBeCloseTo(6 + KERB_HEIGHT, 6);
      // A kerb face stands along the carriageway's edge, z = -5.
      const faces = sheet.sidewalk!.faces;
      let onEdge = 0;
      for (let face = 0; face < sheet.sidewalk!.kerbFaces; face += 1) {
        const [ax, az, , , bx, bz] = faces.slice(face * 8, face * 8 + 8);
        if (Math.abs(az + 5) < 0.05 && Math.abs(bz + 5) < 0.05 && Math.abs(ax - bx) > 0.1) onEdge += 1;
      }
      expect(onEdge).toBeGreaterThan(0);
    });

    it('lays no sidewalk on a sheet of footways alone', () => {
      const [sheet] = plan([footway()]);
      expect(sheet.sidewalk).toBeNull();
    });
  });

  it('keeps a sheet for the next snapshot that has the same one, and plans a changed one again', () => {
    const cache = createDeckSheetCache();
    const ways = () => [
      deck('east', [{ x: -60, z: 0 }, { x: 60, z: 0 }], 6),
      deck('west', [{ x: 60, z: 13 }, { x: -60, z: 13 }], 6),
    ];
    const [first] = plan(ways(), [], cache);
    const [again] = plan(ways(), [], cache);
    // The same slab, given as a geometry of its own: the deck bucket disposes what it is given.
    expect(again.geometry).not.toBe(first.geometry);
    expect(again.geometry.getAttribute('position').array).toBe(first.geometry.getAttribute('position').array);
    expect(again.surface).toBe(first.surface);
    expect(again.railingLines).toBe(first.railingLines);
    // Its own snapshot's ways and heights all the same.
    expect(again.ways[0]).not.toBe(first.ways[0]);
    expect(again.heightAt(0, 6.5)).toBeCloseTo(6, 6);
    // A metre higher is another sheet.
    const [higher] = plan([
      deck('east', [{ x: -60, z: 0 }, { x: 60, z: 0 }], 7),
      deck('west', [{ x: 60, z: 13 }, { x: -60, z: 13 }], 7),
    ], [], cache);
    expect(higher.surface).not.toBe(first.surface);
    expect(higher.heightAt(0, 6.5)).toBeCloseTo(7, 6);
  });
});

describe('deck sheets drawn over spans', () => {
  it('lays no slab over the stretch of a ramp at grade, which the ground draws', () => {
    const points = [0, 20, 40, 60, 80].map((x) => ({ x, z: 0 }));
    // On the ground to x=40, then climbing to 4m at x=80.
    const liftAt = (along: number) => Math.max(0, (along - 40) / 10);
    const ramp: DeckWay = {
      road: { id: 'ramp', kind: 'primary', width: 8, points },
      points,
      heightAt: (along) => liftAt(along),
      liftAt,
      thicknessAt: () => 0.4,
      spans: [[1, 4]],
    };
    const [sheet] = plan([ramp]);
    let minX = Infinity;
    let maxX = -Infinity;
    for (let at = 0; at < sheet.surface.length; at += 3) {
      minX = Math.min(minX, sheet.surface[at]);
      maxX = Math.max(maxX, sheet.surface[at]);
    }
    // Square across the last sample at grade, where it lands, not from the road's start nor
    // rounded on over the ground's carriageway past it.
    expect(minX).toBeGreaterThan(20 - 0.05);
    expect(minX).toBeLessThan(20 + 0.05);
    // Rounded past the end it does not land at.
    expect(maxX).toBeGreaterThan(80 + 3);
    expect(topAt(sheet.geometry, 5, 0)).toBeNull();
    expect(topAt(sheet.geometry, 70, 0)).toBeCloseTo(3, 1);
  });
});

describe('carriedOnDecks', () => {
  const way = (id: string, points: Array<[number, number]>) => ({ id, points: points.map(([x, z]) => ({ x, z })) });

  it('takes in a way that carries a deck on off the ground, and the ways after it', () => {
    const deck = way('deck', [[0, 0], [30, 0]]);
    const far = way('far', [[30, 0], [60, 0]]);
    const farther = way('farther', [[60, 0], [90, 0]]);
    const decked = carriedOnDecks([deck, far, farther], new Set([deck]), () => true);
    expect([...decked].map((road) => road.id).sort()).toEqual(['deck', 'far', 'farther']);
  });

  it('takes in one that lies in the next tile, whose cut moved the end they share', () => {
    const deck = way('deck', [[0, 0], [30, 0]]);
    const over = way('over', [[30.2, 0.1], [60, 0]]);
    expect(carriedOnDecks([deck, over], new Set([deck]), () => true).size).toBe(2);
  });

  it('leaves a way that leaves the deck where it is back on the ground, or meets it nowhere', () => {
    const deck = way('deck', [[0, 0], [30, 0]]);
    const landed = way('landed', [[60, 0], [30, 0]]);
    const apart = way('apart', [[31, 0], [60, 5]]);
    const decked = carriedOnDecks([deck, landed, apart], new Set([deck]), (road, end) => !(road.id === 'landed' && end === 'end'));
    expect([...decked].map((road) => road.id)).toEqual(['deck']);
  });
});
