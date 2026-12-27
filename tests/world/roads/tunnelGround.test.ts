import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createBridgeLayer } from '@/physics/bridgeLayer';
import { CATEGORY_BUILDINGS } from '@/physics/types';
import { createPhysicsWorld } from '@/physics/world';
import { buildRoadElevationProfiles, sampleRoadElevation } from '@/world/roads/roadElevationProfile';
import { planTunnels, TUNNEL_HEADROOM, TUNNEL_SHOULDER, TUNNEL_WALL_THICKNESS } from '@/world/roads/tunnelPlan';
import { composeGroundHeight, createTunnelFootprints, isUnderTubeRoof, streetsAtCuttingsJob, tunnelColliders } from '@/world/roads/tunnelGround';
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
  it('adds the street laid on the terrain to it, and to nothing else', () => {
    expect(composeGroundHeight(10, null, null, 0, 0.12)).toBeCloseTo(10.12, 9);
    expect(composeGroundHeight(10, 12, null, Infinity, 0.12)).toBe(12);
    expect(composeGroundHeight(10, null, { kind: 'cutting', floor: -4 }, 0, 0.12)).toBe(-4);
    expect(composeGroundHeight(10, null, { kind: 'tube', floor: -6 }, -5, 0.12)).toBe(-6);
    expect(composeGroundHeight(10, null, { kind: 'tube', floor: -6 }, 11, 0.12)).toBeCloseTo(10.12, 9);
  });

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

describe('streetsAtCuttingsJob', () => {
  const settle = (streets: WorldRoad[]) => {
    const { profiles, plan } = fixture();
    const job = streetsAtCuttingsJob([...roads, ...streets], profiles, createTunnelFootprints(plan, profiles)!, () => 0);
    let step = job.next();
    while (!step.done) step = job.next();
    return { ...step.value, footprints: createTunnelFootprints(plan, profiles, step.value)! };
  };
  // Where the approach is a few metres down, and what the ground is there.
  const DEEP = -30;

  it('stands on a street laid over the edge of a cutting, and still on the floor beside it', () => {
    // Its kerb 1.5 m in over the cutting's own edge.
    const edge = WIDTH / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS;
    const { footprints, trimmed } = settle([way('beside', [[edge + 2.5, -100], [edge + 2.5, 40]])]);
    expect(trimmed.size).toBe(0);
    const over = footprints.at(edge - 0.5, DEEP)!;
    expect(over.kind).toBe('cutting');
    expect(over.floor).toBeLessThan(-1);
    expect(composeGroundHeight(0, null, over, 0.6)).toBe(0);
    // From down on the dug road, that street is overhead.
    expect(composeGroundHeight(0, over.floor, over, over.floor + 0.6)).toBe(over.floor);
    const open = footprints.at(0, DEEP)!;
    expect(open.street).toBeUndefined();
    expect(composeGroundHeight(0, null, open, 0.6)).toBe(open.floor);
  });

  it('stops a street that ends over the dug road at the edge of its cutting', () => {
    const { trimmed, footprints } = settle([way('tongue', [[60, DEEP], [0, DEEP]])]);
    const left = trimmed.get('tongue')!;
    expect(left[0]).toEqual({ x: 60, z: DEEP });
    // Its round end too.
    const end = left.at(-1)!;
    expect(footprints.at(end.x - WIDTH / 2 + 0.1, DEEP)).toBeNull();
    expect(end.x).toBeLessThan(WIDTH * 2 + 2);
    expect(footprints.at(0, DEEP)!.street).toBeUndefined();
  });

  it('lays nothing of a street that is all over the dug road', () => {
    expect(settle([way('scrap', [[2, DEEP - 3], [0, DEEP]])]).trimmed.get('scrap')).toBeNull();
  });

  it('leaves a street that runs on over the cutting, and one at the junction the dig climbs out to', () => {
    const { trimmed } = settle([
      way('one', [[60, DEEP], [0, DEEP]]), way('on', [[0, DEEP], [-60, DEEP]]),
      way('junction', [[60, -150], [0, -150]]),
    ]);
    expect(trimmed.size).toBe(0);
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
