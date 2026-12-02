import { describe, expect, it } from 'vitest';

import { buildWalkableIndex, buildWalkableIndexJob, rayCapsule } from '@/world/roads/walkableIndex';
import type { WorldArea, WorldBuilding, WorldRoad } from '@/world/types';

const box = (id: string, x0: number, z0: number, x1: number, z1: number): WorldBuilding => ({
  id,
  height: 10,
  properties: { building: 'house' },
  rings: [[{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }]],
});

/** A street running along x at `z`, 8m wide. */
const street = (z: number, extra: Partial<WorldRoad> = {}): WorldRoad => ({
  id: `street:${z}`,
  kind: 'residential',
  width: 8,
  points: [{ x: -60, z }, { x: 60, z }],
  ...extra,
});

const noPavement = () => 0;

describe('rayCapsule', () => {
  const segment = { ax: -10, az: 10, bx: 10, bz: 10, reach: 2 };

  it('meets the strip beside a segment at its edge', () => {
    expect(rayCapsule(0, 0, 0, 1, segment)).toBeCloseTo(8);
  });

  it('is zero from inside it and never for a ray away from it', () => {
    expect(rayCapsule(0, 9, 0, 1, segment)).toBe(0);
    expect(rayCapsule(0, 0, 0, -1, segment)).toBe(Infinity);
  });

  it("meets the round end past a segment's last point", () => {
    // Straight up x = 11: past the end, inside the disc of radius 2 round (10, 10).
    expect(rayCapsule(11, 0, 0, 1, segment)).toBeCloseTo(10 - Math.sqrt(3));
    expect(rayCapsule(13, 0, 0, 1, segment)).toBe(Infinity);
  });
});

describe('walkable index', () => {
  it('finds the pavement straight out of a wall, at its back edge', () => {
    // House front at z = 0 facing -z; street centreline at z = -12, 4m half-width, 3m pavement.
    const house = box('house', 0, 0, 10, 8);
    const index = buildWalkableIndex([street(-12)], [house], [], () => 3);
    const reach = index.reachFrom(5, -0.05, 0, -1, 40);
    expect(reach?.kind).toBe('pavement');
    expect(reach?.distance).toBeCloseTo(12 - 7 - 0.05, 5);
    expect(reach?.dirZ).toBeCloseTo(-1);
  });

  it('reads a carriageway without a pavement as a street, and a footway as a path', () => {
    const index = buildWalkableIndex(
      [street(-12), { id: 'path', kind: 'footway', width: 2, points: [{ x: -20, z: 20 }, { x: 20, z: 20 }] }],
      [],
      [],
      noPavement,
    );
    expect(index.reachFrom(0, 0, 0, -1, 40)?.kind).toBe('street');
    expect(index.reachFrom(0, 0, 0, 1, 40)).toMatchObject({ kind: 'path', distance: 19 });
  });

  it('does not see through a building, and takes what lies past it the other way', () => {
    // A neighbour stands between the wall and the street in front.
    const neighbour = box('neighbour', -10, -8, 20, -4);
    const index = buildWalkableIndex([street(-12), street(30)], [neighbour], [], noPavement);
    expect(index.reachFrom(5, 0, 0, -1, 40)).toBeNull();
    expect(index.reachFrom(5, 0, 0, 1, 40)?.distance).toBeCloseTo(26);
  });

  it('turns toward a street past the corner when nothing is straight ahead', () => {
    // The wall faces +x; a street runs along z = 6 past its end, out of the straight line.
    const index = buildWalkableIndex(
      [{ id: 'side', kind: 'residential', width: 4, points: [{ x: 4, z: 7 }, { x: 40, z: 7 }] }],
      [],
      [],
      noPavement,
    );
    const reach = index.reachFrom(0, 0, 1, 0, 20);
    expect(reach).not.toBeNull();
    expect(reach!.dirZ).toBeGreaterThan(0.5);
  });

  it("is not blocked by an outline traced over the building's own", () => {
    // The map draws the house twice, the copy 20cm proud of the first all round.
    const house = box('house', 0, 0, 10, 8);
    const copy = box('copy', -0.2, -0.2, 10.2, 8.2);
    const index = buildWalkableIndex([street(-12)], [house, copy], [], noPavement);
    expect(index.reachFrom(5, -0.05, 0, -1, 40)?.distance).toBeCloseTo(12 - 4 - 0.05, 5);
  });

  it('does not cross water', () => {
    const lake: WorldArea = {
      id: 'lake',
      kind: 'water',
      rings: [[{ x: -30, z: -9 }, { x: 30, z: -9 }, { x: 30, z: -3 }, { x: -30, z: -3 }]],
    };
    const index = buildWalkableIndex([street(-14)], [], [lake], noPavement);
    expect(index.reachFrom(0, 0, 0, -1, 40)).toBeNull();
  });

  it('leaves out bridges, tunnels, anything off the ground, and motorways', () => {
    const index = buildWalkableIndex(
      [
        street(-10, { structure: 'bridge' }), street(-12, { structure: 'tunnel' }), street(-14, { layer: 1 }),
        street(-16, { kind: 'motorway' }), street(-18, { kind: 'trunk' }),
      ],
      [],
      [],
      noPavement,
    );
    expect(index.reachFrom(0, 0, 0, -1, 40)).toBeNull();
  });

  it('answers a query beyond its extent with nothing rather than a wrapped cell', () => {
    const index = buildWalkableIndex([street(0)], [], [], noPavement);
    expect(index.reachFrom(-500, 300, 0, 1, 40)).toBeNull();
    expect(index.reachFrom(200, 0, 1, 0, 40)).toBeNull();
  });

  it('is built in slices', () => {
    const roads = Array.from({ length: 2000 }, (_, index) => street(index * 3));
    const job = buildWalkableIndexJob(roads, [], [], noPavement);
    let slices = 0;
    let step = job.next();
    while (!step.done) {
      slices += 1;
      step = job.next();
    }
    expect(slices).toBeGreaterThan(2);
    expect(step.value.reachFrom(0, 1.5, 0, 1, 10)?.distance).toBe(0);
  });

  it('ignores elevated overhangs >= 2.2m and skips lifted bridge ramps and tunnel approaches', () => {
    const skybridge: WorldBuilding = { ...box('skybridge', -10, -8, 20, -4), minHeight: 3.5 };
    const road = street(-12);
    const underOverhang = buildWalkableIndex([road], [skybridge], [], noPavement);
    expect(underOverhang.reachFrom(5, 0, 0, -1, 40)).not.toBeNull();

    // Lifted bridge ramp (height 2.5m above grade 0) and tunnel approach must not attract doors.
    const liftedProfiles = new Map([
      [road.id, { samples: [{ distanceAlong: 0, height: 2.5, grade: 0 }, { distanceAlong: 120, height: 2.5, grade: 0 }] }],
    ]);
    expect(buildWalkableIndex([road], [], [], noPavement, liftedProfiles).reachFrom(5, 0, 0, -1, 40)).toBeNull();

    const tunnelProfiles = new Map([
      [road.id, { tunnel: 'approach' as const, samples: [{ distanceAlong: 0, height: 0, grade: 0 }] }],
    ]);
    expect(buildWalkableIndex([road], [], [], noPavement, tunnelProfiles).reachFrom(5, 0, 0, -1, 40)).toBeNull();
  });
});

