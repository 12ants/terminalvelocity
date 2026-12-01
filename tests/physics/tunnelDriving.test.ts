import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createBridgeLayer } from '@/physics/bridgeLayer';
import { createPhysicsWorld } from '@/physics/world';
import { applyCarControls, createCarVehicle } from '@/game/vehicles/carPhysics';
import { buildRoadElevationProfiles, roadElevationAtPoint } from '@/world/roads/roadElevationProfile';
import { planTunnels } from '@/world/roads/tunnelPlan';
import { composeGroundHeight, createTunnelFootprints, tunnelColliders } from '@/world/roads/tunnelGround';
import { buildTerrainIndex, computeTerrainClearance, terrainHeightAt } from '@/world/terrain/terrain';
import type { WorldArea, WorldRoad } from '@/world/types';

const way = (id: string, points: Array<[number, number]>, patch: Partial<WorldRoad> = {}): WorldRoad => ({
  id, kind: 'primary', width: 8, points: points.map(([x, z]) => ({ x, z })), ...patch,
});

/** A road tunnel under a wood: in at z = 0 down a cutting from z = -150, out at z = 200. */
function tunnelUnderWood() {
  const wood: WorldArea = { id: 'wood', kind: 'wood', rings: [[{ x: -60, z: 50 }, { x: 60, z: 50 }, { x: 60, z: 150 }, { x: -60, z: 150 }]] };
  const terrain = computeTerrainClearance([wood]);
  const roads = [
    way('south', [[0, -150], [0, 0]]),
    way('tube', [[0, 0], [0, 100], [0, 200]], { structure: 'tunnel' }),
    way('north', [[0, 200], [0, 350]]),
  ];
  const profiles = buildRoadElevationProfiles(roads, terrain, {
    terrainIndex: buildTerrainIndex(terrain),
    drivableTunnel: (road) => road.structure === 'tunnel',
  });
  const ways = [...profiles.values()].filter((profile) => profile.tunnel).map((profile) => ({ id: profile.roadId, width: profile.width, profile }));
  const plan = planTunnels(ways, { groundAt: (x, z) => terrainHeightAt({ x, z }, terrain), coveredAt: () => false });
  const footprints = createTunnelFootprints(plan, profiles);
  const world = createPhysicsWorld();
  world.setGroundHeight((x, z, maxHeight = Infinity) => composeGroundHeight(
    terrainHeightAt({ x, z }, terrain),
    roadElevationAtPoint(x, z, profiles, 0, maxHeight),
    footprints?.at(x, z) ?? null,
    maxHeight,
  ));
  const layer = createBridgeLayer(world);
  layer.setColliders(tunnelColliders(plan));
  const woodTop = terrainHeightAt({ x: 0, z: 100 }, terrain);
  return { world, layer, profiles, terrain, woodTop };
}

function addCar(world: ReturnType<typeof createPhysicsWorld>, position: THREE.Vector3, heading = 0) {
  const vehicle = createCarVehicle();
  vehicle.chassis.position.copy(position);
  vehicle.chassis.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
  world.addBody(vehicle.chassis);
  world.addVehicle(vehicle);
  return vehicle;
}

describe('driving through a tunnel', () => {
  it('drives through the tunnel and out the far side', () => {
    const { world, layer, profiles, woodTop } = tunnelUnderWood();
    const vehicle = addCar(world, new THREE.Vector3(0, 0.6, -140));
    const dt = 1 / 60;
    let underTheWood: number | null = null;
    let outTheFarSide: { y: number; ground: number } | null = null;
    for (let step = 0; step < 30 * 60 && !outTheFarSide; step += 1) {
      layer.update(vehicle.chassis.position);
      applyCarControls(vehicle, { forward: 1, turn: 0, brake: false, boost: false }, dt);
      world.step(dt);
      const { x, y, z } = vehicle.chassis.position;
      if (underTheWood === null && z > 100) underTheWood = y;
      if (z > 320) outTheFarSide = { y, ground: roadElevationAtPoint(x, z, profiles)! };
    }
    expect(underTheWood).not.toBeNull();
    expect(underTheWood!).toBeLessThan(woodTop - 4);
    expect(outTheFarSide).not.toBeNull();
    expect(Math.abs(outTheFarSide!.y - outTheFarSide!.ground)).toBeLessThan(1);
  });

  it('stays on the wood over the tunnel', () => {
    const { world, layer, woodTop } = tunnelUnderWood();
    // Across the wood, over the tube, rather than along it toward the cutting at its end.
    const vehicle = addCar(world, new THREE.Vector3(0, woodTop + 0.6, 100), Math.PI / 2);
    const dt = 1 / 60;
    for (let step = 0; step < 3 * 60; step += 1) {
      layer.update(vehicle.chassis.position);
      applyCarControls(vehicle, { forward: 1, turn: 0, brake: false, boost: false }, dt);
      world.step(dt);
      expect(vehicle.chassis.position.y - woodTop).toBeGreaterThan(0);
      expect(vehicle.chassis.position.y - woodTop).toBeLessThan(1);
    }
    expect(Math.abs(vehicle.chassis.position.x)).toBeGreaterThan(5);
  });
});
