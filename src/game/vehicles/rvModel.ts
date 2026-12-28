/**
 * The RV, made into something gtaVehicles.ts can drive.
 *
 * The gta11 GLBs carry Sketchbook's markers for seats, wheels and the collision hull
 * (gtaVehicleModel.ts). This one is built by scripts/build-rv.mjs in the game's own frame,
 * metres, +z the nose, +x the driver's side and the cabin floor at y = 0, with a node for
 * each part that moves standing on what it turns about; what the markers say is declared here.
 *
 * A node the code names being absent is thrown on, with the name: a swapped asset should
 * fail at spawn, not show up later as a door that never moves.
 */
import * as THREE from 'three';
import { box, collider } from '@/physics/types';
import { createCrtTelevisionModel, CRT_TV_SIZE, type CrtTelevisionModel } from '@/game/crtTelevision/crtTelevisionModel';
import type { GtaLampRole, GtaVehicleMetadata } from './gtaVehicleModel';
import { CABIN_SEAT_STAND, DRIVER_SEAT } from './rvCabin';

/** Bumper to bumper, metres. */
export const RV_LENGTH = 9.6;

const WHEEL_NODES: readonly { name: string; steered: boolean }[] = [
  { name: 'wheel-front-left', steered: true },
  { name: 'wheel-front-right', steered: true },
  { name: 'wheel-rear-left', steered: false },
  { name: 'wheel-rear-right', steered: false },
];
const LAMP_NODES: Record<GtaLampRole, string> = { head: 'body-head', tail: 'body-tail', reverse: 'body-reverse' };
/** What is hidden to look into the cabin; the rest of it is drawn from the inside alone. */
const SHELL_MATERIALS: ReadonlySet<string> = new Set(['shell', 'glass', 'head', 'tail', 'reverse']);
const CABIN_MATERIAL = 'cabin';

/**
 * The hull as one box, in the body frame: the coachwork from its skirts to its roof. The
 * cabin is not hollow to the physics world; an occupant is taken out of that world while
 * inside or on the roof (see the runtime) and kept to the floor by rvCabin.ts instead.
 */
const HULL = { halfWidth: 1.3, halfLength: 4.75, bottom: -0.36, top: 2.36, centreZ: 0 } as const;

/** Where the set stands: on the low cabinet by the door, its screen to the sofa. */
const TELEVISION_AT = { x: -0.97, y: 0.64 + CRT_TV_SIZE.height / 2, z: 1.24, yaw: Math.PI / 2 } as const;

/** How far the steering wheel turns at full lock, radians. */
const STEERING_TURN = 4;
/** The door swings forward out of the way, and the hatch back against the rail, radians. */
const DOOR_SWING = 1.9;
const HATCH_SWING = 1.75;
/** The lamps' share of the cabin's own colours at night. */
const CABIN_LIGHT = 0.42;
const CABIN_LIGHT_COLOR = 0xffd9a0;

interface SprungLid { node: THREE.Object3D; opening: number; velocity: number; target: number }

export interface CamperState {
  steering: { node: THREE.Object3D; rest: THREE.Quaternion };
  entryDoor: SprungLid;
  hatch: SprungLid;
  /** The outer skin's meshes, hidden while the cabin is shown cut away. */
  shell: THREE.Object3D[];
  cutaway: boolean;
  /** Shared by every RV, as the sheet it is drawn from is. */
  cabin: THREE.MeshStandardMaterial | null;
  /** Drawn only while someone is aboard to see it, and playing only then too. */
  television: CrtTelevisionModel;
}

function childNamed(parent: THREE.Object3D, name: string): THREE.Object3D {
  const found = parent.getObjectByName(name);
  if (!found) throw new Error(`rv model: no node named ${name}`);
  return found;
}

/** Turns one fresh copy of the GLB's scene into a vehicle scene and its metadata. */
export function prepareRvScene(scene: THREE.Object3D): {
  scene: THREE.Group; metadata: GtaVehicleMetadata; camper: CamperState;
} {
  const group = new THREE.Group();
  group.name = 'rv';
  group.add(scene);
  group.updateMatrixWorld(true);

  const steering = childNamed(scene, 'steering');
  const lid = (name: string): SprungLid => ({ node: childNamed(scene, name), opening: 0, velocity: 0, target: 0 });
  const television = createCrtTelevisionModel(null);
  television.group.position.set(TELEVISION_AT.x, TELEVISION_AT.y, TELEVISION_AT.z);
  television.group.rotation.y = TELEVISION_AT.yaw;
  television.group.visible = false;
  const camper: CamperState = {
    steering: { node: steering, rest: steering.quaternion.clone() },
    entryDoor: lid('door'),
    hatch: lid('hatch'),
    shell: [],
    cutaway: false,
    cabin: null,
    television,
  };
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const material = node.material as THREE.MeshStandardMaterial;
    if (SHELL_MATERIALS.has(material.name)) camper.shell.push(node);
    if (material.name !== CABIN_MATERIAL) return;
    // The lamps light the cabin by its own sheet. Set on the shared material, to the same
    // values each time.
    material.emissiveMap = material.map;
    material.emissive.setHex(CABIN_LIGHT_COLOR);
    material.emissiveIntensity = 0;
    camper.cabin = material;
  });
  group.add(television.group);

  // Each wheel out to the group, keeping where it is, so that gtaVehicles.ts can hang it
  // from a suspension pivot as it does a Sketchbook wheel.
  const wheels = WHEEL_NODES.map(({ name, steered }) => {
    const node = childNamed(scene, name);
    group.attach(node);
    return { node, position: node.position.clone(), steered };
  });
  const lamps = (Object.keys(LAMP_NODES) as GtaLampRole[]).flatMap((role) => {
    const mesh = childNamed(scene, LAMP_NODES[role]);
    return mesh instanceof THREE.Mesh ? [{ mesh, role }] : [];
  });

  const height = HULL.top - HULL.bottom;
  const forward = new THREE.Quaternion();
  const metadata: GtaVehicleMetadata = {
    seats: [{
      name: 'driver',
      position: new THREE.Vector3(DRIVER_SEAT.x, DRIVER_SEAT.y, DRIVER_SEAT.z),
      quaternion: forward.clone(),
      driver: true,
      // From inside the cabin, not from the road: the seat has no door of its own.
      entrances: [{ name: 'cabin', position: new THREE.Vector3(CABIN_SEAT_STAND.x, 0, CABIN_SEAT_STAND.z), quaternion: forward.clone() }],
      door: null,
    }],
    colliders: [collider(
      box(HULL.halfWidth, height / 2, HULL.halfLength),
      new THREE.Vector3(0, HULL.bottom + height / 2, HULL.centreZ),
    )],
    wheels,
    lamps,
    rotors: [],
    leftAileron: null,
    rightAileron: null,
    elevators: [],
    rudder: null,
    hullBottom: HULL.bottom,
  };
  return { scene: group, metadata, camper };
}

/**
 * Shows the cabin cut away, or whole. A walker in the cabin is framed from a few metres
 * behind, which in a body 2.6m wide is outside it: with the skin on, the camera looks at
 * coachwork and the walker is behind it. Whole again the moment nobody is walking inside,
 * so from the road, the roof and the driver's seat it is a complete vehicle.
 */
export function setCamperCutaway(camper: CamperState, cutaway: boolean): void {
  if (camper.cutaway === cutaway) return;
  camper.cutaway = cutaway;
  for (const mesh of camper.shell) mesh.visible = !cutaway;
}

/** The picture on the set, or a dark screen for null. */
export function showOnTelevision(camper: CamperState, picture: THREE.Texture | null): void {
  const { uniforms } = camper.television.screen.material as THREE.ShaderMaterial;
  uniforms.map.value = picture;
  uniforms.signal.value = picture ? 1 : 0;
}

/** The cabin's lamps, which come on with the dark. */
export function lightCamperCabin(camper: CamperState, nightFactor: number): void {
  if (camper.cabin) camper.cabin.emissiveIntensity = CABIN_LIGHT * Math.min(1, Math.max(0, nightFactor));
}

/** A sprung lid, like the sedan's door (gtaVehicleDoors.ts), so it swings and settles. */
function stepLid(lid: SprungLid, dt: number): void {
  let left = Math.max(0, dt);
  while (left > 1e-8) {
    const step = Math.min(left, 1 / 120);
    left -= step;
    lid.velocity += ((lid.target - lid.opening) * 60 - lid.velocity * 14) * step;
    lid.opening += lid.velocity * step;
    if (lid.opening < 0 || lid.opening > 1) {
      lid.opening = THREE.MathUtils.clamp(lid.opening, 0, 1);
      lid.velocity *= -0.2;
    }
  }
  if (lid.target === 0 && lid.opening < 0.002 && Math.abs(lid.velocity) < 0.02) { lid.opening = 0; lid.velocity = 0; }
}

/**
 * One tick of the moving parts. `steer` is -1..1 of full lock, left positive; the lids'
 * targets are set by whoever is using them and eased here.
 */
export function stepCamperParts(camper: CamperState, steer: number, dt: number): void {
  const { node, rest } = camper.steering;
  // About the wheel's own axis, which points at the driver's chest: anticlockwise to them,
  // a turn to the left, is clockwise from the nose.
  node.quaternion.copy(rest).multiply(_turn.setFromAxisAngle(_axle, -steer * STEERING_TURN));
  stepLid(camper.entryDoor, dt);
  camper.entryDoor.node.rotation.y = camper.entryDoor.opening * DOOR_SWING;
  stepLid(camper.hatch, dt);
  camper.hatch.node.rotation.z = camper.hatch.opening * HATCH_SWING;
}

const _turn = new THREE.Quaternion();
const _axle = new THREE.Vector3(0, 0, 1);
