import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { blockRoofHeight, markPartyEdgesJob, planBlockRoof } from '@/world/buildings/blockRoofs';
import { dropOverlappingBuildings } from '@/world/buildings/buildingDuplicates';
import { buildBlockRoofData, PITCHED_EAVE_LIFT, planRoof } from '@/world/buildings/roofShape';
import { raycastRoofVolume, roofSurfaceHeight, roofVolumeFor } from '@/world/buildings/roofVolumes';
import { polygonArea } from '@/world/orientedRect';
import type { LocalPoint, WorldBuilding } from '@/world/types';

const COLOR = { r: 0.3, g: 0.1, b: 0.1 };

function block(id: string, ring: Array<[number, number]>, height = 18): WorldBuilding {
  return { id, height, properties: {}, rings: [ring.map(([x, z]) => ({ x, z }))] };
}
const box = (x0: number, z0: number, x1: number, z1: number): Array<[number, number]> => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

function marked(...buildings: WorldBuilding[]): WorldBuilding[] {
  const job = markPartyEdgesJob(buildings);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Ids whose roll gives a house in a row its sloping roof. */
const slopedId = (() => {
  for (let index = 0; ; index += 1) {
    const id = `block-${index}`;
    if (planRoof({ ...block(id, box(0, 0, 14, 12)), partyEdges: [false, true, false, false] }).shape === 'block') return id;
  }
})();

describe('markPartyEdgesJob', () => {
  it('marks the wall two houses share, on both, and no other', () => {
    const [left, right] = marked(block('a', box(0, 0, 14, 12)), block('b', box(14.2, 0, 30, 12)));
    expect(left.partyEdges).toEqual([false, true, false, false]);
    expect(right.partyEdges).toEqual([false, false, false, true]);
  });

  it('leaves a freestanding block, a shed\'s neighbour and a corner touch alone', () => {
    expect(marked(block('a', box(0, 0, 14, 12)), block('b', box(20, 0, 30, 12)))[0].partyEdges).toBeUndefined();
    expect(marked(block('a', box(0, 0, 14, 12)), block('b', box(14, 0, 30, 12), 6))[0].partyEdges).toBeUndefined();
    expect(marked(block('a', box(0, 0, 14, 12)), block('b', box(14, 12, 30, 24)))[0].partyEdges).toBeUndefined();
  });
});

describe('planBlockRoof', () => {
  it('leans every free wall in and carries the shared one straight up, in either winding', () => {
    for (const reversed of [false, true]) {
      const building = block('a', box(0, 0, 14, 12));
      building.partyEdges = [false, true, false, false];
      if (reversed) {
        building.rings[0].reverse();
        building.partyEdges = [false, true, false, false];
        // Reversed corners: (0,12) (14,12) (14,0) (0,0); edge 1 is still the one at x = 14.
      }
      const roof = planBlockRoof(building)!;
      const xs = roof.deck.map((point) => point.x);
      const zs = roof.deck.map((point) => point.z);
      expect(Math.max(...xs)).toBeCloseTo(14, 6);
      expect(Math.min(...xs)).toBeCloseTo(3, 6);
      expect(Math.min(...zs)).toBeCloseTo(3, 6);
      expect(Math.max(...zs)).toBeCloseTo(9, 6);
    }
  });

  it('fits an L, with a narrower slope where a wing is narrow', () => {
    const building = block('l', [[0, 0], [30, 0], [30, 5], [12, 5], [12, 24], [0, 24]]);
    building.partyEdges = [false, true, false, false, false, false];
    const roof = planBlockRoof(building)!;
    expect(roof.depth).toBeLessThan(2.5);
    expect(polygonArea(roof.deck)).toBeGreaterThan(20);
    for (const point of roof.deck) expect(blockRoofHeight(roof, point.x, point.z) ?? roof.rise).toBeCloseTo(roof.rise, 1);
  });

  it('gives a house too narrow for any slope none', () => {
    const building = block('thin', box(0, 0, 30, 2.6));
    building.partyEdges = [false, true, false, false];
    expect(planBlockRoof(building)).toBeNull();
  });
});

describe('a block\'s roof as drawn and as stood on', () => {
  const building = { ...block(slopedId, box(0, 0, 14, 12)), partyEdges: [false, true, false, false] };
  const plan = planRoof(building);

  it('faces up, stands on the walls, and hides the wall tops under its eaves', () => {
    const data = buildBlockRoofData({
      roof: plan.block!, wallTop: 18, roofColor: COLOR, gableColor: COLOR,
      triangulate: (ring: readonly LocalPoint[]) => THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(p.x, p.z)), []),
    });
    expect(data.bodyFloats).toBe(data.positions.length);
    let lowest = Infinity;
    let highest = -Infinity;
    for (let index = 1; index < data.positions.length; index += 3) {
      expect(data.normals[index]).toBeGreaterThan(-1e-6);
      lowest = Math.min(lowest, data.positions[index]);
      highest = Math.max(highest, data.positions[index]);
    }
    expect(lowest).toBeLessThan(18);
    expect(highest).toBeCloseTo(18 + PITCHED_EAVE_LIFT + plan.block!.rise, 5);
  });

  it('holds what stands on it and stops a sightline', () => {
    const volume = roofVolumeFor(building, 0)!;
    expect(roofSurfaceHeight(volume, 7, 6)).toBeCloseTo(18 + volume.height, 6);
    expect(roofSurfaceHeight(volume, 13.9, 6)).toBeCloseTo(18 + volume.height, 6);
    expect(roofSurfaceHeight(volume, 0.01, 6)!).toBeLessThan(18.1);
    expect(roofSurfaceHeight(volume, 15, 6)).toBeNull();
    const hit = raycastRoofVolume(volume, { x: -10, y: 19.5, z: 6 }, { x: 1, y: 0, z: 0 }, 40)!;
    expect(hit).toBeGreaterThan(10.5);
    expect(hit).toBeLessThan(12.5);
    expect(raycastRoofVolume(volume, { x: -10, y: 24, z: 6 }, { x: 1, y: 0, z: 0 }, 40)).toBeNull();
  });
});

describe('church spires', () => {
  const tower = (height: number, side: number, id = 'tower') => block(id, box(0, 0, side, side), height);

  it('ends a tower far higher than it is wide in a spire, to the height the map gives', () => {
    const [church] = dropOverlappingBuildings([tower(90, 10), block('nave', box(40, 0, 60, 30), 15)]);
    expect(church.spire).toBeGreaterThan(20);
    expect(church.height + church.spire!).toBeCloseTo(90, 6);
    expect(planRoof(church)).toMatchObject({ shape: 'pyramidal', rise: church.spire });
  });

  it('leaves blocks of flats, chimneys and the tower another rises from as they are', () => {
    const others = dropOverlappingBuildings([tower(63, 17.5), { ...tower(50, 3), rings: [box(40, 0, 43, 3).map(([x, z]) => ({ x, z }))] }]);
    expect(others.map((building) => building.spire)).toEqual([undefined, undefined]);
    const lantern = block('lantern', box(4, 4, 12, 12), 106);
    const [hall, top] = dropOverlappingBuildings([tower(86, 16, 'hall'), lantern]);
    expect(hall.spire).toBeUndefined();
    expect(top.spire).toBeCloseTo(16, 6);
  });
});
