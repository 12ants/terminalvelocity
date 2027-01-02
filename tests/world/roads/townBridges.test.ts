import { describe, expect, it } from 'vitest';
import { cuttingWalksJob } from '@/world/roads/cuttingWalks';
import { pointInPolygons } from '@/world/roads/roadSurface';
import { toPolygons } from '@/world/roads/polygonOps';
import { buildRoadElevationProfiles, easeOffEnds, sampleRoadElevation, type RoadElevationProfile } from '@/world/roads/roadElevationProfile';
import { deckSeat, offGradeSpans, surfaceWaysFor } from '@/world/roads/surfaceWays';
import { CUTTING_SIDE, stayDownBetween, TOWN_CLEARANCE, TOWN_LOWEST_BED, withoutHousesUnderStreets } from '@/world/roads/townBridges';
import { planTunnels, TUNNEL_SHOULDER, TUNNEL_WALL_THICKNESS } from '@/world/roads/tunnelPlan';
import { buildTerrainIndex } from '@/world/terrain/terrain';
import { ElevationSampler, type WorldElevation } from '@/world/terrain/elevation';
import type { WorldBuilding, WorldRoad } from '@/world/types';

const BASE = 0.042;
const GROUND = 20;

/** Real ground: a grid over the test's roads, `at` metres high. */
function groundOf(at: (x: number, z: number) => number): ElevationSampler {
  const columns = 241;
  const cellSize = 4;
  const heights = new Float32Array(columns * columns);
  for (let row = 0; row < columns; row += 1) for (let column = 0; column < columns; column += 1) heights[row * columns + column] = at(-480 + column * cellSize, -480 + row * cellSize);
  const elevation: WorldElevation = { minX: -480, minZ: -480, cellSize, columns, rows: columns, heights };
  return new ElevationSampler(elevation, 1);
}

const road = (id: string, points: Array<[number, number]>, patch: Partial<WorldRoad> = {}): WorldRoad => ({
  id, kind: 'minor', width: 6, points: points.map(([x, z]) => ({ x, z })), ...patch,
});
/** A street along x with a bridge of 60 m in the middle, and one under it along z. */
const west = road('west', [[-300, 0], [-30, 0]]);
const bridge = road('bridge', [[-30, 0], [30, 0]], { structure: 'bridge', layer: 1 });
const east = road('east', [[30, 0], [300, 0]]);
const under = road('under', [[0, -300], [0, 300]], { width: 10 });
const rail = road('rail', [[1, -300], [1, 300]], { kind: 'tram', width: 3 });
const town = [west, bridge, east, under];

function profilesOf(roads: WorldRoad[], { ground = () => GROUND, inTown = true }: { ground?: (x: number, z: number) => number; inTown?: boolean } = {}) {
  return buildRoadElevationProfiles(roads, [], {
    baseElevation: () => BASE,
    terrainIndex: { ...buildTerrainIndex([]), elevation: groundOf(ground) },
    carriageway: (way) => way.kind !== 'tram',
    track: (way) => way.kind === 'tram',
    inTown: () => inTown,
  });
}

const topOf = (profile: RoadElevationProfile) => Math.max(...profile.samples.map((sample) => sample.height));
const middle = (profile: RoadElevationProfile) => sampleRoadElevation(profile, profile.samples[profile.samples.length - 1].distanceAlong / 2);

describe('a town\'s street bridge', () => {
  it('stays level with its street, and the street under it goes down', () => {
    const profiles = profilesOf(town);
    expect(profiles.get('bridge')!.level).toBe(true);
    expect(topOf(profiles.get('bridge')!)).toBeCloseTo(GROUND + BASE, 2);
    expect(GROUND + BASE - middle(profiles.get('under')!)).toBeCloseTo(TOWN_CLEARANCE, 1);
    expect(profiles.get('under')!.tunnel).toBe('approach');
  });

  it('is lifted over the street as before out of town, and over a main road', () => {
    const country = profilesOf(town, { inTown: false });
    expect(country.get('bridge')!.level).toBeUndefined();
    expect(topOf(country.get('bridge')!)).toBeGreaterThan(GROUND + 4);
    expect(middle(country.get('under')!)).toBeCloseTo(GROUND + BASE, 1);
    const highway = profilesOf([west, bridge, east, { ...under, kind: 'motorway' }]);
    expect(topOf(highway.get('bridge')!)).toBeGreaterThan(GROUND + 4);
  });

  it('digs no lower than the lake, and lifts the bridge for the rest', () => {
    const profiles = profilesOf(town, { ground: () => 4 });
    expect(middle(profiles.get('under')!)).toBeGreaterThan(TOWN_LOWEST_BED - 0.05);
    expect(topOf(profiles.get('bridge')!) - middle(profiles.get('under')!)).toBeGreaterThan(TOWN_CLEARANCE - 0.2);
  });

  it('lays a tram\'s rails down in the street they are set in', () => {
    const profiles = profilesOf([...town, rail]);
    expect(middle(profiles.get('rail')!)).toBeCloseTo(middle(profiles.get('under')!), 1);
    // In the street's cutting, with none of their own.
    expect(profiles.get('rail')!.tunnel).toBeUndefined();
    expect(topOf(profiles.get('bridge')!)).toBeCloseTo(GROUND + BASE, 2);
  });

  it('comes up gently from the street where the ground falls away under it', () => {
    // On the ground at both ends, 30 cm over it two metres in from each, and a deck from 8 to 52.
    const lifts = [[0, 0], [2, 0.3], [8, 0.3], [10, 0.3], [30, 0.3], [50, 0.3], [52, 0.3], [58, 0.3], [60, 0]];
    const profile = { samples: lifts.map(([x, lift]) => ({
      point: { x, z: 0 }, distanceAlong: x, height: GROUND + lift, grade: GROUND, ...(x > 8 && x < 52 ? { over: true as const } : {}),
    })) };
    easeOffEnds(profile);
    expect(profile.samples.map(({ height }) => Number((height - GROUND).toFixed(2)))).toEqual([0, 0, 0, 0.05, 0.3, 0.05, 0, 0, 0]);
  });

  it('leaves the streets up the hill behind it on the hill', () => {
    // Level under the bridge, then a street's grid up a slope steeper than any ramp: a dig
    // of four metres is out of the ground well before the top of it.
    const rows = [100, 160, 220, 280];
    const cross = [-60, 0, 60];
    const lane = road('under', [[0, -300], [0, 0], ...rows.map((z): [number, number] => [0, z])], { width: 10 });
    const grid = [
      ...rows.map((z) => road(`row${z}`, cross.map((x): [number, number] => [x, z]))),
      ...[-60, 60].map((x) => road(`up${x}`, rows.map((z): [number, number] => [x, z]))),
    ];
    const hill = (_x: number, z: number) => GROUND + Math.max(0, z - 80) * 0.2;
    const profiles = profilesOf([west, bridge, east, lane, ...grid], { ground: hill });
    expect(sampleRoadElevation(profiles.get('under')!, 300)).toBeLessThan(GROUND - 3);
    for (const { id } of grid) expect(profiles.get(id)?.tunnel, id).toBeUndefined();
    expect(sampleRoadElevation(profiles.get('under')!, 580)).toBeCloseTo(hill(0, 280) + BASE, 1);
  });

  it('leans across with the ground it lies on', () => {
    const profiles = profilesOf(town, { ground: (_x, z) => GROUND + z * 0.03 });
    const first = profiles.get('bridge')!.samples[0];
    expect(Math.abs(first.tilt ?? 0)).toBeCloseTo(6 * 0.03, 2);
  });

  it('is a deck over the drop only, and the street\'s own surface before and after', () => {
    const profile = profilesOf(town).get('bridge')!;
    const spans = offGradeSpans(profile, BASE).map(([from, to]) => [profile.samples[from].distanceAlong, profile.samples[to].distanceAlong]);
    expect(spans).toHaveLength(1);
    // Past the back of either wall, but not by much.
    const wall = 5 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS;
    expect(spans[0][0]).toBeLessThan(30 - wall - 0.5);
    expect(spans[0][0]).toBeGreaterThan(30 - wall - 3);
    expect(spans[0][1]).toBeGreaterThan(30 + wall + 0.5);
    const { ways, lifted, landings } = surfaceWaysFor([bridge], { profileOf: () => profile, baseElevation: () => BASE, pavementAt: () => 2.5 });
    expect(ways.filter((way) => way.layer === 'carriageway')).toHaveLength(2);
    expect(lifted.map(({ raised }) => raised)).toEqual([true]);
    expect(landings).toHaveLength(2);
    // Its slab thins out to nothing where it lies on the ground.
    const seat = deckSeat(profile, BASE);
    expect(seat(spans[0][0])).toBeCloseTo(0, 6);
    expect(seat(30)).toBe(1);
  });

  it('knows how far a cutting reaches past its street\'s kerb', () => {
    expect(CUTTING_SIDE).toBeCloseTo(TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS, 9);
  });
});

describe('roads that hover', () => {
  const hovering = (height: number) => {
    const profiles = profilesOf([road('low', [[-100, 0], [0, 0], [100, 0]], { structure: 'bridge' })], { inTown: false, ground: (x) => GROUND + (Math.abs(x) < 40 ? -height : 0) });
    return profiles.get('low')!.samples;
  };
  it('leaves no road a few centimetres off the ground', () => {
    for (const dip of [0.06, 0.1, 0.3, 1]) {
      for (const sample of hovering(dip)) {
        const lift = sample.height - sample.grade!;
        expect(lift < 1e-6 || lift >= 0.05).toBe(true);
      }
    }
  });
});

describe('stayDownBetween', () => {
  const along = [0, 50, 100, 150, 200];
  const spans = [{ from: 0, to: 50 }, { from: 150, to: 200 }];
  const caps = () => [-4, -4, Infinity, -2, -2];

  it('holds a street down between two bridges', () => {
    const held = caps();
    stayDownBetween(spans, along, [0, 0, 0, 0, 0], held, () => false);
    expect(held).toEqual([-4, -4, -3, -2, -2]);
  });

  it('lets it up to a junction between them, and over a long stretch', () => {
    const junction = caps();
    stayDownBetween(spans, along, [0, 0, 0, 0, 0], junction, (vertex) => vertex === 2);
    expect(junction[2]).toBe(Infinity);
    const far = caps();
    stayDownBetween([{ from: 0, to: 50 }, { from: 450, to: 500 }], [0, 50, 200, 450, 500], [0, 0, 0, 0, 0], far, () => false);
    expect(far[2]).toBe(Infinity);
  });
});

describe('withoutHousesUnderStreets', () => {
  const house = (id: string, x: number, height: number, patch: Partial<WorldBuilding> = {}): WorldBuilding => ({
    id, height, rings: [[{ x: x - 5, z: -5 }, { x: x + 5, z: -5 }, { x: x + 5, z: 5 }, { x: x - 5, z: 5 }]], ...patch,
  } as WorldBuilding);

  it('drops the low house a street\'s bridge runs over, and no other', () => {
    const houses = [house('low', 0, 6), house('tall', 10, 20), house('over', 5, 8, { minHeight: 5 }), house('beside', 60, 6)];
    expect(withoutHousesUnderStreets(houses, town).map(({ id }) => id)).toEqual(['tall', 'over', 'beside']);
    expect(withoutHousesUnderStreets(houses, [west, east, under])).toBe(houses);
  });

  /** A bridge of `length` from x = 0, the street it leaves and the one it comes to. */
  const viaduct = (length: number) => [
    road('from', [[-100, 0], [0, 0]]), road('long', [[0, 0], [length, 0]], { structure: 'bridge', layer: 1 }), road('to', [[length, 0], [length + 100, 0]]),
  ];
  const block = (x: number, halfDepth = 20): WorldBuilding => ({
    id: 'block', height: 8, properties: {}, rings: [[{ x: x - 8, z: -halfDepth }, { x: x + 8, z: -halfDepth }, { x: x + 8, z: halfDepth }, { x: x - 8, z: halfDepth }]],
  } as WorldBuilding);

  it('opens a low house for a longer bridge that runs through it, in one colour either side', () => {
    const pieces = withoutHousesUnderStreets([block(60)], viaduct(120));
    expect(pieces.map(({ id }) => id)).toEqual(['block', 'block:1']);
    // Three metres of road and three and a half beside it.
    for (const { rings, partOf } of pieces) {
      expect(Math.min(...rings[0].map(({ z }) => Math.abs(z)))).toBeCloseTo(6.5, 1);
      expect(partOf?.id).toBe('block');
    }
    // What is left of a narrow one is not a house.
    expect(withoutHousesUnderStreets([block(60, 9)], viaduct(120))).toEqual([]);
  });

  it('leaves a house that stands under a viaduct far from either end', () => {
    const houses = [block(200)];
    expect(withoutHousesUnderStreets(houses, viaduct(400))).toBe(houses);
    expect(withoutHousesUnderStreets([block(60)], viaduct(400))).toHaveLength(2);
    // The same viaduct mapped in pieces.
    const pieces = [0, 100, 200, 300].map((x) => road(`part${x}`, [[x, 0], [x + 100, 0]], { structure: 'bridge', layer: 1, kind: 'trunk' }));
    const [from, , to] = viaduct(400);
    expect(withoutHousesUnderStreets(houses, [from, ...pieces, to])).toHaveLength(1);
  });
});

describe('the two halves of a dug street', () => {
  const dug = (id: string, x: (z: number) => number, depth = 4): { id: string; width: number; profile: RoadElevationProfile } => {
    const samples = Array.from({ length: 21 }, (_, index) => {
      const z = index * 5;
      return { distanceAlong: z, point: { x: x(z), z }, height: -depth, grade: 0 };
    });
    return { id, width: 6, profile: { roadId: id, structure: 'ground', layer: 0, width: 6, samples, unresolvedCrossings: [], tunnel: 'approach' } };
  };
  const context = { groundAt: () => 0, coveredAt: () => false };
  const insideWalls = (plan: ReturnType<typeof planTunnels>) => plan.walls.filter((wall) => !wall.across && wall.points.some(({ x }) => x > 3.5 && x < 9));

  it('are one cutting with a paved strip between them', () => {
    const plan = planTunnels([dug('left', () => 0), dug('right', () => 10)], context);
    expect(insideWalls(plan)).toHaveLength(0);
    expect(pointInPolygons(toPolygons(plan.cuttings), 5, 50)).toBe(true);
    expect(plan.medians.every((median) => median.apart)).toBe(true);
    const job = cuttingWalksJob(plan, () => false, []);
    let step = job.next();
    while (!step.done) step = job.next();
    expect(step.value.length).toBeGreaterThan(0);
  });

  it('are two with a street\'s width between them, or at different heights', () => {
    expect(insideWalls(planTunnels([dug('left', () => 0), dug('right', () => 13)], context)).length).toBeGreaterThan(0);
    expect(insideWalls(planTunnels([dug('left', () => 0), dug('right', () => 10, 7)], context)).length).toBeGreaterThan(0);
  });

  it('end at one wall across the strip where the ground between them begins', () => {
    const plan = planTunnels([dug('left', () => 0), dug('right', (z) => 10 + Math.max(0, z - 50) * 0.2)], context);
    const across = plan.walls.filter((wall) => wall.across && wall.points.every(({ x, z }) => x > 3 && x < 10 && z > 20 && z < 90));
    expect(across).toHaveLength(1);
    const xs = across[0].points.map(({ x }) => x).sort((a, b) => a - b);
    // From the line of the one road's wall to that of the other's.
    expect(across[0].points).toHaveLength(3);
    expect(xs[0]).toBeCloseTo(4, 1);
    const wallsStart = insideWalls(plan).map((wall) => Math.min(...wall.points.map(({ z }) => z)));
    for (const z of wallsStart) expect(across[0].points.some((point) => Math.abs(point.z - z) < 0.5)).toBe(true);
  });
});
