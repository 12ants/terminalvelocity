import { describe, expect, it } from 'vitest';
import { PavementOccupancy } from '@/world/props/pavementOccupancy';
import { FURNITURE_SPACING, generateStreetFurniture, MAX_GENERATED_FURNITURE, objectYaw } from '@/world/props/streetFurniture';
import type { WorldData, WorldObject } from '@/world/types';

const ring = (x: number, z: number, size: number) => [
  { x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size }, { x, z },
];
const fixture = (): WorldData => ({
  source: 'maplibre', buildings: [], water: [], labels: [], objects: [],
  parks: [{ id: 'park', kind: 'park', rings: [ring(0, 30, 40)] }],
  roads: [{ id: 'street', kind: 'residential', width: 6, points: [{ x: 0, z: 0 }, { x: 500, z: 0 }] }],
});
function generate(data: WorldData, radius = 600, occupancy?: PavementOccupancy, density?: number) {
  const iterator = generateStreetFurniture(data, { x: 0, z: 0 }, radius, occupancy, data.roads, density);
  let step = iterator.next();
  while (!step.done) step = iterator.next();
  return step.value;
}
describe('street furniture placement', () => {
  it('fills sparse map data with stable bins, benches and park fountains', () => {
    const data = fixture();
    const objects = generate(data);
    expect(new Set(objects.map((object) => object.kind))).toEqual(new Set(['fountain', 'bench', 'waste_basket']));
    expect(generate(data)).toEqual(objects);
    expect(data.objects).toEqual([]);
    expect(new Set(objects.map((object) => object.id)).size).toBe(objects.length);
  });
  it('stands the street furniture as close together as the Props setting asks, the fountains as they were', () => {
    const along = (density?: number) => generate(fixture(), 600, undefined, density).filter((object) => object.kind !== 'fountain');
    const normal = along();
    expect(along(1)).toEqual(normal);
    // Half as far apart is about twice as many along a 500 m street, and twice as far half.
    expect(along(2).length).toBeGreaterThanOrEqual(normal.length * 2 - 1);
    expect(along(0.5).length).toBeLessThanOrEqual(Math.ceil(normal.length / 2));
    expect(along(0.5).length).toBeGreaterThan(0);
    const fountains = (density: number) => generate(fixture(), 600, undefined, density).filter((object) => object.kind === 'fountain');
    expect(fountains(2)).toEqual(fountains(0.5));
  });
  it('keeps out of water, buildings, park holes and mapped furniture', () => {
    const data = fixture();
    data.water = [{ id: 'lake', kind: 'water', rings: [ring(-20, -20, 600)] }];
    expect(generate(data)).toEqual([]);
    data.water = [];
    data.buildings = [{ id: 'block', height: 10, properties: {}, rings: [ring(-20, -20, 600)] }];
    expect(generate(data)).toEqual([]);
    data.buildings = [];
    data.parks[0].rings.push(ring(15, 45, 10));
    expect(generate(data).some((object) => object.kind === 'fountain')).toBe(false);
    data.objects = generate(data);
    expect(generate(data)).toEqual([]);
  });
  it('avoids bridges and tunnels and respects the draw radius and cap', () => {
    const data = fixture();
    data.parks = [];
    for (const structure of ['bridge', 'tunnel'] as const) {
      data.roads[0].structure = structure;
      expect(generate(data)).toEqual([]);
    }
    data.roads[0].structure = 'ground';
    expect(generate(data, 20)).toEqual([]);
    data.roads[0].points[1].x = 100000;
    expect(generate(data, 100000)).toHaveLength(MAX_GENERATED_FURNITURE);
  });
  it('spends the cap on the furniture nearest the anchor, not on the roads listed first', () => {
    const data = fixture();
    data.parks = [];
    // Walked from the far end towards the anchor: a cap applied in walk order kept the
    // furniture 90km away and none of what stands beside the player.
    data.roads = [
      { id: 'far-first', kind: 'residential', width: 6, points: [{ x: 100000, z: 0 }, { x: 0, z: 0 }] },
    ];
    const kept = generate(data, 200000);
    expect(kept).toHaveLength(MAX_GENERATED_FURNITURE);
    const furthestKept = Math.max(...kept.map((object) => Math.hypot(object.point.x, object.point.z)));
    // FURNITURE_SPACING metres between placements, so the nearest cap's worth reaches about this far.
    expect(furthestKept).toBeLessThan(MAX_GENERATED_FURNITURE * FURNITURE_SPACING + 200);
  });
  it('furnishes OpenMapTiles\' `minor` streets exactly like the residential ones they are', () => {
    const residential = generate(fixture());
    const data = fixture();
    data.roads[0].kind = 'minor';
    expect(residential.some((object) => object.kind === 'bench')).toBe(true);
    expect(generate(data)).toEqual(residential);
  });
  it('lines the roads it is handed, rather than every road in the snapshot', () => {
    const data = fixture();
    data.parks = [];
    const elsewhere = { id: 'elsewhere', kind: 'residential', width: 6, points: [{ x: 0, z: 300 }, { x: 500, z: 300 }] };
    data.roads.push(elsewhere);
    const iterator = generateStreetFurniture(data, { x: 0, z: 0 }, 600, undefined, [elsewhere]);
    let step = iterator.next();
    while (!step.done) step = iterator.next();
    expect(step.value.length).toBeGreaterThan(0);
    expect(step.value.every((object) => object.id.startsWith('furniture:elsewhere:'))).toBe(true);
  });
  it('turns every bench to face the street it stands beside', () => {
    for (const direction of ['north-south', 'east-west'] as const) {
      const data = fixture();
      data.parks = [];
      data.roads = [{
        id: direction, kind: 'residential', width: 6,
        points: direction === 'north-south' ? [{ x: 0, z: 0 }, { x: 0, z: 1000 }] : [{ x: 0, z: 0 }, { x: 1000, z: 0 }],
      }];
      const benches = generate(data, 1000).filter((object) => object.kind === 'bench');
      expect(benches.length).toBeGreaterThan(1);
      for (const bench of benches) {
        const yaw = objectYaw(bench);
        // Local +Z (the seat's front) turned by the yaw points back at the centreline...
        const facingX = Math.sin(yaw);
        const facingZ = Math.cos(yaw);
        const offsetX = direction === 'north-south' ? bench.point.x : 0;
        const offsetZ = direction === 'east-west' ? bench.point.z : 0;
        expect(facingX * offsetX + facingZ * offsetZ).toBeLessThan(0);
        // ...square to the kerb, not along it.
        if (direction === 'north-south') expect(Math.abs(Math.abs(yaw) - Math.PI / 2)).toBeLessThan(1e-9);
        else expect(Math.abs(Math.sin(yaw))).toBeLessThan(1e-9);
      }
    }
  });
  it('gives round furniture no facing of its own', () => {
    const objects = generate(fixture());
    for (const object of objects.filter((item) => item.kind !== 'bench')) {
      expect(object.properties.yaw).toBeUndefined();
    }
  });
});

describe('objectYaw', () => {
  const object = (properties: Record<string, unknown>): WorldObject => ({
    id: 'thing', kind: 'bench', point: { x: 0, z: 0 }, properties,
  });

  it('reads a placement\'s own yaw', () => {
    expect(objectYaw(object({ yaw: 1.25 }))).toBe(1.25);
    expect(objectYaw(object({ yaw: -Math.PI }))).toBe(-Math.PI);
  });

  it('stands anything without a usable yaw the way mapped objects always stood', () => {
    expect(objectYaw(object({}))).toBe(0);
    expect(objectYaw(object({ yaw: '90' }))).toBe(0);
    expect(objectYaw(object({ yaw: Number.NaN }))).toBe(0);
    expect(objectYaw(object({ yaw: Infinity }))).toBe(0);
  });
  it('keeps out of what already stands beside the street, and adds what it placed', () => {
    const data = fixture();
    const plain = generate(data);
    const bin = plain.find((object) => object.kind === 'waste_basket')!;
    const bench = plain.find((object) => object.kind === 'bench')!;
    // A lamp post where the bin would go, and a spruce over the bench's spot, low enough
    // to come down to its back: both are left out, and nothing else moves.
    const occupancy = new PavementOccupancy();
    occupancy.occupy(bin.point.x, bin.point.z, 0.25, 'lamp');
    occupancy.occupyTree({
      x: bench.point.x, z: bench.point.z + 2.4, y: 0, kind: 'needleleaf', height: 5, radius: 2.5, yaw: 0, tint: 0,
    });
    const crowded = generate(data, 600, occupancy);
    expect(crowded.map((object) => object.id)).toEqual(
      plain.filter((object) => object !== bin && object !== bench).map((object) => object.id),
    );
    for (const object of crowded) {
      expect(occupancy.hasKindWithin(object.point.x, object.point.z, 'object', 0.01)).toBe(true);
    }
  });
});
