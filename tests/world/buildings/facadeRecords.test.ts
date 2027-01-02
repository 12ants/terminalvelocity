import { describe, expect, it } from 'vitest';

import { buildFacadeRecord, resolveBuildingDoors, wallGroundLine, wallLowestGround } from '@/world/buildings/facadeRecords';
import { buildCarriagewayIndex } from '@/world/roads/carriagewayIndex';
import { buildWalkableIndex } from '@/world/roads/walkableIndex';
import { DEFAULT_DOOR_BOTTOM, DEFAULT_DOOR_HEIGHT } from '@/world/buildings/doorPlacement';
import { STOOP_RISER } from '@/world/buildings/doorstep';
import { STOREY_GROUND_RESERVE, STOREY_ROOF_RESERVE, WINDOW_ARCHETYPES, WINDOW_SILL_HEIGHT } from '@/world/buildings/facadeLayout';
import { FACADE_VARIANT_SCALES } from '@/world/buildings/buildingFacade';
import {
  doorZone,
  SHOPFRONT_METRICS,
  shopfrontLevels,
  solveShopfrontBays,
} from '@/world/buildings/facadeOrnament';
import type { WorldBuilding } from '@/world/types';

const rectangle: WorldBuilding = {
  id: 'building-a',
  height: 16,
  properties: { type: 'apartments' },
  rings: [[
    { x: 0, z: 0 },
    { x: 12, z: 0 },
    { x: 12, z: 8 },
    { x: 0, z: 8 },
    { x: 0, z: 0 },
  ]],
};

describe('buildFacadeRecord', () => {
  it('derives outward, finite walls with centered window grids and one fallback door', () => {
    const record = buildFacadeRecord(rectangle);

    expect(record?.walls).toHaveLength(4);
    // Walls follow the canonical footprint winding (see orientFootprint), so this
    // counter-clockwise ring is walked in reverse from its own vertex order: the x=0
    // edge first, not the z=0 edge.
    expect(record?.walls.map(wall => wall.width)).toEqual([8, 12, 8, 12]);
    expect(record?.walls.filter(wall => wall.door)).toHaveLength(1);
    expect(record?.walls.find(wall => wall.door)?.door?.source).toBe('fallback');
    expect(record).toMatchObject({ id: 'building-a', centerX: 6, centerZ: 4, doorOutcome: 'fallback' });
    expect(record?.walls.map(wall => [wall.outwardX, wall.outwardZ])).toEqual([
      [-1, 0],
      [0, 1],
      [1, 0],
      [0, -1],
    ]);
    expect(record?.walls[0]).toMatchObject({ centerX: 0, centerY: 8, centerZ: 4 });

    for (const wall of record?.walls ?? []) {
      expect([
        wall.centerX,
        wall.centerY,
        wall.centerZ,
        wall.width,
        wall.height,
        wall.yaw,
        wall.outwardX,
        wall.outwardZ,
        wall.seed,
      ].every(Number.isFinite)).toBe(true);
      expect(wall.layout.startX).toBeCloseTo(wall.width - wall.layout.endX);
      expect(wall.layout.startY - wall.profile.firstFloorHeight).toBeCloseTo(
        wall.height - wall.profile.roofPadding - wall.layout.endY,
      );
    }
  });

  it('is deterministic and treats equivalent open and closed rings identically', () => {
    const closed = buildFacadeRecord(rectangle);
    const open = buildFacadeRecord({
      ...rectangle,
      rings: [rectangle.rings[0].slice(0, -1)],
    });

    expect(buildFacadeRecord(rectangle)).toEqual(closed);
    expect(open).toEqual(closed);
  });

  it('uses polygon area rather than vertex density for the footprint centroid', () => {
    const record = buildFacadeRecord({
      ...rectangle,
      rings: [[
        { x: 0, z: 0 },
        { x: 12, z: 0 },
        { x: 12, z: 8 },
        { x: 8, z: 8 },
        { x: 4, z: 8 },
        { x: 0, z: 8 },
      ]],
    });

    expect(record).toMatchObject({ centerX: 6, centerZ: 4 });
  });

  it('uses normalized building height for the office fallback', () => {
    const record = buildFacadeRecord({ ...rectangle, height: 64, properties: {} });

    // 64m is seventeen storeys of office windows, starting on the ground floor over its
    // ground reserve.
    expect(record?.walls[0].profile).toMatchObject({
      firstFloorHeight: WINDOW_SILL_HEIGHT + STOREY_GROUND_RESERVE,
      windowColor: expect.any(String),
    });
    expect(record?.walls[0].layout.rows).toBe(17);
    expect(record?.walls[0].profileKey).toMatch(/^office:/);
  });

  it('derives facade family and mapped color from building properties', () => {
    const industrial = buildFacadeRecord({
      ...rectangle,
      properties: {
        building: 'warehouse',
        'building:use': 'industrial',
        'building:material': 'brick',
        'building:colour': '#a05a44',
      },
    });

    expect(industrial?.walls[0].profileKey).toMatch(/^industrial:/);
    expect(industrial?.walls[0].profile).toMatchObject({
      wallColor: '#A05A44',
      firstFloorHeight: 6,
      litRatio: 0.2,
    });
    expect(industrial?.walls.find(wall => wall.door)?.door?.style.kind).toBe('service');
  });

  it('gives a tagged shop the store family and a shopfront at street level beside its door', () => {
    const shop = buildFacadeRecord({ ...rectangle, properties: { shop: 'bakery' } });

    expect(shop?.walls[0].family).toBe('store');
    expect(shop?.walls[0].profileKey).toMatch(/^store:/);
    const doorWall = shop!.walls.find(wall => wall.door)!;
    const door = doorWall.door!;
    expect(door.style.kind).toBe('shopfront');
    const ornament = doorWall.ornament!;
    expect(ornament.shopfront).toBeDefined();
    // The fascia over the display glass clears the door; the door's transom fills the gap.
    const { glassTop } = shopfrontLevels(ornament.groundTop);
    expect(glassTop).toBeGreaterThan(door.bottom + door.height);
    // Display bays are wider than the flats' windows over them, and none of them runs
    // into the door.
    const zone = doorZone(door, doorWall.doorOrnament?.bits ?? 0, ornament);
    const bays = solveShopfrontBays({
      layout: doorWall.layout,
      profile: doorWall.profile,
      door: { centerX: door.centerX, zoneHalf: zone.half },
    });
    expect(bays.length).toBeGreaterThan(0);
    for (const bay of bays) {
      expect(bay.width).toBeGreaterThan(doorWall.profile.windowWidth);
      expect(Math.abs(bay.centerX - door.centerX)).toBeGreaterThanOrEqual(bay.width / 2 + zone.half);
    }
  });

  it('builds a store as flats over a shop: the grid follows the storeys and its ground row gives way to the shopfront', () => {
    const shop = buildFacadeRecord({ ...rectangle, id: 'corner-shop', height: 19, properties: { shop: 'clothes' } });
    const doorWall = shop!.walls.find(wall => wall.door)!;
    // 19m is five storeys of flats, the first of them the shop's.
    expect(doorWall.layout.rows).toBe(5);
    expect(doorWall.ornament?.groundTop).toBeCloseTo(doorWall.layout.startY - WINDOW_SILL_HEIGHT + doorWall.profile.windowSpacingY);
    expect(doorWall.layout.startY + doorWall.profile.windowSpacingY).toBeGreaterThan(doorWall.ornament!.groundTop);
  });

  it('gives a one-storey shop a pavilion shopfront even though no window row fits over it', () => {
    // OMT's flat 5m default: no storey count explains it, and no row of flats fits.
    const pavilion = buildFacadeRecord({ ...rectangle, id: 'kiosk', height: 5, properties: { shop: 'kiosk' } });
    const doorWall = pavilion!.walls.find(wall => wall.door)!;
    expect(doorWall.layout.rows).toBe(0);
    expect(doorWall.layout.columns).toBeGreaterThan(0);
    expect(doorWall.ornament?.shopfront).toBeDefined();
    expect(doorWall.ornament?.groundTop).toBe(SHOPFRONT_METRICS.pavilionStorey);
  });

  it('carries mapped entrance tags into deterministic door styling', () => {
    const record = buildFacadeRecord({
      ...rectangle,
      entrances: [{
        point: { x: 6, z: 0 },
        tags: { door: 'double', 'addr:housenumber': '12' },
      }],
    });

    expect(record?.doorOutcome).toBe('mapped');
    expect(record?.walls.find(wall => wall.door)?.door?.style.kind).toBe('double');
  });

  it('attaches a fitted doorstep when world collision context permits it', () => {
    const record = buildFacadeRecord(rectangle, {
      buildings: [rectangle],
      water: [],
    });

    expect(record?.walls.find(wall => wall.door)?.doorstep).toMatchObject({
      kind: 'step',
      height: 0.16,
    });
  });

  it('starts window grids low enough for small houses to actually have ground-floor windows', () => {
    // 12m is three storeys, so the grid starts at the ground-floor sill over a short
    // ground reserve rather than over the standard 4.0m blank band. That can put row 0 at
    // door height; the fragment shader is what guarantees no window cell overlaps the
    // door itself (see buildingFacade.ts).
    const lowRise = buildFacadeRecord({ ...rectangle, height: 12 });
    expect(lowRise?.walls[0].profile.firstFloorHeight).toBeCloseTo(WINDOW_SILL_HEIGHT + STOREY_GROUND_RESERVE);
    expect(lowRise?.walls[0].layout.startY).toBeCloseTo(WINDOW_SILL_HEIGHT + STOREY_GROUND_RESERVE);
    for (const wall of lowRise?.walls ?? []) {
      expect(wall.layout.columns).toBeGreaterThan(0);
      expect(wall.layout.rows).toBe(3);
    }
  });

  it('keeps the low-rise profile for a height no storey count explains', () => {
    // OMT's flat 5m default for an untagged footprint is one row either way, but on the
    // old profile, not at a 5m "floor" height.
    const untagged = buildFacadeRecord({ ...rectangle, height: 5 });
    expect(untagged?.walls[0].profile.firstFloorHeight).toBeCloseTo(1.25);
    expect(untagged?.walls[0].layout.rows).toBe(1);
  });

  it('draws one window row per storey on an OpenMapTiles building, from the ground floor up', () => {
    // render_height is ceil(levels * 3.66): 22m is six storeys. The fixed 3m pitch over a
    // 4m windowless ground floor drew this as seven.
    const record = buildFacadeRecord({
      ...rectangle,
      id: 'omt-block',
      height: 22,
      properties: { render_height: 22, type: 'residential', class: 'residential' },
    });
    expect(record?.walls.length).toBe(4);
    for (const wall of record?.walls ?? []) {
      expect(wall.layout.rows).toBe(6);
      expect(wall.layout.startY).toBeLessThan(1.5);
    }
    expect(record?.walls.filter(wall => wall.door)).toHaveLength(1);
  });

  it('follows an explicit storey count over the height estimate', () => {
    const record = buildFacadeRecord({ ...rectangle, height: 12, appearance: { levels: 4 } });
    expect(record?.walls.every(wall => wall.layout.rows === 4)).toBe(true);
    // 3m storeys, less the ground and roof reserves shared between the four.
    expect(record?.walls[0].profile.windowSpacingY).toBeCloseTo(3 - (STOREY_GROUND_RESERVE + STOREY_ROOF_RESERVE) / 4);
  });

  it('builds villas, blocks and slabs with their own window module rather than one for the whole city', () => {
    const villa = buildFacadeRecord({ ...rectangle, id: 'villa', height: 8 });
    const slab = buildFacadeRecord({
      ...rectangle,
      id: 'slab',
      height: 11,
      rings: [[{ x: 0, z: 0 }, { x: 60, z: 0 }, { x: 60, z: 12 }, { x: 0, z: 12 }]],
    });
    const scale = (record: ReturnType<typeof buildFacadeRecord>) => FACADE_VARIANT_SCALES[record!.walls[0].variant as 0 | 1 | 2];

    expect(villa?.walls[0].profile.windowWidth).toBeCloseTo(WINDOW_ARCHETYPES.villa.windowWidth * scale(villa));
    expect(villa?.walls[0].profile.windowSpacingX).toBeCloseTo(WINDOW_ARCHETYPES.villa.windowSpacingX * scale(villa));
    expect(slab?.walls[0].profile.windowWidth).toBeCloseTo(WINDOW_ARCHETYPES.slab.windowWidth * scale(slab));
    expect(villa?.walls.every(wall => wall.layout.rows === 2)).toBe(true);
    expect(slab?.walls.every(wall => wall.layout.rows === 3)).toBe(true);

    // Mid-rise blocks mix classic and slab windows rather than all sharing one.
    const widths = new Set(Array.from({ length: 40 }, (_, index) => {
      const record = buildFacadeRecord({ ...rectangle, id: `block-${index}`, height: 15 });
      return record!.walls[0].profile.windowWidth / scale(record);
    }).map(width => width.toFixed(3)));
    expect(widths).toEqual(new Set([
      WINDOW_ARCHETYPES.classic.windowWidth.toFixed(3),
      WINDOW_ARCHETYPES.slab.windowWidth.toFixed(3),
    ]));
  });

  it('leaves a store a shop storey tall enough for its door, transom and fascia', () => {
    const shop = buildFacadeRecord({ ...rectangle, height: 19, properties: { shop: 'bakery' } });
    for (const wall of shop!.walls.filter(candidate => candidate.ornament?.shopfront)) {
      expect(wall.ornament!.groundTop).toBeGreaterThanOrEqual(SHOPFRONT_METRICS.minStorey);
      expect(shopfrontLevels(wall.ornament!.groundTop).glassTop)
        .toBeGreaterThan(DEFAULT_DOOR_BOTTOM + DEFAULT_DOOR_HEIGHT);
    }
  });

  it('derives outward normals from either ring winding', () => {
    const counterClockwise = buildFacadeRecord(rectangle);
    const clockwise = buildFacadeRecord({
      ...rectangle,
      rings: [[...rectangle.rings[0].slice(0, -1)].reverse()],
    });

    expect(counterClockwise?.walls.map(wall => [wall.outwardX, wall.outwardZ])).toEqual([
      [-1, 0], [0, 1], [1, 0], [0, -1],
    ]);
    expect(clockwise?.walls.map(wall => [wall.outwardX, wall.outwardZ])).toEqual([
      [0, 1], [1, 0], [0, -1], [-1, 0],
    ]);
  });

  it('walks every footprint in one rotational direction, whichever way the source ring wound', () => {
    // The renderer builds each wall's instance matrix as (edge direction, up, outward).
    // That basis is right-handed for one winding and mirrored for the other, and an
    // InstancedMesh cannot correct a mirrored instance — mixed windings would leave half
    // the city's walls, doorsteps and awnings drawn inside-out the moment facades stop
    // rendering DoubleSide.
    const rings = [
      rectangle.rings[0],
      [...rectangle.rings[0].slice(0, -1)].reverse(),
      [{ x: 0, z: 0 }, { x: 24, z: 0 }, { x: 24, z: 18 }, { x: 15, z: 18 },
        { x: 15, z: 6 }, { x: 9, z: 6 }, { x: 9, z: 18 }, { x: 0, z: 18 }],
    ];

    for (const ring of rings) {
      const record = buildFacadeRecord({ ...rectangle, rings: [ring] });
      for (const wall of record?.walls ?? []) {
        // det[(cos yaw, 0, sin yaw), (0, 1, 0), (outwardX, 0, outwardZ)] > 0
        const determinant = Math.cos(wall.yaw) * wall.outwardZ - Math.sin(wall.yaw) * wall.outwardX;
        expect(determinant).toBeGreaterThan(0);
      }
    }
  });

  it('keeps every concave-ring wall offset on its local outward side', () => {
    const record = buildFacadeRecord({
      ...rectangle,
      rings: [[
        { x: 0, z: 0 }, { x: 24, z: 0 }, { x: 24, z: 18 },
        { x: 15, z: 18 }, { x: 15, z: 6 }, { x: 9, z: 6 },
        { x: 9, z: 18 }, { x: 0, z: 18 },
      ]],
    });

    expect(record?.walls.map(wall => [wall.outwardX, wall.outwardZ])).toEqual([
      [-1, 0], [0, 1], [1, 0], [0, 1], [-1, 0],
      [0, 1], [1, 0], [0, -1],
    ]);
  });

  it('rejects non-finite points and zero-length edges', () => {
    expect(buildFacadeRecord({
      ...rectangle,
      rings: [[{ x: 0, z: 0 }, { x: Number.NaN, z: 0 }, { x: 0, z: 8 }]],
    })).toBeNull();
    expect(buildFacadeRecord({
      ...rectangle,
      rings: [[{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 0 }, { x: 0, z: 8 }]],
    })).toBeNull();
  });

  it('rejects a zero-area footprint without emitting non-finite centroid values', () => {
    expect(buildFacadeRecord({
      ...rectangle,
      rings: [[{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 24, z: 0 }]],
    })).toBeNull();
  });

  it('gives small buildings plain facades when no complete window grid fits', () => {
    const record = buildFacadeRecord({
      ...rectangle,
      height: 5,
      rings: [[{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 2 }, { x: 0, z: 2 }]],
    });
    expect(record?.walls).toHaveLength(4);
    expect(record?.walls.every(wall => wall.layout.columns === 0 && wall.layout.rows === 0)).toBe(true);
  });
});

describe('the door and the street', () => {
  // A street running north-south past the rectangle's x = 12 end, 4m off it.
  const walkables = buildWalkableIndex(
    [{ id: 'street', kind: 'residential', width: 8, points: [{ x: 20, z: -60 }, { x: 20, z: 60 }] }],
    [rectangle],
    [],
    () => 0,
  );

  it('puts the guessed door in the wall facing the street, not the longest', () => {
    const plain = buildFacadeRecord(rectangle, { buildings: [rectangle], water: [] });
    const facing = buildFacadeRecord(rectangle, { buildings: [rectangle], water: [], walkables });

    // Without the street, the first of the two 12m walls.
    expect(plain?.walls.findIndex((wall) => wall.door)).toBe(1);
    const wall = facing?.walls.find((candidate) => candidate.door);
    expect([wall?.outwardX, wall?.outwardZ]).toEqual([1, 0]);
    expect(wall?.door?.source).toBe('fallback');
  });

  it('tells the street build the same door the facade draws', () => {
    const doors = resolveBuildingDoors(rectangle, { buildings: [rectangle], walkables });
    const record = buildFacadeRecord(rectangle, { buildings: [rectangle], water: [], walkables });
    const wall = record!.walls.find((candidate) => candidate.door)!;
    const along = wall.door!.centerX - wall.width / 2;

    expect(doors).toHaveLength(1);
    expect(doors[0]).toMatchObject({ outwardX: 1, outwardZ: 0, source: 'fallback' });
    expect(doors[0].x).toBeCloseTo(wall.centerX + Math.cos(wall.yaw) * along);
    expect(doors[0].z).toBeCloseTo(wall.centerZ + Math.sin(wall.yaw) * along);
  });
});

describe('a building on a slope', () => {
  // The ground rises a quarter of a metre a metre toward +z: the rectangle's centroid, on
  // which the building stands, is at 11, its z = 0 wall a metre over the ground and its
  // z = 8 wall a metre into it.
  const groundAt = (_x: number, z: number) => 10 + 0.25 * z;
  const baseY = 11;
  const street = (id: string, from: { x: number; z: number }, to: { x: number; z: number }) => ({ id, kind: 'residential', width: 8, points: [from, to] });
  const southOnly = buildWalkableIndex([street('south', { x: -60, z: -6 }, { x: 60, z: -6 })], [rectangle], [], () => 0);
  const wallFacing = (record: ReturnType<typeof buildFacadeRecord>, x: number, z: number) =>
    record!.walls.find((wall) => wall.outwardX === x && wall.outwardZ === z)!;

  it("draws each wall's ground line, raised where the slope bulges over it", () => {
    const record = buildFacadeRecord(rectangle, { buildings: [rectangle], water: [], baseY, groundAt });
    expect(wallFacing(record, 0, -1).ground).toEqual({ start: -1, end: -1 });
    expect(wallFacing(record, 0, 1).ground).toEqual({ start: 1, end: 1 });
    // Along the slope: from a metre under the base to a metre over it, whichever way walked.
    expect([wallFacing(record, 1, 0).ground!.start, wallFacing(record, 1, 0).ground!.end].sort()).toEqual([-1, 1]);
    const bulge = wallGroundLine({ x: 0, z: 0 }, { x: 8, z: 0 }, (x) => (x === 4 ? 0.5 : 0));
    expect(bulge).toEqual({ start: 0.5, end: 0.5 });
  });

  it('stands the door downhill on a stair down to the ground, the door on its top', () => {
    const record = buildFacadeRecord(rectangle, { buildings: [rectangle], water: [], baseY, groundAt, walkables: southOnly });
    const wall = record!.walls.find((candidate) => candidate.door)!;
    expect([wall.outwardX, wall.outwardZ]).toEqual([0, -1]);
    const stair = wall.doorstep!;
    expect(stair.kind).toBe('stair');
    expect(stair.steps).toBeGreaterThanOrEqual(6);
    // On the ground at its front edge, a quarter of a metre lower for each metre out.
    expect(stair.foot).toBeCloseTo(-1 - 0.25 * stair.depth, 6);
    expect(wall.door!.bottom).toBeCloseTo(DEFAULT_DOOR_BOTTOM + stair.foot! + stair.height, 9);
    // At the floor, give or take a riser and the stoop the door would have had anyway.
    expect(Math.abs(wall.door!.bottom - DEFAULT_DOOR_BOTTOM)).toBeLessThanOrEqual(4 * STOOP_RISER);
  });

  it('lifts a door on the uphill side to the hill, its step standing on it', () => {
    const northOnly = buildWalkableIndex([street('north', { x: -60, z: 14 }, { x: 60, z: 14 })], [rectangle], [], () => 0);
    const record = buildFacadeRecord(rectangle, { buildings: [rectangle], water: [], baseY, groundAt, walkables: northOnly });
    const wall = record!.walls.find((candidate) => candidate.door)!;
    expect([wall.outwardX, wall.outwardZ]).toEqual([0, 1]);
    expect(wall.doorstep!.foot).toBeGreaterThanOrEqual(1);
    expect(wall.door!.bottom).toBeGreaterThan(1);
  });

  it('puts the door in a wall at grade over one as near the street but up or down the hill', () => {
    // Streets 2m off the south wall and the east wall: the south wall stands a metre over
    // the ground, the east wall's middle at it.
    const both = buildWalkableIndex([
      street('south', { x: -60, z: -6 }, { x: 60, z: -6 }),
      street('east', { x: 18, z: -60 }, { x: 18, z: 60 }),
    ], [rectangle], [], () => 0);
    const record = buildFacadeRecord(rectangle, { buildings: [rectangle], water: [], baseY, groundAt, walkables: both });
    const wall = record!.walls.find((candidate) => candidate.door)!;
    expect([wall.outwardX, wall.outwardZ]).toEqual([1, 0]);
    // The street build is told the same door.
    const [door] = resolveBuildingDoors(rectangle, { buildings: [rectangle], walkables: both, baseY, groundAt });
    expect([door.outwardX, door.outwardZ]).toEqual([1, 0]);
  });

  it('gives a wall a footing only where the ground falls past what the wall is drawn down to', () => {
    // A steep plot: a metre a metre, the z = 0 wall four metres over the ground at its foot.
    const steep = (_x: number, z: number) => 10 + z;
    const record = buildFacadeRecord(rectangle, { buildings: [rectangle], water: [], baseY: 14, groundAt: steep });
    expect(wallFacing(record, 0, -1).footing).toBeCloseTo(-4, 9);
    expect(wallFacing(record, 0, 1).footing).toBeUndefined();
    // Along the slope, the wall's lowest end.
    expect(wallFacing(record, 1, 0).footing).toBeCloseTo(-4, 9);
    // The gentle slope above never falls that far.
    const gentle = buildFacadeRecord(rectangle, { buildings: [rectangle], water: [], baseY, groundAt });
    expect(gentle!.walls.every((wall) => wall.footing === undefined)).toBe(true);
    expect(wallLowestGround({ x: 0, z: 0 }, { x: 8, z: 0 }, (x) => -x)).toBe(-8);
  });

  it('is the flat building it always was without the ground', () => {
    const record = buildFacadeRecord(rectangle, { buildings: [rectangle], water: [], baseY, walkables: southOnly });
    expect(record!.walls.every((wall) => wall.ground === undefined)).toBe(true);
    const wall = record!.walls.find((candidate) => candidate.door)!;
    expect(wall.doorstep).not.toHaveProperty('foot');
  });

  it('lowers a downhill door flush to street grade when every step is blocked by a road at the wall', () => {
    // A carriageway touching the south wall (kerb = 0) rejects straight, dog-leg, and single steps.
    const huggingRoad = [{ id: 'hug', kind: 'residential', width: 8, points: [{ x: -40, z: -4 }, { x: 60, z: -4 }] }];
    const withStreet = buildFacadeRecord(rectangle, {
      buildings: [rectangle],
      water: [],
      baseY,
      groundAt,
      walkables: southOnly,
      carriageways: buildCarriagewayIndex(huggingRoad, [rectangle]),
    });
    const wall = withStreet!.walls.find((candidate) => candidate.door)!;
    expect([wall.outwardX, wall.outwardZ]).toEqual([0, -1]);
    expect(wall.doorstep).toBeUndefined();
    // Door lowers to street grade (-1 + DEFAULT_DOOR_BOTTOM) instead of floating at +0.02.
    expect(wall.door!.bottom).toBeCloseTo(DEFAULT_DOOR_BOTTOM - 1, 6);
  });

  it('falls back to a parallel dog-leg stair on a steep downhill drop past 12 risers', () => {
    // 2.6m drop at the south mapped entrance exceeds straight MAX_STOOP_STEPS (12 * 0.16 = 1.92m).
    const steepDrop = (_x: number, z: number) => (z <= 0 ? baseY - 2.6 : baseY);
    const withEntrance: WorldBuilding = {
      ...rectangle,
      entrances: [{ point: { x: 6, z: 0 }, tags: {} }],
    };
    const record = buildFacadeRecord(withEntrance, {
      buildings: [withEntrance],
      water: [],
      baseY,
      groundAt: steepDrop,
      walkables: southOnly,
    });
    const wall = record!.walls.find((candidate) => candidate.door)!;
    expect(wall.doorstep?.dogLeg).toBeDefined();
    expect(wall.doorstep!.steps).toBeGreaterThan(12);
    expect(Math.abs(wall.doorstep!.foot! + wall.doorstep!.height)).toBeLessThanOrEqual(STOOP_RISER);
  });

  it('keeps a guessed door out of a tight (< 0.9m) gap against a neighbouring building', () => {
    // Neighbour 0.5m off the z = 8 wall (narrower than 2 * CHARACTER.radius = 0.84m).
    const neighbour: WorldBuilding = {
      id: 'tight-neighbour',
      height: 16,
      properties: { building: 'apartments' },
      rings: [[{ x: 0, z: 8.5 }, { x: 12, z: 8.5 }, { x: 12, z: 16 }, { x: 0, z: 16 }]],
    };
    const record = buildFacadeRecord(rectangle, { buildings: [rectangle, neighbour], water: [] });
    const wall = record!.walls.find((candidate) => candidate.door)!;
    // Must not open toward +z into the 0.5m gap.
    expect([wall.outwardX, wall.outwardZ]).not.toEqual([0, 1]);
  });

  it('skips any elevated minHeight > 0 building part in resolveBuildingDoors', () => {
    const elevated: WorldBuilding = { ...rectangle, id: 'skybridge', minHeight: 0.8 };
    expect(resolveBuildingDoors(elevated, { buildings: [elevated] })).toEqual([]);
  });
});


