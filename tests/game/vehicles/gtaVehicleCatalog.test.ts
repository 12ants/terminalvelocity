import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createDoorState, stepDoor } from '@/game/vehicles/gtaVehicleDoors';
import type { GtaDoor } from '@/game/vehicles/gtaVehicleModel';
import {
  GTA_VEHICLES,
  GTA_VEHICLE_KINDS,
  GTA_VEHICLE_SCALE,
  MAX_GTA_VEHICLES,
} from '@/game/vehicles/gtaVehicleCatalog';
import { START_MODE_VEHICLE, START_MODES } from '@/game/startModes';
import { CAMP_ENABLED, CAR_ENABLED, HORSE_ENABLED } from '@/game/features';
import { OPENING_RIDE, START_LOCATION, TELEPORT_LOCATIONS, WORLD_DATA_RADIUS } from '@/game/config';

/**
 * The spawnable-vehicle data the spawn menu, the start modes and the feature flags
 * hang off (gtaVehicleCatalog.ts, startModes.ts, features.ts, config.ts). None of it
 * had a test: the numbers are load-bearing (mass decides what shoves what; the flags
 * decide what the HUD may offer), so the invariants are pinned here.
 */

function door(side: number): GtaDoor {
  return { node: new THREE.Object3D(), closedRotation: new THREE.Quaternion(), side };
}

describe('stepDoor', () => {
  it('opens toward its target and settles there', () => {
    const state = createDoorState(door(1));
    for (let i = 0; i < 120; i += 1) stepDoor(state, 1, 1 / 60, 0);
    expect(state.opening).toBeCloseTo(1, 1);
    expect(Math.abs(state.velocity)).toBeLessThan(0.1);
  });

  it('latches shut: a closed door returns to exactly zero and stays there', () => {
    const state = createDoorState(door(-1));
    for (let i = 0; i < 60; i += 1) stepDoor(state, 1, 1 / 60, 0);
    expect(state.opening).toBeGreaterThan(0.5);
    for (let i = 0; i < 300; i += 1) stepDoor(state, 0, 1 / 60, 0);
    expect(state.opening).toBe(0);
    expect(state.velocity).toBe(0);
  });

  it('mirrors the swing by door side', () => {
    const left = createDoorState(door(1));
    const right = createDoorState(door(-1));
    for (let i = 0; i < 30; i += 1) { stepDoor(left, 1, 1 / 60, 0); stepDoor(right, 1, 1 / 60, 0); }
    // Same opening fraction, opposite yaw on the node.
    expect(left.opening).toBeCloseTo(right.opening, 6);
    expect(left.door.node.quaternion.y).toBeGreaterThan(0);
    expect(right.door.node.quaternion.y).toBeLessThan(0);
  });

  it('acceleration only pushes an opening door, never a latched one', () => {
    const latched = createDoorState(door(1));
    for (let i = 0; i < 120; i += 1) stepDoor(latched, 0, 1 / 60, 30);
    expect(latched.opening).toBe(0);
    const opening = createDoorState(door(1));
    const level = createDoorState(door(1));
    // Mid-travel they differ (both settle at 1, so compare before either arrives).
    for (let i = 0; i < 6; i += 1) { stepDoor(opening, 1, 1 / 60, 30); stepDoor(level, 1, 1 / 60, 0); }
    expect(opening.opening).not.toBeCloseTo(level.opening, 6);
  });

  it('tolerates a zero or negative dt without moving', () => {
    const state = createDoorState(door(1));
    stepDoor(state, 1, 0, 0);
    stepDoor(state, 1, -1, 0);
    expect(state.opening).toBe(0);
  });
});

describe('GTA_VEHICLES', () => {
  it('lists exactly the four menu vehicles, each with a sane definition', () => {
    expect(GTA_VEHICLE_KINDS).toEqual(['sedan', 'helicopter', 'airplane', 'winnebago']);
    for (const kind of GTA_VEHICLE_KINDS) {
      const def = GTA_VEHICLES[kind];
      expect(def.kind).toBe(kind);
      expect(def.label.length).toBeGreaterThan(0);
      expect(def.mass).toBeGreaterThan(0);
      expect(['car', 'helicopter', 'airplane']).toContain(def.handling);
    }
  });

  it('keeps the documented scale story: Sketchbook vehicles scaled, the rest in metres', () => {
    expect(GTA_VEHICLE_SCALE).toBe(1.7);
    expect(GTA_VEHICLES.sedan.scale).toBe(GTA_VEHICLE_SCALE);
    expect(GTA_VEHICLES.helicopter.scale).toBe(GTA_VEHICLE_SCALE);
    expect(GTA_VEHICLES.airplane.scale).toBe(GTA_VEHICLE_SCALE);
    expect(GTA_VEHICLES.winnebago.scale).toBe(1);
    expect(GTA_VEHICLES.traffic.scale).toBe(1);
  });

  it('matches handling to kind, and keeps traffic out of the menu', () => {
    expect(GTA_VEHICLES.sedan.handling).toBe('car');
    expect(GTA_VEHICLES.winnebago.handling).toBe('car');
    expect(GTA_VEHICLES.traffic.handling).toBe('car');
    expect(GTA_VEHICLES.helicopter.handling).toBe('helicopter');
    expect(GTA_VEHICLES.airplane.handling).toBe('airplane');
    expect(GTA_VEHICLE_KINDS).not.toContain('traffic');
    expect(Object.keys(GTA_VEHICLES)).toHaveLength(5);
  });

  it('orders mass as documented: the loaded Winnebago outweighs everything', () => {
    expect(GTA_VEHICLES.winnebago.mass).toBeGreaterThan(GTA_VEHICLES.helicopter.mass);
    expect(GTA_VEHICLES.helicopter.mass).toBeGreaterThan(GTA_VEHICLES.sedan.mass);
    // The sedan carries the terminalvelocity car's mass, driven through the same code.
    expect(GTA_VEHICLES.sedan.mass).toBe(1250);
    expect(MAX_GTA_VEHICLES).toBe(8);
  });
});

describe('start modes', () => {
  it('offers walk/drive/fly, parking a vehicle for drive and fly only', () => {
    expect(START_MODES.map((m) => m.id)).toEqual(['foot', 'drive', 'fly']);
    expect(START_MODE_VEHICLE.foot).toBeNull();
    expect(START_MODE_VEHICLE.drive).toBe('traffic');
    expect(START_MODE_VEHICLE.fly).toBe('helicopter');
    for (const mode of START_MODES) {
      const vehicle = START_MODE_VEHICLE[mode.id];
      if (vehicle) expect(GTA_VEHICLES[vehicle]).toBeDefined();
    }
  });
});

describe('feature flags', () => {
  it('pins the deliberate off state so turning one on is a reviewed one-line change', () => {
    // features.ts: off, but kept wired and tested so re-enabling is one line. If this
    // fails, someone flipped a flag — make it deliberate and update the HUD copy too.
    expect(CAR_ENABLED).toBe(false);
    expect(HORSE_ENABLED).toBe(false);
    expect(CAMP_ENABLED).toBe(false);
  });
});

describe('config', () => {
  it('keeps every teleport inside greater Stockholm, starting at Nacka and the ride end', () => {
    expect(TELEPORT_LOCATIONS[0]).toMatchObject({ lng: START_LOCATION.lng, lat: START_LOCATION.lat });
    expect(TELEPORT_LOCATIONS[1]).toMatchObject({ lng: OPENING_RIDE.to.lng, lat: OPENING_RIDE.to.lat });
    for (const place of TELEPORT_LOCATIONS) {
      expect(place.lng).toBeGreaterThan(17.8);
      expect(place.lng).toBeLessThan(18.9);
      expect(place.lat).toBeGreaterThan(59.1);
      expect(place.lat).toBeLessThan(59.6);
      expect(place.label.length).toBeGreaterThan(0);
    }
    expect(new Set(TELEPORT_LOCATIONS.map((p) => p.label)).size).toBe(TELEPORT_LOCATIONS.length);
  });

  it('starts the opening ride at the start location', () => {
    expect(OPENING_RIDE.from).toBe(START_LOCATION);
    expect(OPENING_RIDE.destinationName.length).toBeGreaterThan(0);
  });

  it('keeps the data radius ahead of the draw radii in every category', () => {
    expect(WORLD_DATA_RADIUS.terrain).toBeGreaterThan(WORLD_DATA_RADIUS.buildings);
    expect(WORLD_DATA_RADIUS.buildings).toBeGreaterThan(500);
  });
});
