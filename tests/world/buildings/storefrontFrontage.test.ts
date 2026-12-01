import { describe, expect, it } from 'vitest';

import { buildFacadeRecord, resolveBuildingWallColor } from '@/world/buildings/facadeRecords';
import { DEFAULT_DOOR_BOTTOM, DEFAULT_DOOR_HEIGHT } from '@/world/buildings/doorPlacement';
import { SHOPFRONT_METRICS, shopfrontLevels } from '@/world/buildings/facadeOrnament';
import { generateNeonSigns } from '@/world/buildings/neonSigns';
import {
  fasciaKey,
  matchStorefronts,
  shopfrontFasciaSlot,
  STOREFRONT_REACH,
} from '@/world/buildings/storefrontFrontage';
import type { LocalPoint, WorldBuilding, WorldObject } from '@/world/types';

function box(id: string, minX: number, minZ: number, maxX: number, maxZ: number, height = 19): WorldBuilding {
  return {
    id,
    height,
    properties: { building: 'apartments' },
    rings: [[
      { x: minX, z: minZ },
      { x: maxX, z: minZ },
      { x: maxX, z: maxZ },
      { x: minX, z: maxZ },
    ]],
  };
}

const shop = (id: string, x: number, z: number): WorldObject => ({
  id, kind: 'storefront', point: { x, z }, properties: { class: 'shop' },
});

const water: never[] = [];

type Record = ReturnType<typeof buildFacadeRecord>;
const street = (record: Record) => record!.walls.find((wall) => wall.outwardZ === -1)!;
const back = (record: Record) => record!.walls.find((wall) => wall.outwardZ === 1)!;

describe('matchStorefronts', () => {
  it('gives a shop inside a footprint to that building, however near another wall is', () => {
    // A deep block, and its neighbour across a 1m passage. The shop's node is inside the
    // block, 6m from its own nearest wall and 1.5m from the neighbour's.
    const deep = box('deep', 0, 0, 20, 20);
    const across = box('across', 21, 0, 30, 20);
    const match = matchStorefronts([shop('s1', 19.5, 10)], [across, deep]);
    expect(match.byStorefront.get('s1')?.id).toBe('deep');
    expect(match.byBuilding.get('deep')).toEqual([{ x: 19.5, z: 10 }]);
  });

  it('gives a shop on the pavement to the nearest wall in reach, and none past it', () => {
    const block = box('block', 0, 0, 20, 12);
    expect(matchStorefronts([shop('s1', 10, -3)], [block]).byStorefront.get('s1')?.id).toBe('block');
    expect(matchStorefronts([shop('far', 10, -STOREFRONT_REACH - 1)], [block]).byStorefront.size).toBe(0);
    const bench: WorldObject = { id: 'bench', kind: 'bench', point: { x: 10, z: -3 }, properties: {} };
    expect(matchStorefronts([bench], [block]).byStorefront.size).toBe(0);
  });

  it('settles a tie between terrace neighbours by building id, whatever order they arrive in', () => {
    const west = box('west', 0, 0, 10, 10);
    const east = box('east', 10, 0, 20, 10);
    for (const buildings of [[west, east], [east, west]]) {
      expect(matchStorefronts([shop('s1', 10, -4)], buildings).byStorefront.get('s1')?.id).toBe('east');
    }
  });

  it('lists every shop a building fronts, in storefront id order', () => {
    const block = box('block', 0, 0, 30, 12);
    const match = matchStorefronts([shop('b', 20, -2), shop('a', 5, -2), shop('c', 31, 6)], [block]);
    expect(match.byBuilding.get('block')).toEqual([{ x: 5, z: -2 }, { x: 20, z: -2 }, { x: 31, z: 6 }]);
  });
});

describe('facade records with mapped shops', () => {
  // 30m along the street (z = 0), 12m deep, five storeys.
  const block = box('block-7', 0, 0, 30, 12);

  it('puts the shopfront on the wall the shop faces and opens the shop door across from it', () => {
    const shopAt: LocalPoint = { x: 22, z: -2 };
    const record = buildFacadeRecord(block, { buildings: [block], water, storefronts: [shopAt] });
    const front = street(record);
    expect(front.family).toBe('store');
    expect(front.ornament?.shopfront).toBeDefined();
    expect(front.door?.source).toBe('storefront');
    expect(front.door?.style.kind).toBe('shopfront');
    // The wall runs west to east or east to west; either way the door is across from the shop.
    const doorX = front.centerX + Math.cos(front.yaw) * (front.door!.centerX - front.width / 2);
    expect(doorX).toBeCloseTo(22, 6);
    // The guessed door gives way to the shop's, and no other wall is a shopfront.
    expect(record!.walls.filter((wall) => wall.door)).toHaveLength(1);
    expect(record!.doorOutcome).toBe('mapped');
    expect(record!.walls.filter((wall) => wall.ornament?.shopfront)).toEqual([front]);
  });

  it('keeps the wall colour the box past the facade radius is drawn in', () => {
    const plain = buildFacadeRecord(block, { buildings: [block], water });
    const shopped = buildFacadeRecord(block, { buildings: [block], water, storefronts: [{ x: 22, z: -2 }] });
    expect(street(plain).family).toBe('residential');
    expect(street(shopped).profile.wallColor).toBe(street(plain).profile.wallColor);
    expect(street(shopped).profile.wallColor).toBe(resolveBuildingWallColor(block));
  });

  it('keeps a mapped entrance where it is and opens the shop beside it on its own wall', () => {
    const withEntrance = { ...block, entrances: [{ point: { x: 15, z: 12.5 }, tags: {} }] };
    const record = buildFacadeRecord(withEntrance, { buildings: [withEntrance], water, storefronts: [{ x: 8, z: -1 }] });
    expect(back(record).door?.source).toBe('mapped');
    expect(back(record).ornament?.shopfront).toBeUndefined();
    expect(street(record).door?.source).toBe('storefront');
    expect(street(record).ornament?.shopfront).toBeDefined();
  });

  it('dresses each wall a shop faces, the corner shop round its corner too', () => {
    const record = buildFacadeRecord(block, {
      buildings: [block], water, storefronts: [{ x: 6, z: -2 }, { x: 31, z: 6 }],
    });
    const east = record!.walls.find((wall) => wall.outwardX === 1)!;
    expect(street(record).ornament?.shopfront).toBeDefined();
    expect(east.ornament?.shopfront).toBeDefined();
    expect(east.door?.source).toBe('storefront');
  });

  it('never gives a party wall the shop, even when the shop is nearest it', () => {
    const neighbour = box('block-8', 30, 0, 50, 12);
    const record = buildFacadeRecord(block, {
      buildings: [block, neighbour], water, storefronts: [{ x: 29.5, z: 6 }],
    });
    const east = record!.walls.find((wall) => wall.outwardX === 1)!;
    expect(east.shared).toBe(true);
    expect(east.ornament?.shopfront).toBeUndefined();
    expect(record!.walls.some((wall) => wall.ornament?.shopfront && !wall.shared)).toBe(true);
  });

  it('fits a shopfront into a 3m storey with a slimmer band, and hangs the sign on it', () => {
    // Five storeys in 13.75m, as an explicit building:levels often makes them: a 3m ground
    // storey once the grid's ground and roof reserves come out of the pitch.
    const low = { ...box('low', 0, 0, 30, 12, 13.75), appearance: { levels: 5 } };
    const shops = [shop('s1', 22, -2)];
    const lowMatch = matchStorefronts(shops, [low]);
    const record = buildFacadeRecord(low, { buildings: [low], water, storefronts: lowMatch.byBuilding.get('low') });
    const front = street(record);
    expect(front.ornament?.groundTop).toBeCloseTo(3, 6);
    expect(front.ornament?.shopfront).toBeDefined();
    const levels = shopfrontLevels(front.ornament!.groundTop);
    expect(levels.fasciaTop - levels.fasciaBottom).toBeLessThan(SHOPFRONT_METRICS.fascia);
    expect(levels.glassTop).toBeGreaterThan(DEFAULT_DOOR_BOTTOM + DEFAULT_DOOR_HEIGHT);
    const [sign] = generateNeonSigns(shops, [low], 10, undefined, { storefronts: lowMatch, facadeFor: () => record });
    expect(sign.y - sign.height / 2).toBeGreaterThan(levels.fasciaBottom);
    expect(sign.y + sign.height / 2).toBeLessThan(levels.fasciaTop);
  });

  it('keeps every door head under the band in a low shop storey, a flats door on a step included', () => {
    let checked = 0;
    for (let index = 0; index < 30; index += 1) {
      // 2.9 to 3.04m storeys: the band is slimmed in all of them.
      const height = 5 * (2.9 + (index % 8) * 0.02);
      const low = {
        ...box(`low-${index}`, 0, 0, 30, 12, height),
        appearance: { levels: 5 },
        // A main entrance is a glazed flats' door, which a step would lift.
        entrances: [{ point: { x: 6 + (index % 5), z: -0.5 }, tags: { entrance: 'main' } }],
      };
      const record = buildFacadeRecord(low, { buildings: [low], water, storefronts: [{ x: 22, z: -2 }] });
      for (const wall of record!.walls) {
        if (!wall.ornament?.shopfront || !wall.door) continue;
        checked += 1;
        expect(wall.door.bottom + wall.door.height)
          .toBeLessThanOrEqual(shopfrontLevels(wall.ornament.groundTop).fasciaBottom - 0.04 + 1e-9);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('gives a building of any period its mapped shop, a villa row included', () => {
    const villa = { ...box('villa', 0, 0, 14, 10, 7), properties: { building: 'house' } };
    const record = buildFacadeRecord(villa, { buildings: [villa], water, storefronts: [{ x: 7, z: -1 }] });
    expect(street(record).door?.style.kind).toBe('shopfront');
  });
});

describe('neon signs on the fascia', () => {
  const block = box('block-7', 0, 0, 30, 12);
  const match = matchStorefronts([shop('s1', 22, -2)], [block]);
  const facade = buildFacadeRecord(block, { buildings: [block], water, storefronts: match.byBuilding.get('block-7') });

  it('finds the fascia over the shop on its shopfront', () => {
    const slot = shopfrontFasciaSlot(facade!, { x: 22, z: -2 }, 2)!;
    const front = facade!.walls[slot.wallIndex];
    const levels = shopfrontLevels(front.ornament!.groundTop);
    expect(slot.x).toBeCloseTo(22, 6);
    expect(slot.z).toBeCloseTo(0, 6);
    expect(slot.y).toBeCloseTo((levels.fasciaTop + levels.fasciaBottom) / 2, 6);
    expect(slot.maxHeight).toBeLessThan(levels.fasciaTop - levels.fasciaBottom);
    expect([slot.outwardX, slot.outwardZ]).toEqual([front.outwardX, front.outwardZ]);
  });

  it('hangs the sign on the fascia, over the shop and within the board', () => {
    const [sign] = generateNeonSigns([shop('s1', 22, -2)], [block], 10, undefined, {
      storefronts: match,
      facadeFor: () => facade,
    });
    const front = street(facade);
    const levels = shopfrontLevels(front.ornament!.groundTop);
    expect(sign.x).toBeCloseTo(22, 6);
    expect(sign.z).toBeLessThan(0);
    expect(sign.z).toBeGreaterThan(-0.3);
    expect(sign.y - sign.height / 2).toBeGreaterThan(levels.fasciaBottom);
    expect(sign.y + sign.height / 2).toBeLessThan(levels.fasciaTop);
    expect(Math.cos(sign.yaw)).toBeCloseTo(-1, 6);
    // Names the band, so the facade can leave it unlettered.
    expect(sign.fascia).toBe(fasciaKey('block-7', facade!.walls.indexOf(front)));
  });

  it('hangs one sign per shopfront wall, so a corner shop gets one on each street', () => {
    const shops = [shop('s1', 6, -2), shop('s2', 31, 6), shop('s3', 20, -2)];
    const both = matchStorefronts(shops, [block]);
    const corner = buildFacadeRecord(block, { buildings: [block], water, storefronts: both.byBuilding.get('block-7') });
    const signs = generateNeonSigns(shops, [block], 10, undefined, { storefronts: both, facadeFor: () => corner });
    expect(signs).toHaveLength(2);
    expect(new Set(signs.map((sign) => Math.round(Math.cos(sign.yaw))))).toEqual(new Set([-1, 0]));
  });

  it('falls back to the wall above the ground storey where the building has no shopfront to hang on', () => {
    const [sign] = generateNeonSigns([shop('s1', 22, -2)], [block], 10, undefined, {
      storefronts: match,
      facadeFor: () => null,
    });
    expect(sign.y).toBeGreaterThan(4.8);
    expect(sign.z).toBeLessThan(-0.3);
    expect(sign.fascia).toBeUndefined();
  });

  it('never falls back onto a party wall', () => {
    // The shop is nearest the wall shared with the next block, and the facade has no
    // shopfront to hang on, so the sign falls back to a wall in view.
    const neighbour = box('block-8', 30, 0, 50, 12);
    const terrace = buildFacadeRecord(block, { buildings: [block, neighbour], water });
    const plain = { ...terrace!, walls: terrace!.walls.map((wall) => ({ ...wall, ornament: wall.ornament && { ...wall.ornament, shopfront: undefined } })) };
    const shops = [shop('s1', 29.5, 6)];
    const [sign] = generateNeonSigns(shops, [block, neighbour], 10, undefined, {
      storefronts: matchStorefronts(shops, [block]),
      facadeFor: () => plain,
    });
    expect(sign).toBeDefined();
    expect(sign.x).toBeLessThan(30);
    expect(Math.cos(sign.yaw)).not.toBeCloseTo(0, 3);
  });

  it('hangs no sign over a shop that fronts no building', () => {
    expect(generateNeonSigns([shop('kiosk', 15, -40)], [block], 10, undefined, {
      storefronts: matchStorefronts([shop('kiosk', 15, -40)], [block]),
      facadeFor: () => facade,
    })).toHaveLength(0);
  });
});
