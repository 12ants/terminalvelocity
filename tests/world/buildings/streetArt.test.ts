import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createFacadeRenderer, WALL_OUTWARD_STANDOFF } from '@/world/buildings/facadeRenderer';
import { buildFacadeRecord, type TerminalVelocityFacadeBuilding } from '@/world/buildings/facadeRecords';
import type { FacadeDoorRecord } from '@/world/buildings/doorPlacement';
import type { FacadeOrnament } from '@/world/buildings/facadeOrnament';
import {
  resolveStreetArt,
  STREET_ART_CHANCE,
  STREET_ART_MAX_SIZE,
  STREET_ART_MIN_SIZE,
} from '@/world/buildings/streetArt';
import type { WorldBuilding } from '@/world/types';

const TEST_DOOR_STYLE = { kind: 'solid' as const, frameWidth: 0.08, panelCount: 2 as const, glassRatio: 0, color: '#8A5A36' };

function makeDoor(centerX: number): FacadeDoorRecord {
  return { centerX, bottom: 0, width: 1.2, height: 2.2, source: 'fallback', style: TEST_DOOR_STYLE };
}

function makeShopfrontOrnament(): FacadeOrnament {
  return {
    style: 'classic',
    bits: 0,
    trimTone: 0,
    plinthHeight: 0.6,
    corniceHeight: 0.3,
    groundTop: 3.4,
    shopfront: { scheme: 'bays', signSwatch: 0, awnings: false },
  };
}

function wallFixture(overrides: Partial<Parameters<typeof resolveStreetArt>[2]> = {}): Parameters<typeof resolveStreetArt>[2] {
  return {
    width: 10,
    height: 9,
    ...overrides,
  };
}

/** Finds a buildingId that passes the deterministic show roll on wall 0. */
function findShowingId(): string {
  for (let i = 0; i < 200; i += 1) {
    const id = `bldg-${i}`;
    if (resolveStreetArt(id, 0, wallFixture()) !== null) return id;
  }
  throw new Error('no building id rolled street art');
}

describe('resolveStreetArt', () => {
  it('places street-level murals deterministically on roughly the target share of eligible walls', () => {
    let hits = 0;
    const total = 400;
    for (let i = 0; i < total; i += 1) {
      const id = `sample-${i}`;
      const first = resolveStreetArt(id, 0, wallFixture());
      const second = resolveStreetArt(id, 0, wallFixture());
      expect(second).toEqual(first);
      if (first) {
        hits += 1;
        expect(first.size).toBeGreaterThanOrEqual(STREET_ART_MIN_SIZE);
        expect(first.size).toBeLessThanOrEqual(STREET_ART_MAX_SIZE);
        expect(first.bottomY).toBeCloseTo(0.14, 4);
        expect(first.centerX - first.size / 2).toBeGreaterThanOrEqual(0.4 - 1e-6);
        expect(first.centerX + first.size / 2).toBeLessThanOrEqual(9.6 + 1e-6);
      }
    }
    const share = hits / total;
    expect(share).toBeGreaterThan(STREET_ART_CHANCE * 0.5);
    expect(share).toBeLessThan(STREET_ART_CHANCE * 1.8);
  });

  it('skips party walls, shopfronts, undersized walls, and steep slopes', () => {
    const id = findShowingId();
    expect(resolveStreetArt(id, 0, wallFixture({ shared: true }))).toBeNull();
    expect(resolveStreetArt(id, 0, wallFixture({ ornament: makeShopfrontOrnament() }))).toBeNull();
    expect(resolveStreetArt(id, 0, wallFixture({ width: 2.5 }))).toBeNull();
    expect(resolveStreetArt(id, 0, wallFixture({ height: 2.5 }))).toBeNull();
    // Slope of 0.5 exceeds the 0.35 limit.
    expect(resolveStreetArt(id, 0, wallFixture({ width: 10, ground: { start: 0, end: 5 } }))).toBeNull();
  });

  it('keeps clear of doors and skips when a door leaves no clear span', () => {
    const id = findShowingId();
    const wide = resolveStreetArt(id, 0, wallFixture({
      width: 10,
      door: makeDoor(5),
    }));
    expect(wide).not.toBeNull();
    const leftEdge = wide!.centerX - wide!.size / 2;
    const rightEdge = wide!.centerX + wide!.size / 2;
    const clearsDoor = rightEdge <= 5 - 0.6 || leftEdge >= 5 + 0.6;
    expect(clearsDoor).toBe(true);

    // Narrow wall with centred door leaves under 2 m either side.
    const cramped = resolveStreetArt(id, 0, wallFixture({
      width: 4.2,
      door: makeDoor(2.1),
    }));
    expect(cramped).toBeNull();
  });

  it('lifts the mural over the higher side of sloped ground and skips if pushed past the roof', () => {
    const id = findShowingId();
    const sloped = resolveStreetArt(id, 0, wallFixture({
      width: 10,
      height: 8,
      ground: { start: 0, end: 2.0 },
    }));
    expect(sloped).not.toBeNull();
    const highEnd = ((sloped!.centerX + sloped!.size / 2) / 10) * 2.0;
    expect(sloped!.bottomY).toBeCloseTo(highEnd + 0.14, 4);

    // Ground rises high enough that the mural cannot fit below the roof.
    const buried = resolveStreetArt(id, 0, wallFixture({
      width: 10,
      height: 3.5,
      ground: { start: 1.5, end: 2.5 },
    }));
    expect(buried).toBeNull();
  });
});

describe('facadeRenderer street art', () => {
  it('emits one instanced street-art mesh even on Performance (secondaryDetails off)', () => {
    const buildings: TerminalVelocityFacadeBuilding[] = [];
    for (let i = 0; i < 40; i += 1) {
      const building: WorldBuilding = {
        id: `art-bldg-${i}`,
        height: 10,
        rings: [[
          { x: i * 20, z: 0 },
          { x: i * 20 + 12, z: 0 },
          { x: i * 20 + 12, z: 10 },
          { x: i * 20, z: 10 },
          { x: i * 20, z: 0 },
        ]],
        properties: {},
      };
      const record = buildFacadeRecord(building);
      if (record) buildings.push(record);
    }
    const expectedCount = buildings.reduce(
      (sum, b) => sum + b.walls.filter((w) => w.streetArt !== undefined).length,
      0,
    );
    expect(expectedCount).toBeGreaterThan(0);

    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group, { secondaryDetails: false });
    renderer.replace(buildings);

    const artMesh = group.children.find((child) => child.name === 'terminalvelocity-facades:street-art') as
      | THREE.InstancedMesh
      | undefined;
    expect(artMesh).toBeDefined();
    expect(artMesh!.count).toBe(expectedCount);
    expect(artMesh!.castShadow).toBe(false);
    expect(artMesh!.receiveShadow).toBe(true);
    expect(artMesh!.frustumCulled).toBe(false);

    // First mural sits proud of its wall along the outward normal at street level.
    const firstWall = buildings.flatMap((b) => b.walls).find((w) => w.streetArt !== undefined)!;
    const matrix = new THREE.Matrix4();
    artMesh!.getMatrixAt(0, matrix);
    const pos = new THREE.Vector3().setFromMatrixPosition(matrix);
    const baseY = firstWall.centerY - firstWall.height / 2;
    expect(pos.y).toBeCloseTo(baseY + firstWall.streetArt!.bottomY + firstWall.streetArt!.size / 2, 4);
    const alongDist = (pos.x - firstWall.centerX) * firstWall.outwardX + (pos.z - firstWall.centerZ) * firstWall.outwardZ;
    expect(alongDist).toBeGreaterThan(WALL_OUTWARD_STANDOFF);

    renderer.dispose();
  });
});
