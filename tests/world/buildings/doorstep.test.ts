import { describe, expect, it } from 'vitest';

import {
  DOORSTEP_LIFT,
  MAX_STOOP_STEPS,
  doorstepSurface,
  doorstepSurfaces,
  doorstepTreadAt,
  resolveDogLegDoorstep,
  resolveDoorstep,
  STOOP_LANDING,
  STOOP_RISER,
  STOOP_TREAD,
  stoopDepth,
  type DoorstepRecord,
} from '@/world/buildings/doorstep';
import { buildFacadeRecord } from '@/world/buildings/facadeRecords';
import { buildCarriagewayIndex } from '@/world/roads/carriagewayIndex';
import type { WorldArea, WorldBuilding, WorldRoad } from '@/world/types';

const building: WorldBuilding = {
  id: 'home',
  height: 12,
  properties: { building: 'house' },
  rings: [[
    { x: 0, z: 0 },
    { x: 12, z: 0 },
    { x: 12, z: 8 },
    { x: 0, z: 8 },
  ]],
};

function entrance() {
  const record = buildFacadeRecord(building);
  const wall = record?.walls.find(candidate => candidate.door);
  if (!wall?.door) throw new Error('Expected facade door');
  return { wall, door: wall.door };
}

/** A small axis-aligned ring straddling the ground just outside the entrance wall —
 * built from the wall's own outward normal so these cases keep testing "something is in
 * the way of the step" rather than "the door happens to be on the z=0 wall". */
function obstacleOutsideEntrance(halfWidth: number, reach: number) {
  const { wall } = entrance();
  const alongX = Math.cos(wall.yaw);
  const alongZ = Math.sin(wall.yaw);
  const near = 0.1;
  return [
    { x: wall.centerX - alongX * halfWidth + wall.outwardX * near, z: wall.centerZ - alongZ * halfWidth + wall.outwardZ * near },
    { x: wall.centerX + alongX * halfWidth + wall.outwardX * near, z: wall.centerZ + alongZ * halfWidth + wall.outwardZ * near },
    { x: wall.centerX + alongX * halfWidth + wall.outwardX * reach, z: wall.centerZ + alongZ * halfWidth + wall.outwardZ * reach },
    { x: wall.centerX - alongX * halfWidth + wall.outwardX * reach, z: wall.centerZ - alongZ * halfWidth + wall.outwardZ * reach },
  ];
}

describe('resolveDoorstep', () => {
  it('builds a stoop of the risers asked for, its landing before the door', () => {
    const { wall, door } = entrance();
    for (const steps of [2, 3]) {
      const result = resolveDoorstep({ wall, door, building, allBuildings: [building], water: [], steps });
      expect(result).toMatchObject({ kind: 'stair', steps });
      expect(result!.height).toBeCloseTo(steps * STOOP_RISER);
      expect(result!.depth).toBeCloseTo(stoopDepth(steps));
    }
    // A shop door is at grade, whatever the building is tagged.
    expect(resolveDoorstep({ wall, door, building, allBuildings: [building], water: [], steps: 3, kind: 'landing' }))
      .toMatchObject({ kind: 'landing', steps: 1, height: 0.08 });
  });

  it('creates a bounded residential step outside the entrance wall', () => {
    const { wall, door } = entrance();
    const result = resolveDoorstep({ wall, door, building, allBuildings: [building], water: [] });

    expect(result).toMatchObject({ kind: 'step', yaw: wall.yaw });
    // Centered on the wall, and displaced along its outward normal — never into the
    // building. Asserted through the normal rather than a fixed axis so the case does
    // not silently depend on which footprint edge the door lands on.
    const outwardOffset = (result!.center.x - wall.centerX) * wall.outwardX
      + (result!.center.z - wall.centerZ) * wall.outwardZ;
    const alongOffset = (result!.center.x - wall.centerX) * Math.cos(wall.yaw)
      + (result!.center.z - wall.centerZ) * Math.sin(wall.yaw);
    expect(outwardOffset).toBeGreaterThan(0);
    expect(alongOffset).toBeCloseTo(0);
    expect(result?.depth).toBeLessThanOrEqual(0.9);
    expect(result?.width).toBeLessThanOrEqual(door.width + 0.8);
    expect(result?.height).toBe(0.16);
  });

  it('rejects a footprint that overlaps water', () => {
    const { wall, door } = entrance();
    const water: WorldArea[] = [{
      id: 'water',
      kind: 'water',
      rings: [obstacleOutsideEntrance(2, 2)],
    }];

    expect(resolveDoorstep({ wall, door, building, allBuildings: [building], water })).toBeNull();
  });

  it('still meets water too large to file, and only where it reaches', () => {
    const { wall, door } = entrance();
    // A bay kilometres across whose shore runs through the step: unfileable at the grid's
    // cell size, so it is in every query, and must still be found here.
    const step = obstacleOutsideEntrance(2, 2);
    const bay: WorldArea = {
      id: 'bay', kind: 'water',
      rings: [[...step.slice(0, 2), { x: 3_000, z: 3_000 }, { x: -3_000, z: 3_000 }]],
    };
    expect(resolveDoorstep({ wall, door, building, allBuildings: [building], water: [bay] })).toBeNull();
    // The same bay a few kilometres off leaves the step alone.
    const far: WorldArea = { ...bay, id: 'far', rings: bay.rings.map((ring) => ring.map(({ x, z }) => ({ x: x + 9_000, z }))) };
    expect(resolveDoorstep({ wall, door, building, allBuildings: [building], water: [far] })).not.toBeNull();
  });

  it('rejects a footprint that overlaps a neighboring building', () => {
    const { wall, door } = entrance();
    const neighbor: WorldBuilding = {
      ...building,
      id: 'neighbor',
      rings: [obstacleOutsideEntrance(1, 2)],
    };

    expect(resolveDoorstep({
      wall,
      door,
      building,
      allBuildings: [building, neighbor],
      water: [],
    })).toBeNull();
  });

  it('refuses a step that would stand on a carriageway, and not one on a footway', () => {
    const { wall, door } = entrance();
    // A street along the entrance wall, its kerb 1m out: room for a single step's 0.65m
    // but not for a three-step stoop's 1.35m.
    const kerb = 1;
    const road = (extra: Partial<WorldRoad> = {}): WorldRoad => {
      const alongX = Math.cos(wall.yaw);
      const alongZ = Math.sin(wall.yaw);
      const out = kerb + 4;
      return {
        id: 'street', kind: 'residential', width: 8,
        points: [-1, 1].map((end) => ({
          x: wall.centerX + wall.outwardX * out + alongX * end * 40,
          z: wall.centerZ + wall.outwardZ * out + alongZ * end * 40,
        })),
        ...extra,
      };
    };
    const input = (roads: WorldRoad[], steps: number) => ({
      wall, door, building, allBuildings: [building], water: [], steps,
      carriageways: buildCarriagewayIndex(roads, [building]),
    });
    expect(resolveDoorstep(input([road()], 3))).toBeNull();
    expect(resolveDoorstep(input([road()], 1))).toMatchObject({ kind: 'step' });
    // The pavement is where a step belongs, and a bridge passes over the street.
    expect(resolveDoorstep(input([road({ kind: 'footway' })], 3))).toMatchObject({ kind: 'stair', steps: 3 });
    expect(resolveDoorstep(input([road({ structure: 'bridge' })], 3))).toMatchObject({ kind: 'stair', steps: 3 });
  });

  it('keeps every step of a building in a narrow street off the road, or leaves it off', () => {
    // A street on every side of the block, its kerb `kerb` out from each wall. A sweep of
    // ids rolls stoops of every height and doors on every wall.
    const streetsAround = (kerb: number): WorldRoad[] => {
      const out = kerb + 4;
      return [
        { id: 'n', kind: 'residential', width: 8, points: [{ x: -30, z: -out }, { x: 42, z: -out }] },
        { id: 's', kind: 'residential', width: 8, points: [{ x: -30, z: 8 + out }, { x: 42, z: 8 + out }] },
        { id: 'w', kind: 'residential', width: 8, points: [{ x: -out, z: -30 }, { x: -out, z: 38 }] },
        { id: 'e', kind: 'residential', width: 8, points: [{ x: 12 + out, z: -30 }, { x: 12 + out, z: 38 }] },
      ];
    };
    for (const kerb of [0, 0.9]) {
      const roads = streetsAround(kerb);
      let drawn = 0;
      for (let index = 0; index < 40; index += 1) {
        const block: WorldBuilding = { ...building, id: `block-${index}`, properties: { building: 'apartments' } };
        const record = buildFacadeRecord(block, {
          buildings: [block],
          water: [],
          carriageways: buildCarriagewayIndex(roads, [block]),
        });
        for (const wall of record?.walls ?? []) {
          if (!wall.doorstep) continue;
          drawn += 1;
          expect(wall.doorstep.depth).toBeLessThanOrEqual(kerb);
        }
      }
      // A street at the wall leaves no room for a step; a kerb 0.9m out leaves room
      // for a single one, which a stoop falls back to.
      if (kerb === 0) expect(drawn).toBe(0);
      else expect(drawn).toBeGreaterThan(0);
    }
  });

  it('rejects a door on a wall without enough adjacent width', () => {
    const { wall, door } = entrance();
    expect(resolveDoorstep({
      wall: { ...wall, width: door.width + 0.2 },
      door,
      building,
      allBuildings: [building],
      water: [],
    })).toBeNull();
  });

  it('is deterministic and uses flat hardstanding for service buildings', () => {
    const { wall, door } = entrance();
    const industrial = {
      ...building,
      properties: { building: 'warehouse', 'building:use': 'industrial' },
    };
    const input = { wall, door, building: industrial, allBuildings: [industrial], water: [] };

    expect(resolveDoorstep(input)).toEqual(resolveDoorstep(input));
    expect(resolveDoorstep(input)).toMatchObject({ kind: 'hardstanding', height: 0.08 });
  });
});

describe('doorstepTreadAt', () => {
  // A wall along x at z = 0 facing -z, its base at 2m; the stoop stands out of it.
  const wall = { centerY: 2 + 8, height: 16, outwardX: 0, outwardZ: -1 };
  const stoop = (steps: number): DoorstepRecord => {
    const depth = stoopDepth(steps);
    return {
      center: { x: 5, z: -depth / 2 }, yaw: 0, width: 1.8, depth,
      height: steps * STOOP_RISER, kind: steps > 1 ? 'stair' : 'step', steps,
    };
  };

  it('stands a body on the landing by the wall and on each tread below it', () => {
    const surface = doorstepSurface(stoop(3), wall);
    const base = 2 + DOORSTEP_LIFT;
    // Landing, from the wall out to its edge.
    expect(doorstepTreadAt(surface, 5, -0.1)).toBeCloseTo(base + 3 * STOOP_RISER, 9);
    expect(doorstepTreadAt(surface, 5, -(STOOP_LANDING - 0.01))).toBeCloseTo(base + 3 * STOOP_RISER, 9);
    // The step under it, then the bottom one.
    expect(doorstepTreadAt(surface, 5, -(STOOP_LANDING + 0.1))).toBeCloseTo(base + 2 * STOOP_RISER, 9);
    expect(doorstepTreadAt(surface, 5.8, -(STOOP_LANDING + STOOP_TREAD + 0.1))).toBeCloseTo(base + STOOP_RISER, 9);
  });

  it('is nothing past the stoop\'s ends or its front, or behind the wall', () => {
    const surface = doorstepSurface(stoop(3), wall);
    expect(doorstepTreadAt(surface, 5, -(stoopDepth(3) + 0.05))).toBeNull();
    expect(doorstepTreadAt(surface, 5 + 0.95, -0.3)).toBeNull();
    expect(doorstepTreadAt(surface, 5, 0.1)).toBeNull();
  });

  it('gives a single step or a landing one tread across its whole depth', () => {
    const step = doorstepSurface(stoop(1), wall);
    expect(doorstepTreadAt(step, 5, -0.05)).toBeCloseTo(2 + DOORSTEP_LIFT + STOOP_RISER, 9);
    expect(doorstepTreadAt(step, 5, -(stoopDepth(1) - 0.05))).toBeCloseTo(2 + DOORSTEP_LIFT + STOOP_RISER, 9);
    const landing = doorstepSurface({ ...stoop(1), kind: 'landing', height: 0.08 }, wall);
    expect(doorstepTreadAt(landing, 5, -0.4)).toBeCloseTo(2 + DOORSTEP_LIFT + 0.08, 9);
  });

  it('follows a wall at any angle', () => {
    // The same stoop on a wall turned 90 degrees: along z, facing +x.
    const turned = doorstepSurface(
      { ...stoop(2), center: { x: stoopDepth(2) / 2, z: 5 }, yaw: Math.PI / 2 },
      { ...wall, outwardX: 1, outwardZ: 0 },
    );
    expect(doorstepTreadAt(turned, 0.2, 5)).toBeCloseTo(2 + DOORSTEP_LIFT + 2 * STOOP_RISER, 9);
    expect(doorstepTreadAt(turned, STOOP_LANDING + 0.1, 5.5)).toBeCloseTo(2 + DOORSTEP_LIFT + STOOP_RISER, 9);
    expect(doorstepTreadAt(turned, 0.2, 6.2)).toBeNull();
  });
});

describe('a doorstep on a slope', () => {
  /** The ground over the wall's base: `drop` under it at the wall, falling `slope` metres a
   * metre further out from the entrance wall. */
  const falling = (drop: number, slope = 0) => {
    const { wall } = entrance();
    return (x: number, z: number) => {
      const out = (x - wall.centerX) * wall.outwardX + (z - wall.centerZ) * wall.outwardZ;
      return -drop - slope * out;
    };
  };
  const resolve = (footAt: (x: number, z: number) => number, extra: Partial<Parameters<typeof resolveDoorstep>[0]> = {}) => {
    const { wall, door } = entrance();
    return resolveDoorstep({ wall, door, building, allBuildings: [building], water: [], steps: 1, footAt, ...extra });
  };

  it('stands on the ground in front of a door above it, with as many risers as reach it', () => {
    const level = resolve(falling(1));
    // One riser for the step itself and six more for the metre down.
    expect(level).toMatchObject({ kind: 'stair', steps: 7, foot: -1 });
    expect(level!.foot! + level!.height).toBeCloseTo(7 * STOOP_RISER - 1, 9);
    // Where the ground keeps falling, the stair reaches out to where it meets it.
    const slope = resolve(falling(1, 0.1))!;
    expect(slope.steps).toBe(9);
    expect(slope.foot).toBeCloseTo(-1 - 0.1 * stoopDepth(9), 9);
  });

  it('stops at the most risers a stoop is given, or at fewer when told', () => {
    expect(resolve(falling(5))).toMatchObject({ steps: MAX_STOOP_STEPS, foot: -5 });
    expect(resolve(falling(5), { maxSteps: 6 })).toMatchObject({ steps: 6 });
  });

  it('stands on the hill on the uphill side, as the step it would be on the flat', () => {
    const uphill = resolve(falling(-0.8, -0.1))!;
    expect(uphill.kind).toBe('step');
    expect(uphill.foot).toBeCloseTo(0.8 + 0.1 * 0.65, 9);
  });

  it('makes a landing a flight where the ground falls away from it', () => {
    expect(resolve(falling(0.5), { kind: 'landing' })).toMatchObject({ kind: 'stair', steps: 3, foot: -0.5 });
    // A few centimetres under a landing is still a landing.
    expect(resolve(falling(0.05), { kind: 'landing' })).toMatchObject({ kind: 'landing' });
  });

  it('is what it was on flat ground, with no foot at all', () => {
    const { wall, door } = entrance();
    const flat = resolveDoorstep({ wall, door, building, allBuildings: [building], water: [], steps: 2 });
    expect(flat).not.toHaveProperty('foot');
    expect(resolve(() => 0, { steps: 2 })).toMatchObject({ kind: 'stair', steps: 2, foot: 0 });
  });

  it('is stood on from the ground it stands on', () => {
    const { wall } = entrance();
    const stair = resolve(falling(1))!;
    const surface = doorstepSurface(stair, wall);
    const base = wall.centerY - wall.height / 2;
    expect(surface.baseY).toBeCloseTo(base - 1, 9);
    // The bottom tread, at the stair's front edge, is one riser over the ground.
    const front = stair.depth / 2 - 0.05;
    const x = stair.center.x + wall.outwardX * front;
    const z = stair.center.z + wall.outwardZ * front;
    expect(doorstepTreadAt(surface, x, z)).toBeCloseTo(base - 1 + DOORSTEP_LIFT + STOOP_RISER, 9);
  });

  it('triggers downhill stairs at a hill crest where ground plunges just outside the wall', () => {
    // Ground is level at the wall (0) but drops 0.6m a metre out.
    const crest = resolve(falling(0, 0.6))!;
    expect(crest.kind).toBe('stair');
    expect(crest.steps).toBeGreaterThanOrEqual(4);
    expect(crest.foot).toBeLessThan(-0.5);
  });

  it('computes a masonry skirt on a cross-slope so downhill corners never float', () => {
    const { wall } = entrance();
    const alongX = Math.cos(wall.yaw);
    const alongZ = Math.sin(wall.yaw);
    const crossSlope = (x: number, z: number) => {
      const along = (x - wall.centerX) * alongX + (z - wall.centerZ) * alongZ;
      return -0.6 - Math.max(0, along) * 0.4;
    };
    const result = resolve(crossSlope)!;
    expect(result.skirt).toBeDefined();
    expect(result.skirt!).toBeGreaterThan(0.2);
  });

  it('ignores sibling building:part rings and elevated overhangs >= 2.2m', () => {
    const { wall, door } = entrance();
    const overhang: WorldBuilding = {
      ...building,
      id: 'skybridge',
      minHeight: 3.5,
      rings: [obstacleOutsideEntrance(1, 2)],
    };
    expect(resolveDoorstep({
      wall, door, building, allBuildings: [building, overhang], water: [],
    })).not.toBeNull();

    // Co-incident parent/sibling building:part sharing the facade wall (within trace jitter)
    // does not block a doorstep whose front edge exits into open air.
    const siblingShell: WorldBuilding = {
      ...building,
      id: 'parent-shell',
      rings: [[{ x: -0.1, z: -0.1 }, { x: 12.1, z: -0.1 }, { x: 12.1, z: 8.1 }, { x: -0.1, z: 8.1 }]],
    };
    expect(resolveDoorstep({
      wall, door, building, allBuildings: [building, siblingShell], water: [],
    })).not.toBeNull();
  });

  it('resolves a parallel-to-facade dog-leg stair with walkable landing and flight surfaces', () => {
    const { wall, door } = entrance();
    const dogLeg = resolveDogLegDoorstep({
      wall,
      door,
      building,
      allBuildings: [building],
      water: [],
      footAt: falling(2.4),
    })!;
    expect(dogLeg).not.toBeNull();
    expect(dogLeg.dogLeg).toBeDefined();
    expect(dogLeg.steps).toBe(15);
    const surfaces = doorstepSurfaces(dogLeg, wall);
    expect(surfaces).toHaveLength(2);
    const landingY = doorstepTreadAt(surfaces[0], dogLeg.center.x, dogLeg.center.z);
    const flightY = doorstepTreadAt(surfaces[1], dogLeg.dogLeg!.center.x, dogLeg.dogLeg!.center.z);
    expect(landingY).not.toBeNull();
    expect(flightY).not.toBeNull();
    expect(landingY!).toBeGreaterThan(flightY!);
  });
});


