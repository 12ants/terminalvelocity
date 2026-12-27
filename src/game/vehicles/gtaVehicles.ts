/**
 * A spawned gta11 vehicle: its scene, its rigid body, its wheels, and how one fixed tick
 * of input moves it.
 *
 * Every spawned vehicle is a real dynamic body in the physics world from the moment it
 * appears, piloted or not, so a parked helicopter can be shunted by the bus and a sedan
 * left on a slope stays put on its brakes. The body's origin is the GLB's origin and the
 * group is drawn at the body's pose, so there is no centre-of-mass offset to carry around
 * the way the game's own car has one.
 *
 * The sedan uses its own transmission and spring steering on a raycast vehicle
 * built from the GLB's wheel nodes. The aircraft fly by gtaFlight.ts; the airplane keeps
 * its three wheels as landing gear.
 */
import * as THREE from 'three';
import { createBody, type RigidBody } from '@/physics/rigidBody';
import { createRaycastVehicle, type RaycastVehicle, type WheelSpec } from '@/physics/vehicle';
import { CATEGORY_ALL, CATEGORY_CAR } from '@/physics/types';
import { createSedanState, SEDAN_TUNE, stepSedan, type SedanState, type SedanTune } from './gtaSedanPhysics';
import { createDoorState, stepDoor, type DoorState } from './gtaVehicleDoors';
import { GTA_VEHICLE_SCALE, GTA_VEHICLES, type GtaVehicleKind } from './gtaVehicleCatalog';
import { trafficModelLabel } from './trafficVehicles';
import { readGtaVehicleMetadata, type GtaVehicleMetadata } from './gtaVehicleModel';
import { TRAFFIC_WHEEL_RADIUS, type VisualWheel } from './trafficVehicles';
import { prepareWinnebagoScene, stepCamperParts, type CamperState } from './winnebagoModel';
import {
  createFlightState, NO_CONTROLS, stepAirplane, stepHelicopter, type FlightState, type GtaVehicleControls,
} from './gtaFlight';
import { isCarBraking } from './carModel';
import { TANKS } from './fuel';
import {
  attachGtaVehicleLights, updateGtaVehicleLights, type GtaVehicleLights, type VehicleLightSource,
} from './vehicleLightRig';
import { boatMetadata, createBoatScene, poseOars } from './boatModel';
import { boatModel, type BoatModel } from './boatCatalog';
import { createBoatState, stepBoat, type BoatState, type BoatWorld } from './boatMotion';
import { INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';

/** Sketchbook mounts every strut 0.2 units above its wheel node (Vehicle.ts). */
const STRUT_MOUNT = 0.2 * GTA_VEHICLE_SCALE;
/** Static sag per strut at rest, metres. The terminalvelocity car sits 9cm down; the same here. */
const REST_SAG = 0.09;

interface GearSetup {
  radius: number;
  rest: number;
  travel: number;
  grip: number;
  /** How far above its wheel node a strut is mounted, metres. */
  mount: number;
  /** WheelSpec.rollRadius, where the wheels roll as larger ones than are drawn. */
  roll?: number;
}

/** Sketchbook's own wheel radius and rest length per vehicle, in metres. */
const GEAR: Partial<Record<GtaVehicleKind, GearSetup>> = {
  sedan: { radius: 0.25 * GTA_VEHICLE_SCALE, rest: 0.35 * GTA_VEHICLE_SCALE, travel: 0.22, grip: 1.6, mount: STRUT_MOUNT },
  airplane: { radius: 0.12 * GTA_VEHICLE_SCALE, rest: 0.25 * GTA_VEHICLE_SCALE, travel: 0.16, grip: 1.2, mount: STRUT_MOUNT },
  // The radius is the model's tyre. Mounted a rest length less the sag over the hub, so
  // that standing on its springs the hubs are exactly where the model has them and the
  // body sits at the model's own ride height.
  winnebago: { radius: 0.46, rest: 0.5, travel: 0.26, grip: 1.5, mount: 0.5 - REST_SAG },
  // The library models' wheels are synthesized from the model's bounding box (most carry
  // no wheel nodes of their own), so the gear is a generic saloon's, mounted as the
  // Winnebago's is: at rest the hub is where prepareTrafficScene put it, a tyre's radius
  // over the model's floor. With the sedan's mount a tall model's hubs stood that much
  // higher than the springs could reach, and a bus rested on its hull.
  traffic: { radius: TRAFFIC_WHEEL_RADIUS, rest: 0.35, travel: 0.28, grip: 1.6, mount: 0.35 - REST_SAG, roll: 0.8 },
};

/** The brake a parked sedan sits on, N: enough to hold it on any slope this world has. */
const PARKED_BRAKE = 22_000;

/**
 * The Winnebago through the sedan's transmission (gtaSedanPhysics.ts): four times the
 * mass, so every force is scaled up with it, but geared short and steered slow, so it
 * pulls away like a loaded motorhome and tops out at a little under 80 km/h.
 */
const WINNEBAGO_TUNE: SedanTune = {
  tops: [0, 5, 9, 13, 17, 21],
  engine: 16_000,
  reverseEngine: 9_000,
  reverseTop: 5,
  brake: 70_000,
  coast: 3_200,
  steerMax: 0.5,
  steerSpring: 60,
  steerDamping: 14,
  drag: 1.4,
};
const TUNES: Partial<Record<GtaVehicleKind, SedanTune>> = { winnebago: WINNEBAGO_TUNE };

export interface GtaVehicle {
  id: string;
  kind: GtaVehicleKind;
  /** Drawn at the body's pose every tick. */
  group: THREE.Group;
  body: RigidBody;
  /** The sedan's wheels and the airplane's landing gear; null for the helicopter. */
  gear: RaycastVehicle | null;
  metadata: GtaVehicleMetadata;
  /** One pivot per gear wheel, in gear order, holding the GLB's wheel node. */
  wheelPivots: THREE.Group[];
  flight: FlightState;
  sedan: SedanState;
  doors: DoorState[];
  doorTargets: Map<THREE.Object3D, number>;
  previousVelocity: THREE.Vector3;
  /** Height of the body origin above the ground it rests on, metres. */
  restHeight: number;
  /** Control surface deflections, eased so they swing rather than snap. */
  surfaces: { aileron: number; elevator: number; rudder: number };
  /** The Winnebago's steering wheel and doors; null for everything else. */
  camper: CamperState | null;
  /** How a boat lies in the water; null for everything else. */
  boat: BoatState | null;
  /** The ambient cars' own wheel nodes, spun and steered from the nearest physics wheel.
   * Empty for the gta11 vehicles, whose wheels are the pivots above. */
  visualWheels: VisualWheel[];
  /** The model file an ambient car was drawn from, or which boat this is (boatCatalog.ts);
   * null for the gta11 vehicles. */
  modelFile: string | null;
  /** Which of that model's liveries it is in (carPaint.ts), so a room can show the same car. */
  paint: number;
  /** Gas in the tank, litres (fuel.ts). */
  fuel: number;
  /** What a gas can lying in it is known by, until someone takes it; null for none. */
  spareCan: string | null;
  /** Shot to pieces (combat/health.ts): drawn burnt out, and no longer boarded. */
  wrecked: boolean;
  /** Emissive exterior lamp meshes attached to `group`. */
  lights: GtaVehicleLights;
  /** Whether headlights (and tail/nav lamps) are switched on. On by default for spawned
   * vehicles, and switched on automatically the first time an ambient parked car is entered. */
  headlightsOn: boolean;
  /** Whether a driver has ever boarded this vehicle. */
  entered: boolean;
  braking: boolean;
  reversing: boolean;
}

function gearSpec(
  position: THREE.Vector3, steered: boolean, driven: boolean, setup: GearSetup, mass: number, wheels: number,
): WheelSpec {
  const stiffness = (mass * 9.81 / wheels) / REST_SAG;
// A little under critical damping for one corner's share of the mass, as the terminalvelocity
// car is set up: critical is 2*sqrt(k*m).
  const critical = 2 * Math.sqrt(stiffness * (mass / wheels));
  return {
    connection: new THREE.Vector3(position.x, position.y + setup.mount, position.z),
    radius: setup.radius,
    suspensionRest: setup.rest,
    stiffness,
    dampingCompression: critical * 0.5,
    dampingRebound: critical * 0.75,
    maxTravel: setup.travel,
    maxForce: stiffness * 0.4,
    steered,
    driven,
    handbraked: !steered,
    brakeShare: 1 / wheels,
    grip: setup.grip,
    rollRadius: setup.roll,
    rollInfluence: 0.25,
  };
}

/** Builds a vehicle around a fresh scene from instantiateGtaVehicleScene. */
export function createGtaVehicle(kind: GtaVehicleKind, scene: THREE.Object3D, id: string): GtaVehicle {
  const scale = GTA_VEHICLES[kind].scale;
  let metadata: GtaVehicleMetadata;
  let camper: CamperState | null = null;
  if (kind === 'winnebago') {
    // No markers to read: its metadata is declared, and its scene rebuilt in metres.
    const prepared = prepareWinnebagoScene(scene);
    ({ scene, metadata, camper } = prepared);
  } else {
    metadata = readGtaVehicleMetadata(scene, scale);
    scene.scale.setScalar(scale);
  }
  return buildGtaVehicle(kind, scene, id, metadata, camper);
}

export interface CreateTrafficVehicleOptions {
  /** Ambient roadside cars start dark until entered; Garage-spawned library models default to true. */
  headlightsOn?: boolean;
  entered?: boolean;
  /** Livery the scene was painted in; 0 for a model with one look. */
  paint?: number;
  /** Litres in the tank; full when not given. */
  fuel?: number;
  spareCan?: string | null;
}

/**
 * An ambient parked car around a scene already normalized to metres by
 * prepareTrafficScene: its collider, wheels and driver's seat are synthesized from the
 * model's bounding box rather than read off markers, so it drives through the same sedan
 * transmission and is boarded through the same seat interaction as any other car.
 */
export function createTrafficVehicle(
  scene: THREE.Object3D, id: string, metadata: GtaVehicleMetadata, visualWheels: VisualWheel[] = [],
  modelFile: string | null = null, options: CreateTrafficVehicleOptions = {},
): GtaVehicle {
  return buildGtaVehicle('traffic', scene, id, metadata, null, visualWheels, modelFile, options);
}

/** A boat of the catalogue's `model`, afloat once placeGtaVehicle puts it on the water. */
export function createBoatVehicle(model: BoatModel, id: string, options: CreateTrafficVehicleOptions = {}): GtaVehicle {
  return buildGtaVehicle('boat', createBoatScene(model, options.paint ?? 0), id, boatMetadata(model), null, [], model.id, options);
}

/** Switches an unentered ambient vehicle's headlights on the first time a player boards it. */
export function markGtaVehicleEntered(vehicle: GtaVehicle): void {
  if (!vehicle.entered) {
    vehicle.entered = true;
    if (!vehicle.wrecked) {
      vehicle.headlightsOn = true;
      updateGtaVehicleLights(vehicle.lights, {
        headlightsOn: true,
        braking: vehicle.braking,
        reversing: vehicle.reversing,
        wrecked: false,
        nightFactor: 0,
      });
    }
  }
}

/** Human-readable vehicle title for HUD prompts and inspection. */
export function gtaVehicleDisplayLabel(vehicle: Pick<GtaVehicle, 'kind' | 'modelFile'>): string {
  if (vehicle.kind === 'traffic') {
    return trafficModelLabel(vehicle.modelFile) ?? GTA_VEHICLES.traffic.label;
  }
  if (vehicle.kind === 'boat') return boatModel(vehicle.modelFile)?.label ?? GTA_VEHICLES.boat.label;
  return GTA_VEHICLES[vehicle.kind].label;
}

/** Builds the group, rigid body and gear around a scene and its metadata, in metres. */
function buildGtaVehicle(
  kind: GtaVehicleKind, scene: THREE.Object3D, id: string, metadata: GtaVehicleMetadata,
  camper: CamperState | null, visualWheels: VisualWheel[] = [], modelFile: string | null = null,
  options: CreateTrafficVehicleOptions = {},
): GtaVehicle {
  const definition = GTA_VEHICLES[kind];
  const scale = definition.scale;
  const boat = kind === 'boat' ? boatModel(modelFile) : null;
  const title = gtaVehicleDisplayLabel({ kind, modelFile });
  const group = new THREE.Group();
  group.name = `gta-vehicle:${kind}`;
  group.add(scene);
  group.userData[INSPECTION_USER_DATA_KEY] = {
    id: `runtime:${id}`, category: 'vehicle', title, source: 'runtime', properties: { kind },
  } satisfies WorldInspectionRecord;

  const headlightsOn = options.headlightsOn ?? true;
  const entered = options.entered ?? headlightsOn;
  const lights = attachGtaVehicleLights(group, kind, metadata, headlightsOn);

  const body = createBody({
    id: `vehicle:${id}`,
    mass: boat?.mass ?? definition.mass,
    colliders: metadata.colliders,
    friction: 0.45,
    restitution: 0.1,
    // Damping is per unit of mass, so the figure that costs the sedan a few hundred
    // newtons at speed is a two-kilonewton brake on five tonnes, more than top gear pulls.
    // A boat's drag is its own, by the way it points (boatMotion.ts).
    linearDamping: boat ? 0 : kind === 'winnebago' ? 0.01 : 0.03,
    angularDamping: definition.handling === 'car' ? 1.2 : 0.6,
    neverSleep: !!boat,
    // `carried` spares a boat the ground, which runs on under the water at its level.
    userData: { kind: `gta-${kind}`, category: CATEGORY_CAR, mask: CATEGORY_ALL, ...(boat ? { carried: true } : {}) },
  });

  const setup = GEAR[kind];
  let gear: RaycastVehicle | null = null;
  const wheelPivots: THREE.Group[] = [];
  let restHeight = boat ? 0 : -metadata.hullBottom;
  if (setup && metadata.wheels.length > 0) {
    // The sedan is all-wheel drive like the game's own car (see carPhysics.ts); the airplane's
    // wheels are never driven, its thrust is the propeller's.
    const driven = definition.handling === 'car';
    gear = createRaycastVehicle({
      chassis: body,
      wheels: metadata.wheels.map((wheel) => gearSpec(
        wheel.position, wheel.steered, driven, { ...setup, radius: wheel.radius ?? setup.radius }, definition.mass, metadata.wheels.length,
      )),
      steerRate: 3.4,
    });
    for (const wheel of metadata.wheels) {
      const pivot = new THREE.Group();
      pivot.name = `${group.name}:wheel`;
      // The wheel node leaves the scaled scene for a pivot in the body frame, where the
      // suspension can place it in metres; it keeps its own size by taking the scale.
      wheel.node.removeFromParent();
      wheel.node.position.set(0, 0, 0);
      wheel.node.scale.multiplyScalar(scale);
      pivot.add(wheel.node);
      pivot.position.copy(wheel.position);
      group.add(pivot);
      wheelPivots.push(pivot);
    }
    // Standing on its springs: strut mount, rest length less the sag, then the tyre.
    restHeight = Math.max(...gear.wheels.map((wheel) => (
      wheel.spec.suspensionRest - REST_SAG + wheel.spec.radius - wheel.spec.connection.y
    )));
  }

  return {
    id,
    kind,
    group,
    body,
    gear,
    metadata,
    wheelPivots,
    flight: createFlightState(),
    sedan: createSedanState(),
    doors: metadata.seats.flatMap((seat) => seat.door ? [createDoorState(seat.door)] : []),
    doorTargets: new Map(),
    previousVelocity: new THREE.Vector3(),
    restHeight,
    surfaces: { aileron: 0, elevator: 0, rudder: 0 },
    camper,
    boat: boat ? createBoatState(boat) : null,
    visualWheels,
    modelFile,
    paint: options.paint ?? 0,
    fuel: options.fuel ?? TANKS[kind].litres,
    spareCan: options.spareCan ?? null,
    wrecked: false,
    lights,
    headlightsOn,
    entered,
    braking: false,
    reversing: false,
  };
}

/** The burnt-out shell's tint: what is left of a paint colour after a fire. */
const WRECK_TINT = new THREE.Color(0.16, 0.14, 0.13);

/**
 * Marks a vehicle wrecked and draws it burnt out. Its materials are copied before they
 * are darkened: the GLB's are shared by every vehicle spawned from the same model, and
 * tinting them in place would burn out every other sedan in the street with this one.
 */
export function wreckGtaVehicle(vehicle: GtaVehicle): void {
  if (vehicle.wrecked) return;
  vehicle.wrecked = true;
  vehicle.headlightsOn = false;
  vehicle.braking = false;
  vehicle.reversing = false;
  updateGtaVehicleLights(vehicle.lights, {
    headlightsOn: false,
    braking: false,
    reversing: false,
    wrecked: true,
    nightFactor: 0,
  });
  const burnt = new Map<THREE.Material, THREE.Material>();
  const burn = (material: THREE.Material): THREE.Material => {
    let copy = burnt.get(material);
    if (!copy) {
      copy = material.clone();
      if ('color' in copy && copy.color instanceof THREE.Color) copy.color.multiply(WRECK_TINT);
      if ('emissive' in copy && copy.emissive instanceof THREE.Color) copy.emissive.setScalar(0);
      burnt.set(material, copy);
    }
    return copy;
  };
  vehicle.group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    if (object.parent === vehicle.lights.group) return;
    object.material = Array.isArray(object.material) ? object.material.map(burn) : burn(object.material);
  });
}

/** Stands the vehicle at rest on the ground at (x, groundY, z), facing `heading`; for a boat
 * `groundY` is the water's surface. */
export function placeGtaVehicle(vehicle: GtaVehicle, x: number, groundY: number, z: number, heading: number): void {
  const { body } = vehicle;
  body.position.set(x, groundY + vehicle.restHeight + 0.02, z);
  body.quaternion.setFromAxisAngle(_up.set(0, 1, 0), heading);
  body.linearVelocity.set(0, 0, 0);
  body.angularVelocity.set(0, 0, 0);
  body.sleeping = false;
  body.sleepTimer = 0;
  vehicle.flight = createFlightState(heading);
  vehicle.sedan = createSedanState();
  if (vehicle.boat) {
    vehicle.boat = createBoatState(vehicle.boat.model);
    vehicle.boat.level = groundY;
  }
  vehicle.previousVelocity.set(0, 0, 0);
  vehicle.braking = false;
  vehicle.reversing = false;
  syncGtaVehicle(vehicle, 0);
}

/**
 * One fixed tick of control, before the physics step. `controls` is null for every
 * vehicle nobody is in, which is all but one of them at most. `water` is what a boat floats
 * in; without it one is left to fall.
 */
export function stepGtaVehicle(
  vehicle: GtaVehicle, controls: GtaVehicleControls | null, gravity: number, dt: number, water: BoatWorld | null = null,
): void {
  const piloted = controls !== null;
  const input = controls ?? NO_CONTROLS;
  const { body, gear } = vehicle;
  if (piloted) {
    body.sleeping = false;
    body.sleepTimer = 0;
  }
  switch (GTA_VEHICLES[vehicle.kind].handling) {
    case 'car': {
      if (!gear) break;
      const forwardSpeed = gear.forwardSpeed();
      stepSedan(gear, input, vehicle.sedan, dt, TUNES[vehicle.kind]);
      // Scaled with the mass: the sedan's brake would let five tonnes creep down a hill.
      if (!piloted) {
        gear.setBrake(PARKED_BRAKE * Math.max(1, body.mass / 1250));
        gear.setHandbrake(false);
      }
      vehicle.braking = piloted && !vehicle.wrecked && isCarBraking(input.brake, input.forward, forwardSpeed);
      vehicle.reversing = piloted && !vehicle.wrecked && input.forward < 0 && forwardSpeed < -0.2;
      break;
    }
    case 'helicopter':
      stepHelicopter(body, input, vehicle.flight, piloted, gravity, dt);
      vehicle.braking = false;
      vehicle.reversing = false;
      break;
    case 'boat':
      if (vehicle.boat) vehicle.boat.rowed = piloted;
      if (vehicle.boat && water) stepBoat(body, input, vehicle.boat, piloted && !vehicle.wrecked, gravity, dt, water);
      vehicle.braking = false;
      vehicle.reversing = false;
      break;
    case 'airplane':
      stepAirplane(body, gear, input, vehicle.flight, piloted, dt);
      vehicle.braking = false;
      vehicle.reversing = false;
      break;
  }
  const surfaces = vehicle.surfaces;
  const ease = 1 - Math.exp(-dt / 0.12);
  surfaces.aileron += ((piloted ? input.turn : 0) * 0.7 - surfaces.aileron) * ease;
  surfaces.elevator += ((piloted ? -input.forward : 0) * 0.7 - surfaces.elevator) * ease;
  surfaces.rudder += ((piloted ? input.turn : 0) * 0.7 - surfaces.rudder) * ease;
}

/**
 * Puts the group on the body and the wheels on their struts, turns the rotors, and updates
 * the exterior lamp materials. `dt` is the tick the rotors turn by; zero only places.
 */
export function syncGtaVehicle(vehicle: GtaVehicle, dt: number, nightFactor = 0): void {
  const { group, body, gear } = vehicle;
  group.position.copy(body.position);
  group.quaternion.copy(body.quaternion);
  if (gear) {
    for (let index = 0; index < vehicle.wheelPivots.length; index += 1) {
      const wheel = gear.wheels[index];
      const pivot = vehicle.wheelPivots[index];
      if (!wheel || !pivot) continue;
      pivot.position.set(wheel.spec.connection.x, wheel.spec.connection.y - wheel.suspensionLength, wheel.spec.connection.z);
      pivot.quaternion.setFromAxisAngle(_up.set(0, 1, 0), wheel.steer)
        .multiply(_roll.setFromAxisAngle(_right.set(1, 0, 0), wheel.roll));
    }
    // The ambient cars' own wheel nodes: the nearest physics wheel's roll and steer, about
    // the axle the model actually has.
    for (const visual of vehicle.visualWheels) {
      let best: number = -1;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let index = 0; index < gear.wheels.length; index += 1) {
        const distance = gear.wheels[index].spec.connection.distanceToSquared(visual.bodyHub);
        if (distance < bestDistance) { bestDistance = distance; best = index; }
      }
      const wheel = best >= 0 ? gear.wheels[best] : null;
      const steer = visual.steered && wheel ? wheel.steer : 0;
      const roll = wheel ? wheel.roll : 0;
      visual.pivot.quaternion.setFromAxisAngle(_up.set(0, 1, 0), steer)
        .multiply(_roll.setFromAxisAngle(visual.axis, roll));
    }
  }
  const { metadata, flight, surfaces } = vehicle;
  if (dt > 0) {
    const acceleration = body.linearVelocity.clone().sub(vehicle.previousVelocity).divideScalar(dt)
      .applyQuaternion(body.quaternion.clone().invert()).z;
    for (const door of vehicle.doors) stepDoor(door, vehicle.doorTargets.get(door.door.node) ?? 0, dt, acceleration);
    vehicle.previousVelocity.copy(body.linearVelocity);
  }
  if (vehicle.camper && dt > 0) {
    stepCamperParts(vehicle.camper, vehicle.sedan.steer / (TUNES[vehicle.kind] ?? SEDAN_TUNE).steerMax, dt);
  }
  // Sketchbook's own rotor rates: radians per tick at 60Hz, times the engine power.
  const spin = flight.enginePower * dt * 60;
  for (const rotor of metadata.rotors) rotor.rotateX(spin * (vehicle.kind === 'airplane' ? 1 : 0.5));
  if (metadata.leftAileron) metadata.leftAileron.rotation.y = surfaces.aileron;
  if (metadata.rightAileron) metadata.rightAileron.rotation.y = -surfaces.aileron;
  for (const elevator of metadata.elevators) elevator.rotation.y = surfaces.elevator;
  if (metadata.rudder) metadata.rudder.rotation.y = surfaces.rudder;

  // Moored and dark, a boat's five lamps would be five more draws of nothing much.
  if (vehicle.boat) {
    vehicle.lights.group.visible = vehicle.headlightsOn;
    if (vehicle.boat.model.oars) {
      poseOars(group.children[0], vehicle.boat.model, vehicle.paint, vehicle.boat.rowed ? vehicle.boat.stroke : null, vehicle.boat.yawRate);
    }
  }
  updateGtaVehicleLights(vehicle.lights, {
    headlightsOn: vehicle.headlightsOn,
    braking: vehicle.braking,
    reversing: vehicle.reversing,
    wrecked: vehicle.wrecked,
    nightFactor,
  });
}

/** World-space SpotLight pair descriptor for `VehicleLightRig`, or null when dark/wrecked. */
export function gtaVehicleLightSource(vehicle: GtaVehicle, driven: boolean): VehicleLightSource | null {
  if (vehicle.wrecked || !vehicle.headlightsOn) return null;
  const { group, lights } = vehicle;
  const toWorld = (point: THREE.Vector3) => point.clone().applyQuaternion(group.quaternion).add(group.position);
  return {
    id: vehicle.id,
    x: group.position.x,
    z: group.position.z,
    driven,
    leftPosition: toWorld(lights.leftOrigin),
    rightPosition: toWorld(lights.rightOrigin),
    leftTarget: toWorld(lights.leftAim),
    rightTarget: toWorld(lights.rightAim),
    peakIntensity: lights.beamPeak,
    distance: lights.beamRange,
    angle: lights.beamAngle,
  };
}

/** Ground speed for the HUD, m/s. */
export function gtaVehicleSpeed(vehicle: GtaVehicle): number {
  return vehicle.body.linearVelocity.length();
}

const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _roll = new THREE.Quaternion();
