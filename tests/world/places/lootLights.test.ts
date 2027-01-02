import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { glowAt } from '@/world/places/lootLights';
import { placeLayout } from '@/world/places/placeLayout';
import { buildPlaceModel, placeGround } from '@/world/places/placeMesh';
import { rectToWorld } from '@/world/places/placeRect';
import type { WorldPlace } from '@/world/types';

const shop = { center: { x: 10, z: 5 }, angle: 0.4, halfWidth: 7, halfDepth: 5 };
const station: WorldPlace = {
  id: 'place:fuel:10:5', kind: 'fuel', use: 'fuel', shop, height: 4.5, buildingId: 'b',
  canopy: { center: rectToWorld(shop, 0, 12.5), angle: 0.4, halfWidth: 8, halfDepth: 4.5 },
};

function build(place = station) {
  const layout = placeLayout(place);
  const model = buildPlaceModel(place, layout, placeGround(place, () => 0));
  const find = (name: string) => model.group.getObjectByName(`place:loot:${name}`) as THREE.Mesh;
  const light = (name: string) => (find(name).geometry.getAttribute('color').array as Uint8Array).reduce((sum, value) => sum + value, 0);
  return { layout, model, find, light };
}

describe('glowAt', () => {
  const lamp = { x: 0, y: 2, z: 0, reach: 4 };
  it('fades to nothing at its reach and lights no face turned away', () => {
    expect(glowAt(lamp, 0, 0, 0, 0, 1, 0)).toBeGreaterThan(glowAt(lamp, 2, 0, 0, 0, 1, 0));
    expect(glowAt(lamp, 4, 2, 0, -1, 0, 0)).toBe(0);
    expect(glowAt(lamp, 0, 0, 0, 0, -1, 0)).toBe(0);
  });
});

describe('the lights on what can be searched', () => {
  it('stands a lantern at every spot that can be searched, and at no door or switch', () => {
    for (const kind of ['fuel', 'shop', 'diner'] as const) {
      for (const [halfWidth, halfDepth] of [[1.8, 2], [4, 3], [9, 6]]) {
        const layout = placeLayout({ ...station, kind, id: `${kind}:${halfWidth}`, shop: { ...shop, halfWidth, halfDepth } });
        for (const spot of layout.spots) expect(!!spot.lamp, spot.id).toBe(spot.kind !== 'door' && spot.kind !== 'lights');
        for (const { lamp, base } of layout.spots) {
          if (!lamp || base !== 'floor') continue;
          expect(Math.abs(lamp.x)).toBeLessThan(layout.room.halfWidth);
          expect(Math.abs(lamp.z)).toBeLessThan(layout.room.halfDepth);
          expect(lamp.y).toBeLessThan(layout.ceiling);
        }
      }
    }
  });

  it('puts out the lantern of a searched spot alone, and the door lamp and windows with the last', () => {
    const { layout, model, find, light } = build();
    model.setLootView(1, 20);
    const before = { inside: light('inside'), outside: light('outside') };
    model.setSearched(new Set(['fridge']));
    model.setLootView(1, 20);
    expect(light('inside')).toBeLessThan(before.inside);
    expect(light('inside')).toBeGreaterThan(0);
    expect(light('outside')).toBe(before.outside);
    expect(find('windows').visible).toBe(true);

    model.setSearched(new Set(layout.spots.map((spot) => spot.id)));
    model.setLootView(1, 20);
    expect(light('inside')).toBe(0);
    expect(light('outside')).toBe(0);
    expect(find('door-glow').visible).toBe(false);
    expect(find('windows').visible).toBe(false);

    // A new game: everything is there to be found again.
    model.setSearched(new Set());
    model.setLootView(1, 20);
    expect(light('inside')).toBe(before.inside);
    expect(find('door-glow').visible).toBe(true);
    model.dispose();
  });

  it('leaves the door lamp and the windows alone to be seen from far off', () => {
    const { model, find } = build();
    model.setLootView(1, 20);
    const near = (find('windows').material as THREE.MeshBasicMaterial).opacity;
    model.setLootView(1, 300);
    expect(find('outside').visible).toBe(false);
    expect(find('lanterns').visible).toBe(false);
    expect(find('door-glow').visible).toBe(true);
    expect((find('windows').material as THREE.MeshBasicMaterial).opacity).toBeGreaterThan(near);
    model.dispose();
  });

  it('faces the windows out of the building', () => {
    const { find } = build();
    const geometry = find('windows').geometry;
    const at = geometry.getAttribute('position');
    const index = geometry.getIndex() as THREE.BufferAttribute;
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let corner = 0; corner < index.count; corner += 3) {
      [a, b, c].forEach((point, offset) => point.fromBufferAttribute(at, index.getX(corner + offset)));
      const normal = b.clone().sub(a).cross(c.clone().sub(a));
      expect(normal.x * a.x * (Math.abs(normal.x) > 1e-6 ? 1 : 0) + Math.max(0, normal.z) * a.z).toBeGreaterThan(0);
    }
  });
});
