import * as THREE from 'three';
import { applyNightGlow, collectNightGlowMaterials } from '@/game/nightGlow';
import { skipTransformsWhileHidden } from '@/world/render/stillTransforms';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { BUS_DIMENSIONS, BUS_SCALE, computeAckermannAngles } from './busGeometry';
import { instantiateTrafficScene } from './trafficVehicles';

/**
 * The bus is bus_sl_red.glb, inside and out: nothing of its body is built here. This file
 * hangs the model's own doors, wheels and steering wheel on the axles that move them
 * (scripts/build-sl-bus.mjs cuts them out of the bodywork), and adds what a model file cannot carry: the text on the
 * signs, the lights, and the driver.
 *
 * Chassis constants below are re-exports of BUS_DIMENSIONS, which is measured off the GLB:
 * the rider walks the model's own floor and sits in its own seats.
 */
export const BUS_FLOOR_Y = BUS_DIMENSIONS.floorHeight;
/** The saloon floor's height over the bus's origin in the world, where the rider stands:
 * BUS_FLOOR_Y through the body's scale (BUS_SCALE). */
export const BUS_RIDE_FLOOR_Y = BUS_FLOOR_Y * BUS_SCALE;
export const BUS_INTERIOR_HALF_WIDTH = 1.3;
export const BUS_DOOR_SIDE_X = BUS_DIMENSIONS.doorX;
export const BUS_DOOR_BACK_Z = BUS_DIMENSIONS.doorBackZ;
export const BUS_DOOR_FRONT_Z = BUS_DIMENSIONS.doorFrontZ;
/**
 * How far a door leaf turns on its axle when open. A quarter turn puts the leaf square
 * across the doorway — half of it outside the body, half inside — which is what a pivot
 * door actually does. Kept as a signed angle because the front leaf turns this way and
 * the rear leaf the other; see setBusDoorOpen.
 */
export const BUS_DOOR_OPEN_ANGLE = -Math.PI / 2;

/**
 * The rider's radius in the saloon, in the bus's metres. Narrower than the body's outdoor
 * collider (CHARACTER.radius, 0.42): the model's aisle is 0.58 wide between its seats, as a
 * real city bus's is, and the outdoor one does not fit down it.
 */
export const BUS_RIDER_RADIUS = 0.2;

/** How far either side of the centreline the free-walking rider may stray. */
export const BUS_AISLE_HALF_WIDTH = 0.55;

/**
 * The ends of the floor the rider can walk, as places for the middle of the body. At the
 * back it stops at the riser to the raised rear seats, a 0.6m step with no stairs in the
 * model; at the front, at the dashboard.
 */
export const BUS_FLOOR_BACK_Z = -1.72 + BUS_RIDER_RADIUS;
export const BUS_FLOOR_FRONT_Z = 5 - BUS_RIDER_RADIUS;

/** Confines a bus-local point to the aisle strip running the length of the saloon. Seat
 * and fitting collision (BUS_RIDER_COLLIDERS/resolveAgainstBusInterior) is applied
 * separately by the caller, since it also has to run against the door-side walk path this
 * function is not used for. */
export function clampToBusFloor(localX: number, localZ: number): { x: number; z: number } {
  return {
    x: THREE.MathUtils.clamp(localX, -BUS_AISLE_HALF_WIDTH, BUS_AISLE_HALF_WIDTH),
    z: THREE.MathUtils.clamp(localZ, BUS_FLOOR_BACK_Z, BUS_FLOOR_FRONT_Z),
  };
}

/** A footprint on the saloon floor, in bus-local metres, that the rider is kept out of. */
interface BusColliderBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** |x| of the centre of each seat beside the aisle: the model seats two abreast a side. */
export const BUS_SEAT_X = 0.495;
/** Height of a low-floor seat's cushion top in the bus's frame. */
export const BUS_SEAT_CUSHION_TOP_Y = 0.83;
/** Where the backrest of the second low-floor row meets its cushion, along the bus. Its
 * seats face forward, and nobody sits with their knees against them: the row ahead is
 * turned round to face this one. */
export const BUS_OPENING_ROW_BACK_Z = 0.9;

/** The low-floor seats, one box a side. One and not one per row: a rider let into the
 * legroom between two rows snags on the next seat on every walk up the aisle. */
export const BUS_SEAT_COLLIDERS: BusColliderBox[] = [
  { minX: 0.29, maxX: 1.3, minZ: -0.09, maxZ: 2.36 },
  { minX: -1.3, maxX: -0.29, minZ: -0.09, maxZ: 2.36 },
];

/** Most sweeps over BUS_RIDER_COLLIDERS per call; it stops at the first that pushes
 * nothing. One is not enough where two boxes meet, since a push out of one lands the body
 * in the other. */
const RIDER_RESOLVE_SWEEPS = 8;

/**
 * Pushes a bus-local point (treated as a circle of `radius`) out of every box in
 * BUS_RIDER_COLLIDERS it overlaps: the seats, the front wheel housings and the cab. The
 * same closest-point-on-box clamp collision.ts's collideSphereBox uses, done directly in
 * local 2D since the saloon layout is fixed geometry local to the bus rather than a set
 * of bodies registered with the physics world.
 */
export function resolveAgainstBusInterior(localX: number, localZ: number, radius: number): { x: number; z: number } {
  let x = localX;
  let z = localZ;
  for (let sweep = 0; sweep < RIDER_RESOLVE_SWEEPS; sweep += 1) {
    let pushed = false;
    for (const box of BUS_RIDER_COLLIDERS) {
      const closestX = THREE.MathUtils.clamp(x, box.minX, box.maxX);
      const closestZ = THREE.MathUtils.clamp(z, box.minZ, box.maxZ);
      const dx = x - closestX;
      const dz = z - closestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq >= radius * radius) continue;
      pushed = true;
      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = (radius - dist) / dist;
        x += dx * push;
        z += dz * push;
      } else {
        // Degenerate: centre sits inside the box (closest-point clamp lands back on
        // itself) — push out along whichever axis has the smaller overlap, same
        // tie-break collideSphereBox's "inside" branch uses, and clear the box edge by a
        // full radius rather than stopping flush on it.
        const overlapX = Math.min(x - box.minX, box.maxX - x);
        const overlapZ = Math.min(z - box.minZ, box.maxZ - z);
        if (overlapX < overlapZ) x += (x < (box.minX + box.maxX) / 2 ? -1 : 1) * (overlapX + radius);
        else z += (z < (box.minZ + box.maxZ) / 2 ? -1 : 1) * (overlapZ + radius);
      }
    }
    if (!pushed) break;
  }
  return { x, z };
}

/**
 * Places the free-walking rider inside the moving bus: rotates their bus-local offset
 * (from riderLocalOffsetRef) by the bus's own heading and adds it to the bus's world
 * position. This must run every tick the bus is occupied — including while it is
 * actually driving or braking — or the pill silently stops tracking the bus body during
 * the one phase riding matters most. See the `if (riding)` (not `else if`) comment at
 * its call site in terminalVelocityRuntime.tsx.
 */
export function computeRiderWorldPosition(
  busPosition: { x: number; z: number },
  busRotationY: number,
  riderLocalOffset: { x: number; z: number },
  scale = 1,
): { x: number; z: number } {
  const cos = Math.cos(busRotationY);
  const sin = Math.sin(busRotationY);
  const localX = riderLocalOffset.x * scale;
  const localZ = riderLocalOffset.z * scale;
  return {
    x: busPosition.x + localX * cos + localZ * sin,
    z: busPosition.z - localX * sin + localZ * cos,
  };
}

/**
 * Chassis geometry. The bus steers on its front axle only, so these two numbers are not
 * decoration: the runtime places the front axle on the routed path, drags the rear axle
 * a wheelbase behind it, and takes the body's heading from the line between them. That is
 * what makes the back end cut inside a corner the way a long vehicle does.
 */
export const BUS_FRONT_AXLE_Z = BUS_DIMENSIONS.frontAxleZ;
export const BUS_REAR_AXLE_Z = BUS_DIMENSIONS.rearAxleZ;
export const BUS_WHEELBASE = BUS_DIMENSIONS.wheelbase;
/** Lock-to-lock limit on the (virtual, bicycle-model) front wheel angle, in radians.
 * Derived from BUS_WHEELBASE and BUS_DIMENSIONS.minTurnRadius (computeMaxSteerAngle in
 * busGeometry.ts) rather than tuned by eye — see the design note there. */
export const BUS_MAX_STEER = BUS_DIMENSIONS.maxSteerAngle;
/** Turns of the steering wheel per radian of road wheel. An old bus has a slow box and a
 * big wheel, so the driver's hands move a long way for a small change of course. */
const STEERING_RATIO = 5.5;

/** Rolling radius of every tyre — all four run the same size. Lets a caller turn distance
 * travelled into a spin angle without reaching into the geometry. */
export const BUS_WHEEL_RADIUS = BUS_DIMENSIONS.wheelRadius;
/** Height of every axle above the road at rest. The suspension moves each wheel about
 * this, so it is shared with setBusWheelTravel below. */
export const BUS_AXLE_Y = BUS_DIMENSIONS.axleHeight;
/** Half the distance between the two wheels of an axle. */
export const BUS_HALF_TRACK = BUS_DIMENSIONS.track / 2;

/**
 * Where the driver sits, in the bus's own frame (+z is the front, +x the driver's side):
 * the origin of the 'bus:driver' group, placed so the figure sits on the model's own seat.
 * Exported so anything that needs to find the driver, such as a prompt to talk to them,
 * reads the seat instead of measuring the model.
 */
export const BUS_DRIVER_POSITION = { x: 0.8, y: 0.85, z: 4.32 } as const;

const DISPLAY_FALLBACK = 'NEXT STOP';
/** Shown on the proximity strip when nothing named is close enough to report. */
const PROXIMITY_FALLBACK = '· · ·';

/**
 * What stands in the rider's way at the head of the aisle, where walking up to talk to the
 * driver takes them: the model's front wheel housings, and the cab with its glass screen.
 * Footprints only, since the rider is a circle on the floor.
 */
export const BUS_FRONT_COLLIDERS: readonly BusColliderBox[] = [
  { minX: 0.58, maxX: 1.3, minZ: 2.25, maxZ: 3.59 },
  { minX: -1.3, maxX: -0.58, minZ: 2.25, maxZ: 3.59 },
  { minX: 0.34, maxX: 1.3, minZ: 3.59, maxZ: 5.03 },
];

/** Everything resolveAgainstBusInterior keeps the rider out of. */
export const BUS_RIDER_COLLIDERS: readonly BusColliderBox[] = [...BUS_SEAT_COLLIDERS, ...BUS_FRONT_COLLIDERS];

export interface BusModel {
  group: THREE.Group;
  /** Container for the two door leaves. Its own transform is never animated — the leaves
   * turn on their own axles inside it (see setBusDoorOpen). */
  door: THREE.Group;
  /** Front axle, one group per side, turned by setBusSteer. */
  frontWheels: [THREE.Group, THREE.Group];
  /** Every wheel's own axle, spun by setBusWheelRoll — front ones sit inside frontWheels'
   * steer groups, so they roll about their own axis even at full lock. */
  wheelRoll: THREE.Group[];
  /** The driver's wheel, turned STEERING_RATIO times as far as the road wheels. */
  steeringWheel: THREE.Object3D;
  headlights: [THREE.SpotLight, THREE.SpotLight];
  /** Saloon fill, so the inside of the bus is visible from the passenger seat at night. */
  interiorLight: THREE.PointLight;
  /** The saloon's next-stop sign, facing back down the bus toward the seats. */
  interiorSign: THREE.Mesh;
  /** Amber dot-matrix strip under the next-stop sign, running what is nearby. */
  proximitySign: THREE.Mesh;
  display: THREE.Mesh;
  dispose(): void;
}

interface DisplayCanvas {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D | null;
}

function createDisplayCanvas(): DisplayCanvas {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  let context: CanvasRenderingContext2D | null = null;
  if (!navigator.userAgent.toLowerCase().includes('jsdom')) {
    try {
      context = canvas.getContext('2d');
    } catch {
      // A texture update still occurs in non-canvas environments.
    }
  }
  return { canvas, context };
}

function paintDisplay(display: THREE.Mesh, text: string): void {
  const normalized = (text.trim() || DISPLAY_FALLBACK).toLocaleUpperCase().slice(0, 24);
  if (display.userData.text === normalized) return;
  display.userData.text = normalized;
  const { canvas, context } = display.userData.displayCanvas as DisplayCanvas;
  if (context) {
    context.fillStyle = '#120b02';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#ffad32';
    context.font = '700 46px monospace';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(normalized, canvas.width / 2, canvas.height / 2, canvas.width - 24);
  }
  const material = display.material as THREE.MeshBasicMaterial;
  if (material.map) material.map.needsUpdate = true;
}

/**
 * The saloon sign: a two-line dot-matrix panel reading "NEXT STOP" over the destination
 * and how far is left to it, or STOPPING in red once the rider has asked to get off.
 * Painted separately from the destination blind on the front of the bus, which faces the
 * street and carries one line for people outside.
 */
function paintInteriorSign(sign: THREE.Mesh, stop: string, remaining: string, stopping: boolean): void {
  const header = stopping ? 'STOPPING' : 'NEXT STOP';
  const key = `${header}|${stop}|${remaining}`;
  if (sign.userData.text === key) return;
  Object.assign(sign.userData, { text: key, stop, remaining, stopping });
  const { canvas, context } = sign.userData.displayCanvas as DisplayCanvas;
  if (context) {
    context.fillStyle = '#0a0d0b';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    context.fillStyle = stopping ? '#ff5a45' : '#7bd88f';
    context.font = '700 22px monospace';
    context.fillText(header, 18, 26);
    context.fillStyle = '#eaf6ec';
    context.font = '700 38px monospace';
    context.fillText(stop.toLocaleUpperCase().slice(0, 18), 18, 68, canvas.width - 150);
    context.fillStyle = '#7bd88f';
    context.font = '700 30px monospace';
    context.textAlign = 'right';
    context.fillText(remaining, canvas.width - 18, 68);
  }
  const material = sign.material as THREE.MeshBasicMaterial;
  if (material.map) material.map.needsUpdate = true;
}

/** Arrow glyph per bearing, matching the six directions the runtime's nearby scan
 * reports. Read from the saloon, facing back down the bus, so these are as seen by a
 * seated passenger looking forward through the windscreen. */
const DIRECTION_ARROWS: Record<string, string> = {
  ahead: '↑',
  'ahead-left': '↖',
  'ahead-right': '↗',
  left: '←',
  right: '→',
  behind: '↓',
};

function formatDistance(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)}km` : `${Math.round(meters)}m`;
}

/** Spacing of the simulated LED grid, in canvas pixels. */
const LED_PITCH = 4;

/**
 * The proximity strip: what is around the bus right now, as a real vehicle's amber
 * dot-matrix info line.
 *
 * Drawn as solid text and then masked by a grid of dark lines, rather than by plotting
 * individual dots. Both land in the same place visually at the size this is read from,
 * and the mask keeps the text rendering to one fillText call rather than a per-glyph
 * bitmap the module would have to carry.
 */
function paintProximitySign(sign: THREE.Mesh, line: string): void {
  if (sign.userData.text === line) return;
  sign.userData.text = line;
  const { canvas, context } = sign.userData.displayCanvas as DisplayCanvas;
  if (context) {
    context.fillStyle = '#0b0700';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#ffb347';
    context.font = '700 30px monospace';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(line, canvas.width / 2, canvas.height / 2, canvas.width - 16);

    context.fillStyle = '#0b0700';
    for (let x = 0; x < canvas.width; x += LED_PITCH) context.fillRect(x, 0, 1, canvas.height);
    for (let y = 0; y < canvas.height; y += LED_PITCH) context.fillRect(0, y, canvas.width, 1);
  }
  const material = sign.material as THREE.MeshBasicMaterial;
  if (material.map) material.map.needsUpdate = true;
}

function disposeBus(group: THREE.Group): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    geometries.add(object.geometry);
    const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of objectMaterials) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
    }
  });
  textures.forEach((texture) => texture.dispose());
  materials.forEach((material) => material.dispose());
  geometries.forEach((geometry) => geometry.dispose());
}

/** Inclusive bounds along one axis, in the bus's local frame. */
type Span = readonly [number, number];

/** A box filling the given bounds, already in place, for parts batched into one mesh. */
function boxAt(x: Span, y: Span, z: Span): THREE.BufferGeometry {
  return new THREE.BoxGeometry(x[1] - x[0], y[1] - y[0], z[1] - z[0])
    .translate((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2);
}

/**
 * One geometry out of many static parts, so a batch of fittings costs one draw call
 * instead of one each. Boxes and cylinders are indexed and extrusions are not, and
 * mergeGeometries will not mix the two, so every part is flattened first.
 */
function mergeParts(parts: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((part) => (part.index ? part.toNonIndexed() : part));
  const merged = mergeGeometries(flat, false);
  for (const part of new Set([...parts, ...flat])) part.dispose();
  if (!merged) throw new Error('bus model: parts batched together must share their attributes');
  return merged;
}

/** The model's own materials, cloned for this bus, that the lights and the night drive. */
interface BusShell {
  headlights: THREE.MeshStandardMaterial[];
  tails: THREE.MeshStandardMaterial[];
  glow: THREE.MeshStandardMaterial[];
  meshes: THREE.Object3D[];
  materials: THREE.Material[];
}

/** What only the functions below touch: whether the bus is in the world, the group its body
 * hangs in, the latest night and brake states, and its GLB once that is here. */
interface BusPresence {
  body: THREE.Group;
  /** Where each part of the GLB hangs, by the name of its node. */
  mounts: Record<string, THREE.Object3D>;
  shown: boolean;
  night: number;
  braking: boolean;
  loading: boolean;
  disposed: boolean;
  shell: BusShell | null;
}

/** Off BusModel because it is plumbing rather than something a caller has any reason to
 * reach into; a WeakMap means a disposed bus takes its entry with it. */
const busPresence = new WeakMap<BusModel, BusPresence>();
const doorLeafGroups = new WeakMap<BusModel, [THREE.Group, THREE.Group]>();

/**
 * The driver: the one thing aboard the model has no part for. Sat in the group's own frame,
 * whose origin is BUS_DRIVER_POSITION, on the model's seat with their hands at its wheel.
 */
function createDriver(): THREE.Group {
  const driver = new THREE.Group();
  driver.name = 'bus:driver';
  driver.position.set(BUS_DRIVER_POSITION.x, BUS_DRIVER_POSITION.y, BUS_DRIVER_POSITION.z);
  const uniform = new THREE.MeshStandardMaterial({ color: 0x273d4c, roughness: 0.9 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xc89f7c, roughness: 0.85 });
  const limb = (from: THREE.Vector3, to: THREE.Vector3, thickness: number) => {
    const geometry = new THREE.BoxGeometry(thickness, thickness, from.distanceTo(to));
    geometry.lookAt(to.clone().sub(from));
    return geometry.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
  };
  const shoulders = [-0.19, 0.19].map((x) => new THREE.Vector3(x, 0.66, -0.13));
  const hands = [-0.27, 0.2].map((x) => new THREE.Vector3(x, 0.53, 0.36));
  const part = (name: string, material: THREE.Material, parts: THREE.BufferGeometry[]) => {
    const mesh = new THREE.Mesh(mergeParts(parts), material);
    mesh.name = name;
    driver.add(mesh);
  };
  part('bus:driver-body', uniform, [
    boxAt([-0.18, 0.18], [0.16, 0.72], [-0.26, -0.03]),
    boxAt([-0.17, 0.17], [0.15, 0.27], [-0.15, 0.28]),
    boxAt([-0.155, -0.045], [-0.37, 0.2], [0.17, 0.28]),
    boxAt([0.045, 0.155], [-0.37, 0.2], [0.17, 0.28]),
    ...shoulders.map((shoulder, index) => limb(shoulder, hands[index], 0.08)),
    // A uniform cap: a crown over the head and a peak out over the face.
    new THREE.CylinderGeometry(0.125, 0.138, 0.075, 8).translate(0, 0.955, -0.14),
    boxAt([-0.11, 0.11], [0.917, 0.933], [-0.08, 0.03]),
  ]);
  part('bus:driver-skin', skin, [
    new THREE.SphereGeometry(0.13, 8, 6).translate(0, 0.86, -0.14),
    ...hands.map((hand) => boxAt([hand.x - 0.035, hand.x + 0.035], [hand.y - 0.035, hand.y + 0.035], [hand.z - 0.035, hand.z + 0.035])),
  ]);
  return driver;
}

/** A plane of live text. */
function createSign(name: string, size: [number, number], canvasHeight: number, color = 0xffffff): THREE.Mesh {
  const displayCanvas = createDisplayCanvas();
  displayCanvas.canvas.height = canvasHeight;
  const texture = new THREE.CanvasTexture(displayCanvas.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(...size),
    new THREE.MeshBasicMaterial({ color, map: texture, toneMapped: false }),
  );
  sign.name = name;
  sign.userData.displayCanvas = displayCanvas;
  return sign;
}

export function createBusModel(): BusModel {
  const group = new THREE.Group();
  group.name = 'bus';
  group.rotation.order = 'YXZ';
  // Built in the dimension sheet's metres and drawn larger (see BUS_SCALE).
  group.scale.setScalar(BUS_SCALE);
  // Everything but the lights, under one group that showing and hiding the bus toggles:
  // see setBusShown for why the lights have to stay out of it.
  const body = new THREE.Group();
  body.name = 'bus:body';
  group.add(body);
  const pivot = (name: string, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const made = new THREE.Group();
    made.name = name;
    made.position.set(x, y, z);
    parent.add(made);
    return made;
  };

  // --- Running gear --------------------------------------------------------------
  // Each front wheel stands on its kingpin, so steering turns the wheel where it sits
  // rather than swinging it about the centreline of the bus. The roll axle nests inside it,
  // so a steered wheel still spins about its own (now turned) axis.
  const frontWheels = [1, -1].map((side) => pivot(
    side > 0 ? 'bus:front-wheel-left' : 'bus:front-wheel-right', body, side * BUS_HALF_TRACK, BUS_AXLE_Y, BUS_FRONT_AXLE_Z,
  )) as [THREE.Group, THREE.Group];
  const wheelRoll = [
    pivot('bus:wheel-rear-right', body, -BUS_HALF_TRACK, BUS_AXLE_Y, BUS_REAR_AXLE_Z),
    pivot('bus:wheel-rear-left', body, BUS_HALF_TRACK, BUS_AXLE_Y, BUS_REAR_AXLE_Z),
    pivot('bus:wheel-front-left', frontWheels[0], 0, 0, 0),
    pivot('bus:wheel-front-right', frontWheels[1], 0, 0, 0),
  ];

  // On its column, which leans: the tilt lives on the group so the rim can spin about its
  // own axis inside it.
  const steeringWheel = pivot('bus:steering-wheel', body, 0.765, 1.415, 4.76);
  steeringWheel.rotation.x = 0.907;
  const steeringRim = pivot('bus:steering-wheel-rim', steeringWheel, 0, 0, 0);

  // --- Doors ---------------------------------------------------------------------
  // A pivot door, not a hinged flap: each leaf hangs on a vertical axle down its own
  // centre line, so opening swings its outer half into the street and its inner half back
  // into the saloon, and it never sweeps through the kerb.
  const door = pivot('bus:door', body, BUS_DOOR_SIDE_X, 0, 0);
  const leafSpan = (BUS_DOOR_FRONT_Z - BUS_DOOR_BACK_Z) / 2;
  const doorLeaves: [THREE.Group, THREE.Group] = [
    pivot('bus:door-leaf-rear', door, 0, 0, BUS_DOOR_BACK_Z + leafSpan * 0.5),
    pivot('bus:door-leaf-front', door, 0, 0, BUS_DOOR_BACK_Z + leafSpan * 1.5),
  ];

  body.add(createDriver());

  // --- Signs ---------------------------------------------------------------------
  // The destination blind, in the model's own display over the windscreen, leaning back
  // with its glass. Read by people waiting at a stop, not by anyone aboard.
  const display = createSign('bus:display', [1.7, 0.29], 96, 0xffad32);
  display.position.set(0, 2.82, 5.3);
  display.rotation.x = -0.21;
  paintDisplay(display, DISPLAY_FALLBACK);

  // Hung from the roof at the front of the saloon, turned to face back down the bus: the
  // passengers are at lower z, and a sign facing the windscreen is one nobody can read.
  const SIGN_Z = 3.52;
  const interiorSign = createSign('bus:interior-sign', [1.5, 0.37], 128);
  interiorSign.position.set(0, 2.66, SIGN_Z);
  interiorSign.rotation.y = Math.PI;
  paintInteriorSign(interiorSign, DISPLAY_FALLBACK, '', false);
  // Directly under the next-stop sign, where a real bus puts its running info line.
  const proximitySign = createSign('bus:proximity-sign', [1.5, 0.185], 64);
  proximitySign.position.set(0, 2.375, SIGN_Z);
  proximitySign.rotation.y = Math.PI;
  paintProximitySign(proximitySign, PROXIMITY_FALLBACK);
  body.add(display, interiorSign, proximitySign);

  // --- Lights --------------------------------------------------------------------
  const headlights = [0.82, -0.82].map((x, index) => {
    // Warm, wide and soft rather than a hard white cone: an old bus runs tungsten sealed
    // beams, and the pool they lay down is the cosiest thing about driving one at night.
    const light = new THREE.SpotLight(0xffd6a0, 0, 60, Math.PI / 6, 0.65, 1);
    light.name = index === 0 ? 'bus:headlight-left' : 'bus:headlight-right';
    light.position.set(x, 0.83, 5.5);
    light.castShadow = false;
    const target = new THREE.Object3D();
    target.position.set(x, 0.1, 22);
    group.add(light, target);
    light.target = target;
    return light;
  }) as [THREE.SpotLight, THREE.SpotLight];
  // One light for the whole saloon is affordable in a way the city's lamp posts are not
  // (see SceneLighting.nightFill for why those are faked): there is only ever one bus.
  const interiorLight = new THREE.PointLight(0xffc98d, 0, 11, 1.6);
  interiorLight.name = 'bus:interior-light';
  interiorLight.position.set(0, 2.62, 0.4);
  interiorLight.castShadow = false;
  group.add(interiorLight);

  const model: BusModel = {
    group, door, frontWheels, wheelRoll, steeringWheel, headlights, interiorLight, interiorSign, proximitySign, display,
    dispose() {
      if (presence.disposed) return;
      presence.disposed = true;
      // The GLB's geometry is every SL bus's; only the materials are this one's.
      for (const mesh of presence.shell?.meshes ?? []) mesh.removeFromParent();
      for (const material of presence.shell?.materials ?? []) material.dispose();
      disposeBus(group);
    },
  };
  const presence: BusPresence = {
    body,
    mounts: {
      body,
      'wheel-rear-right': wheelRoll[0],
      'wheel-rear-left': wheelRoll[1],
      'wheel-front-left': wheelRoll[2],
      'wheel-front-right': wheelRoll[3],
      'door-rear': doorLeaves[0],
      'door-front': doorLeaves[1],
      steering: steeringRim,
    },
    shown: true, night: 0, braking: false, loading: false, disposed: false, shell: null,
  };
  skipTransformsWhileHidden(body);
  busPresence.set(model, presence);
  doorLeafGroups.set(model, doorLeaves);
  applyBusLights(model, presence);
  loadBusBody(model);
  return model;
}

/**
 * Fetches the bus's GLB and hangs it on the model. Asked for as the bus is made, and again
 * each time it is shown: nothing stands in for the model, so a fetch that failed on a bad
 * connection has to be retried or the bus stays invisible for the session.
 */
function loadBusBody(model: BusModel): void {
  const presence = busPresence.get(model);
  if (!presence || presence.loading || presence.shell) return;
  presence.loading = true;
  void instantiateTrafficScene({ file: 'bus_sl_red.glb', label: 'SL bus', length: BUS_DIMENSIONS.length })
    .then((scene) => attachBusGlb(model, scene))
    .catch((error: unknown) => console.warn('[terminalvelocity bus] the bus model did not load', error))
    .finally(() => { presence.loading = false; });
}

/**
 * Hangs the GLB's parts on the bus. Each stands in `scene` on the axle it is hung from here,
 * so its meshes move across as they are, whatever the bus is doing by the time they land.
 * They are this bus's own; the geometry is shared with every other SL bus, and so are the
 * materials, which are copied since this one's night and brakes drive them.
 */
export function attachBusGlb(model: BusModel, scene: THREE.Object3D): void {
  const presence = busPresence.get(model);
  if (!presence || presence.disposed || presence.shell) return;
  const shell: BusShell = { headlights: [], tails: [], glow: [], meshes: [], materials: [] };
  const own = new Map<THREE.Material, THREE.Material>();
  const ownMaterial = (source: THREE.Material): THREE.Material => {
    let material = own.get(source);
    if (material) return material;
    material = source.clone();
    own.set(source, material);
    shell.materials.push(material);
    if (material instanceof THREE.MeshStandardMaterial) {
      if (material.name === 'headlght') {
        material.emissive.setHex(0xffca80);
        shell.headlights.push(material);
      } else if (material.name === 'rearlght') {
        material.emissive.setHex(0xff3a1c);
        shell.tails.push(material);
      }
    }
    return material;
  };
  for (const [part, mount] of Object.entries(presence.mounts)) {
    for (const mesh of [...scene.getObjectByName(part)?.children ?? []] as THREE.Mesh[]) {
      const material = ownMaterial(mesh.material as THREE.Material);
      mesh.material = material;
      // Glass that cast a shadow left the saloon black by day.
      mesh.castShadow = !material.transparent;
      mount.add(mesh);
      shell.meshes.push(mesh);
    }
  }
  // The lift at night that everything of the player's gets, but for the lamps, which are on
  // already, and the lining: glowing, the largest surface aboard turned a bus half asleep
  // into a lit room.
  shell.glow = collectNightGlowMaterials(presence.body).filter((material) => material.name !== 'lining');
  presence.shell = shell;
  applyBusLights(model, presence);
}

/** Turns the saloon sign's heading to STOPPING, or back. */
export function setBusStopRequested(model: BusModel, requested: boolean): void {
  const { stop, remaining } = model.interiorSign.userData as { stop: string; remaining: string };
  paintInteriorSign(model.interiorSign, stop, remaining, requested);
}

/**
 * Opens the doors, `fraction` running 0 (shut) to 1 (fully open).
 *
 * The two leaves turn opposite ways so the gap grows from the middle of the doorway
 * outward, each one pivoting about its own centre — see the door assembly above for why
 * that is the movement rather than a swing from one edge.
 */
export function setBusDoorOpen(model: BusModel, fraction: number): void {
  const open = Math.max(0, Math.min(1, fraction));
  const leaves = doorLeafGroups.get(model);
  if (!leaves) return;
  const [rear, front] = leaves;
  rear.rotation.y = -BUS_DOOR_OPEN_ANGLE * open;
  front.rotation.y = BUS_DOOR_OPEN_ANGLE * open;
  model.door.userData.openFraction = open;
}

/**
 * Points the front wheels, `angle` being the virtual bicycle-model (centre) steering
 * angle in radians, positive to the left, and turns the driver's wheel to match.
 *
 * The two front wheels do not receive the same angle: they are split by
 * computeAckermannAngles (busGeometry.ts) into distinct left/right angles so both point at
 * the turn's true centre rather than at parallel angles, per backlog item 2. frontWheels[0]
 * is the left steer group (built at side = +1, `bus:front-wheel-left`) and frontWheels[1]
 * is the right one (side = -1) — see the construction above.
 */
export function setBusSteer(model: BusModel, angle: number): void {
  const clamped = Math.max(-BUS_MAX_STEER, Math.min(BUS_MAX_STEER, angle));
  const { left, right } = computeAckermannAngles(clamped, BUS_WHEELBASE, BUS_DIMENSIONS.track);
  const [leftWheel, rightWheel] = model.frontWheels;
  leftWheel.rotation.y = left;
  rightWheel.rotation.y = right;
  // The rim lies almost flat and faces the driver, so a left lock is a turn the other way
  // about its own axis. Driven off the commanded centre angle, not either wheel's own.
  model.steeringWheel.children[0].rotation.z = -clamped * STEERING_RATIO;
}

/**
 * Spins every wheel to `radians` about its own axle. One shared angle rather than one per
 * wheel: all four run the same tyre and this bus never skids or drives in reverse, so
 * there is nothing that would make them turn at different rates.
 *
 * `radians` is the wheel's absolute roll, not a delta — the caller accumulates
 * `distance / BUS_WHEEL_RADIUS` itself (see terminalVelocityRuntime.tsx), the same way busTraveledRef
 * accumulates distance along the route.
 */
export function setBusWheelRoll(model: BusModel, radians: number): void {
  for (const wheel of model.wheelRoll) wheel.rotation.x = radians;
}

/**
 * Where each wheel stands, in `model.wheelRoll`'s order: the rear pair, then the front, whose
 * axles are nested inside their own kingpin groups. Those front axles sit at the origin of a
 * group already placed at BUS_AXLE_Y, so their travel is written straight to the axle's y;
 * the rear ones are placed at BUS_AXLE_Y themselves, so theirs is written relative to it.
 */
export const BUS_WHEEL_LAYOUT: ReadonlyArray<{ x: number; z: number; front: boolean }> = [
  { x: -BUS_HALF_TRACK, z: BUS_REAR_AXLE_Z, front: false },
  { x: BUS_HALF_TRACK, z: BUS_REAR_AXLE_Z, front: false },
  { x: BUS_HALF_TRACK, z: BUS_FRONT_AXLE_Z, front: true },
  { x: -BUS_HALF_TRACK, z: BUS_FRONT_AXLE_Z, front: true },
];

/** Moves each wheel within its arch, by metres from the axle's resting height, one entry
 * per wheel in BUS_WHEEL_LAYOUT's order. */
export function setBusWheelTravel(model: BusModel, travel: readonly number[]): void {
  for (let index = 0; index < model.wheelRoll.length && index < travel.length; index += 1) {
    const layout = BUS_WHEEL_LAYOUT[index];
    // Travel is measured in the world, against the road; the wheel moves in the scaled body.
    model.wheelRoll[index].position.y = (layout?.front ? 0 : BUS_AXLE_Y) + travel[index] / BUS_SCALE;
  }
}

/**
 * Peak saloon brightness. A bus at night is dim and warm inside, not a second pair of
 * headlights pointed at its own seats: the world outside the windows stays the brighter
 * thing to look at.
 */
const INTERIOR_LIGHT_INTENSITY = 0.7;
/**
 * What the saloon runs at in broad daylight. Not zero: the roof shades the whole interior
 * from the sun, so with the lamps fully off the seats, the liner and the grab rails all
 * collapse to near-black in the middle of the afternoon — which is both unlike a real bus
 * (they run their interior lighting all day) and the least inviting thing a vehicle you
 * spend the whole ride sitting inside could do.
 */
const INTERIOR_DAY_FLOOR = 0.3;
/** Tail lamps run with the headlights all day, with brake lamps much brighter
 * when the bus slows for a junction or pulls into a stop. */
const BUS_HEADLIGHT_PEAK = 38;
const BUS_HEADLIGHT_DAY_FACTOR = 0.55;
const HEADLIGHT_LENS_PEAK = 1.2;
const RUNNING_LAMP_EMISSIVE = 1.1;
const BUS_BRAKE_EMISSIVE = 2.4;

/** How far up the saloon lighting is, 0..1, for a night factor already clamped to 0..1:
 * the day floor by day, full at night. */
function interiorLevel(night: number): number {
  return INTERIOR_DAY_FLOOR + (1 - INTERIOR_DAY_FLOOR) * night;
}

/**
 * Puts the bus in the world or takes it out. Its body is hidden, never its group: a light
 * under a hidden group drops out of the scene's light count, and every lit material in the
 * world has its shaders compiled for that count, so hiding the whole group recompiled the
 * city's shaders each time the bus came or went. The lights stay counted, put out while the
 * bus is away, since it waits for its next ride wherever it was last.
 */
export function setBusShown(model: BusModel, shown: boolean): void {
  const presence = busPresence.get(model);
  if (!presence) return;
  presence.shown = shown;
  if (shown) loadBusBody(model);
  presence.body.visible = shown;
  applyBusLights(model, presence);
}

export function isBusShown(model: BusModel): boolean {
  return busPresence.get(model)?.shown ?? model.group.visible;
}

function applyBusLights(model: BusModel, presence: BusPresence): void {
  const night = Math.max(0, Math.min(1, presence.night));
  const beamScale = BUS_HEADLIGHT_DAY_FACTOR + (1 - BUS_HEADLIGHT_DAY_FACTOR) * night;
  const intensity = presence.shown ? BUS_HEADLIGHT_PEAK * beamScale : 0;
  for (const headlight of model.headlights) headlight.intensity = intensity;
  // The saloon comes up with dusk and never goes fully out, for the reason INTERIOR_DAY_FLOOR gives.
  const level = interiorLevel(night);
  model.interiorLight.intensity = presence.shown ? INTERIOR_LIGHT_INTENSITY * level : 0;

  const { shell } = presence;
  if (!shell) return;
  const running = presence.shown ? RUNNING_LAMP_EMISSIVE * (0.7 + 0.3 * night) : 0;
  for (const lamp of shell.headlights) lamp.emissiveIntensity = presence.shown ? HEADLIGHT_LENS_PEAK * (0.75 + 0.25 * night) : 0;
  for (const lamp of shell.tails) lamp.emissiveIntensity = presence.shown && presence.braking ? BUS_BRAKE_EMISSIVE : running;
  applyNightGlow(shell.glow, night);
}

export function setBusBraking(model: BusModel, braking: boolean): void {
  const presence = busPresence.get(model);
  if (!presence || presence.braking === braking) return;
  presence.braking = braking;
  applyBusLights(model, presence);
}

export function setBusNightFactor(model: BusModel, nightFactor: number): void {
  const presence = busPresence.get(model);
  if (presence) {
    presence.night = nightFactor;
    applyBusLights(model, presence);
  }
}

/**
 * Updates the saloon sign. `metersRemaining` is null before a ride has a destination —
 * the sign then names the stop without claiming a distance to it.
 */
export function setBusNextStop(
  model: BusModel,
  stop: string,
  metersRemaining: number | null,
): void {
  const remaining = metersRemaining === null || !Number.isFinite(metersRemaining)
    ? ''
    : metersRemaining >= 1000
      ? `${(metersRemaining / 1000).toFixed(1)} km`
      // Rounded to 10m so the sign is not a flickering odometer at 14 m/s.
      : `${Math.max(0, Math.round(metersRemaining / 10) * 10)} m`;
  paintInteriorSign(model.interiorSign, stop, remaining, Boolean(model.interiorSign.userData.stopping));
}

export function setBusDisplayText(model: BusModel, text: string): void {
  paintDisplay(model.display, text);
}

interface BusProximityEntry {
  name: string;
  distance: number;
  direction: string;
}

/** How many places fit on the strip before it stops being readable at a glance. */
const PROXIMITY_ENTRIES = 2;
/** Characters kept per name. Long Swedish place names would otherwise squeeze the
 * distances off the end of the strip. */
const PROXIMITY_NAME_LENGTH = 13;

/**
 * Updates the proximity strip from the same nearby-places scan the HUD uses, which is
 * already sorted by how relevant each place is to where the bus is heading — so taking
 * the first couple gives the strip the things a passenger would actually want called
 * out, not merely the two closest.
 */
export function setBusProximity(model: BusModel, entries: BusProximityEntry[]): void {
  const line = entries
    .slice(0, PROXIMITY_ENTRIES)
    .map((entry) => {
      const arrow = DIRECTION_ARROWS[entry.direction] ?? '·';
      const name = entry.name.toLocaleUpperCase().slice(0, PROXIMITY_NAME_LENGTH);
      return `${arrow} ${name} ${formatDistance(entry.distance)}`;
    })
    .join('   ');
  paintProximitySign(model.proximitySign, line || PROXIMITY_FALLBACK);
}
