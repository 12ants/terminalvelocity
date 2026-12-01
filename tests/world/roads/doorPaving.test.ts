import { describe, expect, it } from 'vitest';

import {
  buildPavingGridJob,
  doorFootpath,
  doorPavingJob,
  doorWalk,
  DOOR_PATH_REACH,
  DOOR_PAVING_REACH,
  frontagePaving,
  type DoorPavingContext,
  type PavedDoor,
} from '@/world/roads/doorPaving';
import { planRoadSurface, planTileSidewalk, pointInPolygons, type SurfaceWay } from '@/world/roads/roadSurface';
import { lineBlocked } from '@/world/roads/walkableIndex';
import type { LocalPoint, WorldBuilding } from '@/world/types';

const drive = <T>(job: Generator<void, T, void>): T => {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
};

/** A street along x at `z`, 8m wide, with `pavement` either side of it. */
const street = (z: number, pavement: number): SurfaceWay => ({
  points: [{ x: -60, z }, { x: 60, z }],
  halfWidth: 4,
  layer: 'carriageway',
  pavement,
});

const rect = (x0: number, z0: number, x1: number, z1: number): LocalPoint[] => [
  { x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 },
];

const building = (id: string, ring: LocalPoint[]): WorldBuilding => ({ id, height: 10, properties: {}, rings: [ring] });

function contextFor(ways: SurfaceWay[], buildings: WorldBuilding[] = []): DoorPavingContext {
  return {
    paving: drive(buildPavingGridJob(ways)),
    clear: (ax, az, bx, bz, inside) => !lineBlocked(ax, az, bx, bz, buildings, [], inside),
  };
}

/** A door in the middle of the house's z = 0 wall, opening toward -z. */
const frontDoor = (ring: LocalPoint[]): PavedDoor => ({
  x: 5, z: 0, outwardX: 0, outwardZ: -1, wallStart: ring[0], wallEnd: ring[1],
});

describe('frontage paving', () => {
  it('runs the pavement on to a wall standing within 3m behind it', () => {
    // The pavement's back edge is at z = -3; the wall at z = 0 faces it.
    const house = rect(0, 0, 10, 8);
    const { ways, fronted } = frontagePaving(house, contextFor([street(-10, 3)]));

    expect(ways).toHaveLength(1);
    const [strip] = ways;
    expect(strip.layer).toBe('paved');
    // From just inside the wall's foot to past the pavement's back edge.
    const centre = strip.points[0].z;
    expect(centre + strip.halfWidth).toBeGreaterThan(0);
    expect(centre - strip.halfWidth).toBeLessThan(-3.2);
    expect(fronted).toHaveLength(1);
  });

  it('leaves a front garden deeper than that, and a wall already on the pavement unpaved', () => {
    const house = rect(0, 0, 10, 8);
    expect(frontagePaving(house, contextFor([street(-13, 3)])).ways).toHaveLength(0);
    // Standing on the pavement: counted as fronted, nothing added.
    const onIt = frontagePaving(house, contextFor([street(-7, 3)]));
    expect(onIt.ways).toHaveLength(0);
    expect(onIt.fronted).toHaveLength(1);
  });

  it('does not pave toward a street with a verge', () => {
    expect(frontagePaving(rect(0, 0, 10, 8), contextFor([street(-6, 0)])).ways).toHaveLength(0);
  });

  it('does not pave across a neighbour standing in between', () => {
    const neighbour = rect(-5, -2.5, 15, -1);
    const house = rect(0, 0, 10, 8);
    const context = contextFor([street(-10, 3)], [building('neighbour', neighbour)]);
    expect(frontagePaving(house, context).ways).toHaveLength(0);
  });

  it('only paves the walls that face the pavement, whichever way the ring winds', () => {
    const house = rect(0, 0, 10, 8);
    const clockwise = [...house].reverse();
    for (const ring of [house, clockwise]) {
      const { ways } = frontagePaving(ring, contextFor([street(-10, 3)]));
      expect(ways).toHaveLength(1);
      expect(ways[0].points.every((point) => point.z < 0)).toBe(true);
    }
  });
});

describe("a door's walk", () => {
  const house = rect(0, 0, 10, 8);

  it('goes straight out of the door into the pavement', () => {
    // Back edge at z = -6: six metres of lawn in front of the door.
    const walk = doorWalk(frontDoor(house), contextFor([street(-13, 3)]));

    expect(walk).not.toBeNull();
    expect(walk!.layer).toBe('paved');
    expect(walk!.points[0]).toEqual({ x: 5, z: 0 });
    expect(walk!.points.at(-1)!.x).toBeCloseTo(5);
    expect(walk!.points.at(-1)!.z).toBeLessThan(-6.2);
  });

  it('is not laid where the wall has a frontage, or the door is on the pavement already', () => {
    const near = contextFor([street(-10, 3)]);
    const { fronted } = frontagePaving(house, near);
    expect(doorWalk(frontDoor(house), near, fronted)).toBeNull();
    expect(doorWalk(frontDoor(house), contextFor([street(-7, 3)]))).toBeNull();
  });

  it('turns toward a pavement past the end of its wall', () => {
    // Nothing in front; a street with a pavement runs north-south past the x = 10 end.
    const sideStreet: SurfaceWay = { points: [{ x: 22, z: -60 }, { x: 22, z: 60 }], halfWidth: 4, layer: 'carriageway', pavement: 3 };
    // 35 degrees off straight out, the pavement's edge at x = 15 is 9.6m from x = 9.5.
    const walk = doorWalk({ ...frontDoor(house), x: 9.5 }, contextFor([sideStreet]));

    expect(walk).not.toBeNull();
    expect(walk!.points).toHaveLength(3);
    // Out of the door first, then toward the street.
    expect(walk!.points[1].x).toBeCloseTo(9.5);
    expect(walk!.points[1].z).toBeLessThan(0);
    expect(walk!.points[2].x).toBeGreaterThan(15);
  });

  it('is not laid across a carriageway, past its reach, or through a building', () => {
    // A street with a verge between the door and a pavement beyond it.
    expect(doorWalk(frontDoor(house), contextFor([street(-5, 0), street(-15, 2)]))).toBeNull();
    expect(doorWalk(frontDoor(house), contextFor([street(-(DOOR_PAVING_REACH + 9), 3)]))).toBeNull();
    const shed = rect(2, -4, 8, -2);
    expect(doorWalk(frontDoor(house), contextFor([street(-13, 3)], [building('shed', shed)]))).toBeNull();
  });
});

describe('door paving in the surface plan', () => {
  it('puts paving under the step of a door set back from the street', () => {
    const house = rect(0, 0, 10, 8);
    const ways = [street(-13, 3)];
    const added = drive(doorPavingJob([{ ring: house, doors: [frontDoor(house)] }], contextFor(ways)));
    const stepAt = { x: 5, z: -0.8 };

    const sidewalkAt = (planned: SurfaceWay[], point: { x: number; z: number }) => {
      const plan = planRoadSurface(planned);
      const tile = plan.tileAt(point.x, point.z);
      return !!tile && pointInPolygons(planTileSidewalk(tile), point.x, point.z);
    };
    expect(sidewalkAt(ways, stepAt)).toBe(false);
    expect(sidewalkAt([...ways, ...added], stepAt)).toBe(true);
    // The lawn either side of the walk stays lawn.
    expect(sidewalkAt([...ways, ...added], { x: -4, z: -2 })).toBe(false);
  });

  it('runs in slices over many buildings', () => {
    const ways = [street(-10, 3)];
    const buildings = Array.from({ length: 120 }, (_, index) => {
      const ring = rect(index * 12, 0, index * 12 + 10, 8);
      return { ring, doors: [{ ...frontDoor(ring), x: index * 12 + 5 }] };
    });
    const job = doorPavingJob(buildings, contextFor(ways));
    let slices = 0;
    let step = job.next();
    while (!step.done) {
      slices += 1;
      step = job.next();
    }
    expect(slices).toBeGreaterThan(2);
    // Every house within the 60m street's reach got its frontage.
    expect(step.value.length).toBeGreaterThan(0);
  });
});

describe("a door's footpath", () => {
  const house = rect(0, 0, 10, 8);
  const lengthOf = (points: readonly LocalPoint[]) => points.slice(1)
    .reduce((sum, point, index) => sum + Math.hypot(point.x - points[index].x, point.z - points[index].z), 0);

  it('goes straight out to a street with a verge, gravel unless the city paves it', () => {
    // The kerb of a verge street 20m out: nothing for a paved walk, everything for a path.
    const context = contextFor([street(-24, 0)]);
    expect(doorWalk(frontDoor(house), context)).toBeNull();
    const path = doorFootpath(frontDoor(house), context);

    expect(path).not.toBeNull();
    expect(path!.layer).toBe('gravel');
    expect(path!.points).toHaveLength(2);
    // Its tip runs on under the street's edge.
    expect(path!.points[1].z).toBeLessThan(-20);
    expect(path!.points[1].z).toBeGreaterThan(-21);
    expect(doorFootpath(frontDoor(house), { ...context, pavedAt: () => true })!.layer).toBe('paved');
  });

  it('ends on a gravel path', () => {
    const gravel: SurfaceWay = { points: [{ x: -40, z: -15 }, { x: 40, z: -15 }], halfWidth: 1, layer: 'gravel', pavement: 0 };
    const path = doorFootpath(frontDoor(house), contextFor([gravel]));
    expect(path!.points.at(-1)!.z).toBeCloseTo(-14.6, 1);
  });

  it('turns along the house to a street past its end', () => {
    // A verge street running north-south 6m past the house's x = 10 end; nothing ahead.
    const side: SurfaceWay = { points: [{ x: 20, z: -60 }, { x: 20, z: 60 }], halfWidth: 4, layer: 'carriageway', pavement: 0 };
    const path = doorFootpath(frontDoor(house), contextFor([side]));

    expect(path).not.toBeNull();
    expect(path!.points).toHaveLength(3);
    expect(path!.points[1]).toEqual({ x: 5, z: -1.5 });
    expect(path!.points[2].x).toBeGreaterThan(16);
  });

  it('is not laid where nothing is in reach or only past a building', () => {
    expect(doorFootpath(frontDoor(house), contextFor([street(-(DOOR_PATH_REACH + 10), 0)]))).toBeNull();
    // Boxed in: a wall right across the front, and the house itself behind.
    const fence = rect(-30, -3, 40, -2);
    expect(doorFootpath(frontDoor(house), contextFor([street(-24, 0)], [building('fence', fence)]))).toBeNull();
  });

  it('is not laid from a door that stands on something to walk on', () => {
    expect(doorFootpath(frontDoor(house), contextFor([street(-4, 0)]))).toBeNull();
  });

  it("joins the path a neighbour's door was given rather than run beside it", () => {
    // A row of two houses with a street 30m out; the second door is 4m along.
    const first = rect(0, 0, 4, 8);
    const second = rect(4, 0, 12, 8);
    const ways = drive(doorPavingJob([
      { ring: first, doors: [{ x: 2, z: 0, outwardX: 0, outwardZ: -1, wallStart: first[0], wallEnd: first[1] }] },
      { ring: second, doors: [{ x: 6, z: 0, outwardX: 0, outwardZ: -1, wallStart: second[0], wallEnd: second[1] }] },
    ], contextFor([street(-34, 0)])));

    expect(ways).toHaveLength(2);
    expect(lengthOf(ways[0].points)).toBeGreaterThan(29);
    // The second is a spur onto the first.
    expect(lengthOf(ways[1].points)).toBeLessThan(8);
    expect(ways[1].points.at(-1)!.x).toBeLessThan(3.5);
  });

  it('puts gravel under the step in the surface plan', () => {
    const ways = [street(-24, 0)];
    const added = drive(doorPavingJob([{ ring: house, doors: [frontDoor(house)] }], contextFor(ways)));
    const stepAt = { x: 5, z: -0.8 };
    const plan = planRoadSurface([...ways, ...added]);
    const tile = plan.tileAt(stepAt.x, stepAt.z)!;
    expect(pointInPolygons(tile.gravel, stepAt.x, stepAt.z)).toBe(true);
    expect(pointInPolygons(tile.gravel, 8, -6)).toBe(false);
  });
});

