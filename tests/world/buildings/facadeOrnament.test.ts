import { describe, expect, it } from 'vitest';

import { FACADE_FRAGMENT_SHADER } from '@/world/buildings/buildingFacade';
import {
  doorZone,
  ORNAMENT_BITS,
  ORNAMENT_METRICS,
  ornamentUnit,
  packOrnament,
  resolveDoorOrnament,
  resolveShopfront,
  resolveStoopSteps,
  resolveWallOrnament,
  selectOrnamentStyle,
  SHOPFRONT_METRICS,
  shopfrontLevels,
  shopfrontStorey,
  SIGN_PALETTE,
  solveShopfrontBays,
  type OrnamentStyle,
  type OrnamentWall,
} from '@/world/buildings/facadeOrnament';
import { buildFacadeRecord } from '@/world/buildings/facadeRecords';
import { getFacadeProfile } from '@/world/buildings/buildingFacade';
import { resolveStoreys, solveFacadeLayout, storeyGridProfile, WINDOW_ARCHETYPES, WINDOW_SILL_HEIGHT } from '@/world/buildings/facadeLayout';
import type { WorldBuilding } from '@/world/types';

const STYLES: OrnamentStyle[] = ['classic', 'jugend', 'functionalist', 'modern', 'villa', 'industrial', 'office'];

/** A storey-grid wall of `levels` floors with the given window module. */
function storeyWall(width: number, levels: number, floorHeight = 3.66, module = WINDOW_ARCHETYPES.classic): OrnamentWall {
  const height = levels * floorHeight;
  const profile = storeyGridProfile({ ...getFacadeProfile({ type: 'apartments' }), ...module }, resolveStoreys(height, levels)!);
  return { width, height, profile, layout: solveFacadeLayout(width, height, profile)! };
}

const alwaysUnit = (value: number) => () => value;
const buildingUnit = (id: string) => (key: string) => ornamentUnit(`${id}:${key}`);

function has(bits: number, feature: keyof typeof ORNAMENT_BITS): boolean {
  return (bits & ORNAMENT_BITS[feature]) !== 0;
}

describe('ornament styles', () => {
  it('reads a building as the period its kind and window module say', () => {
    const pick = (input: Partial<Parameters<typeof selectOrnamentStyle>[0]>) => selectOrnamentStyle({
      family: 'residential', archetype: 'classic', height: 18, areaKind: 'unknown', roll: 0.1, ...input,
    });
    expect(pick({ archetype: 'villa' })).toBe('villa');
    expect(pick({ archetype: 'tower' })).toBe('modern');
    expect(pick({ family: 'industrial' })).toBe('industrial');
    // A one-storey footprint no storey count explains is a house, not a stone block.
    expect(pick({ archetype: null, height: 5 })).toBe('villa');
    expect(pick({ archetype: 'classic', roll: 0.1 })).toBe('classic');
    // Gamla stan and the like are never funkis.
    for (let roll = 0; roll < 1; roll += 0.05) {
      expect(['classic', 'jugend']).toContain(pick({ areaKind: 'historic', roll }));
    }
  });

  it('spreads a street of ordinary blocks across more than one period', () => {
    const styles = new Set(Array.from({ length: 60 }, (_, index) => selectOrnamentStyle({
      family: 'residential', archetype: 'classic', height: 18, areaKind: 'unknown', roll: ornamentUnit(`block-${index}:style`),
    })));
    // The three periods of an ordinary block, and the post-war refacing some of them take.
    expect(styles).toEqual(new Set(['classic', 'jugend', 'functionalist', 'modern']));
  });
});

describe('resolveWallOrnament', () => {
  it('never lets a cornice reach down to the top row of windows and what stands over them', () => {
    for (const style of STYLES) {
      for (const floorHeight of [2.7, 3.0, 3.66, 4.2]) {
        for (let index = 0; index < 20; index += 1) {
          const wall = storeyWall(14, 5, floorHeight);
          const ornament = resolveWallOrnament({
            style, wall, storeyGrid: true, corners: { start: true, end: true }, wallColor: '#C8A35C',
            unit: buildingUnit(`${style}-${floorHeight}-${index}`),
          });
          const head = wall.layout.endY
            + (has(ornament.bits, 'surround') ? ORNAMENT_METRICS.surround : 0)
            + (has(ornament.bits, 'lintel') ? ORNAMENT_METRICS.lintel : 0);
          expect(wall.height - ornament.corniceHeight, `${style} ${floorHeight}`).toBeGreaterThan(head);
          expect(ornament.corniceHeight === 0 || ornament.corniceHeight >= 0.15).toBe(true);
        }
      }
    }
  });

  it('keeps every belt course and pediment between a window head and the next floor\'s sill', () => {
    for (const floorHeight of [2.7, 3.0, 3.66]) {
      for (let index = 0; index < 40; index += 1) {
        const wall = storeyWall(14, 5, floorHeight);
        const ornament = resolveWallOrnament({
          style: 'classic', wall, storeyGrid: true, corners: { start: false, end: false }, wallColor: '#C8A35C',
          unit: buildingUnit(`belt-${floorHeight}-${index}`),
        });
        // With no belt course and no pediment there is no floor line to keep clear of:
        // a cap need only miss the next window up, which the next case covers.
        const belt = has(ornament.bits, 'beltFloors') || has(ornament.bits, 'beltGround');
        if (!belt && !has(ornament.bits, 'pediment')) continue;
        const headToFloor = wall.profile.windowSpacingY - WINDOW_SILL_HEIGHT - wall.profile.windowHeight;
        let stack = (has(ornament.bits, 'surround') ? ORNAMENT_METRICS.surround : 0)
          + (has(ornament.bits, 'lintel') ? ORNAMENT_METRICS.lintel : 0);
        if (has(ornament.bits, 'pediment')) stack += ORNAMENT_METRICS.pediment;
        if (belt) stack += ORNAMENT_METRICS.belt / 2;
        expect(stack, `${floorHeight} ${index}`).toBeLessThanOrEqual(headToFloor);
      }
    }
  });

  it('keeps a window\'s cap clear of the window over it', () => {
    for (const floorHeight of [2.7, 3.0, 3.66]) {
      for (let index = 0; index < 40; index += 1) {
        const wall = storeyWall(14, 5, floorHeight);
        const ornament = resolveWallOrnament({
          style: 'classic', wall, storeyGrid: true, corners: { start: false, end: false }, wallColor: '#C8A35C',
          unit: buildingUnit(`cap-${floorHeight}-${index}`),
        });
        const s = has(ornament.bits, 'surround') ? ORNAMENT_METRICS.surround : 0;
        const over = s + (has(ornament.bits, 'lintel') ? ORNAMENT_METRICS.lintel : 0)
          + (has(ornament.bits, 'pediment') ? ORNAMENT_METRICS.pediment : 0);
        const under = s + (has(ornament.bits, 'sill') ? ORNAMENT_METRICS.sillLedge : 0);
        expect(over + under, `${floorHeight} ${index}`).toBeLessThan(wall.profile.windowSpacingY - wall.profile.windowHeight);
      }
    }
  });

  it('dresses only the corners it is told are outside corners, and only where the windows leave room', () => {
    const wall = storeyWall(14, 5);
    const ornament = (corners: { start: boolean; end: boolean }) => resolveWallOrnament({
      style: 'villa', wall, storeyGrid: true, corners, wallColor: '#853A2D', unit: alwaysUnit(0),
    });
    expect(has(ornament({ start: true, end: false }).bits, 'quoinStart')).toBe(true);
    expect(has(ornament({ start: true, end: false }).bits, 'quoinEnd')).toBe(false);
    expect(has(ornament({ start: false, end: false }).bits, 'quoinStart')).toBe(false);

    // A wall whose windows run out nearly to its corners has no room for a quoin.
    const crowded = { ...wall, layout: { ...wall.layout, startX: 0.5, endX: wall.width - 0.5 } };
    const tight = resolveWallOrnament({
      style: 'classic', wall: crowded, storeyGrid: true, corners: { start: true, end: true }, wallColor: '#C8A35C', unit: alwaysUnit(0),
    });
    expect(has(tight.bits, 'quoinStart') || has(tight.bits, 'quoinEnd')).toBe(false);
  });

  it('keeps floor belts to storey grids, where a floor line exists to put them on', () => {
    const wall = storeyWall(14, 5);
    const onGrid = resolveWallOrnament({
      style: 'modern', wall, storeyGrid: true, corners: { start: false, end: false }, wallColor: '#9C9A94', unit: alwaysUnit(0),
    });
    const offGrid = resolveWallOrnament({
      style: 'modern', wall, storeyGrid: false, corners: { start: false, end: false }, wallColor: '#9C9A94', unit: alwaysUnit(0),
    });
    expect(has(onGrid.bits, 'beltFloors')).toBe(true);
    expect(has(offGrid.bits, 'beltFloors')).toBe(false);
  });

  it('darkens trim on a pale wall rather than lighten it into nothing, except on a white villa', () => {
    const wall = storeyWall(14, 5);
    const resolve = (style: OrnamentStyle, wallColor: string) => resolveWallOrnament({
      style, wall, storeyGrid: true, corners: { start: false, end: false }, wallColor, unit: alwaysUnit(0.5),
    }).trimTone;
    expect(resolve('classic', '#9A5B45')).toBeGreaterThan(0);
    expect(resolve('classic', '#E3D6B4')).toBeLessThan(0);
    expect(resolve('villa', '#E3D6B4')).toBeGreaterThan(0);
  });

  it('only gives a wall a shopfront its ground storey is tall enough for', () => {
    const shopfront = { scheme: 'bays' as const, signSwatch: 2, awnings: true };
    const resolve = (floorHeight: number) => resolveWallOrnament({
      style: 'classic', wall: storeyWall(14, 4, floorHeight), storeyGrid: true,
      corners: { start: false, end: false }, shopfront, wallColor: '#C8A35C', unit: alwaysUnit(0.5),
    });
    expect(resolve(3.66).shopfront).toEqual(shopfront);
    // The ground storey's top: the ground reserve and one storey pitch over it.
    const wall = storeyWall(14, 4, 3.66);
    expect(resolve(3.66).groundTop).toBeCloseTo(wall.layout.startY - WINDOW_SILL_HEIGHT + wall.profile.windowSpacingY);
    // A 3m floor takes one, and so does a 2.8m one, whose ground reserve lifts its shop
    // storey to just under 3m. At 2.6m there is no reserve to lift it with, and even the
    // slimmest band would come down across the top of an at-grade door.
    expect(resolve(3).shopfront).toEqual(shopfront);
    expect(resolve(2.8).shopfront).toEqual(shopfront);
    expect(resolve(2.6).shopfront).toBeUndefined();
    expect(shopfrontStorey(storeyWall(14, 4, 2.6), true)).toBe(0);
  });
});

describe('shopfronts', () => {
  it('always trades from a store, never from a villa', () => {
    for (let index = 0; index < 50; index += 1) {
      const unit = buildingUnit(`shop-${index}`);
      expect(resolveShopfront({ family: 'store', style: 'classic', levels: 5, unit })).not.toBeNull();
      expect(resolveShopfront({ family: 'residential', style: 'villa', levels: 2, unit })).toBeNull();
    }
  });

  it('puts shops under some stone-city blocks, in every scheme, with a sign from the palette', () => {
    const shops = Array.from({ length: 200 }, (_, index) => resolveShopfront({
      family: 'residential', style: 'classic', levels: 5, unit: buildingUnit(`block-${index}`),
    })).filter(shop => shop !== null);
    expect(shops.length).toBeGreaterThan(40);
    expect(shops.length).toBeLessThan(120);
    expect(new Set(shops.map(shop => shop.scheme))).toEqual(new Set(['bays', 'arched']));
    for (const shop of shops) expect(shop.signSwatch).toBeLessThan(SIGN_PALETTE.length);
    // Only bay fronts hang awnings.
    expect(shops.some(shop => shop.awnings)).toBe(true);
    expect(shops.every(shop => !shop.awnings || shop.scheme === 'bays')).toBe(true);
  });

  it('stands a bay under every column of windows except where the door is', () => {
    const wall = storeyWall(16, 4);
    const all = solveShopfrontBays({ layout: wall.layout, profile: wall.profile });
    expect(all).toHaveLength(wall.layout.columns);
    // Each bay is centred under its window, so the piers line up with the wall between
    // the windows above.
    all.forEach((bay, column) => {
      expect(bay.centerX).toBeCloseTo(wall.layout.startX + wall.profile.windowWidth / 2 + column * wall.profile.windowSpacingX);
      expect(bay.width).toBeCloseTo(wall.profile.windowSpacingX - SHOPFRONT_METRICS.pier);
    });
    const door = { centerX: all[1].centerX, zoneHalf: 0.7 };
    const around = solveShopfrontBays({ layout: wall.layout, profile: wall.profile, door });
    expect(around.length).toBeLessThan(all.length);
    for (const bay of around) {
      expect(Math.abs(bay.centerX - door.centerX)).toBeGreaterThanOrEqual(bay.width / 2 + door.zoneHalf + SHOPFRONT_METRICS.doorMargin);
    }
  });

  it('stacks glass, fascia and belt course from the top of the shop storey down', () => {
    const levels = shopfrontLevels(3.66);
    expect(levels.fasciaTop).toBeLessThan(3.66 - ORNAMENT_METRICS.belt / 2);
    expect(levels.fasciaTop - levels.fasciaBottom).toBeCloseTo(SHOPFRONT_METRICS.fascia);
    expect(levels.glassTop).toBeLessThan(levels.fasciaBottom);
    // The shortest storey still clears an at-grade door.
    expect(shopfrontLevels(SHOPFRONT_METRICS.minStorey).glassTop).toBeGreaterThan(2.22 + 0.05);
  });

  it('slims the band in a low storey and leaves it whole from about 3.05m up', () => {
    const depth = (groundTop: number) => {
      const levels = shopfrontLevels(groundTop);
      return levels.fasciaTop - levels.fasciaBottom;
    };
    for (const groundTop of [3.05, 3.1, 3.3, 3.66, 4.6]) expect(depth(groundTop)).toBeCloseTo(SHOPFRONT_METRICS.fascia, 9);
    expect(depth(3)).toBeLessThan(SHOPFRONT_METRICS.fascia);
    expect(depth(2.9)).toBeLessThan(depth(3));
    // At the shortest storey the band is at its slimmest, standing right on its floor.
    const lowest = shopfrontLevels(SHOPFRONT_METRICS.minStorey);
    expect(depth(SHOPFRONT_METRICS.minStorey)).toBeCloseTo(SHOPFRONT_METRICS.fasciaMin, 9);
    expect(lowest.fasciaBottom).toBeCloseTo(SHOPFRONT_METRICS.fasciaFloor, 9);
    for (let groundTop = SHOPFRONT_METRICS.minStorey; groundTop <= 3.1; groundTop += 0.01) {
      expect(shopfrontLevels(groundTop).fasciaBottom).toBeGreaterThanOrEqual(SHOPFRONT_METRICS.fasciaFloor - 1e-9);
    }
  });

  it('letters no band a neon sign hangs on', () => {
    expect(FACADE_FRAGMENT_SHADER).toMatch(/if \(!hasBit\(bits, B_SIGN_BOARD\)\) \{\s*float textHalf/);
  });

  it('reads the slimmer band in the shader the way shopfrontLevels does', () => {
    expect(FACADE_FRAGMENT_SHADER).toContain('clamp(fasciaTop - FASCIA_FLOOR, FASCIA_MIN, FASCIA)');
    expect(FACADE_FRAGMENT_SHADER).not.toMatch(/fasciaTop - FASCIA;|- FASCIA - 0\.08/);
  });
});

describe('door ornament', () => {
  const door = { centerX: 7, bottom: 0.18, width: 1.1, height: 2.2, style: { kind: 'solid' } };

  it('pares a door\'s dressing back until it fits under the window row over it', () => {
    for (const floorHeight of [2.7, 3.0, 3.66, 4.2]) {
      for (let index = 0; index < 30; index += 1) {
        const wall = storeyWall(14, 4, floorHeight);
        const unit = buildingUnit(`door-${floorHeight}-${index}`);
        const ornament = resolveWallOrnament({
          style: 'classic', wall, storeyGrid: true, corners: { start: false, end: false }, wallColor: '#C8A35C', unit,
        });
        const { bits, canopyY } = resolveDoorOrnament({ style: 'classic', wall, ornament, door, unit });
        const zone = doorZone(door, bits, ornament);
        const s = has(ornament.bits, 'surround') ? ORNAMENT_METRICS.surround : 0;
        const sill = has(ornament.bits, 'sill') ? ORNAMENT_METRICS.sillLedge : 0;
        const firstRowOver = wall.layout.startY + floorHeight - s - sill;
        expect(zone.top, `${floorHeight} ${index}`).toBeLessThan(firstRowOver);
        if (canopyY !== undefined) expect(canopyY).toBeGreaterThanOrEqual(door.bottom + door.height);
      }
    }
  });

  it('frames a classical door with a portal and something over it', () => {
    const results = Array.from({ length: 40 }, (_, index) => {
      const wall = storeyWall(14, 5);
      const unit = buildingUnit(`portal-${index}`);
      const ornament = resolveWallOrnament({
        style: 'classic', wall, storeyGrid: true, corners: { start: false, end: false }, wallColor: '#C8A35C', unit,
      });
      return resolveDoorOrnament({ style: 'classic', wall, ornament, door, unit }).bits;
    });
    expect(results.every(bits => has(bits, 'portal'))).toBe(true);
    expect(results.some(bits => has(bits, 'fanlight'))).toBe(true);
    expect(results.some(bits => has(bits, 'archedPortal'))).toBe(true);
  });

  it('leaves a shop door to the shopfront, whose transom runs up to the display glass', () => {
    const wall = storeyWall(14, 4);
    const ornament = resolveWallOrnament({
      style: 'classic', wall, storeyGrid: true, corners: { start: false, end: false },
      shopfront: { scheme: 'bays', signSwatch: 0, awnings: false }, wallColor: '#C8A35C', unit: alwaysUnit(0.5),
    });
    const shopDoor = { ...door, bottom: 0.02, style: { kind: 'shopfront' } };
    expect(resolveDoorOrnament({ style: 'classic', wall, ornament, door: shopDoor, unit: alwaysUnit(0) }).bits).toBe(0);
    expect(doorZone(shopDoor, 0, ornament).top).toBeCloseTo(shopfrontLevels(ornament.groundTop).glassTop);
  });

  it('puts residential doors on a stoop and shop doors at grade', () => {
    const steps = (doorKind: string, shopfront = false) => new Set(Array.from({ length: 60 }, (_, index) =>
      resolveStoopSteps({ style: 'villa', doorKind, shopfront, unit: buildingUnit(`stoop-${index}`) })));
    expect(steps('solid')).toEqual(new Set([1, 2, 3]));
    expect(steps('solid', true)).toEqual(new Set([1]));
    expect(steps('shopfront')).toEqual(new Set([0]));
    expect(steps('service')).toEqual(new Set([0]));
  });
});

describe('packOrnament', () => {
  it('packs into floats a float32 attribute carries exactly, and the shader knows every bit', () => {
    const all = Object.values(ORNAMENT_BITS).reduce((sum, bit) => sum | bit, 0);
    expect(all).toBeLessThan(2 ** 24);
    expect(Math.fround(all)).toBe(all);
    const [bits, , groundTop, shop] = packOrnament({
      style: 'classic', bits: ORNAMENT_BITS.surround, trimTone: 0.4, plinthHeight: 0.7, corniceHeight: 0.6,
      groundTop: 3.66, shopfront: { scheme: 'arched', signSwatch: 5, awnings: false },
    }, ORNAMENT_BITS.portal);
    expect(bits).toBe(ORNAMENT_BITS.surround | ORNAMENT_BITS.portal);
    expect(groundTop).toBe(3.66);
    // scheme code + 4 * swatch: the shader splits it with integer division.
    expect(shop).toBe(3 + 4 * 5);
    for (const name of Object.keys(ORNAMENT_BITS)) {
      const constant = `B_${name.replace(/[A-Z]/g, letter => `_${letter}`).toUpperCase()}`;
      expect(FACADE_FRAGMENT_SHADER).toContain(`const int ${constant} = ${ORNAMENT_BITS[name as keyof typeof ORNAMENT_BITS]};`);
    }
    expect(FACADE_FRAGMENT_SHADER).toContain(`uniform vec3 uSignPalette[${SIGN_PALETTE.length}]`);
  });
});

describe('ornament on real footprints', () => {
  it('leaves the inside corner of an L-shaped block undressed', () => {
    // An L: the corner at (8, 6) is re-entrant.
    const building: WorldBuilding = {
      id: 'l-block', height: 15, properties: { building: 'yes' },
      rings: [[
        { x: 0, z: 0 }, { x: 16, z: 0 }, { x: 16, z: 6 }, { x: 8, z: 6 }, { x: 8, z: 14 }, { x: 0, z: 14 },
      ]],
    };
    const record = buildFacadeRecord(building)!;
    const reentrant = { x: 8, z: 6 };
    const near = (x: number, z: number) => Math.hypot(x - reentrant.x, z - reentrant.z) < 1e-6;
    for (const wall of record.walls) {
      const halfX = Math.cos(wall.yaw) * wall.width / 2;
      const halfZ = Math.sin(wall.yaw) * wall.width / 2;
      const bits = wall.ornament!.bits;
      if (near(wall.centerX - halfX, wall.centerZ - halfZ)) expect(has(bits, 'quoinStart')).toBe(false);
      if (near(wall.centerX + halfX, wall.centerZ + halfZ)) expect(has(bits, 'quoinEnd')).toBe(false);
    }
  });

  it('stands a door on its stoop rather than behind it', () => {
    const records = Array.from({ length: 30 }, (_, index) => {
      const building: WorldBuilding = {
        id: `villa-${index}`, height: 8, properties: { building: 'house' },
        rings: [[{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 8 }, { x: 0, z: 8 }]],
      };
      return buildFacadeRecord(building, { buildings: [building], water: [] })!;
    });
    const doors = records.map(record => record.walls.find(wall => wall.door)!);
    expect(doors.some(wall => wall.doorstep?.kind === 'stair')).toBe(true);
    for (const wall of doors) {
      expect(wall.doorstep).toBeDefined();
      expect(wall.door!.bottom).toBeCloseTo(0.02 + wall.doorstep!.height);
    }
  });

  it('falls back from a stoop to a single step when the stoop would run into a neighbour', () => {
    const find = Array.from({ length: 60 }, (_, index) => `stoop-${index}`).map((id) => {
      const building: WorldBuilding = {
        id, height: 8, properties: { building: 'house' },
        rings: [[{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 8 }, { x: 0, z: 8 }]],
      };
      return { building, record: buildFacadeRecord(building, { buildings: [building], water: [] })! };
    }).find(({ record }) => record.walls.some(wall => wall.doorstep?.kind === 'stair' && wall.doorstep.steps === 3));
    expect(find).toBeDefined();
    const { building, record } = find!;
    const wall = record.walls.find(candidate => candidate.door)!;
    // A neighbour 1m out from the door: room for a 0.65m step, not a 1.35m stoop.
    const outX = wall.outwardX;
    const outZ = wall.outwardZ;
    const alongX = Math.cos(wall.yaw);
    const alongZ = Math.sin(wall.yaw);
    const doorX = wall.centerX + alongX * (wall.door!.centerX - wall.width / 2);
    const doorZ = wall.centerZ + alongZ * (wall.door!.centerX - wall.width / 2);
    const corner = (along: number, out: number) => ({ x: doorX + alongX * along + outX * out, z: doorZ + alongZ * along + outZ * out });
    const neighbour: WorldBuilding = {
      id: 'neighbour', height: 8, properties: { building: 'house' },
      rings: [[corner(-3, 1), corner(3, 1), corner(3, 6), corner(-3, 6)]],
    };
    const crowded = buildFacadeRecord(building, { buildings: [building, neighbour], water: [] })!;
    const crowdedWall = crowded.walls.find(candidate => candidate.door)!;
    expect(crowdedWall.doorstep).toMatchObject({ kind: 'step', steps: 1 });
    expect(crowdedWall.door!.bottom).toBeCloseTo(0.02 + crowdedWall.doorstep!.height);
  });
});
