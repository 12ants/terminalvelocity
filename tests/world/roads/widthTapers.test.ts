import { describe, expect, it } from 'vitest';
import { planRoadSurface, pointInPolygons } from '@/world/roads/roadSurface';
import { surfaceWaysFor } from '@/world/roads/surfaceWays';
import { TAPER_GRADE, taperExtra, taperStretch, widthTapersJob, type WidthTaper } from '@/world/roads/widthTapers';
import type { WorldRoad } from '@/world/types';

const road = (id: string, width: number, points: Array<[number, number]>, patch: Partial<WorldRoad> = {}): WorldRoad => ({
  id, kind: 'minor', width, points: points.map(([x, z]) => ({ x, z })), ...patch,
});

function tapersOf(roads: WorldRoad[], narrows: (road: WorldRoad) => boolean = () => true): Map<string, WidthTaper> {
  const job = widthTapersJob(roads, narrows);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Half the carriageway's width at x, off a centreline along z = 0. */
function halfWidthsOf(roads: WorldRoad[], tapers?: Map<string, WidthTaper>) {
  const { ways } = surfaceWaysFor(roads, { profileOf: () => undefined, baseElevation: () => 0, pavementAt: () => 0, tapers });
  const plan = planRoadSurface(ways);
  return (x: number) => {
    const covered = (z: number) => pointInPolygons(plan.tileAt(x, z)?.carriageway ?? [], x, z);
    let z = 0;
    while (covered(z + 0.02)) z += 0.02;
    return z;
  };
}

const wide = road('wide', 8, [[4, 40], [44, 40]]);
const narrow = road('narrow', 5, [[44, 40], [100, 40]]);
const shift = (roads: WorldRoad[]) => roads.map((r) => ({ ...r, points: r.points.map((p) => ({ x: p.x, z: p.z - 40 })) }));

describe('widthTapersJob', () => {
  it('widens the narrower of two roads that carry on into each other, whichever way each is drawn', () => {
    expect(tapersOf([wide, narrow])).toEqual(new Map([['narrow', { start: 4 }]]));
    const back = { ...narrow, points: narrow.points.slice().reverse() };
    expect(tapersOf([back, wide])).toEqual(new Map([['narrow', { end: 4 }]]));
  });

  it('carries a street\'s width on across a junction, and leaves the side street to its corners', () => {
    const cross = road('cross', 10, [[44, 0], [44, 40], [44, 80]]);
    expect(tapersOf([wide, narrow, cross])).toEqual(new Map([['narrow', { start: 4 }]]));
    expect(tapersOf([wide, cross]).size).toBe(0);
  });

  it('leaves a slip road alone where the main road carries its width on beside it', () => {
    const on = road('on', 8, [[44, 40], [100, 44]]);
    expect(tapersOf([wide, on, narrow]).size).toBe(0);
  });

  it('leaves two near widths, and a road that may not be widened', () => {
    expect(tapersOf([wide, { ...narrow, width: 7.8 }]).size).toBe(0);
    expect(tapersOf([wide, narrow], (r) => r.id !== 'narrow').size).toBe(0);
  });
});

describe('a taper laid on the road surface', () => {
  const roads = shift([wide, narrow]);

  it('draws the kerb in without a step, where it stepped by the whole difference', () => {
    const worst = (halfAt: (x: number) => number) => {
      let step = 0;
      for (let x = 40; x < 75; x += 0.5) step = Math.max(step, Math.abs(halfAt(x + 0.5) - halfAt(x)));
      return step;
    };
    expect(worst(halfWidthsOf(roads))).toBeGreaterThan(0.25);
    const halfAt = halfWidthsOf(roads, tapersOf(roads));
    // Half a metre of road, its grade, and the clipper's and the probe's centimetres.
    expect(worst(halfAt)).toBeLessThan(0.5 * TAPER_GRADE + 0.05);
    expect(halfAt(43)).toBeCloseTo(4, 1);
    expect(halfAt(80)).toBeCloseTo(2.5, 1);
  });

  it('puts the edge line where the kerb is', () => {
    const halfAt = halfWidthsOf(roads, tapersOf(roads));
    for (const along of [2, 6, 10, 14, 25]) {
      expect(Math.abs(2.5 + taperExtra({ start: 4 }, 2.5, 56, along) - halfAt(44 + along))).toBeLessThan(0.2);
    }
  });

  it('keeps a taper to half of a short way, which may have one at its other end', () => {
    const stretch = taperStretch([{ x: 0, z: 0 }, { x: 10, z: 0 }], 4, 2.5, 10)!;
    expect(stretch.points.at(-1)).toEqual({ x: 5, z: 0 });
    expect(taperExtra({ start: 4, end: 4 }, 2.5, 10, 5)).toBe(0);
  });
});
