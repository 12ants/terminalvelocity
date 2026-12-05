import { describe, expect, it } from 'vitest';

import { AWNING_DEPTH, AWNING_SHALLOW_DEPTH, frontageStrip } from '@/world/buildings/awnings';
import { buildFacadeRecord, type TerminalVelocityFacadeBuilding } from '@/world/buildings/facadeRecords';
import { buildCarriagewayIndex } from '@/world/roads/carriagewayIndex';
import type { WorldBuilding, WorldRoad } from '@/world/types';

const RING = [{ x: 0, z: 0 }, { x: 16, z: 0 }, { x: 16, z: 10 }, { x: 0, z: 10 }];

/** A street along every side of the block, each kerb `kerb` out from the wall. */
function streetsAround(kerb: number): WorldRoad[] {
  const out = kerb + 4;
  return [
    { id: 'n', kind: 'residential', width: 8, points: [{ x: -30, z: -out }, { x: 46, z: -out }] },
    { id: 's', kind: 'residential', width: 8, points: [{ x: -30, z: 10 + out }, { x: 46, z: 10 + out }] },
    { id: 'w', kind: 'residential', width: 8, points: [{ x: -out, z: -30 }, { x: -out, z: 40 }] },
    { id: 'e', kind: 'residential', width: 8, points: [{ x: 16 + out, z: -30 }, { x: 16 + out, z: 40 }] },
  ];
}

/** Shops (for awnings) and blocks of flats of every period (for canopies), solved
 * against the streets given, or none. */
function sweep(kerb: number | null): TerminalVelocityFacadeBuilding[] {
  const records: TerminalVelocityFacadeBuilding[] = [];
  for (let index = 0; index < 60; index += 1) {
    for (const properties of [{ shop: 'bakery' }, { building: 'apartments', 'building:architecture': index % 2 ? 'modern' : 'functionalism' }]) {
      const building: WorldBuilding = { id: `frontage-${index}-${Object.keys(properties)[0]}`, height: 15, properties, rings: [RING] };
      const record = buildFacadeRecord(building, {
        buildings: [building],
        water: [],
        ...(kerb === null ? {} : { carriageways: buildCarriagewayIndex(streetsAround(kerb), [building]) }),
      });
      if (record) records.push(record);
    }
  }
  return records;
}

const awningsOf = (records: TerminalVelocityFacadeBuilding[]) => records.flatMap((record) => record.walls.flatMap((wall) => wall.awnings ?? []));
const canopiesOf = (records: TerminalVelocityFacadeBuilding[]) => records.flatMap((record) => record.walls
  .filter((wall) => wall.doorOrnament?.canopyY !== undefined)
  .map((wall) => ({ depth: wall.doorOrnament!.canopyDepth!, stoop: wall.doorstep?.depth ?? 0 })));

describe('awnings and canopies over the street', () => {
  it('stand out their full depth where no street is near', () => {
    const records = sweep(null);
    const awnings = awningsOf(records);
    expect(awnings.length).toBeGreaterThan(10);
    for (const awning of awnings) expect(awning.depth).toBe(AWNING_DEPTH);
    const canopies = canopiesOf(records);
    expect(canopies.length).toBeGreaterThan(0);
    // A canopy covers its doorstep, a metre out at least.
    for (const canopy of canopies) expect(canopy.depth).toBe(Math.max(1, canopy.stoop));
  });

  it('are cut back where a full one would reach over the carriageway', () => {
    const records = sweep(0.8);
    const awnings = awningsOf(records);
    expect(awnings.length).toBeGreaterThan(10);
    for (const awning of awnings) expect(awning.depth).toBe(AWNING_SHALLOW_DEPTH);
    const canopies = canopiesOf(records);
    expect(canopies.length).toBeGreaterThan(0);
    for (const canopy of canopies) expect(canopy.depth).toBeLessThanOrEqual(0.8);
  });

  it('are left off where the street reaches the wall', () => {
    const records = sweep(0);
    expect(awningsOf(records)).toEqual([]);
    expect(canopiesOf(records)).toEqual([]);
    // The shops are still shops: only what stood out over the road went.
    expect(records.some((record) => record.walls.some((wall) => wall.ornament?.shopfront))).toBe(true);
  });
});

describe('frontageStrip', () => {
  it('stands out of the wall from its face, centred where asked', () => {
    // The z = 0 wall of a block, facing -z.
    const wall = { centerX: 8, centerZ: 0, width: 16, yaw: 0, outwardX: 0, outwardZ: -1 };
    const strip = frontageStrip(wall, 4, 2, 1.1);
    expect(strip.map(({ x, z }) => [Math.round(x * 100) / 100, Math.round(z * 100) / 100])).toEqual([
      [3, 0], [5, 0], [5, -1.1], [3, -1.1],
    ]);
  });
});
