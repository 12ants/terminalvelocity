import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bridgeDeckColliders, bridgeRailingColliders } from '@/world/roads/bridgeColliders';
import { buildLineRailingGeometry } from '@/world/roads/bridgeRailings';
import { createBridgeLayer } from '@/physics/bridgeLayer';
import { createPhysicsWorld } from '@/physics/world';
import { resolveCharacterMovement, resolveCharacterCeiling } from '@/physics/characterController';
import { CATEGORY_BUILDINGS } from '@/physics/types';
import { createThreeWorld } from '@/world/threeWorld';
import { roadElevationAtPoint } from '@/world/roads/roadElevationProfile';
import type { WorldData, WorldRoad } from '@/world/types';
import { DEFAULT_RENDER_OPTIONS } from '@/world/render/renderOptions';
import { DEFAULT_TERRAIN_SETTINGS } from '@/world/terrain/terrain';

const road: WorldRoad = { id: 'span', kind: 'primary', structure: 'bridge', width: 10,
  points: [{ x: -20, z: 0 }, { x: 20, z: 0 }] };

function fixture() {
  const world = createPhysicsWorld();
  const layer = createBridgeLayer(world);
  // The steel railing a tunnel cutting's parapets still are, along both kerbs 0.3m in.
  const edge = (z: number) => [{ x: -20, y: 5, z, lift: 4.86 }, { x: 20, y: 5, z, lift: 4.86 }];
  const railing = buildLineRailingGeometry([edge(4.7), edge(-4.7)], 0)!;
  const frames = [
    ...bridgeDeckColliders(road.id, road.points, [5, 5], [0, 0], [0.4, 0.4], road.width),
    ...bridgeRailingColliders(road.id, railing),
  ];
  layer.setColliders(frames);
  layer.update(new THREE.Vector3());
  return { world, layer };
}

describe('bridge collision frames', () => {
  it('leaves the underpass empty and makes the slab solid from above and below', () => {
    const { world } = fixture();
    expect(world.raycast(new THREE.Vector3(0, 1, -15), new THREE.Vector3(0, 0, 1), 30)).toBeNull();
    const top = world.raycast(new THREE.Vector3(0, 7, 0), new THREE.Vector3(0, -1, 0), 4)!;
    expect(top.point.y).toBeCloseTo(5);
    const underside = world.raycast(new THREE.Vector3(0, 2, 0), new THREE.Vector3(0, 1, 0), 4)!;
    expect(underside.point.y).toBeCloseTo(4.6);
    expect(underside.normal.y).toBeLessThan(0);
  });

  it('blocks walking through a parapet on the deck but allows walking below it', () => {
    const { world } = fixture();
    const onDeck = resolveCharacterMovement(world, 5, 0, 4.65, 0.42, 0.85, CATEGORY_BUILDINGS, 0, false);
    expect(onDeck.z).toBeLessThan(4.5);
    const below = resolveCharacterMovement(world, 0, 0, 4.65, 0.42, 0.85, CATEGORY_BUILDINGS, 0, false);
    expect(below.z).toBe(4.65);
  });

  it('stops an upward jump at the underside without hoisting the character onto the deck', () => {
    const { world } = fixture();
    expect(resolveCharacterCeiling(world, 0, 0, 2, 4, 1.7)).toBeCloseTo(2.9);
    expect(resolveCharacterCeiling(world, 0, 0, 5, 6, 1.7)).toBe(6);
  });

  it('drops stale frames when streaming replaces a bridge and cleans up on disposal', () => {
    const { world, layer } = fixture();
    expect(world.bodies().length).toBeGreaterThan(0);
    layer.setColliders([]);
    layer.update(new THREE.Vector3());
    expect(world.bodies()).toHaveLength(0);
    layer.dispose();
    expect(world.bodies()).toHaveLength(0);
  });
});

describe('a deck lying across a bank', () => {
  it('stands its collision slab on the drawn deck under both wheels, not level at the centreline', () => {
    // A short tagged bridge just inside a wood's edge. Its lift is capped by its own length
    // (bridgeDeckLift), which leaves it on the bank, so the deck falls across its width.
    const wood = [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 40 }, { x: 0, z: 40 }];
    const data: WorldData = {
      source: 'maplibre', water: [], labels: [], objects: [], buildings: [],
      parks: [{ id: 'wood-a', kind: 'wood', rings: [wood] }],
      roads: [{ id: 'span', kind: 'residential', width: 8, structure: 'bridge', layer: 1, points: [{ x: 16, z: 1 }, { x: 24, z: 1 }] }],
    };
    const world = createThreeWorld(new THREE.Scene());
    // The bank is the landuse relief's, which the default ground has off.
    world.setRenderOptions({ ...DEFAULT_RENDER_OPTIONS, terrain: { ...DEFAULT_TERRAIN_SETTINGS } });
    world.replace(data);
    const profiles = world.getRoadElevationProfiles();
    expect(Math.min(...profiles.get('span')!.samples.map((sample) => sample.tilt ?? 0))).toBeGreaterThan(0.1);

    const physics = createPhysicsWorld();
    const layer = createBridgeLayer(physics);
    layer.setColliders(world.getBridgeColliders());
    layer.update(new THREE.Vector3(20, 0, 1));
    for (const x of [17, 20, 23]) {
      for (const z of [-2.5, 1, 4.5]) {
        const drawn = roadElevationAtPoint(x, z, profiles)!;
        const top = physics.raycast(new THREE.Vector3(x, drawn + 2, z), new THREE.Vector3(0, -1, 0), 4)!;
        expect(top.point.y).toBeCloseTo(drawn, 2);
      }
    }
    // And no parapet on either side: eight metres of bridge is a culvert under a street
    // (RAILING_MIN_SPAN), and a ray down the railing line meets the deck itself. A tilted
    // deck's parapets are held level with it in bridgeRailings.test.ts.
    const overDeck = (z: number) => physics.raycast(new THREE.Vector3(20, 4, z), new THREE.Vector3(0, -1, 0), 6)!.point.y
      - roadElevationAtPoint(20, z, profiles)!;
    expect(overDeck(1 + 3.7)).toBeCloseTo(0, 2);
    expect(overDeck(1 - 3.7)).toBeCloseTo(0, 2);
  });
});
