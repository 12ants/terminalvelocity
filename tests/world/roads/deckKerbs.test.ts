import { describe, expect, it } from 'vitest';

import { planDeckSheetsJob, type DeckWay } from '@/world/roads/bridgeDecks';
import { deckKerbsJob } from '@/world/roads/deckKerbs';
import { onCarriageway, planRoadSurface, planTileSidewalk, pointInPolygons, type SurfaceWay } from '@/world/roads/roadSurface';
import type { LocalPoint } from '@/world/types';

function run<T>(job: Generator<void, T, void>): T {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

const street = (points: LocalPoint[], halfWidth = 4, pavement = 5.8): SurfaceWay => ({ points, halfWidth, layer: 'carriageway', pavement });

/** A street 8 m wide along z = 60 that climbs from x = 64 on, on a deck with a sidewalk along
 * each edge of it. */
const line: LocalPoint[] = [];
for (let x = 64; x <= 164; x += 10) line.push({ x, z: 60 });
const lift = (along: number) => Math.min(3, along * 0.05);
const ramp: DeckWay = {
  road: { id: 'ramp', kind: 'residential', width: 8, points: line },
  points: line,
  heightAt: lift,
  liftAt: lift,
  thicknessAt: () => 0.4,
  sidewalks: [line],
};
const landing = { points: line, halfWidth: 4 };
const APPROACH = street([{ x: 14, z: 60 }, { x: 64, z: 60 }]);

/** How far from the middle of the street its asphalt reaches at x, to one side. */
function kerbAt(ways: SurfaceWay[], x: number, side: 1 | -1): number {
  const plan = planRoadSurface(ways);
  let out = 0.5;
  while (onCarriageway(plan, x, 60 + side * out)) out += 0.05;
  return out;
}

describe('deck kerbs', () => {
  const sheets = run(planDeckSheetsJob([ramp]));
  const wedgesFor = (ways: SurfaceWay[]) => run(deckKerbsJob([landing], sheets, ways));

  it('closes the street\'s kerbs in to the deck\'s own, with no step on the way', () => {
    expect(sheets[0].paved.length).toBeGreaterThan(0);
    const ways = [APPROACH, ...wedgesFor([APPROACH])];
    for (const side of [1, -1] as const) {
      expect(kerbAt(ways, 40, side)).toBeCloseTo(4, 1);
      let before = kerbAt(ways, 42, side);
      for (let x = 44; x <= 63; x += 1) {
        const here = kerbAt(ways, x, side);
        expect(Math.abs(here - before)).toBeLessThan(0.2);
        before = here;
      }
      // Where the deck's sidewalk has its kerb: 1.6 m in from the edge.
      expect(before).toBeCloseTo(2.4, 0);
    }
    // And the pavement grew into what the road gave up.
    const plan = planRoadSurface(ways);
    expect(pointInPolygons(planTileSidewalk(plan.tiles[0]), 62, 63)).toBe(true);
  });

  it('meets it from a joint part way along a piece of the street as well', () => {
    // The surface runs one point into the climb, on past the joint.
    const on = street([{ x: 14, z: 60 }, { x: 64, z: 60 }, { x: 74, z: 60 }]);
    expect(wedgesFor([on])).toHaveLength(2);
  });

  it('stops short of a side street, and gives up where one joins at the ramp\'s foot', () => {
    const side = (x: number) => street([{ x, z: 60 }, { x, z: 110 }], 3);
    const met = street([{ x: 14, z: 60 }, { x: 40, z: 60 }, { x: 64, z: 60 }]);
    const wedges = wedgesFor([met, side(40)]);
    expect(wedges).toHaveLength(2);
    // Not across the mouth: its half width and its rounded corner.
    for (const { points } of wedges) for (const point of points) expect(point.x).toBeGreaterThan(40 + 3 + 4.9);
    expect(wedgesFor([APPROACH, side(64)])).toHaveLength(0);
  });

  it('leaves the kerb alone toward another carriageway close beside it, and where no pavement is', () => {
    // Kerbs 3 m apart: the surface closes the gap.
    const beside = street([{ x: 14, z: 71 }, { x: 64, z: 71 }]);
    const wedges = wedgesFor([APPROACH, beside]);
    expect(wedges).toHaveLength(1);
    for (const point of wedges[0].points) expect(point.z).toBeLessThan(60);
    expect(wedgesFor([street(APPROACH.points as LocalPoint[], 4, 0)])).toHaveLength(0);
  });
});
