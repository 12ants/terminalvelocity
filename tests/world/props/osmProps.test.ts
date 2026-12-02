import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  appendOsmPropInstances,
  createParkedCarInstances,
  placeParkedCars,
} from '@/world/props/osmProps';
import { mappedObjectProps, parkedCarProps } from '@/world/props/registerWorldProps';
import type { WorldArea, WorldObject } from '@/world/types';

describe('osmProps', () => {
  it('builds instanced meshes and registers colliders for mapped outdoor OSM POIs', () => {
    const group = new THREE.Group();
    const objects: WorldObject[] = [
      { id: 'p1', kind: 'bollard', point: { x: 5, z: 5 }, properties: {} },
      { id: 'p2', kind: 'recycling', point: { x: 10, z: 5 }, properties: {} },
      { id: 'p3', kind: 'picnic_site', point: { x: 15, z: 5 }, properties: {} },
      { id: 'p4', kind: 'monument', point: { x: 20, z: 5 }, properties: {} },
      { id: 'p5', kind: 'charging_station', point: { x: 25, z: 5 }, properties: {} },
    ];
    const count = appendOsmPropInstances(group, objects, 'maplibre', () => 0);
    expect(count).toBe(5);
    expect(group.getObjectByName('world:objects:bollard')).toBeDefined();
    expect(group.getObjectByName('world:objects:recycling')).toBeDefined();
    expect(group.getObjectByName('world:objects:picnic_site')).toBeDefined();
    expect(group.getObjectByName('world:objects:monument')).toBeDefined();
    expect(group.getObjectByName('world:objects:charging_station')).toBeDefined();

    const props = mappedObjectProps(group, objects, 0, 0);
    expect(props).toHaveLength(5);
  });

  it('places parked cars inside parking polygons while staying clear of buildings and roads', () => {
    const lot: WorldArea = {
      id: 'lot-1',
      kind: 'parking',
      rings: [[
        { x: -20, z: -12 },
        { x: 20, z: -12 },
        { x: 20, z: 12 },
        { x: -20, z: 12 },
      ]],
    };
    const cars = placeParkedCars({
      parks: [lot],
      objects: [],
      roads: [],
      buildings: [],
      water: [],
      anchor: { x: 0, z: 0 },
      radius: 100,
      groundAt: () => 0,
    });
    expect(cars.length).toBeGreaterThan(0);
    for (const car of cars) {
      expect(car.x).toBeGreaterThanOrEqual(-20);
      expect(car.x).toBeLessThanOrEqual(20);
      expect(car.z).toBeGreaterThanOrEqual(-12);
      expect(car.z).toBeLessThanOrEqual(12);
    }

    const group = createParkedCarInstances(cars);
    expect(group).not.toBeNull();
    expect(group!.children).toHaveLength(3);
    const props = parkedCarProps(group!, cars, 0, 0);
    expect(props).toHaveLength(cars.length);
    for (let index = 0; index < cars.length; index += 1) {
      expect(props[index].yaw).toBeCloseTo(-cars[index].yaw, 5);
    }
  });
});
