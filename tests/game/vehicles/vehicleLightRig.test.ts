import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  attachGtaVehicleLights,
  createVehicleLightRig,
  selectVehicleLightSources,
  trainLeadLightSource,
  updateGtaVehicleLights,
} from '@/game/vehicles/vehicleLightRig';
import { prepareTrafficScene } from '@/game/vehicles/trafficVehicles';
import {
  createTrafficVehicle,
  gtaVehicleLightSource,
  markGtaVehicleEntered,
  stepGtaVehicle,
  syncGtaVehicle,
  wreckGtaVehicle,
} from '@/game/vehicles/gtaVehicles';
import { NO_CONTROLS } from '@/game/vehicles/gtaFlight';
import { box, collider } from '@/physics/types';

function makeBoxScene(w = 1.8, h = 1.4, l = 4.3): THREE.Scene {
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, l), new THREE.MeshStandardMaterial()));
  return scene;
}

describe('vehicle lamp fixtures and state', () => {
  it('lights spawned road vehicles by default and brightens brake lamps on handbrake or opposing throttle', () => {
    const prepared = prepareTrafficScene(makeBoxScene(), 4.3);
    const vehicle = createTrafficVehicle(prepared.scene, 'spawned-1', prepared.metadata);
    expect(vehicle.headlightsOn).toBe(true);
    expect(vehicle.lights.headlightLensMaterial.emissiveIntensity).toBeGreaterThan(0);
    const tailRunning = vehicle.lights.tailLensMaterial!.emissiveIntensity;
    expect(tailRunning).toBeGreaterThan(0);
    expect(vehicle.lights.reverseLensMaterial!.emissiveIntensity).toBe(0);

    // Handbrake while piloted lights the brake lamps even at rest.
    stepGtaVehicle(vehicle, { ...NO_CONTROLS, brake: true }, 9.81, 1 / 60);
    syncGtaVehicle(vehicle, 1 / 60, 0);
    expect(vehicle.braking).toBe(true);
    expect(vehicle.lights.tailLensMaterial!.emissiveIntensity).toBeGreaterThan(tailRunning * 2);

    // Unoccupied parked vehicles sit on their parking brake without lighting brake lamps.
    stepGtaVehicle(vehicle, null, 9.81, 1 / 60);
    syncGtaVehicle(vehicle, 1 / 60, 0);
    expect(vehicle.braking).toBe(false);
    expect(vehicle.lights.tailLensMaterial!.emissiveIntensity).toBeCloseTo(tailRunning, 5);
    vehicle.lights.dispose();
  });

  it('starts ambient roadside cars dark and turns their headlights on once entered', () => {
    const prepared = prepareTrafficScene(makeBoxScene(), 4.2);
    const ambient = createTrafficVehicle(
      prepared.scene, 'ambient-1', prepared.metadata, [], 'car_volkswagen_golf.glb',
      { headlightsOn: false, entered: false },
    );
    expect(ambient.headlightsOn).toBe(false);
    expect(ambient.entered).toBe(false);
    expect(ambient.lights.headlightLensMaterial.emissiveIntensity).toBe(0);
    expect(ambient.lights.tailLensMaterial!.emissiveIntensity).toBe(0);
    expect(gtaVehicleLightSource(ambient, false)).toBeNull();

    markGtaVehicleEntered(ambient);
    expect(ambient.entered).toBe(true);
    expect(ambient.headlightsOn).toBe(true);
    expect(ambient.lights.headlightLensMaterial.emissiveIntensity).toBeGreaterThan(0);
    expect(gtaVehicleLightSource(ambient, true)).not.toBeNull();

    // If the driver then switches lights off manually, re-checking entered does not force them back on.
    ambient.headlightsOn = false;
    markGtaVehicleEntered(ambient);
    expect(ambient.headlightsOn).toBe(false);
    ambient.lights.dispose();
  });

  it('builds landing and port/starboard navigation lamps for aircraft', () => {
    const group = new THREE.Group();
    const lights = attachGtaVehicleLights(group, 'airplane', {
      seats: [],
      colliders: [collider(box(3, 0.8, 2.2), new THREE.Vector3(0, 0.5, 0))],
      wheels: [],
      rotors: [],
      leftAileron: null,
      rightAileron: null,
      elevators: [],
      rudder: null,
      hullBottom: -0.3,
    });
    expect(lights.tailLensMaterial).toBeNull();
    expect(lights.headlightLensMaterial.emissiveIntensity).toBeGreaterThan(0);
    expect(lights.navPortMaterial!.emissiveIntensity).toBeGreaterThan(0);
    expect(lights.navStarboardMaterial!.emissiveIntensity).toBeGreaterThan(0);

    updateGtaVehicleLights(lights, {
      headlightsOn: false,
      braking: false,
      reversing: false,
      wrecked: false,
      nightFactor: 1,
    });
    expect(lights.headlightLensMaterial.emissiveIntensity).toBe(0);
    expect(lights.navPortMaterial!.emissiveIntensity).toBe(0);
    lights.dispose();
  });

  it('puts every lamp out permanently when a vehicle is wrecked', () => {
    const prepared = prepareTrafficScene(makeBoxScene(), 4.3);
    const vehicle = createTrafficVehicle(prepared.scene, 'wreck-1', prepared.metadata);
    wreckGtaVehicle(vehicle);
    expect(vehicle.headlightsOn).toBe(false);
    expect(vehicle.lights.headlightLensMaterial.emissiveIntensity).toBe(0);
    expect(vehicle.lights.tailLensMaterial!.emissiveIntensity).toBe(0);
    expect(gtaVehicleLightSource(vehicle, true)).toBeNull();
    vehicle.lights.dispose();
  });
});

describe('VehicleLightRig pooling', () => {
  it('prioritizes the driven vehicle and fills remaining slots by proximity without changing light count', () => {
    const picks = selectVehicleLightSources(
      [
        { x: 50, z: 0 },
        { x: 12, z: 0 },
        { x: 95, z: 0, driven: true },
        { x: 42, z: 0 },
      ],
      0,
      0,
      3,
      110,
    );
    expect(picks.map((pick) => pick.index)).toEqual([2, 1, 3]);
    expect(picks[0].weight).toBe(1);
    expect(picks[1].weight).toBeGreaterThan(picks[2].weight);
  });

  it('keeps a fixed number of shadowless SpotLights in the scene across updates', () => {
    const scene = new THREE.Scene();
    const rig = createVehicleLightRig(2);
    rig.attach(scene);
    const spotLights = () => scene.children.filter((child) => child instanceof THREE.SpotLight);
    expect(spotLights()).toHaveLength(4);
    expect(rig.lights.every((light) => !light.castShadow && light.intensity === 0)).toBe(true);

    const trainSource = trainLeadLightSource({
      runId: 'rail-1',
      kind: 'rail',
      train: 0,
      car: 0,
      x: 10,
      y: 0,
      z: 15,
      yaw: 0,
      pitch: 0,
      atStop: null,
    });
    rig.update([trainSource], 10, 15, 0);
    expect(spotLights()).toHaveLength(4);
    expect(rig.lights[0].intensity).toBeGreaterThan(0);
    expect(rig.lights[1].intensity).toBeGreaterThan(0);
    expect(rig.lights[2].intensity).toBe(0);
    expect(rig.lights[3].intensity).toBe(0);

    const dayIntensity = rig.lights[0].intensity;
    rig.update([trainSource], 10, 15, 1);
    expect(rig.lights[0].intensity).toBeGreaterThan(dayIntensity);

    rig.dispose();
    expect(spotLights()).toHaveLength(0);
  });
});
