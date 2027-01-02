import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createPlaceLayer } from '@/game/places/placeLayer';
import { resolveCharacterMovement, resolveCharacterSupport } from '@/physics/characterController';
import { CATEGORY_BUILDINGS, CATEGORY_PROPS } from '@/physics/types';
import { createPhysicsWorld } from '@/physics/world';
import { placeLayout } from '@/world/places/placeLayout';
import { rectToWorld } from '@/world/places/placeRect';
import type { WorldPlace } from '@/world/types';

const shop = { center: { x: 0, z: 0 }, angle: 0.2, halfWidth: 7, halfDepth: 5 };

/** A station whose door the layout leaves shut, so the test can open it. */
function closedStation(): WorldPlace {
  for (let index = 0; index < 200; index += 1) {
    const candidate: WorldPlace = {
      id: `place:fuel:${index}`, kind: 'fuel', use: 'fuel', shop, height: 4.5, buildingId: 'b',
      canopy: { center: rectToWorld(shop, 0, 12.5), angle: 0.2, halfWidth: 8, halfDepth: 4.5 },
    };
    if (placeLayout(candidate).door.state === 'closed') return candidate;
  }
  throw new Error('no closed door');
}

const flat = () => 0;

function settle(layer: ReturnType<typeof createPlaceLayer>, places: WorldPlace[], player: { x: number; y: number; z: number }, t = 0) {
  // One place is built a frame; a few frames build it and make it solid.
  for (let frame = 0; frame < 3; frame += 1) layer.update({ places, t, player, groundAt: flat, terrain: 'flat', night: 1 });
}

describe('createPlaceLayer', () => {
  it('builds a place near the player and drops it once far', () => {
    const layer = createPlaceLayer(null, { budgetMs: Infinity });
    const station = closedStation();
    settle(layer, [station], { x: 0, y: 0, z: 30 });
    expect(layer.group.children).toHaveLength(1);
    settle(layer, [station], { x: 900, y: 0, z: 30 });
    expect(layer.group.children).toHaveLength(0);
    layer.dispose();
  });

  it('builds a place over several frames, a slice each, and shows it only once built', () => {
    const layer = createPlaceLayer(null, { budgetMs: 0 });
    const station = closedStation();
    let frames = 0;
    while (!layer.group.children.length && frames < 200) {
      layer.update({ places: [station], t: frames / 60, player: { x: 0, y: 0, z: 30 }, groundAt: flat, terrain: 'flat', night: 1 });
      frames += 1;
    }
    expect(frames).toBeGreaterThan(3);
    expect(layer.group.children).toHaveLength(1);
    layer.dispose();
  });

  it('keeps a place built across a snapshot that moved it a little', () => {
    const layer = createPlaceLayer(null, { budgetMs: Infinity });
    const station = closedStation();
    settle(layer, [station], { x: 0, y: 0, z: 30 });
    const model = layer.group.children[0];
    // A tile seam's copy of the same place, a few centimetres off: kept as built.
    const same = { ...station, id: 'place:fuel:0:0b', shop: { ...station.shop, center: { x: 0.1, z: 0.05 } } };
    settle(layer, [same], { x: 0, y: 0, z: 30 });
    expect(layer.group.children).toEqual([model]);
    expect(layer.summary()[0].id).toBe(same.id);
    // Moved further, it is built again where it now is, in place of the old one.
    const moved = { ...same, shop: { ...same.shop, center: { x: 0.8, z: 0.3 } } };
    settle(layer, [moved], { x: 0, y: 0, z: 30 });
    expect(layer.group.children).toHaveLength(1);
    expect(layer.group.children[0]).not.toBe(model);
    expect(layer.group.children[0].position.x).toBeCloseTo(0.8, 6);
    layer.dispose();
  });

  it('is walled in, its door shut until it is opened, and walked into once it is', () => {
    const physics = createPhysicsWorld();
    const layer = createPlaceLayer(physics, { budgetMs: Infinity });
    const station = closedStation();
    const layout = placeLayout(station);
    const outside = rectToWorld(station.shop, layout.door.x, station.shop.halfDepth + 1);
    const inside = rectToWorld(station.shop, layout.door.x, station.shop.halfDepth - 1.5);
    settle(layer, [station], { x: outside.x, y: 0, z: outside.z });
    const floor = layer.summary()[0].floorY;
    const walk = (from: { x: number; z: number }, to: { x: number; z: number }) => {
      // Step by step, as the walker does, resolving each step against the bodies.
      let at = { ...from };
      for (let step = 0; step < 80; step += 1) {
        const dx = to.x - at.x;
        const dz = to.z - at.z;
        const length = Math.hypot(dx, dz);
        if (length < 1e-3) break;
        const stride = Math.min(length, 0.1);
        const next = resolveCharacterMovement(physics, floor, at.x + (dx / length) * stride, at.z + (dz / length) * stride, 0.42, 0.85, CATEGORY_BUILDINGS | CATEGORY_PROPS, 0.35, false);
        at = { x: next.x, z: next.z };
      }
      return at;
    };
    // Shut: the walker stops at the glass.
    const blocked = walk(outside, inside);
    expect(Math.hypot(blocked.x - inside.x, blocked.z - inside.z)).toBeGreaterThan(1);
    // The prompt at the door, and E opens it.
    const target = layer.spotAt(outside.x, floor, outside.z, 0);
    expect(target?.prompt).toBe('E · OPEN THE DOOR');
    layer.use(target!, 0, () => true);
    settle(layer, [station], { x: outside.x, y: 0, z: outside.z }, 2);
    const through = walk(outside, inside);
    expect(Math.hypot(through.x - inside.x, through.z - inside.z)).toBeLessThan(0.05);
    // Inside, the floor holds the walker up and the room is known as inside.
    expect(resolveCharacterSupport(physics, inside.x, inside.z, floor, 0.3, CATEGORY_BUILDINGS | CATEGORY_PROPS)).toBeCloseTo(floor, 3);
    expect(layer.insideAt(inside.x, floor, inside.z)).toBe(true);
    // And the back wall stops it.
    const back = rectToWorld(station.shop, layout.door.x, -station.shop.halfDepth - 2);
    const stopped = walk(inside, back);
    const local = new THREE.Vector2(stopped.x - station.shop.center.x, stopped.z - station.shop.center.z);
    expect(local.length()).toBeLessThan(station.shop.halfDepth + 0.5);
    layer.dispose();
    expect(physics.bodies().filter((body) => body.userData.layer === 'places')).toHaveLength(0);
  });

  it('forgets an opened door when a new game starts', () => {
    const saved = new Map();
    const layer = createPlaceLayer(null, { budgetMs: Infinity, memory: { read: (id) => saved.get(id), write: (id, memory) => { saved.set(id, memory); } } });
    const station = closedStation();
    const layout = placeLayout(station);
    const outside = rectToWorld(station.shop, layout.door.x, station.shop.halfDepth + 1);
    settle(layer, [station], { x: outside.x, y: 0, z: outside.z });
    layer.use(layer.spotAt(outside.x, layer.summary()[0].floorY, outside.z, 0)!, 0, () => true);
    expect(layer.summary()[0].door.open).toBeGreaterThan(0);
    saved.clear();
    layer.forget();
    expect(layer.summary()[0].door.open).toBe(0);
    layer.dispose();
  });

  it('offers what is inside only to a walker inside, however near the wall they stand', () => {
    const physics = createPhysicsWorld();
    const layer = createPlaceLayer(physics, { budgetMs: Infinity });
    const station = closedStation();
    const layout = placeLayout(station);
    const lights = layout.spots.find((spot) => spot.kind === 'lights');
    expect(lights).toBeDefined();
    const at = rectToWorld(station.shop, lights!.x, lights!.z);
    settle(layer, [station], { x: at.x, y: 0, z: at.z });
    const floor = layer.summary()[0].floorY;
    expect(layer.spotAt(at.x, floor, at.z, 0)?.spot.kind).toBe('lights');
    // Just the other side of the shopfront, within the switch's reach through the wall.
    const local = { x: lights!.x, z: station.shop.halfDepth + 0.45 };
    expect(Math.hypot(local.x - lights!.x, local.z - lights!.z)).toBeLessThan(lights!.reach);
    const outside = rectToWorld(station.shop, local.x, local.z);
    expect(layer.spotAt(outside.x, floor, outside.z, 0)?.spot.kind).not.toBe('lights');
    layer.dispose();
  });

  it('cuts the roof away over a player inside, and puts it back once they leave', () => {
    const layer = createPlaceLayer(null, { budgetMs: Infinity });
    const station = closedStation();
    settle(layer, [station], { x: 0, y: 0, z: 0 });
    const roof = layer.group.children[0].children.find((child) => child.name === 'place:roof') as THREE.Mesh;
    const material = roof.material as THREE.MeshStandardMaterial;
    expect(material.colorWrite).toBe(false);
    settle(layer, [station], { x: 0, y: 0, z: 40 });
    expect(material.colorWrite).toBe(true);
    layer.dispose();
  });

  it('provides walkable exterior step treads up to a sloped doorway so the door stays reachable', () => {
    const layer = createPlaceLayer(null, { budgetMs: Infinity });
    const station = closedStation();
    const layout = placeLayout(station);
    // Steep slope falling away toward the shop's front (+z in shop frame): back at +1.5m, front at -0.5m.
    const slopedGround = (x: number, z: number) => {
      const forward = -Math.sin(station.shop.angle) * (x - station.shop.center.x)
        + Math.cos(station.shop.angle) * (z - station.shop.center.z);
      return -forward * 0.25;
    };
    const atDoor = rectToWorld(station.shop, layout.door.x, station.shop.halfDepth + 0.3);
    for (let frame = 0; frame < 3; frame += 1) {
      layer.update({ places: [station], t: 0, player: { x: atDoor.x, y: 0, z: atDoor.z }, groundAt: slopedGround, terrain: 'sloped', night: 1 });
    }
    const floorY = layer.summary()[0].floorY;
    // Walk inward from the bottom of the flight toward the door, stepping smoothly onto each tread.
    let feetY = slopedGround(atDoor.x, atDoor.z);
    for (let out = 4.0; out >= 0.2; out -= 0.15) {
      const p = rectToWorld(station.shop, layout.door.x, station.shop.halfDepth + out);
      const tread = layer.stepSurfaceAt(p.x, p.z, feetY);
      feetY = Math.max(slopedGround(p.x, p.z), tread ?? -Infinity);
    }
    expect(feetY).toBeCloseTo(floorY, 4);
    expect(layer.spotAt(atDoor.x, feetY, atDoor.z, 0)?.prompt).toBe('E · OPEN THE DOOR');
    layer.dispose();
  });
});

