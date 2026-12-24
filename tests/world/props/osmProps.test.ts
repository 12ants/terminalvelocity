import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  appendOsmPropInstances,
  createParkedCarInstances,
  createPlaygroundEquipmentInstances,
  createSwimmingPoolGroup,
  placeParkedCars,
  placePlaygroundEquipment,
} from '@/world/props/osmProps';
import { landuseColor } from '@/world/build/geometry/groundGeometry';
import { mappedObjectProps, parkedCarProps, playgroundEquipmentProps } from '@/world/props/registerWorldProps';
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
    expect(group!.children).toHaveLength(2);
    for (const mesh of group!.children as THREE.InstancedMesh[]) {
      expect(mesh.count).toBe(cars.length);
      // Forty of them stand in one car park: cheap, on the ground, and as big as a bay.
      expect(mesh.geometry.getAttribute('position').count / 3).toBeLessThan(200);
    }
    const size = new THREE.Box3().setFromBufferAttribute((group!.children[1] as THREE.InstancedMesh).geometry.getAttribute('position') as THREE.BufferAttribute);
    expect(size.min.y).toBeGreaterThanOrEqual(0);
    expect(size.min.y).toBeLessThan(0.05);
    expect(size.max.x - size.min.x).toBeLessThan(4.7);
    const props = parkedCarProps(group!, cars, 0, 0);
    expect(props).toHaveLength(cars.length);
    for (let index = 0; index < cars.length; index += 1) {
      expect(props[index].yaw).toBeCloseTo(-cars[index].yaw, 5);
    }
  });

  it('places varied playground equipment inside playground polygons and registers colliders', () => {
    const area: WorldArea = {
      id: 'pg-1',
      kind: 'playground',
      rings: [[
        { x: -16, z: -12 },
        { x: 16, z: -12 },
        { x: 16, z: 12 },
        { x: -16, z: 12 },
      ]],
    };
    const items = placePlaygroundEquipment({
      parks: [area],
      objects: [],
      roads: [],
      buildings: [],
      water: [],
      anchor: { x: 0, z: 0 },
      radius: 100,
      groundAt: () => 0,
    });
    expect(items.length).toBeGreaterThanOrEqual(4);
    expect(new Set(items.map((item) => item.kind)).size).toBeGreaterThanOrEqual(3);

    const group = createPlaygroundEquipmentInstances(items);
    expect(group).not.toBeNull();
    const props = playgroundEquipmentProps(group!, items, 0, 0);
    expect(props).toHaveLength(items.length);
  });

  it('varies accent colors on mapped playground POI objects', () => {
    const group = new THREE.Group();
    const objects: WorldObject[] = Array.from({ length: 6 }, (_, i) => ({
      id: `pg-poi-${i}`,
      kind: 'playground',
      point: { x: i * 10, z: 0 },
      properties: {},
    }));
    appendOsmPropInstances(group, objects, 'maplibre', () => 0);
    const accent = group.getObjectByName('world:objects:playground:accent') as THREE.InstancedMesh;
    expect(accent).toBeInstanceOf(THREE.InstancedMesh);
    expect(accent.instanceColor).not.toBeNull();
    const colors = new Set<number>();
    const c = new THREE.Color();
    for (let i = 0; i < objects.length; i += 1) {
      accent.getColorAt(i, c);
      colors.add(c.getHex());
    }
    expect(colors.size).toBeGreaterThan(1);
  });

  it('renders swimming pool polygons and POIs with coping, glossy water, swim lanes, and ladders', () => {
    const lapPool: WorldArea = {
      id: 'pool-1',
      kind: 'swimming_pool',
      rings: [[
        { x: -12.5, z: -6 },
        { x: 12.5, z: -6 },
        { x: 12.5, z: 6 },
        { x: -12.5, z: 6 },
      ]],
    };
    expect(landuseColor(lapPool).b).toBeGreaterThan(landuseColor(lapPool).r);

    const poiPool: WorldObject = {
      id: 'pool-poi-1',
      kind: 'swimming_pool',
      point: { x: 40, z: 0 },
      properties: {},
    };
    const group = createSwimmingPoolGroup([lapPool], [poiPool], { x: 0, z: 0 }, 100, () => 0);
    expect(group).not.toBeNull();
    expect(group!.getObjectByName('world:swimming-pools:coping')).toBeDefined();
    expect(group!.getObjectByName('world:swimming-pools:water')).toBeDefined();
    expect(group!.getObjectByName('world:swimming-pools:lanes')).toBeDefined();
    expect(group!.getObjectByName('world:swimming-pools:ladders')).toBeDefined();
  });
});
