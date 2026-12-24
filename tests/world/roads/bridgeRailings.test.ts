import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  carriesOnPastRailing,
  railingHeightForLift,
  buildLineRailingGeometry,
  lineRailingSectionsJob,
  railingLookFor,
  roadRailingSections,
  RAILING_MIN_SPAN,
  SECTION_LENGTH,
  type RailingSection,
} from '@/world/roads/bridgeRailings';
import { attachRoadSurfaces, type RoadElevationProfile } from '@/world/roads/roadElevationProfile';
import type { WorldRoad } from '@/world/types';

/** A straight ten-metre carriageway, plus the deck samples a profile would hand it. */
function deck(lift: number, structure: WorldRoad['structure'] = 'bridge') {
  const road: WorldRoad = {
    id: 'span', kind: 'primary', width: 10, structure, layer: 1,
    points: [{ x: 0, z: 0 }, { x: 40, z: 0 }],
  };
  const base = 0.17;
  const points = road.points;
  const elevations = points.map(() => base + lift);
  const lifts = points.map(() => lift);
  return { road, points, elevations, lifts };
}

describe('railingHeightForLift', () => {
  it('is nothing at grade, and full height once the deck is a structure', () => {
    expect(railingHeightForLift(0)).toBe(0);
    expect(railingHeightForLift(0.4)).toBe(0);
    expect(railingHeightForLift(4)).toBeGreaterThan(1);
  });

  it('grows monotonically with lift, so a ramp gains its parapet gradually instead of popping', () => {
    const heights = [0, 0.5, 1.2, 1.4, 1.6, 1.8, 2, 3].map((lift) => railingHeightForLift(lift));
    for (let index = 1; index < heights.length; index += 1) {
      expect(heights[index]).toBeGreaterThanOrEqual(heights[index - 1]);
    }
    // Genuinely partway up at mid-ramp — not a threshold dressed up as a ramp.
    const middle = railingHeightForLift(1.6);
    expect(middle).toBeGreaterThan(0.2);
    expect(middle).toBeLessThan(railingHeightForLift(2));
  });

  it('starts a ramp\'s railing only once it is 1.2m off the ground', () => {
    expect(railingHeightForLift(1.15)).toBe(0);
    expect(railingHeightForLift(1.3)).toBeGreaterThan(0);
  });
});

describe('a railing along a line', () => {
  const line = (lift: (x: number) => number) => Array.from({ length: 13 }, (_, step) => ({ x: step * 5, y: 4, z: 0, lift: lift(step * 5) }));
  const xs = (geometry: THREE.BufferGeometry | null) => {
    if (!geometry) return [];
    const position = geometry.getAttribute('position');
    return Array.from({ length: position.count }, (_, index) => position.getX(index));
  };

  it('stands along the whole of a line that is off the ground', () => {
    const geometry = buildLineRailingGeometry([line(() => 5)], 1.2);
    expect(geometry).not.toBeNull();
    expect(Math.min(...xs(geometry))).toBeLessThan(0.1);
    expect(Math.max(...xs(geometry))).toBeGreaterThan(59.9);
  });

  it('has nothing where the deck is under the least lift a parapet starts at', () => {
    // Climbing: on the ground at x = 0, five metres up at x = 60.
    const geometry = buildLineRailingGeometry([line((x) => x / 12)], 1.2);
    // 1.2m is reached at x = 14.4: no post before it.
    expect(Math.min(...xs(geometry))).toBeGreaterThan(14);
    expect(buildLineRailingGeometry([line(() => 1)], 1.2)).toBeNull();
    expect(buildLineRailingGeometry([], 1.2)).toBeNull();
  });

  it('is left open where the road carries on', () => {
    const geometry = buildLineRailingGeometry([line(() => 5)], 1.2, (x) => x > 20 && x < 40);
    const posts = xs(geometry);
    expect(posts.filter((x) => x > 21 && x < 39)).toEqual([]);
    expect(posts.some((x) => x < 20)).toBe(true);
    expect(posts.some((x) => x > 40)).toBe(true);
  });
});


/** The two feet of every section, for asserting where railings stand. */
const feet = (sections: readonly RailingSection[]) => sections.flatMap((section) => [section.a, section.b]);

describe('roadRailingSections', () => {
  it('rails a long bridge end to end on both sides, a section every three metres', () => {
    const { road, points, elevations, lifts } = deck(0.3);
    const sections = roadRailingSections(road, points, elevations, lifts);
    for (const side of [1, -1]) {
      const own = sections.filter((section) => Math.sign(section.a.z) === side);
      expect(own.length).toBe(Math.round(40 / SECTION_LENGTH));
      expect(Math.min(...feet(own).map((foot) => foot.x))).toBeLessThan(0.1);
      expect(Math.max(...feet(own).map((foot) => foot.x))).toBeGreaterThan(39.9);
      for (const section of own) expect(Math.hypot(section.b.x - section.a.x, section.b.z - section.a.z)).toBeCloseTo(40 / 13, 6);
    }
    // At full parapet height over the deck, the tag's floor.
    for (const foot of feet(sections)) expect(foot.height).toBeCloseTo(railingHeightForLift(4), 6);
  });

  it('follows a bend in sections short enough that each turns only a few degrees from the last', () => {
    // A quarter circle of radius 15m, as a polyline of 6 segments: 15 degrees a vertex.
    const points = Array.from({ length: 7 }, (_, index) => {
      const angle = (index / 6) * (Math.PI / 2);
      return { x: 15 * Math.sin(angle), z: 15 - 15 * Math.cos(angle) };
    });
    const road: WorldRoad = { id: 'bend', kind: 'primary', width: 10, structure: 'bridge', layer: 1, points };
    const sections = roadRailingSections(road, points, points.map(() => 6), points.map(() => 6));
    expect(sections.length).toBeGreaterThan(0);
    for (const side of [1, -1]) {
      // The outer edge is the one further from the bend's centre at (0, 15).
      const own = sections.filter((section) => Math.sign(Math.hypot(section.a.x, section.a.z - 15) - 15) === side);
      for (let index = 1; index < own.length; index += 1) {
        const before = own[index - 1];
        const after = own[index];
        if (Math.hypot(before.b.x - after.a.x, before.b.z - after.a.z) > 1e-6) continue;
        const turn = Math.abs(Math.atan2(after.b.z - after.a.z, after.b.x - after.a.x) - Math.atan2(before.b.z - before.a.z, before.b.x - before.a.x));
        expect(Math.min(turn, 2 * Math.PI - turn)).toBeLessThan((8 * Math.PI) / 180);
      }
    }
  });

  it('leaves a culvert\'s short bridge bare', () => {
    const road: WorldRoad = {
      id: 'culvert', kind: 'residential', width: 8, structure: 'bridge', layer: 1,
      points: [{ x: 0, z: 0 }, { x: 10, z: 0 }],
    };
    expect(10).toBeLessThan(RAILING_MIN_SPAN);
    expect(roadRailingSections(road, road.points, [1.17, 1.17], [1, 1])).toEqual([]);
  });

  it('stops a bridge\'s railing where its road runs down into a tunnel, at the tunnel\'s floor', () => {
    const { road, points, elevations, lifts } = deck(0.3);
    // The far half lies in a cutting whose floor is the deck's own height; a deck a storey
    // over a cutting keeps its railing.
    const floor = elevations[0];
    const dugAt = (over: number) => (x: number, y: number) => x > 20 && Math.abs(y - (floor + over)) < 1.5;
    const sections = roadRailingSections(road, points, elevations, lifts, undefined, undefined, dugAt(0));
    expect(sections.length).toBeGreaterThan(0);
    for (const foot of feet(sections)) expect(foot.x).toBeLessThanOrEqual(20);
    expect(roadRailingSections(road, points, elevations, lifts, undefined, undefined, dugAt(-6)))
      .toEqual(roadRailingSections(road, points, elevations, lifts));
  });

  it('starts a ramp\'s railing where it is 1.2m up, and keeps each end at its own height', () => {
    // Sampled every two metres, as a profile is: the fade is read at each sample and run
    // straight between them.
    const liftAt = (x: number) => (x < 40 ? 4.5 - (2.3 * x) / 40 : 2.2 - (2.2 * (x - 40)) / 40);
    const road: WorldRoad = {
      id: 'approach', kind: 'primary', width: 10,
      points: Array.from({ length: 41 }, (_, step) => ({ x: step * 2, z: 0 })),
    };
    const lifts = road.points.map((point) => liftAt(point.x));
    const elevations = lifts.map((lift) => 0.17 + lift);
    const sections = roadRailingSections(road, road.points, elevations, lifts);
    // 1.2m is reached at x = 40 + 40 * (1 / 2.2), about 58.2.
    expect(Math.max(...feet(sections).map((foot) => foot.x))).toBeLessThan(58.2);
    const fading = sections.find((section) => section.a.x > 41 && Math.abs(section.a.height - section.b.height) > 0.01);
    expect(fading).toBeDefined();
    for (const foot of feet(sections)) expect(foot.height).toBeGreaterThanOrEqual(0.18);
  });

  it('stands along both edges of a deck, inside its paved width, on the deck', () => {
    const { road, points, elevations, lifts } = deck(4.5);
    const sections = roadRailingSections(road, points, elevations, lifts);
    const zs = feet(sections).map((foot) => foot.z);
    expect(Math.max(...zs)).toBeCloseTo(5 - 0.3, 6);
    expect(Math.min(...zs)).toBeCloseTo(-(5 - 0.3), 6);
    for (const foot of feet(sections)) expect(foot.y).toBeCloseTo(elevations[0], 6);
  });

  it('builds nothing for a road lying on the ground, however long', () => {
    const plain = deck(0.3, 'ground');
    expect(roadRailingSections(plain.road, plain.points, plain.elevations, plain.lifts)).toEqual([]);
  });

  it('stands both sides on a deck that falls across its width', () => {
    // A deck lying across a bank, its +offset kerb (the +z side here) 40cm above the other.
    const { road, points, elevations, lifts } = deck(4.5);
    const tilts = points.map(() => 0.4);
    const sections = roadRailingSections(road, points, elevations, lifts, undefined, tilts);
    for (const side of [1, -1]) {
      const deckAtRail = elevations[0] + side * ((5 - 0.3) / 5) * (0.4 / 2);
      for (const foot of feet(sections).filter((candidate) => Math.sign(candidate.z) === side)) expect(foot.y).toBeCloseTo(deckAtRail, 6);
    }
  });

  it('keeps to the deck through a bend rather than cutting the corner', () => {
    const road: WorldRoad = {
      id: 'bend', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 40 }],
    };
    const sections = roadRailingSections(road, road.points, road.points.map(() => 4.67), road.points.map(() => 4.5));
    for (const foot of feet(sections)) {
      expect(foot.x).toBeLessThanOrEqual(45);
      expect(foot.z).toBeLessThanOrEqual(45);
      expect(foot.z).toBeGreaterThanOrEqual(-5);
    }
  });

  it('keeps the railing over a road on another level, and opens it for a narrow path that joins', () => {
    const joining = (height: number, width: number): Map<string, RoadElevationProfile> => new Map([['joining', {
      roadId: 'joining', structure: 'bridge', layer: 1, width, unresolvedCrossings: [],
      samples: [
        { point: { x: 20, z: -20 }, height, distanceAlong: 0 },
        { point: { x: 20, z: 20 }, height, distanceAlong: 40 },
      ],
    } satisfies RoadElevationProfile]]);
    const { road, points, elevations, lifts } = deck(4.5);
    const plain = roadRailingSections(road, points, elevations, lifts);
    expect(roadRailingSections(road, points, elevations, lifts, joining(0.14, 8))).toEqual(plain);
    const path = roadRailingSections(road, points, elevations, lifts, joining(4.67, 0.6));
    for (const section of path) {
      expect(Math.max(section.a.x, section.b.x) < 19.7 || Math.min(section.a.x, section.b.x) > 20.3).toBe(true);
    }
  });

  it('keeps the railing between two decks that only run edge to edge at different heights', () => {
    const beside = (height: number): Map<string, RoadElevationProfile> => new Map([['beside', {
      roadId: 'beside', structure: 'bridge', layer: 1, width: 10, unresolvedCrossings: [],
      samples: [
        { point: { x: 0, z: 9.6 }, height, distanceAlong: 0 },
        { point: { x: 40, z: 9.6 }, height, distanceAlong: 40 },
      ],
    } satisfies RoadElevationProfile]]);
    const { road, points, elevations, lifts } = deck(4.5);
    const facing = (height: number) => roadRailingSections(road, points, elevations, lifts, beside(height)).filter(({ a: foot }) => foot.z > 0);
    expect(facing(4.67 - 0.7).length).toBeGreaterThan(10);
    expect(facing(4.67)).toHaveLength(0);
  });

  it.each([0, 0.7, -0.7])('leaves both carriageways open where bridge decks join, %s m apart', (apart) => {
    const profile: RoadElevationProfile = {
      roadId: 'joining-road', structure: 'bridge', layer: 1, width: 8, unresolvedCrossings: [],
      samples: [
        { point: { x: 20, z: -20 }, height: 4.67 + apart, distanceAlong: 0 },
        { point: { x: 20, z: 20 }, height: 4.67 + apart, distanceAlong: 40 },
      ],
    };
    const { road, points, elevations, lifts } = deck(4.5);
    const sections = roadRailingSections(road, points, elevations, lifts, new Map([[profile.roadId, profile]]));
    for (const section of sections) {
      const low = Math.min(section.a.x, section.b.x);
      const high = Math.max(section.a.x, section.b.x);
      expect(high < 16 || low > 24).toBe(true);
    }
    expect(sections.some((section) => section.a.x < 10)).toBe(true);
    expect(sections.some((section) => section.a.x > 30)).toBe(true);
  });
});

describe('lineRailingSectionsJob', () => {
  const run = (job: Generator<void, RailingSection[], void>) => {
    let step = job.next();
    while (!step.done) step = job.next();
    return step.value;
  };
  const line = (lift: (x: number) => number) => Array.from({ length: 13 }, (_, step) => ({ x: step * 5, y: 4, z: 0, lift: lift(step * 5) }));

  it('rails a line off the ground end to end, and nothing under the least lift', () => {
    const sections = run(lineRailingSectionsJob([line(() => 5)], 1.2));
    expect(Math.min(...feet(sections).map((foot) => foot.x))).toBeLessThan(0.1);
    expect(Math.max(...feet(sections).map((foot) => foot.x))).toBeGreaterThan(59.9);
    expect(run(lineRailingSectionsJob([line(() => 1)], 1.2))).toEqual([]);
  });

  it('rails a line level with its ground where the ground under it is dug away', () => {
    const over = (x: number) => (x > 20 && x < 40 ? 5 : 0);
    const sections = run(lineRailingSectionsJob([line(() => 0)], 1.2, () => false, over));
    const along = feet(sections).map((foot) => foot.x);
    expect(Math.min(...along)).toBeGreaterThan(15);
    expect(Math.min(...along)).toBeLessThan(24);
    expect(Math.max(...along)).toBeLessThan(45);
    expect(Math.max(...along)).toBeGreaterThan(36);
  });

  /** The largest turn, in degrees, between two sections that meet end to end. */
  const worstTurn = (sections: RailingSection[]) => {
    let worst = 0;
    for (let index = 1; index < sections.length; index += 1) {
      const p = sections[index - 1];
      const q = sections[index];
      if (Math.hypot(p.b.x - q.a.x, p.b.z - q.a.z) > 1e-6) continue;
      const turn = Math.abs(Math.atan2(q.b.z - q.a.z, q.b.x - q.a.x) - Math.atan2(p.b.z - p.a.z, p.b.x - p.a.x));
      worst = Math.max(worst, (Math.min(turn, 2 * Math.PI - turn) * 180) / Math.PI);
    }
    return worst;
  };

  it('rounds a gore nose\'s tight corner in sections that each turn only a few degrees', () => {
    // A deck outline's corner, as the closing rounds it: a 2.5 m radius quarter circle
    // between two straights, in 16 segments.
    const corner = [
      { x: -10, y: 4, z: 0, lift: 5 },
      ...Array.from({ length: 17 }, (_, step) => {
        const angle = (step / 16) * (Math.PI / 2);
        return { x: 2.5 * Math.sin(angle), y: 4, z: 2.5 - 2.5 * Math.cos(angle), lift: 5 };
      }),
      { x: 2.5, y: 4, z: 12.5, lift: 5 },
    ];
    expect(worstTurn(run(lineRailingSectionsJob([corner], 1.2)))).toBeLessThan(9);
  });

  it('runs straight past a sliver the outline left, rather than out round it and back', () => {
    const spiked = [
      { x: 0, y: 4, z: 0, lift: 5 }, { x: 10, y: 4, z: 0, lift: 5 },
      { x: 10.05, y: 4, z: 0.4, lift: 5 }, { x: 10.1, y: 4, z: 0, lift: 5 },
      { x: 20, y: 4, z: 0, lift: 5 },
    ];
    const sections = run(lineRailingSectionsJob([spiked], 1.2));
    for (const section of sections) expect(Math.max(Math.abs(section.a.z), Math.abs(section.b.z))).toBeLessThan(0.02);
    expect(worstTurn(sections)).toBeLessThan(2);
  });

  it('is left open where the road carries on', () => {
    const sections = run(lineRailingSectionsJob([line(() => 5)], 1.2, (x) => x > 20 && x < 40));
    for (const section of sections) expect(Math.max(section.a.x, section.b.x) <= 20 || Math.min(section.a.x, section.b.x) >= 40).toBe(true);
  });
});

describe('a parapet where decks meet', () => {
  const far = (sections: RailingSection[]) => Math.max(...sections.flatMap(({ a, b }) => [a.x, b.x]));
  const at = (x: number, joint = false) => ({ x, y: 6, z: 0, lift: 6, ...(joint ? { joint } : {}) });
  const run = (line: ReturnType<typeof at>[], open: (x: number, joint: boolean) => boolean) => {
    const job = lineRailingSectionsJob([line], 1.2, (x, _y, _z, joint) => open(x, joint));
    let step = job.next();
    while (!step.done) step = job.next();
    return step.value;
  };

  it('stands right up to the joint, though the next deck begins underfoot there', () => {
    const next = (x: number, joint: boolean) => !joint && x > 29.9;
    expect(far(run([at(0), at(30, true)], next))).toBeCloseTo(30, 6);
    // Nor does the next deck's round end stop it, lapping a metre back over this one.
    expect(far(run([at(0), at(30, true)], (x, joint) => !joint && x > 28.8))).toBeCloseTo(30, 6);
    // Anywhere else it runs up to the road that carries on, and stops clear of it.
    const short = far(run([at(0), at(30)], next));
    expect(short).toBeLessThan(29.9);
    expect(short).toBeGreaterThan(29.5);
  });

  it('stops at the edge of a road the deck ends in the middle of', () => {
    // A side street's deck along x, cut at x 30, the middle of a road along z that one
    // section of railing reaches into the middle of.
    const deck = (x0: number, x1: number, z0: number, z1: number) => [x0, 6, z0, x1, 6, z0, x1, 6, z1, x0, 6, z0, x1, 6, z1, x0, 6, z1];
    const profiles = new Map<string, RoadElevationProfile>();
    attachRoadSurfaces(profiles, [
      { id: 'through', triangles: deck(27.5, 32.5, -40, 40) },
      { id: 'next', triangles: deck(130, 170, -0.3, 7.7) },
    ]);
    const open = (x: number, joint: boolean) => carriesOnPastRailing(x, 6, 0, profiles, 'side', joint);
    expect(far(run([at(0), at(30, true)], open))).toBeLessThanOrEqual(27.5);
    expect(far(run([at(0), at(30, true)], open))).toBeGreaterThanOrEqual(27);
    // The deck that takes over from it end to end has its own edge there, and it stands.
    expect(far(run([at(100), at(130, true)], open))).toBeCloseTo(130, 6);
  });

  it('leaves out a block or two standing alone between two openings', () => {
    expect(run([at(0), at(30)], (x) => x < 13 || x > 17)).toEqual([]);
    expect(run([at(0), at(30)], (x) => x < 8).length).toBeGreaterThan(0);
  });
});

describe('railingLookFor', () => {
  const looks = (kind: string) => Array.from({ length: 200 }, (_, index) => railingLookFor(`${kind}-${index}`, kind));

  it('gives a bridge the same look every time', () => {
    expect(railingLookFor('way/123', 'primary')).toEqual(railingLookFor('way/123', 'primary'));
  });

  it('gives a bridge one look across the tiles and the pieces it was cut into', () => {
    // One mapped way, clipped by two tiles and split in two in one of them.
    const ids = [
      'maplibre:transportation:14/9014/4818:244888230:0',
      'maplibre:transportation:14/9014/4818:244888230:1',
      'maplibre:transportation:14/9015/4818:244888230:0',
    ];
    for (let probe = 0; probe < 40; probe += 1) {
      const looks = ids.map((id) => railingLookFor(id.replace('244888230', String(244888230 + probe)), 'secondary'));
      expect(looks[1]).toEqual(looks[0]);
      expect(looks[2]).toEqual(looks[0]);
    }
  });

  it('never puts a motorway guardrail along a footbridge', () => {
    for (const look of looks('path')) expect(look.style).toBe('parapet');
  });

  it('puts most motorways behind a guardrail, two beams high', () => {
    const motorway = looks('motorway');
    const share = motorway.filter((look) => look.style === 'guardrail').length / motorway.length;
    expect(share).toBeGreaterThan(0.7);
    expect(share).toBeLessThan(0.9);
    for (const look of motorway) if (look.style === 'guardrail') expect(look.beams).toBe(2);
  });

  it('gives most streets a concrete parapet, of a height and a tone of its own', () => {
    const street = looks('residential');
    const parapets = street.filter((look) => look.style === 'parapet');
    expect(parapets.length / street.length).toBeGreaterThan(0.65);
    expect(parapets.length / street.length).toBeLessThan(0.85);
    for (const look of parapets) {
      expect(look.height).toBeGreaterThanOrEqual(0.85);
      expect(look.height).toBeLessThanOrEqual(1.05);
    }
    expect(new Set(parapets.map((look) => look.tone)).size).toBe(3);
    for (const look of street) if (look.style === 'guardrail') expect(look.beams).toBe(1);
  });
});
