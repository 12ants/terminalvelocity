import { describe, expect, it } from 'vitest';

import type { RoadElevationProfile } from '@/world/roads/roadElevationProfile';
import { PAVED_FOOTWAY_KIND, PIER_KIND } from '@/world/roads/roadStyle';
import { offGradeSpans, passageMouths, surfaceWaysFor, type SurfaceWayContext } from '@/world/roads/surfaceWays';
import { onCarriageway, planRoadSurface, planTileSidewalk, pointInPolygons } from '@/world/roads/roadSurface';
import type { LocalPoint, WorldRoad } from '@/world/types';

const line = (from: number, to: number, step = 10): LocalPoint[] => {
  const points: LocalPoint[] = [];
  for (let x = from; x <= to; x += step) points.push({ x, z: 0 });
  return points;
};
const road = (id: string, kind: string, points: LocalPoint[], extra: Partial<WorldRoad> = {}): WorldRoad => ({ id, kind, width: 8, points, ...extra });

const BASE = 0.04;
const context = (profiles: Record<string, RoadElevationProfile> = {}, paved: (point: LocalPoint) => boolean = () => false): SurfaceWayContext => ({
  profileOf: (way) => profiles[way.id],
  baseElevation: () => BASE,
  pavementAt: (_road, point) => (paved(point) ? 2.5 : 0),
});

/** A profile over `points` standing `lifts[i]` over its grade at each. */
const profileOf = (way: WorldRoad, lifts: number[]): RoadElevationProfile => ({
  roadId: way.id,
  structure: way.structure ?? 'ground',
  layer: 0,
  width: way.width,
  unresolvedCrossings: [],
  samples: way.points.map((point, index) => ({ distanceAlong: index * 10, point, height: BASE + lifts[index], grade: BASE })),
});

describe('surfaceWaysFor', () => {
  it('lays a plain street whole and sorts each kind into its layer', () => {
    const { ways, ribbons } = surfaceWaysFor([
      road('a', 'residential', line(0, 50)),
      road('b', 'path', line(0, 50)),
      road('c', PAVED_FOOTWAY_KIND, line(0, 50)),
    ], context());
    expect(ribbons).toHaveLength(0);
    expect(ways.map((way) => way.layer)).toEqual(['carriageway', 'gravel', 'paved']);
    expect(ways[0].halfWidth).toBe(4);
    expect(ways[0].points).toHaveLength(6);
  });

  it('gives the surface nothing of a bridge, a tunnel or a pier', () => {
    const { ways, ribbons, lifted } = surfaceWaysFor([
      road('a', 'primary', line(0, 50), { structure: 'bridge' }),
      road('b', 'primary', line(0, 50), { structure: 'tunnel' }),
      road('c', PIER_KIND, line(0, 50)),
    ], context());
    expect(ways.filter((way) => way.layer !== 'ramp')).toHaveLength(0);
    expect(ribbons.map((way) => way.id)).toEqual(['a', 'b', 'c']);
    // The bridge and the tunnel are off the ground end to end; the pier is no street.
    expect(lifted.map((stretch) => stretch.road.id)).toEqual(['a', 'b']);
  });

  it('cuts a street\'s sidewalk off the road that carries on over a bridge, from the abutment', () => {
    const bridge = road('bridge', 'residential', line(0, 60), { structure: 'bridge' });
    // Down at the ground at its west end, joining another deck 3m up at its east end.
    const { ways, landings } = surfaceWaysFor([bridge], context({ bridge: profileOf(bridge, [0, 1.5, 3, 3, 3, 3, 3]) }));
    const cuts = ways.filter((way) => way.layer === 'ramp');
    expect(cuts).toHaveLength(1);
    const [cut] = cuts;
    // From the abutment into the bridge, past the widest sidewalk's round end, and only as
    // wide as the road: beside it that round end stays, drawing the pavement in.
    expect(cut.points[0]).toEqual({ x: 0, z: 0 });
    expect(cut.points[cut.points.length - 1].x).toBeGreaterThan(10);
    expect(cut.points[cut.points.length - 1].x).toBeLessThan(35);
    expect(cut.halfWidth).toBe(4);
    // The one joint where the street's kerbs are to meet the deck's.
    expect(landings.map(({ points, halfWidth }) => [points[0].x, points[1].x, halfWidth])).toEqual([[0, 10, 4]]);
  });

  it('gives it only the stretches of a ramp that are on the ground, one point into the climb', () => {
    const ramp = road('ramp', 'primary', line(0, 80));
    //                                  0  10 20 30   40   50   60 70 80
    const profile = profileOf(ramp, [0, 0, 0, 0.8, 2.4, 0.9, 0, 0, 0]);
    const { ways: all, ribbons, lifted } = surfaceWaysFor([ramp], context({ ramp: profile }));
    const ways = all.filter((way) => way.layer !== 'ramp');
    expect(ribbons).toEqual([ramp]);
    expect(ways).toHaveLength(2);
    expect(ways[0].points.map((point) => point.x)).toEqual([0, 10, 20, 30]);
    expect(ways[1].points.map((point) => point.x)).toEqual([50, 60, 70, 80]);
    // Nothing on the ground under the lifted middle.
    for (const way of ways) expect(way.points.some((point) => point.x === 40)).toBe(false);
    // Off the ground from the last point at grade either side, where the deck is drawn from,
    // and cut there both ways, into the climb.
    expect(lifted.map((stretch) => stretch.points.map((point) => point.x))).toEqual([[20, 30, 40, 50, 60]]);
    const cuts = all.filter((way) => way.layer === 'ramp');
    expect(cuts.map((cut) => cut.points[0].x).sort((a, b) => a - b)).toEqual([20, 60]);
    expect(cuts.find((cut) => cut.points[0].x === 20)!.points[1].x).toBe(30);
    expect(cuts.find((cut) => cut.points[0].x === 60)!.points[1].x).toBe(50);
  });

  it('cuts the ground\'s paving away under all of a long ramp that is lower than half a metre', () => {
    const ramp = road('ramp', 'primary', line(0, 120));
    // Down at both ends: a decimetre or two up for 60 m at the one, straight up at the other.
    const profile = profileOf(ramp, [0, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 1.2, 2.4, 3, 3, 1.5, 0]);
    const cuts = surfaceWaysFor([ramp], context({ ramp: profile })).ways.filter((way) => way.layer === 'ramp');
    const [low, steep] = cuts.sort((a, b) => a.points[0].x - b.points[0].x);
    expect(low.points[low.points.length - 1].x).toBeGreaterThanOrEqual(60);
    expect(steep.points[steep.points.length - 1].x).toBeGreaterThan(90);
  });

  it('treats a profiled road that never leaves its grade as a plain street', () => {
    const street = road('street', 'residential', line(0, 40));
    const { ways, ribbons } = surfaceWaysFor([street], context({ street: profileOf(street, [0, 0.01, 0.02, 0, 0]) }));
    expect(ribbons).toHaveLength(0);
    expect(ways).toHaveLength(1);
    expect(ways[0].points).toEqual(street.points);
  });

  it('has no ground stretch for a road that is lifted from end to end', () => {
    const deck = road('deck', 'primary', line(0, 30));
    const { ways, ribbons } = surfaceWaysFor([deck], context({ deck: profileOf(deck, [3, 3, 3, 3]) }));
    expect(ribbons).toEqual([deck]);
    expect(ways).toHaveLength(0);
  });

  it('cuts a street where built-up ground starts, and gives only that stretch a pavement', () => {
    const street = road('street', 'residential', line(0, 200));
    const { ways } = surfaceWaysFor([street], context({}, (point) => point.x >= 100));
    expect(ways).toHaveLength(2);
    expect(ways[0].pavement).toBe(0);
    expect(ways[1].pavement).toBe(2.5);
    // The two pieces share the vertex they were cut at, so the surface is unbroken.
    expect(ways[0].points.at(-1)).toBe(ways[1].points[0]);
    expect(ways[1].points[0].x).toBe(100);
  });

  it('keeps a pavement across a short gap in the density, and drops a stub of one', () => {
    const street = road('street', 'residential', line(0, 200));
    const gap = surfaceWaysFor([street], context({}, (point) => point.x !== 100));
    expect(gap.ways).toHaveLength(1);
    expect(gap.ways[0].pavement).toBe(2.5);
    const stub = surfaceWaysFor([street], context({}, (point) => point.x >= 90 && point.x <= 90));
    expect(stub.ways).toHaveLength(1);
    expect(stub.ways[0].pavement).toBe(0);
  });

  it('lays no pavement where a ramp touches the ground for less than half as far again as one is wide', () => {
    // Down at one place between two rises: all of the run paved, 3 m long and then 6.
    const at = (xs: number[]) => xs.map((x) => ({ x, z: 0 }));
    const touching = (length: number) => {
      const way = road('ramp', 'primary', at([0, 20, 20 + length / 2, 20 + length, 40]));
      return surfaceWaysFor([way], context({ ramp: profileOf(way, [2, 1, 0, 1, 2]) }, () => true))
        .ways.filter((piece) => piece.pavement > 0).map((piece) => piece.points.map((point) => point.x));
    };
    expect(touching(3)).toEqual([]);
    expect(touching(6)).toEqual([[20, 23, 26]]);
    // At its own end the next street may carry it on.
    const landing = road('landing', 'primary', at([0, 3, 20]));
    expect(surfaceWaysFor([landing], context({ landing: profileOf(landing, [0, 1, 2]) }, () => true))
      .ways.filter((piece) => piece.pavement > 0)).toHaveLength(1);
  });

  it('skips roads with nothing to draw', () => {
    const { ways, ribbons } = surfaceWaysFor([
      road('a', 'residential', []),
      road('b', 'residential', [{ x: 0, z: 0 }]),
      road('c', 'residential', line(0, 50), { width: 0 }),
    ], context());
    expect(ways).toHaveLength(0);
    expect(ribbons).toHaveLength(0);
  });
});

describe('passageMouths', () => {
  // A street along x from 20 to 60 that runs into an archway carrying on to x = 90.
  const street = road('street', 'minor', [{ x: 20, z: 60 }, { x: 60, z: 60 }]);
  const passage = road('passage', 'service', [{ x: 60, z: 60 }, { x: 90, z: 60 }], { structure: 'tunnel' });

  it('ends a street square at the mouth of a way that is not drawn, carriageway and sidewalk', () => {
    const mouths = passageMouths([street], [passage]);
    expect(mouths.map((mouth) => mouth.layer).sort()).toEqual(['cut', 'mouth']);
    const plan = planRoadSurface([
      { points: street.points, halfWidth: 4, layer: 'carriageway', pavement: 2.5 },
      ...mouths,
    ]);
    // Up to the mouth, and not round past it.
    expect(onCarriageway(plan, 59, 60)).toBe(true);
    expect(onCarriageway(plan, 61, 60)).toBe(false);
    expect(onCarriageway(plan, 62.5, 60)).toBe(false);
    const sidewalk = planTileSidewalk(plan.tileAt(40, 60)!);
    expect(pointInPolygons(sidewalk, 40, 65.5)).toBe(true);
    expect(pointInPolygons(sidewalk, 63, 60)).toBe(false);
    // Without the mouth, the round end reaches past it.
    const round = planRoadSurface([{ points: street.points, halfWidth: 4, layer: 'carriageway', pavement: 2.5 }]);
    expect(onCarriageway(round, 62.5, 60)).toBe(true);
  });

  it('makes none where the street carries on, another meets it there, or the hidden way doubles back', () => {
    // Another drawn street through the same point.
    const cross = road('cross', 'minor', [{ x: 60, z: 30 }, { x: 60, z: 90 }]);
    expect(passageMouths([street, cross], [passage])).toEqual([]);
    // A drawn street a few metres past the mouth: the mouth would take its carriageway.
    const beyond = road('beyond', 'minor', [{ x: 66, z: 30 }, { x: 66, z: 90 }]);
    expect(passageMouths([street, beyond], [passage])).toEqual([]);
    // The hidden way going back along the street, not on out of its end.
    const back = road('back', 'service', [{ x: 60, z: 60 }, { x: 40, z: 61 }], { structure: 'tunnel' });
    expect(passageMouths([street], [back])).toEqual([]);
    // A hidden footpath is no mouth for a street.
    expect(passageMouths([street], [{ ...passage, kind: 'path' }])).toEqual([]);
  });
});

describe('a ramp mapped in short pieces', () => {
  it('has its cut carried on into the piece it goes on in, and not into a road that turns off', () => {
    const first = road('first', 'primary', line(0, 10), { structure: 'bridge' });
    const second = road('second', 'primary', line(10, 80), { structure: 'bridge' });
    const off = road('off', 'primary', [{ x: 10, z: 0 }, { x: 10, z: 30 }, { x: 10, z: 60 }], { structure: 'bridge' });
    const cuts = (roads: WorldRoad[]) => surfaceWaysFor(roads, context({
      first: profileOf(first, [0, 0.2]),
      second: profileOf(second, [0.2, 0.4, 0.8, 1.2, 2, 3, 4, 5]),
      off: profileOf(off, [0.2, 2, 4]),
    })).ways.filter((way) => way.layer === 'ramp');
    const furthest = (roads: WorldRoad[]) => Math.max(...cuts(roads).flatMap(({ points }) => points.map(({ x }) => x)));
    expect(furthest([first])).toBeLessThanOrEqual(10);
    // Until the deck of it is out of the way of the pavement, half a metre up.
    expect(furthest([first, second])).toBeGreaterThan(20);
    expect(furthest([first, second])).toBeLessThan(50);
    expect(cuts([first, off])).toHaveLength(cuts([first]).length + cuts([off]).length);
  });
});

describe('offGradeSpans', () => {
  it('spans each stretch off grade and the segment climbing into it from each run at grade', () => {
    const way = road('ramp', 'primary', line(0, 90));
    // At grade to x=20, up and back down to x=60, at grade again, then up to the end.
    const profile = profileOf(way, [0, 0, 0, 1, 2, 1, 0, 0, 0, 1.5]);
    expect(offGradeSpans(profile, BASE)).toEqual([[2, 6], [8, 9]]);
  });

  it('spans nothing of a road at grade, and the whole of one off it end to end', () => {
    const way = road('flat', 'primary', line(0, 40));
    expect(offGradeSpans(profileOf(way, [0, 0.01, 0, 0.02, 0]), BASE)).toEqual([]);
    expect(offGradeSpans(profileOf(way, [3, 3, 3, 3, 3]), BASE)).toEqual([[0, 4]]);
  });
});
