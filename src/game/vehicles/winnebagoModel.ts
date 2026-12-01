/**
 * The 1973 Winnebago Chieftain, made into something gtaVehicles.ts can drive.
 *
 * The gta11 GLBs carry Sketchbook's markers for seats, wheels and the collision hull
 * (gtaVehicleModel.ts). This one is a plain Sketchfab export with none, so the same
 * metadata is declared here instead, against nodes found by name. It is also not in the
 * game's frame: the model is z-up with its nose along +x, some 44 units long, under a
 * root that tilts it for a turntable and over a slab of ground. All of that is undone
 * here, once, so everything downstream gets a scene in metres with +z the nose, +x the
 * driver's side and the cabin floor at y = 0.
 *
 * A node the code names being absent is thrown on, with the name: a swapped asset should
 * fail at spawn, not show up later as a door that never moves.
 */
import * as THREE from 'three';
import { box, collider } from '@/physics/types';
import type { GtaVehicleMetadata } from './gtaVehicleModel';
import { DRIVER_SEAT, CABIN_SEAT_STAND, INTERIOR_DOORS } from './winnebagoCabin';
import { poseClipPart, sourceName, splitClip, type ClipPart } from './winnebagoClipParts';

/** Bumper to bumper, metres. The real one is a little over 26 feet. */
export const WINNEBAGO_LENGTH = 7.9;
/** The same span in the model's own units, and so the factor between the two. */
const SOURCE_LENGTH = 43.97;
const UNIT = WINNEBAGO_LENGTH / SOURCE_LENGTH;
/** The cabin floor's height in the model, in its units: the body frame's y = 0. */
const SOURCE_FLOOR = 3.83;

/** The four road wheels' nodes: front left, front right, rear left, rear right. */
const WHEEL_NODES: readonly { name: string; steered: boolean }[] = [
  { name: 'Cylinder001', steered: true },
  { name: 'Cylinder005', steered: true },
  { name: 'Cylinder011', steered: false },
  { name: 'Cylinder007', steered: false },
];
const STEERING_WHEEL_NODE = 'SteeringWheel';
const ENTRY_DOOR_NODE = 'Object003';
/** The slab the model stands on in its viewer. */
const GROUND_SLAB_NODE = 'Box002';

/**
 * The hull as one box, in the body frame: the coachwork from its skirts to its roof. The
 * cabin is not hollow to the physics world; an occupant is taken out of that world while
 * inside (see the runtime) and kept to the floor by winnebagoCabin.ts instead.
 */
const HULL = { halfWidth: 1.23, halfLength: 3.9, bottom: -0.3, top: 2.46, centreZ: 0.03 } as const;

/**
 * The coachwork as seen from outside: the body, the roof and the side door, in the three
 * materials that are their outer skin, trim and glazing. Everything else under those
 * nodes is the cabin's lining, which stays when the skin is cut away.
 */
const SHELL_NODES: ReadonlySet<string> = new Set(['Winnebago', 'Object002', ENTRY_DOOR_NODE]);
const SHELL_MATERIALS: ReadonlySet<string> = new Set(['Walking_Base', 'Walking_Parts', 'Walking_Glass']);
const LINING_MATERIAL = 'Walking_Interior';

/** How fast an interior door follows the walker, 1/s: open in about a third of a second. */
const INTERIOR_DOOR_RATE = 3.2;

export interface CamperState {
  steering: ClipPart;
  entryDoor: { part: ClipPart; opening: number; velocity: number; target: number };
  /** In INTERIOR_DOORS order. */
  interiorDoors: { part: ClipPart; opening: number; target: number }[];
  /** The outer skin's meshes, hidden while the cabin is shown cut away. */
  shell: THREE.Object3D[];
  cutaway: boolean;
}

function childNamed(parent: THREE.Object3D, name: string): THREE.Object3D {
  const found = parent.children.find((child) => sourceName(child) === name);
  if (!found) throw new Error(`winnebago model: no node named ${name}`);
  return found;
}

/**
 * Turns one fresh copy of the GLB's scene into a vehicle scene and its metadata. `scene`
 * must carry the GLB's clip in `animations`, which instantiateGtaVehicleScene sees to.
 */
export function prepareWinnebagoScene(scene: THREE.Object3D): {
  scene: THREE.Group; metadata: GtaVehicleMetadata; camper: CamperState;
} {
  let model: THREE.Object3D | undefined;
  scene.traverse((node) => { if (!model && sourceName(node) === 'RootNode') model = node; });
  if (!model) throw new Error('winnebago model: no node named RootNode');
  const clip = scene.animations[0];
  if (!clip) throw new Error('winnebago model: the clip is missing');

  // Out from under the turntable tilt, and off the slab.
  model.removeFromParent();
  childNamed(model, GROUND_SLAB_NODE).removeFromParent();
  // Model x (nose) to z, y (driver's side) to x, z (up) to y: a rotation, not a mirror.
  model.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0),
  ));
  model.scale.setScalar(UNIT);
  model.position.set(0, -SOURCE_FLOOR * UNIT, 0);

  const group = new THREE.Group();
  group.name = 'winnebago';
  group.add(model);
  group.updateMatrixWorld(true);

  // Split before the wheels move out: the mixer's lookup is by name under the model.
  const parts = splitClip(clip, model);
  const part = (name: string): ClipPart => {
    const found = parts.get(name);
    if (!found) throw new Error(`winnebago model: the clip moves no node named ${name}`);
    return found;
  };
  const camper: CamperState = {
    steering: part(STEERING_WHEEL_NODE),
    entryDoor: { part: part(ENTRY_DOOR_NODE), opening: 0, velocity: 0, target: 0 },
    interiorDoors: INTERIOR_DOORS.map((door) => ({ part: part(door.node), opening: 0, target: 0 })),
    shell: [],
    cutaway: false,
  };
  for (const top of model.children) {
    const skin = SHELL_NODES.has(sourceName(top));
    top.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      const material = node.material as THREE.Material;
      if (skin && SHELL_MATERIALS.has(material.name)) camper.shell.push(node);
      // The lining is authored two-sided, though every face of it looks into the cabin.
      // One-sided, the near wall is not drawn from outside, which is what lets the camera
      // see in once the skin over it is hidden. The material is shared by every copy of
      // the model; this is the same value each time.
      if (material.name === LINING_MATERIAL) material.side = THREE.FrontSide;
    });
  }

  // Each wheel out to the group, keeping where it is and which way it faces, so that
  // gtaVehicles.ts can hang it from a suspension pivot as it does a Sketchbook wheel.
  const wheels = WHEEL_NODES.map(({ name, steered }) => {
    const node = childNamed(model!, name);
    group.attach(node);
    return { node, position: node.position.clone(), steered };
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
 * Shows the cabin cut away, or whole. A walker in the cabin is framed from a couple of
 * metres behind, which in a body 2.4m wide is outside it: with the skin on, the camera
 * looks at coachwork and the walker is behind it. Whole again the moment nobody is
 * walking inside, so from the road and from the driver's seat it is a complete vehicle.
 */
export function setCamperCutaway(camper: CamperState, cutaway: boolean): void {
  if (camper.cutaway === cutaway) return;
  camper.cutaway = cutaway;
  for (const mesh of camper.shell) mesh.visible = !cutaway;
}

/**
 * One tick of the moving parts. `steer` is -1..1 of full lock, left positive; the doors'
 * targets are set by whoever is using them and eased here.
 */
export function stepCamperParts(camper: CamperState, steer: number, dt: number): void {
  // The clip turns the wheel to the left; a right turn is the same travel mirrored.
  poseClipPart(camper.steering, Math.abs(steer), steer < 0);

  // A sprung door, like the sedan's (gtaVehicleDoors.ts), so it swings and settles.
  const door = camper.entryDoor;
  let left = Math.max(0, dt);
  while (left > 1e-8) {
    const step = Math.min(left, 1 / 120);
    left -= step;
    door.velocity += ((door.target - door.opening) * 60 - door.velocity * 14) * step;
    door.opening += door.velocity * step;
    if (door.opening < 0 || door.opening > 1) {
      door.opening = THREE.MathUtils.clamp(door.opening, 0, 1);
      door.velocity *= -0.2;
    }
  }
  if (door.target === 0 && door.opening < 0.002 && Math.abs(door.velocity) < 0.02) { door.opening = 0; door.velocity = 0; }
  poseClipPart(door.part, door.opening);

  for (const interior of camper.interiorDoors) {
    const reach = INTERIOR_DOOR_RATE * dt;
    interior.opening += THREE.MathUtils.clamp(interior.target - interior.opening, -reach, reach);
    // Eased at both ends: the fraction is linear, the swing should not be.
    poseClipPart(interior.part, THREE.MathUtils.smoothstep(interior.opening, 0, 1));
  }
}
