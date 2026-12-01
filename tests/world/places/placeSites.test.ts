import { describe, expect, it } from 'vitest';
import { planPlaces, placeKindOf } from '@/world/places/placeSites';
import { rectContains, rectFront, rectHitsRing, rectToLocal } from '@/world/places/placeRect';
import { pointInRing } from '@/world/geo';
import type { LocalPoint, WorldBuilding, WorldObject, WorldRoad } from '@/world/types';

function box(id: string, cx: number, cz: number, halfX: number, halfZ: number, height = 4.5): WorldBuilding {
  const ring = [
    { x: cx - halfX, z: cz - halfZ }, { x: cx + halfX, z: cz - halfZ },
    { x: cx + halfX, z: cz + halfZ }, { x: cx - halfX, z: cz + halfZ }, { x: cx - halfX, z: cz - halfZ },
  ];
  return { id, height, rings: [ring], properties: {} };
}

function poi(id: string, kind: string, point: LocalPoint, properties: Record<string, unknown> = {}): WorldObject {
  return { id, kind, point, properties };
}

/** A primary road running along x at `z`. */
function road(id: string, z: number, kind = 'primary', width = 8.8): WorldRoad {
  return { id, kind, width, points: [{ x: -300, z }, { x: 300, z }] };
}

const NO_WATER = { water: [] };

describe('placeKindOf', () => {
  it('takes stations, shops and places to eat, and nothing else', () => {
    expect(placeKindOf(poi('a', 'fuel', { x: 0, z: 0 }))).toEqual({ kind: 'fuel', use: 'fuel' });
    expect(placeKindOf(poi('b', 'storefront', { x: 0, z: 0 }, { subclass: 'convenience' }))).toEqual({ kind: 'shop', use: 'convenience' });
    expect(placeKindOf(poi('c', 'storefront', { x: 0, z: 0 }, { subclass: 'fast_food' }))).toEqual({ kind: 'diner', use: 'fast_food' });
    expect(placeKindOf(poi('d', 'storefront', { x: 0, z: 0 }, { subclass: 'hairdresser' }))).toBeNull();
    expect(placeKindOf(poi('e', 'bench', { x: 0, z: 0 }))).toBeNull();
  });
});

describe('planPlaces', () => {
  it('makes a station of the shop its POI stands in, turned to the street, with a canopy in front', () => {
    // The shop 30m north of a road along x (z = 30 is further from it).
    const shop = box('shop', 0, 30, 6, 4);
    const { places, buildings } = planPlaces({
      objects: [poi('fuel', 'fuel', { x: 0, z: 30 }, { name: 'Bensin' })],
      buildings: [shop],
      roads: [road('main', 0)],
      ...NO_WATER,
    });
    expect(places).toHaveLength(1);
    const [place] = places;
    expect(place).toMatchObject({ kind: 'fuel', use: 'fuel', name: 'Bensin', buildingId: 'shop', height: 4.5 });
    // Its front faces the road, which is toward -z.
    const front = rectFront(place.shop);
    expect(front.z).toBeCloseTo(-1, 5);
    expect(place.shop.halfWidth).toBeCloseTo(6, 5);
    expect(place.shop.halfDepth).toBeCloseTo(4, 5);
    // The canopy stands between the shop and the road, clear of the carriageway.
    expect(place.canopy).toBeDefined();
    const canopy = place.canopy!;
    expect(canopy.center.z).toBeLessThan(30 - 4);
    expect(canopy.center.z - canopy.halfDepth).toBeGreaterThan(8.8 / 2);
    // The building is marked as the place's, and its outline is the shell's rectangle.
    const marked = buildings.find((building) => building.id === 'shop')!;
    expect(marked.place).toBe(place.id);
    expect(marked.rings[0]).toHaveLength(5);
    expect(pointInRing({ x: 5.9, z: 33.9 }, marked.rings[0])).toBe(true);
  });

  it('adds a shop for a station the map has no building for', () => {
    const { places, buildings } = planPlaces({
      objects: [poi('fuel', 'fuel', { x: 10, z: 25 })],
      buildings: [],
      roads: [road('main', 0)],
      ...NO_WATER,
    });
    expect(places).toHaveLength(1);
    const [place] = places;
    expect(place.canopy).toBeDefined();
    // The canopy over the POI, the shop behind it, away from the road.
    expect(rectContains(place.canopy!, 10, 25)).toBe(true);
    expect(place.shop.center.z).toBeGreaterThan(place.canopy!.center.z);
    const added = buildings.find((building) => building.id === place.buildingId)!;
    expect(added.place).toBe(place.id);
    expect(pointInRing(place.shop.center, added.rings[0])).toBe(true);
  });

  it('keeps the canopy off a street and out of the buildings round it', () => {
    // A shop with a neighbour right in front of it, toward the road: the canopy cannot go
    // there, so it goes in front of another side or not at all, but never over the house.
    const shop = box('shop', 0, 30, 6, 4);
    const house = box('house', 0, 18, 10, 4, 12);
    const { places } = planPlaces({
      objects: [poi('fuel', 'fuel', { x: 0, z: 30 })],
      buildings: [shop, house],
      roads: [road('main', 0)],
      ...NO_WATER,
    });
    expect(places).toHaveLength(1);
    const canopy = places[0].canopy;
    if (canopy) {
      expect(rectHitsRing(canopy, house.rings[0])).toBe(false);
      expect(canopy.center.z - canopy.halfDepth).toBeGreaterThan(4.4);
    }
  });

  it('leaves a café on the ground floor of a block alone', () => {
    const block = box('block', 0, 30, 20, 10, 18);
    const { places, buildings } = planPlaces({
      objects: [poi('cafe', 'storefront', { x: 0, z: 30 }, { subclass: 'cafe' })],
      buildings: [block],
      roads: [road('main', 0)],
      ...NO_WATER,
    });
    expect(places).toEqual([]);
    expect(buildings[0].place).toBeUndefined();
  });

  it('leaves a station in the ground floor of a block alone too', () => {
    const block = box('block', 0, 30, 20, 10, 18);
    const { places } = planPlaces({
      objects: [poi('fuel', 'fuel', { x: 0, z: 30 })],
      buildings: [block],
      roads: [road('main', 0)],
      ...NO_WATER,
    });
    expect(places).toEqual([]);
  });

  it('makes a kiosk standing on its own a shop facing its path', () => {
    const kiosk = box('kiosk', 50, 50, 2.5, 2);
    const path: WorldRoad = { id: 'path', kind: 'path', width: 2, points: [{ x: 40, z: 0 }, { x: 40, z: 100 }] };
    const { places } = planPlaces({
      objects: [poi('k', 'storefront', { x: 50.5, z: 50 }, { subclass: 'kiosk', name: 'Kiosken' })],
      buildings: [kiosk],
      roads: [path],
      ...NO_WATER,
    });
    expect(places).toHaveLength(1);
    expect(places[0]).toMatchObject({ kind: 'shop', use: 'kiosk', name: 'Kiosken' });
    expect(rectFront(places[0].shop).x).toBeCloseTo(-1, 5);
    expect(places[0].canopy).toBeUndefined();
  });

  it('takes an L-shaped shop only for a station, and only its rectangle', () => {
    // An L: 12 x 8 with a 4 x 4 bite out of one corner (fills 83%); then a deeper bite (67%).
    const ring = (bite: number) => [
      { x: -6, z: 26 }, { x: 6, z: 26 }, { x: 6, z: 34 - bite }, { x: 6 - bite, z: 34 - bite },
      { x: 6 - bite, z: 34 }, { x: -6, z: 34 }, { x: -6, z: 26 },
    ];
    const shopL: WorldBuilding = { id: 'l', height: 4, rings: [ring(5)], properties: {} };
    const asDiner = planPlaces({
      objects: [poi('d', 'storefront', { x: -3, z: 30 }, { subclass: 'fast_food' })],
      buildings: [shopL], roads: [road('main', 0)], ...NO_WATER,
    });
    expect(asDiner.places).toEqual([]);
    const asStation = planPlaces({
      objects: [poi('f', 'fuel', { x: -3, z: 30 })],
      buildings: [shopL], roads: [road('main', 0)], ...NO_WATER,
    });
    expect(asStation.places).toHaveLength(1);
    expect(asStation.places[0].buildingId).toBe('l');
  });

  it('makes one place of a POI mapped twice, whatever order the tiles came in', () => {
    const shop = box('shop', 0, 30, 6, 4);
    const objects = [
      poi('tile-a', 'fuel', { x: 0.4, z: 30.2 }),
      poi('tile-b', 'fuel', { x: 0, z: 30 }),
    ];
    const one = planPlaces({ objects, buildings: [shop], roads: [road('main', 0)], ...NO_WATER });
    const other = planPlaces({ objects: [...objects].reverse(), buildings: [shop], roads: [road('main', 0)], ...NO_WATER });
    expect(one.places).toHaveLength(1);
    expect(other.places).toEqual(one.places);
  });

  it('does not put a place in the water', () => {
    const lake = { id: 'lake', kind: 'water', rings: [[{ x: -50, z: 10 }, { x: 50, z: 10 }, { x: 50, z: 80 }, { x: -50, z: 80 }, { x: -50, z: 10 }]] };
    const { places } = planPlaces({
      objects: [poi('fuel', 'fuel', { x: 0, z: 30 })],
      buildings: [],
      roads: [road('main', 0)],
      water: [lake],
    });
    expect(places).toEqual([]);
  });

  it('keeps two places from overlapping', () => {
    const { places } = planPlaces({
      objects: [poi('one', 'fuel', { x: 0, z: 25 }), poi('two', 'fuel', { x: 18, z: 25 })],
      buildings: [],
      roads: [road('main', 0)],
      ...NO_WATER,
    });
    expect(places.length).toBeGreaterThanOrEqual(1);
    for (const a of places) {
      for (const b of places) {
        if (a === b) continue;
        const local = rectToLocal(a.shop, b.shop.center.x, b.shop.center.z);
        expect(Math.abs(local.x) > a.shop.halfWidth || Math.abs(local.z) > a.shop.halfDepth).toBe(true);
      }
    }
  });
});
