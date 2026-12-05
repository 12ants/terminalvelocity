import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import {
  BALCONY_METRICS,
  BALCONY_PALETTE,
  balconyExtent,
  balconyFloor,
  collectBalconies,
  MAX_BALCONIES,
} from '@/world/buildings/balconies';
import { buildFacadeRecord, type TerminalVelocityFacadeBuilding } from '@/world/buildings/facadeRecords';
import { createFacadeRenderer } from '@/world/buildings/facadeRenderer';
import type { WorldBuilding } from '@/world/types';

function block(id: string, length: number, depth: number, levels: number, properties: Record<string, unknown> = { building: 'apartments' }): WorldBuilding {
  return {
    id,
    height: Math.ceil(levels * 3.66),
    appearance: { levels },
    properties,
    rings: [[{ x: 0, z: 0 }, { x: length, z: 0 }, { x: length, z: depth }, { x: 0, z: depth }]],
  };
}

const water: never[] = [];

/** Records for a run of ids, so the period and pattern rolls are all exercised. */
function sweep(make: (id: string) => WorldBuilding, count = 120): TerminalVelocityFacadeBuilding[] {
  const records: TerminalVelocityFacadeBuilding[] = [];
  for (let index = 0; index < count; index += 1) {
    const building = make(`way/${7000 + index}`);
    const record = buildFacadeRecord(building, { buildings: [building], water, balconies: true });
    if (record) records.push(record);
  }
  return records;
}

const slabBlocks = () => sweep((id) => block(id, 48, 11, 8));
const stoneCity = () => sweep((id) => block(id, 30, 14, 5));

describe('balconies', () => {
  it('stands balconies out of the slab blocks and the stone city both, each in its own kind', () => {
    const kinds = new Set([...slabBlocks(), ...stoneCity()]
      .flatMap((record) => record.walls)
      .flatMap((wall) => (wall.balconies ? [wall.balconies.kind] : [])));
    expect(kinds).toEqual(new Set(['slab', 'funkis', 'iron']));
  });

  it('fits every balcony on its wall: above the ground storey, under the roof, clear of the door', () => {
    let checked = 0;
    for (const record of [...slabBlocks(), ...stoneCity()]) {
      for (const wall of record.walls) {
        const balconies = wall.balconies;
        if (!balconies) continue;
        const metrics = BALCONY_METRICS[balconies.kind];
        expect(balconies.fromRow).toBeGreaterThanOrEqual(1);
        expect(balconies.toRow).toBeLessThan(wall.layout.rows);
        expect(balconyFloor(wall, balconies.fromRow) - metrics.thickness).toBeGreaterThanOrEqual((wall.ornament?.groundTop ?? 0) - 1e-6);
        expect(balconyFloor(wall, balconies.toRow) + metrics.parapet).toBeLessThan(wall.height);
        if (wall.ornament?.shopfront) expect(balconies.fromRow).toBeGreaterThanOrEqual(2);
        for (const bay of balconies.bays) {
          const { centerX, width } = balconyExtent(wall, balconies.kind, bay);
          expect(centerX - width / 2).toBeGreaterThan(0);
          expect(centerX + width / 2).toBeLessThan(wall.width);
          if (wall.door) expect(Math.abs(centerX - wall.door.centerX)).toBeGreaterThan(width / 2 + wall.door.width / 2);
          checked += 1;
        }
        // Side by side, never touching.
        const extents = balconies.bays.map((bay) => balconyExtent(wall, balconies.kind, bay)).sort((a, b) => a.centerX - b.centerX);
        for (let index = 1; index < extents.length; index += 1) {
          expect(extents[index].centerX - extents[index].width / 2)
            .toBeGreaterThan(extents[index - 1].centerX + extents[index - 1].width / 2);
        }
      }
    }
    expect(checked).toBeGreaterThan(50);
  });

  it('keeps an iron balcony to the first floors over the street, and a slab block\'s up its whole height', () => {
    for (const wall of [...slabBlocks(), ...stoneCity()].flatMap((record) => record.walls)) {
      if (wall.balconies?.kind === 'iron') expect(wall.balconies.toRow - wall.balconies.fromRow).toBeLessThanOrEqual(1);
      if (wall.balconies?.kind === 'slab') expect(wall.balconies.toRow).toBe(wall.layout.rows - 1);
    }
  });

  it('gives villas and sheds none, and an office only the stone city\'s iron', () => {
    const others = [
      ...sweep((id) => ({ ...block(id, 14, 9, 2), properties: { building: 'house' } }), 40),
      ...sweep((id) => block(id, 40, 20, 2, { building: 'industrial' }), 40),
    ];
    expect(others.flatMap((record) => record.walls).some((wall) => wall.balconies)).toBe(false);
    const offices = sweep((id) => block(id, 40, 20, 6, { building: 'office' }), 40).flatMap((record) => record.walls);
    expect(offices.every((wall) => !wall.balconies || wall.balconies.kind === 'iron')).toBe(true);
  });

  it('leaves off a balcony that would stand into the building across a narrow gap', () => {
    const open = slabBlocks().find((record) => record.walls.some((wall) => wall.balconies && wall.outwardZ === -1))!;
    const building = block(open.id, 48, 11, 8);
    // A neighbour 1m off the south wall: no balcony of any kind fits.
    const neighbour: WorldBuilding = {
      ...block('neighbour', 48, 10, 8),
      rings: [[{ x: 0, z: -11 }, { x: 48, z: -11 }, { x: 48, z: -1 }, { x: 0, z: -1 }]],
    };
    const crowded = buildFacadeRecord(building, { buildings: [building, neighbour], water, balconies: true });
    expect(crowded!.walls.find((wall) => wall.outwardZ === -1)?.balconies).toBeUndefined();
  });

  it('never puts one on a party wall', () => {
    for (const record of sweep((id) => {
      const terrace = block(id, 30, 14, 5);
      return terrace;
    }, 60)) {
      const building = block(record.id, 30, 14, 5);
      const neighbour: WorldBuilding = { ...block('next', 20, 14, 5), rings: [[{ x: 30, z: 0 }, { x: 50, z: 0 }, { x: 50, z: 14 }, { x: 30, z: 14 }]] };
      const shared = buildFacadeRecord(building, { buildings: [building, neighbour], water, balconies: true })!
        .walls.find((wall) => wall.shared);
      expect(shared?.balconies).toBeUndefined();
    }
  });

  it('collects them nearest building first, row by row, up to the cap', () => {
    const records = slabBlocks();
    const all = collectBalconies(records, Number.POSITIVE_INFINITY);
    expect(all.length).toBeGreaterThan(0);
    expect(collectBalconies(records, 5)).toEqual(all.slice(0, 5));
    expect(MAX_BALCONIES).toBeGreaterThan(1000);
  });
});

describe('balcony draws', () => {
  it('stands slabs, parapets and railings out of the wall in three instanced draws', () => {
    // Few enough that the cap leaves room for the stone city's railings.
    const records = [...slabBlocks().slice(0, 8), ...stoneCity()];
    const placements = collectBalconies(records);
    expect(placements.length).toBeLessThan(MAX_BALCONIES);
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group);
    renderer.replace(records);
    const mesh = (name: string) => group.children.find((child) => child.name === name) as THREE.InstancedMesh | undefined;
    const slabs = mesh('terminalvelocity-facades:balcony-slabs')!;
    const parapets = mesh('terminalvelocity-facades:balcony-parapets')!;
    const railings = mesh('terminalvelocity-facades:balcony-railings')!;
    expect(slabs.count).toBe(placements.length);
    expect(parapets.count + railings.count).toBe(placements.length);

    // The first slab: its top at the floor, standing out from the wall's face.
    const [first] = placements;
    const matrix = new THREE.Matrix4();
    slabs.getMatrixAt(0, matrix);
    const position = new THREE.Vector3().setFromMatrixPosition(matrix);
    const base = first.wall.centerY - first.wall.height / 2;
    expect(position.y).toBeCloseTo(base + first.floor, 6);
    const depth = new THREE.Vector3().setFromMatrixColumn(matrix, 2);
    expect(depth.length()).toBeCloseTo(BALCONY_METRICS[first.kind].depth, 6);
    expect(depth.x * first.wall.outwardX + depth.z * first.wall.outwardZ).toBeGreaterThan(0);
    // Right-handed, so the faces wind outward as the facade's own do.
    expect(matrix.determinant()).toBeGreaterThan(0);

    // Parapets take their colour from the period's palette.
    const color = new THREE.Color();
    const solid = placements.filter((placement) => placement.kind !== 'iron');
    parapets.getColorAt(0, color);
    expect(`#${color.getHexString().toUpperCase()}`).toBe(BALCONY_PALETTE[solid[0].kind][solid[0].swatch].toUpperCase());
    renderer.dispose();
  });

  it('draws none when the secondary details are off', () => {
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group, { secondaryDetails: false });
    renderer.replace(slabBlocks());
    expect(group.children.some((child) => child.name.startsWith('terminalvelocity-facades:balcony'))).toBe(false);
    renderer.dispose();
  });
});
