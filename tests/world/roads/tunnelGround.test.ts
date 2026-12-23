import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createBridgeLayer } from '@/physics/bridgeLayer';
import { CATEGORY_BUILDINGS } from '@/physics/types';
import { createPhysicsWorld } from '@/physics/world';
import { buildRoadElevationProfiles, sampleRoadElevation } from '@/world/roads/roadElevationProfile';
import { planTunnels, TUNNEL_HEADROOM, TUNNEL_SHOULDER, TUNNEL_WALL_THICKNESS } from '@/world/roads/tunnelPlan';
import { composeGroundHeight, createTunnelFootprints, isUnderTubeRoof, tunnelColliders } from '@/world/roads/tunnelGround';
import type { WorldRoad } from '@/world/types';

const WIDTH = 8;
const way = (id: string, points: Array<[number, number]>, patch: Partial<WorldRoad> = {}): WorldRoad => ({
  id, kind: 'primary', width: WIDTH, points: points.map(([x, z]) => ({ x, z })), ...patch,
});
const roads = [
  way('south', [[0, -150], [0, 0]]),
  way('tube', [[0, 0], [0, 100], [0, 200]], { structure: 'tunnel' }),
  way('north', [[0, 200], [0, 350]]),
];

function fixture() {
  const profiles = buildRoadElevationProfiles(roads, [], { drivableTunnel: (road) => road.structure === 'tunnel' });
  const ways = [...profiles.values()].filter((profile) => profile.tunnel).map((profile) => ({ id: profile.roadId, width: profile.width, profile }));
  const plan = planTunnels(ways, { groundAt: () => 0, coveredAt: () => false });
  return { profiles, plan };
}

describe('composeGroundHeight', () => {
  it('is today\'s answer outside any tunnel', () => {
    expect(composeGroundHeight(10, null, null, 0)).toBe(10);
    expect(composeGroundHeight(10, 12, null, Infinity)).toBe(12);
    expect(composeGroundHeight(10, 4, null, Infinity)).toBe(10);
  });

  it('stands on the road in a cutting', () => {
    expect(composeGroundHeight(10, -4, { kind: 'cutting', floor: -4 }, 0)).toBe(-4);
  });

  it('stands on the shoulder of a cutting', () => {
    expect(composeGroundHeight(10, null, { kind: 'cutting', floor: -4 }, 0)).toBe(-4);
  });

  it('stands on the road in a tube when the query is under the hill', () => {
    expect(composeGroundHeight(10, -6, { kind: 'tube', floor: -6 }, -5)).toBe(-6);
    expect(composeGroundHeight(10, null, { kind: 'tube', floor: -6 }, -5)).toBe(-6);
  });

  it('stands on the hill over a tube when the query reaches it', () => {
    expect(composeGroundHeight(10, -6, { kind: 'tube', floor: -6 }, 11)).toBe(10);
    // Placed with no height to go by (a spawn, a teleport): on top, not in the tube.
    expect(composeGroundHeight(10, -6, { kind: 'tube', floor: -6 }, Infinity)).toBe(10);
  });
});

describe('isUnderTubeRoof', () => {
  it('is dry in a tube under a lake, and wet on the lake over it', () => {
    const tube = { kind: 'tube' as const, floor: -6 };
    expect(isUnderTubeRoof(tube, 0, -5.5)).toBe(true);
    // On the water over the tube, or wading in it: the lake's, not the tunnel's.
    expect(isUnderTubeRoof(tube, 0, 0.2)).toBe(false);
    expect(isUnderTubeRoof(tube, 0, -0.2)).toBe(false);
    // A cutting is open to the sky, and to whatever floods into it.
    expect(isUnderTubeRoof({ kind: 'cutting', floor: -6 }, 0, -5.5)).toBe(false);
    expect(isUnderTubeRoof(null, 0, -5.5)).toBe(false);
  });
});

describe('createTunnelFootprints', () => {
  it('floors a footprint at the nearest tunnel road', () => {
    const { profiles, plan } = fixture();
    const footprints = createTunnelFootprints(plan, profiles)!;
    const inTube = footprints.at(0, 100)!;
    expect(inTube.kind).toBe('tube');
    expect(inTube.floor).toBeCloseTo(sampleRoadElevation(profiles.get('tube')!, 100), 3);
    expect(footprints.at(0, -20)?.kind).toBe('cutting');
    // On the shoulder, by the wall: still in the tunnel.
    expect(footprints.at(WIDTH / 2 + TUNNEL_SHOULDER - 0.1, 100)?.kind).toBe('tube');
    expect(footprints.at(50, 100)).toBeNull();
    // Past where the road starts down.
    expect(footprints.at(0, -151)).toBeNull();
  });

  it('has no footprints for an empty plan', () => {
    expect(createTunnelFootprints(planTunnels([], { groundAt: () => 0, coveredAt: () => false }), new Map())).toBeNull();
  });
});

describe('tunnelColliders', () => {
  it('walls and roofs the tube', () => {
    const { profiles, plan } = fixture();
    const colliders = tunnelColliders(plan);
    expect(colliders.length).toBeGreaterThan(0);
    for (const collider of colliders) expect(collider.id.startsWith('tunnel:')).toBe(true);

    const tubeWalls = colliders.filter((collider) => collider.id.startsWith('tunnel:tube:wall:'));
    expect(tubeWalls.length).toBeGreaterThan(0);
    for (const wall of tubeWalls) {
      expect(Math.abs(wall.position.x)).toBeCloseTo(WIDTH / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS / 2, 2);
    }

    // The ceiling over the whole tube, as the camera's boom sees it: on the bridge layer,
    // which the boom casts against.
    const world = createPhysicsWorld();
    const layer = createBridgeLayer(world);
    layer.setColliders(colliders);
    const up = new THREE.Vector3(0, 1, 0);
    for (let z = 5; z < 200; z += 10) {
      layer.update(new THREE.Vector3(0, 0, z));
      const floor = sampleRoadElevation(profiles.get('tube')!, z);
      const hit = world.raycast(new THREE.Vector3(0, floor + 1, z), up, 20, null, CATEGORY_BUILDINGS);
      expect(hit).not.toBeNull();
      expect(hit!.distance).toBeCloseTo(TUNNEL_HEADROOM - 1, 1);
    }
  });
});
