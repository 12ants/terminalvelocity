import { describe, expect, it } from 'vitest';
import {
  dropOverlappingBuildings, dropOverlappingBuildingsJob, TOWER_INSET,
} from '@/world/buildings/buildingDuplicates';
import { resolveBuildingWallColor } from '@/world/buildings/facadeRecords';
import { ringBounds } from '@/world/geo';
import type { LocalPoint, WorldBuilding } from '@/world/types';

const square = (x: number, z: number, size: number): LocalPoint[] => [
  { x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size },
];

const building = (id: string, height: number, ...rings: LocalPoint[][]): WorldBuilding => ({
  id, height, rings, properties: {},
});

const ids = (buildings: readonly WorldBuilding[]) => buildings.map((entry) => entry.id);

describe('dropOverlappingBuildings', () => {
  it('puts a spire on a lone slender tower, and outside Sweden on no skyscraper', () => {
    const tower = (id: string, x: number, height = 90) => building(id, height, square(x, 0, 12));
    const spired = (region: Parameters<typeof dropOverlappingBuildings>[1], ...buildings: WorldBuilding[]) =>
      dropOverlappingBuildings(buildings, region).filter(({ spire }) => spire).length;
    const other = building('far', 10, square(900, 0, 12));
    expect(spired('nordic', tower('a', 0), other)).toBe(1);
    expect(spired('temperate', tower('a', 0), other)).toBe(1);
    expect(spired('eastAsia', tower('a', 0), other)).toBe(0);
    expect(spired('temperate', tower('a', 0, 200), other)).toBe(0);
    // A twin is a church's; a cluster is an office district.
    expect(spired('temperate', tower('a', 0), tower('b', 30))).toBe(2);
    expect(spired('temperate', tower('a', 0), tower('b', 40), tower('c', 80))).toBe(0);
    expect(spired('nordic', tower('a', 0), tower('b', 40), tower('c', 80))).toBe(3);
  });

  it('keeps one of two copies of a building, whatever their ids, and the larger of the two', () => {
    // The second is the copy a tile clipped half a metre short.
    const whole = building('tile-a:1', 12, square(0, 0, 20));
    const clipped = building('tile-b:7', 12, [{ x: 0, z: 0 }, { x: 19.5, z: 0 }, { x: 19.5, z: 20 }, { x: 0, z: 20 }]);
    expect(ids(dropOverlappingBuildings([clipped, whole]))).toEqual(['tile-a:1']);
  });

  it('keeps the first of two identical copies', () => {
    expect(ids(dropOverlappingBuildings([building('a', 9, square(0, 0, 10)), building('b', 9, square(0, 0, 10))]))).toEqual(['a']);
  });

  it('drops a lower building standing wholly inside a taller one, where only its walls would show', () => {
    const block = building('block', 20, square(0, 0, 30));
    const inside = building('inside', 6, square(5, 5, 8));
    expect(ids(dropOverlappingBuildings([inside, block]))).toEqual(['block']);
  });

  it('keeps neighbours: a terrace, a building beside another, one only leaning on it', () => {
    const terrace = [building('a', 12, square(0, 0, 10)), building('b', 12, square(10, 0, 10)), building('c', 12, square(20, 0, 10))];
    expect(ids(dropOverlappingBuildings(terrace))).toEqual(['a', 'b', 'c']);
    // Half its footprint over the other's: a real overlap in the map, but most of it is
    // building no one else draws.
    expect(ids(dropOverlappingBuildings([building('big', 12, square(0, 0, 20)), building('half', 12, square(15, 5, 10))])))
      .toEqual(['big', 'half']);
  });

  it('keeps a building standing in the courtyard of a block, which is not inside the block', () => {
    const block = building('block', 20, square(0, 0, 40), square(10, 10, 20));
    const courtyard = building('kiosk', 4, square(15, 15, 5));
    expect(ids(dropOverlappingBuildings([block, courtyard]))).toEqual(['block', 'kiosk']);
  });

  it('keeps a tower over its podium, drawn a hair inside its own outline', () => {
    const podium = building('podium', 10, square(0, 0, 30));
    const tower = building('tower', 60, square(0, 0, 10));
    const result = dropOverlappingBuildings([podium, tower]);
    expect(ids(result)).toEqual(['podium', 'tower']);
    expect(result[0]).toBe(podium);
    // Its walls on the podium's own edges stand TOWER_INSET inside them now.
    const bounds = ringBounds(result[1].rings[0]);
    expect(bounds.minX).toBeCloseTo(TOWER_INSET, 6);
    expect(bounds.minZ).toBeCloseTo(TOWER_INSET, 6);
    expect(bounds.maxX).toBeCloseTo(10 - TOWER_INSET, 6);
    // Either winding of the ring insets inward.
    const reversed = dropOverlappingBuildings([podium, building('tower', 60, [...square(0, 0, 10)].reverse())]);
    expect(ringBounds(reversed[1].rings[0]).minX).toBeCloseTo(TOWER_INSET, 6);
  });

  it('paints a tower the map gives no colour as the building it stands in, down to a coloured one', () => {
    const coloured = (entry: WorldBuilding, wallColor: string): WorldBuilding => ({ ...entry, appearance: { wallColor } });
    const outline = coloured(building('outline', 10, square(0, 0, 40)), '#b98674');
    const wing = building('wing', 20, square(2, 2, 25));
    const tower = building('tower', 60, square(4, 4, 8));
    const spire = coloured(building('spire', 80, square(5, 5, 4)), '#335544');
    const next = building('next', 20, square(60, 0, 20));
    const [first, ...rest] = dropOverlappingBuildings([outline, wing, tower, spire, next]);
    expect(rest.map((entry) => resolveBuildingWallColor(entry)).slice(0, 3)).toEqual(['#B98674', '#B98674', '#335544']);
    expect(rest.map((entry) => entry.partOf?.id)).toEqual(['outline', 'outline', undefined, undefined]);
    expect(resolveBuildingWallColor(first)).toBe('#B98674');
    // With no colour mapped anywhere there is nothing to pass on.
    const plain = dropOverlappingBuildings([building('outline', 10, square(0, 0, 40)), wing, tower]);
    expect(plain.map((entry) => entry.partOf)).toEqual([undefined, undefined, undefined]);
  });

  it('gives the same answer sliced as in one go, and yields along the way on a big input', () => {
    const buildings: WorldBuilding[] = [];
    for (let index = 0; index < 400; index += 1) {
      const x = (index % 20) * 12;
      const z = Math.floor(index / 20) * 12;
      buildings.push(building(`a${index}`, 10, square(x, z, 10)));
      buildings.push(building(`b${index}`, 10, square(x + 0.2, z, 9.8)));
    }
    const job = dropOverlappingBuildingsJob(buildings);
    let yields = 0;
    let step = job.next();
    while (!step.done) { yields += 1; step = job.next(); }
    expect(yields).toBeGreaterThan(1);
    expect(ids(step.value)).toEqual(ids(dropOverlappingBuildings(buildings)));
    expect(step.value).toHaveLength(400);
  });

  it('passes through what it cannot measure', () => {
    expect(dropOverlappingBuildings([])).toEqual([]);
    const empty = building('empty', 5);
    expect(ids(dropOverlappingBuildings([empty, building('a', 5, square(0, 0, 5))]))).toEqual(['empty', 'a']);
  });
});
