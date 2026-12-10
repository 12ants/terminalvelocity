import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { applyLogDepthBias, DEPTH_BIAS } from '@/world/render/depthBias';
import { BUS_DIMENSIONS, BUS_SCALE, computeAckermannAngles } from './busGeometry';
import { instantiateTrafficScene } from './trafficVehicles';

/**
 * Chassis constants below are re-exports of BUS_DIMENSIONS rather than independent
 * numbers: BUS_DIMENSIONS (busGeometry.ts) is the single approved measurement sheet, and
 * everything that lays the shell out, drives the runtime placement, or profiles route
 * speed reads its wheelbase, track, and axle positions from there. See backlog item 2.
 */
export const BUS_FLOOR_Y = BUS_DIMENSIONS.floorHeight;
/** The saloon floor's height over the bus's origin in the world, where the rider stands:
 * BUS_FLOOR_Y through the body's scale (BUS_SCALE). */
export const BUS_RIDE_FLOOR_Y = BUS_FLOOR_Y * BUS_SCALE;
export const BUS_INTERIOR_HALF_WIDTH = 1.2;
export const BUS_INTERIOR_HALF_LENGTH = 5.3;
export const BUS_DOOR_SIDE_X = -1.26;
export const BUS_DOOR_BACK_Z = BUS_DIMENSIONS.doorBackZ;
export const BUS_DOOR_FRONT_Z = BUS_DIMENSIONS.doorFrontZ;
/**
 * How far a door leaf turns on its axle when open. A quarter turn puts the leaf square
 * across the doorway — half of it outside the body, half inside — which is what a pivot
 * door actually does. Kept as a signed angle because the front leaf turns this way and
 * the rear leaf the other; see setBusDoorOpen.
 */
export const BUS_DOOR_OPEN_ANGLE = -Math.PI / 2;

/** How far either side of the centreline the free-walking rider may stray while the bus
 * is under way — narrowed from the old "whole open floor" (BUS_INTERIOR_HALF_WIDTH) down
 * to the actual aisle, per the "make the movable area in the bus much narrower" ask.
 * BUS_SEAT_COLLIDERS covers the rest of the width so a rider pushed toward a row by a
 * sharp corner is still kept out of the seats rather than sliding into them. */
export const BUS_AISLE_HALF_WIDTH = 0.55;

/** Confines a bus-local point to the aisle strip running the length of the saloon. Seat
 * and fitting collision (BUS_RIDER_COLLIDERS/resolveAgainstBusInterior) is applied
 * separately by the caller, since it also has to run against the door-side walk path this
 * function is not used for. */
export function clampToBusFloor(localX: number, localZ: number): { x: number; z: number } {
  return {
    x: THREE.MathUtils.clamp(localX, -BUS_AISLE_HALF_WIDTH, BUS_AISLE_HALF_WIDTH),
    z: THREE.MathUtils.clamp(localZ, -BUS_INTERIOR_HALF_LENGTH, BUS_INTERIOR_HALF_LENGTH),
  };
}

/** A footprint on the saloon floor, in bus-local metres, that the rider is kept out of. */
interface BusColliderBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const SEAT_HALF_X = 0.3;
const SEAT_HALF_Z = 0.34;
/** |x| of each seat's centre: one seat either side of the aisle per row. */
export const BUS_SEAT_X = 0.88;
/** Height of a seat cushion's top in the bus's frame, half a metre off the floor, for a
 * row that does not stand over a wheel housing (those are lifted onto its lid). */
export const BUS_SEAT_CUSHION_TOP_Y = 1.11;
/** Where seat row `row` (0 at the back) is centred along the bus. */
export function busSeatRowZ(row: number): number {
  return -4.5 + row * 1.05;
}

/** One box per seat pair the saloon layout (below, "--- Saloon ---") actually places —
 * cushion plus backrest, generous enough to cover both without needing to track the two
 * meshes' exact half-extents separately. Built once at module load since the layout is
 * fixed geometry, not per-instance data. */
export const BUS_SEAT_COLLIDERS: BusColliderBox[] = (() => {
  const boxes: BusColliderBox[] = [];
  for (let row = 0; row < 7; row += 1) {
    const z = busSeatRowZ(row);
    for (const x of [-BUS_SEAT_X, BUS_SEAT_X]) {
      if (x < 0 && z > BUS_DOOR_BACK_Z - 0.35 && z < BUS_DOOR_FRONT_Z + 0.35) continue;
      boxes.push({ minX: x - SEAT_HALF_X, maxX: x + SEAT_HALF_X, minZ: z - SEAT_HALF_Z, maxZ: z + SEAT_HALF_Z });
    }
  }
  return boxes;
})();

/**
 * Most sweeps over BUS_RIDER_COLLIDERS per call; it stops at the first that pushes
 * nothing. One is not enough at the head of the aisle, where a body 0.84m across stands
 * between two humps 1.0m apart against the cab's back wall: a push out of one box lands it
 * in the next. With one sweep a run up the aisle squeezed between the kerb-side hump and
 * the partition through to the windscreen, and a rider wandering at random got into the
 * cab. Two sweeps hold them, still up to 2.4cm into a box; eight leave nothing
 * measurable, and only that corner ever needs more than one.
 */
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

/** Rolling radius of every tyre — all six run the same size. Lets a caller turn distance
 * travelled into a spin angle without reaching into the geometry. */
export const BUS_WHEEL_RADIUS = BUS_DIMENSIONS.wheelRadius;
/** Height of every axle above the road at rest. The suspension moves each wheel about
 * this, so it is shared with setBusWheelTravel below. */
export const BUS_AXLE_Y = BUS_DIMENSIONS.axleHeight;
/** Half-track of the outer wheels (and, on the front axle, the only wheels), and of the
 * rear inner dual pair. */
export const BUS_HALF_TRACK = BUS_DIMENSIONS.track / 2;
const BUS_INNER_HALF_TRACK = BUS_DIMENSIONS.innerTrack / 2;

/**
 * Where the driver sits, in the bus's own frame (+z is the front, +x the driver's side):
 * the origin of the 'bus:driver' group. Exported so anything that needs to find the
 * driver, such as a prompt to talk to them, reads the seat instead of measuring the model.
 */
export const BUS_DRIVER_POSITION = { x: 0.68, y: 1.2, z: 4.35 } as const;

const TYRE_HALF_WIDTH = BUS_DIMENSIONS.tyreWidth / 2;
/** The inner front wheel's angle at full lock, the larger of the two Ackermann splits. */
const FULL_LOCK = computeAckermannAngles(BUS_MAX_STEER, BUS_WHEELBASE, BUS_DIMENSIONS.track).left;

/**
 * Wheel housings: each arch is boxed in behind its wheel by a lid over the tyre, a wall
 * at either end and one on the inboard side, which is how a real bus closes its arches
 * off from the saloon. Without them the arches were holes with the tyres standing in
 * them, and past each tyre you looked into the underframe or, above the floor, straight
 * into the saloon, where the tyres came up through the floor and the seats.
 *
 * Sized against the space a tyre sweeps, not the tyre: every wheel rides
 * suspensionTravel up and down, and the front ones also turn to full lock about a kingpin
 * through their own centre, which swings their corners inboard and fore and aft.
 */
const WELL_CLEARANCE = 0.04;
const WELL_WALL = 0.035;
/** Low enough that a look up into an arch ends on the housing rather than under the floor. */
const WELL_BOTTOM_Y = 0.22;
const WELL_LID_Y = BUS_AXLE_Y + BUS_WHEEL_RADIUS + BUS_DIMENSIONS.suspensionTravel + WELL_CLEARANCE;
const WELL_TOP_Y = WELL_LID_Y + 0.04;

interface WheelWell {
  axleZ: number;
  /** |x| of the inboard wall's face toward the tyre. */
  inner: number;
  /** Distance either side of the axle to the end walls' faces toward the tyre. Kept
   * inside ARCH_HALF_WIDTH, so a look in past the edge of a tyre ends on an end wall
   * instead of passing behind it into the saloon. */
  halfLength: number;
}

const WHEEL_WELLS: readonly WheelWell[] = [
  // The duals never steer, so their housing fits them closely: its inboard wall has to
  // stay out of an aisle that is only BUS_AISLE_HALF_WIDTH wide to begin with.
  {
    axleZ: BUS_REAR_AXLE_Z,
    inner: BUS_INNER_HALF_TRACK - TYRE_HALF_WIDTH - 0.025,
    halfLength: BUS_WHEEL_RADIUS + WELL_CLEARANCE,
  },
  {
    axleZ: BUS_FRONT_AXLE_Z,
    inner: BUS_HALF_TRACK
      - (TYRE_HALF_WIDTH * Math.cos(FULL_LOCK) + BUS_WHEEL_RADIUS * Math.sin(FULL_LOCK))
      - WELL_CLEARANCE,
    // The tread's diagonal, which a turning tyre swings through part way to lock.
    halfLength: Math.hypot(BUS_WHEEL_RADIUS, TYRE_HALF_WIDTH) + 0.035,
  },
];

/** Half-width of every arch opening at axle height: a straight tyre and a hand's width. */
const ARCH_HALF_WIDTH = BUS_WHEEL_RADIUS + 0.06;
/** Height of every arch opening over its axle: the top of a tyre at full bump. That is
 * also where the sill starts, so the opening tops out flush under it. */
const ARCH_HEIGHT = BUS_WHEEL_RADIUS + BUS_DIMENSIONS.suspensionTravel;
/** Width of the band moulded round each opening. */
const ARCH_BAND = 0.1;
/** Where the skirt stops either side of an axle: behind the band, which hides the cut. */
const ARCH_CUT = ARCH_HALF_WIDTH + ARCH_BAND * 0.8;
/** Lower edge of the rear spats. Low enough to cover most of the duals, high enough that
 * a strip of tyre still shows under it, which is what says the bus stands on wheels. */
const SPAT_BOTTOM_Y = 0.4;

const BUS_DOOR_HEIGHT = 2.04;
const DISPLAY_FALLBACK = 'NEXT STOP';
/** Shown on the proximity strip when nothing named is close enough to report. */
const PROXIMITY_FALLBACK = '· · ·';

/**
 * Outer skin of the shell. Every panel is placed by explicit bounds against these, and
 * neighbours are made to *interpenetrate* by a few millimetres rather than to meet face
 * to face: two coplanar faces at the same depth are exactly what the depth buffer cannot
 * resolve, and the shimmering seams down the sills and around the windows were all of
 * that kind.
 */
const HALF_WIDTH = 1.3;
const HALF_LENGTH = 5.5;
const WALL_INNER = 1.22;
const ROOF_Y = 2.94;
const WAIST_Y = 1.76;
const CANT_RAIL_Y = 2.64;

/**
 * What stands in the rider's way at the head of the aisle, where walking up to talk to
 * the driver takes them: the front wheel housings, whose humps stand 0.67m proud of the
 * floor either side of the aisle, and the cab's back wall and partition. Without these the
 * rider walked into the humps and through the cab's back wall onto the driver's seat.
 *
 * Footprints only, since the rider is a circle on the floor. The housings are read from
 * WHEEL_WELLS, which the humps are built from; the cab's bounds are the ones its panels
 * are built to under "--- Cab ---" ('bus:cab-back', 'bus:driver-partition'), and a test
 * holds every vertex of those parts inside these boxes. The console and the floor beside
 * the cab need nothing: with these in place the rider cannot reach either.
 */
export const BUS_FRONT_COLLIDERS: readonly BusColliderBox[] = (() => {
  const well = WHEEL_WELLS[1];
  const hump = well.inner - WELL_WALL;
  const minZ = well.axleZ - well.halfLength - WELL_WALL;
  const maxZ = well.axleZ + well.halfLength + WELL_WALL;
  return [
    { minX: hump, maxX: WALL_INNER, minZ, maxZ },
    { minX: -WALL_INNER, maxX: -hump, minZ, maxZ },
    { minX: 0.14, maxX: WALL_INNER, minZ: 3.9, maxZ: 3.96 },
    { minX: 0.14, maxX: 0.22, minZ: 4.0, maxZ: 5.05 },
  ];
})();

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
  /** Shared by the ceiling panels and the side luminaires' diffusers — what makes the
   * windows read as lit from outside. */
  interiorPanelMaterial: THREE.MeshStandardMaterial;
  /** The saloon's next-stop sign, facing back down the bus toward the seats. */
  interiorSign: THREE.Mesh;
  /** Amber dot-matrix strip under the next-stop sign, running what is nearby. */
  proximitySign: THREE.Mesh;
  display: THREE.Mesh;
  dispose(): void;
}

/**
 * Serialises the bus model to a glTF 2.0 JSON string. All meshes, materials, and
 * canvas-based textures are baked into the document; non-mesh objects (lights, groups
 * without geometry) are omitted because glTF has no equivalent for them.
 */
export async function exportBusModelToGLTF(model: BusModel): Promise<string> {
  const { exportObject3D } = await import('./exportObject3D');
  return (await exportObject3D(model.group, 'gltf')).blob.text();
}

/**
 * Serialises the bus model to a glTF 2.0 binary (.glb) ArrayBuffer. Suitable for
 * writing to a file or feeding to a 3D engine that prefers the binary container.
 */
export async function exportBusModelToGLB(model: BusModel): Promise<ArrayBuffer> {
  const { exportObject3D } = await import('./exportObject3D');
  return (await exportObject3D(model.group, 'glb')).blob.arrayBuffer();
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
 * and how far is left to it. Painted separately from the destination blind on the front
 * of the bus, which faces the street and carries one line for people outside.
 */
function paintInteriorSign(sign: THREE.Mesh, stop: string, remaining: string): void {
  const key = `${stop}|${remaining}`;
  if (sign.userData.text === key) return;
  sign.userData.text = key;
  const { canvas, context } = sign.userData.displayCanvas as DisplayCanvas;
  if (context) {
    context.fillStyle = '#0a0d0b';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    context.fillStyle = '#7bd88f';
    context.font = '700 22px monospace';
    context.fillText('NEXT STOP', 18, 26);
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

/** A point in the side plane of an arch: metres along the bus from the axle (+ toward
 * the front) and up from the axle. */
type SidePoint = readonly [along: number, up: number];

/** A box filling the given bounds, already in place, for parts batched into one mesh. */
function boxAt(x: Span, y: Span, z: Span): THREE.BufferGeometry {
  return new THREE.BoxGeometry(x[1] - x[0], y[1] - y[0], z[1] - z[0])
    .translate((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2);
}

/** Bounds between two distances from the centreline, on the +x (driver's) side for a
 * positive `side` and mirrored onto the kerb side otherwise. */
function sideSpan(side: number, inner: number, outer: number): Span {
  return side > 0 ? [inner, outer] : [-outer, -inner];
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

/** Gives a part one flat vertex colour, so differently coloured lamps can share a draw. */
function tinted(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const { r, g, b } = new THREE.Color(color);
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) colors.set([r, g, b], index * 3);
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/** Facet vertices round the curved half of every arch: as blocky as the rest of the
 * shell, but still read as round rather than as a trapezoid. Even, for the flat top. */
const ARCH_FACETS = 6;

/**
 * An arch outline: straight legs at ±`halfWidth` from `bottom` up to axle height, then a
 * polygon over the top. Every edge is tangent to the ellipse of that half-width and
 * `height`, with the vertices outside it, so the facets never cut inside the curve a
 * clearance was worked out against; and with an even facet count the top edge lies flat
 * at exactly `height`. Runs from the front leg's foot, over the top, to the rear leg's.
 */
function archOutline(halfWidth: number, height: number, bottom: number): SidePoint[] {
  const step = Math.PI / ARCH_FACETS;
  const reach = 1 / Math.cos(step / 2);
  const points: SidePoint[] = [[halfWidth, bottom]];
  for (let facet = 0; facet < ARCH_FACETS; facet += 1) {
    const angle = step / 2 + facet * step;
    points.push([halfWidth * reach * Math.cos(angle), height * reach * Math.sin(angle)]);
  }
  points.push([-halfWidth, bottom]);
  return points;
}

/** Cuts a side outline off at `along <= limit`, for the arch that has to stop where the
 * doorway starts. One Sutherland-Hodgman pass, which is exact against a half-plane. */
function clipAlong(points: readonly SidePoint[], limit: number): SidePoint[] {
  const clipped: SidePoint[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const from = points[index];
    const to = points[(index + 1) % points.length];
    const fromInside = from[0] <= limit;
    if (fromInside) clipped.push(from);
    if (fromInside !== (to[0] <= limit)) {
      const t = (limit - from[0]) / (to[0] - from[0]);
      clipped.push([limit, from[1] + (to[1] - from[1]) * t]);
    }
  }
  return clipped;
}

/**
 * The piece that fills a front arch's rectangular skirt cut between the band and the
 * skirt and sill: from the corner of the cut down to a curve halfway across the band, so
 * the band covers the curved edge and the skirt and sill cover the straight ones.
 */
function archInfill(top: number, outer: number): SidePoint[] {
  const curve = archOutline(ARCH_HALF_WIDTH + ARCH_BAND / 2, ARCH_HEIGHT + ARCH_BAND / 2, 0);
  const edge: SidePoint[] = [curve[0]];
  for (let index = 1; index < curve.length; index += 1) {
    const [along, up] = curve[index];
    if (up < top) {
      edge.push(curve[index]);
      continue;
    }
    const [lastAlong, lastUp] = curve[index - 1];
    edge.push([lastAlong + ((along - lastAlong) * (top - lastUp)) / (up - lastUp), top]);
    break;
  }
  return [[outer, 0], [outer, top], ...edge.reverse()];
}

/**
 * A flat plate standing in the side of the bus: `outline` drawn in the side plane round
 * an axle at `axleZ` and given its thickness across `x`. Extruded rather than built from
 * boxes so that an arch can be curved. The quarter turn stands the outline up, and it is
 * drawn with `along` negated so that the turn lands +along toward the front of the bus.
 */
function sidePlate(outline: readonly SidePoint[], x: Span, axleZ: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([along, up]) => new THREE.Vector2(-along, up)));
  return new THREE.ExtrudeGeometry(shape, { depth: x[1] - x[0], bevelEnabled: false })
    .rotateY(Math.PI / 2)
    .translate(x[0], BUS_AXLE_Y, axleZ);
}

/**
 * What a pool is drawn with: added onto whatever is under it and hiding nothing, so it
 * writes no depth, and lifted by the decal bias because it lies a few millimetres off the
 * surface it lights, under the log depth buffer's resolution. One per batch of pools,
 * since each batch fades on its own: the doorway's with the doors, the rest with dusk.
 */
function createPoolMaterial(): THREE.MeshBasicMaterial {
  return applyLogDepthBias(new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }), DEPTH_BIAS.decal);
}

/** Rim points of a light pool; enough for a soft oval, few enough to stay a blob. */
const POOL_SEGMENTS = 8;
const POOL_CENTRE_COLOR = new THREE.Color(0xffd9a6);

/**
 * A pool of lamplight lying flat at `y`: a fan of triangles warm at the centre and black
 * at the rim. Drawn additively, black adds nothing, so the vertex-colour gradient is the
 * falloff and no texture is needed for it, which is how the console's era faked light.
 */
function lightPool(x: number, y: number, z: number, halfX: number, halfZ: number): THREE.BufferGeometry {
  const positions = new Float32Array(POOL_SEGMENTS * 9);
  const colors = new Float32Array(POOL_SEGMENTS * 9);
  const { r, g, b } = POOL_CENTRE_COLOR;
  for (let segment = 0; segment < POOL_SEGMENTS; segment += 1) {
    const near = (segment / POOL_SEGMENTS) * Math.PI * 2;
    const far = ((segment + 1) / POOL_SEGMENTS) * Math.PI * 2;
    // Centre, then the further rim point, then the nearer: counter-clockwise seen from
    // above, so the face points up at the saloon rather than down at the road.
    positions.set([
      x, y, z,
      x + halfX * Math.cos(far), y, z + halfZ * Math.sin(far),
      x + halfX * Math.cos(near), y, z + halfZ * Math.sin(near),
    ], segment * 9);
    colors.set([r, g, b], segment * 9);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

export function createBusModel(): BusModel {
  const group = new THREE.Group();
  group.name = 'bus';
  group.rotation.order = 'YXZ';
  // Built in the dimension sheet's metres and drawn larger (see BUS_SCALE).
  group.scale.setScalar(BUS_SCALE);

  const red = new THREE.MeshStandardMaterial({ color: 0x8f3631, roughness: 0.7, metalness: 0.08 });
  const lowerRed = new THREE.MeshStandardMaterial({ color: 0x5e2927, roughness: 0.88 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x17191a, roughness: 0.9 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x2a2c2d, roughness: 0.75, side: THREE.DoubleSide });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x91adb2,
    roughness: 0.2,
    transparent: true,
    opacity: 0.3,
    side: THREE.DoubleSide,
  });
  const seatMaterial = new THREE.MeshStandardMaterial({ color: 0x334c59, roughness: 0.95 });
  // Brushed steel, a shade down from bright: it is only ever in the saloon (the poles and the
  // light frames), where the night ambient through the windows lit it pale grey whatever
  // the lamps did.
  const metal = new THREE.MeshStandardMaterial({ color: 0x77776f, roughness: 0.45, metalness: 0.55 });
  const hubMaterial = new THREE.MeshStandardMaterial({ color: 0x8c8b84, roughness: 0.5, metalness: 0.5 });
  /**
   * The cab glazing. Smoked rather than clear: the partition behind the driver is the one
   * pane on the bus that exists to keep people out of the cab, and a dark tint is both
   * what a real one has and what stops the driver's console reading as a bright object
   * floating in the middle of the saloon when the interior lights come up.
   */
  const tintedGlass = new THREE.MeshStandardMaterial({
    color: 0x1c2a2b,
    roughness: 0.12,
    metalness: 0.1,
    transparent: true,
    opacity: 0.62,
    side: THREE.DoubleSide,
  });

  const addMesh = (
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    position: [number, number, number],
    shadows = true,
  ) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set(...position);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    group.add(mesh);
    return mesh;
  };

  /**
   * A body panel given by the box it occupies rather than by a size and a centre.
   * Everything on the shell is placed this way so that "the window band runs from the
   * front bulkhead to the back one" is a statement about two numbers that can be checked
   * against the panel above it, instead of arithmetic hidden in a position argument.
   */
  const panel = (
    name: string,
    material: THREE.Material,
    x: Span,
    y: Span,
    z: Span,
    shadows = true,
  ) => addMesh(
    name,
    new THREE.BoxGeometry(x[1] - x[0], y[1] - y[0], z[1] - z[0]),
    material,
    [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2],
    shadows,
  );

  /** Many static parts sharing a material, as one mesh. */
  const addBatch = (
    name: string,
    material: THREE.Material,
    parts: readonly THREE.BufferGeometry[],
    shadows = false,
  ) => addMesh(name, mergeParts(parts), material, [0, 0, 0], shadows);

  // --- Structure -----------------------------------------------------------------
  // The floor runs wider than the saloon's clear width so its edges are buried inside
  // the side walls rather than meeting them at a shared plane. Over each axle it narrows
  // to the aisle between the wheel housings: carried straight through, it was a slab
  // through every tyre, and a dark bar across every wheel seen through its arch.
  const floorY: Span = [0.47, BUS_FLOOR_Y];
  const floorParts: THREE.BufferGeometry[] = [];
  let floorFrom = -5.44;
  for (const well of WHEEL_WELLS) {
    const z0 = well.axleZ - well.halfLength - WELL_WALL;
    const z1 = well.axleZ + well.halfLength + WELL_WALL;
    const aisle = well.inner - WELL_WALL + 0.01;
    floorParts.push(boxAt([-1.26, 1.26], floorY, [floorFrom, z0 + 0.01]), boxAt([-aisle, aisle], floorY, [z0, z1]));
    floorFrom = z1 - 0.01;
  }
  floorParts.push(boxAt([-1.26, 1.26], floorY, [floorFrom, 5.44]));
  addBatch('bus:floor', dark, floorParts, true);
  // The roof stands a centimetre proud all round: a drip rail on the real thing, and the
  // simplest way to keep its skirt out of the plane of the side panels.
  panel('bus:body-roof', red, [-1.31, 1.31], [ROOF_Y, 3.06], [-5.53, 5.53]);

  // --- Sides ---------------------------------------------------------------------
  // The window band spans the whole length of the saloon on both sides and is recessed
  // 5mm into the skin, so the glass reaches the corner pillars instead of stopping short
  // and leaving a strip of body colour where a window should be.
  const glassX: Span = [1.215, 1.295];
  const glassY: Span = [1.72, 2.68];
  const fasciaY: Span = [CANT_RAIL_Y, 2.96];
  /**
   * Below the waist the side splits in two: an unbroken sill band, and a skirt that stops
   * either side of each axle. The gaps are the wheel arches — without them the body is a
   * slab with the tyres entirely swallowed by it, which is what made the bus read as a
   * tram on rails rather than as something standing on wheels. What fills the gaps back
   * in round each wheel is under "Wheel housings" below.
   */
  const sillY: Span = [1.2, WAIST_Y];
  const skirtY: Span = [0.3, 1.2];
  const ARCH_CUTS: readonly Span[] = [
    [-HALF_LENGTH, BUS_REAR_AXLE_Z - ARCH_CUT],
    [BUS_REAR_AXLE_Z + ARCH_CUT, BUS_FRONT_AXLE_Z - ARCH_CUT],
    [BUS_FRONT_AXLE_Z + ARCH_CUT, HALF_LENGTH],
  ];

  panel('bus:left-sill', lowerRed, [WALL_INNER, HALF_WIDTH], sillY, [-HALF_LENGTH, HALF_LENGTH]);
  panel('bus:left-fascia', red, [WALL_INNER, HALF_WIDTH], fasciaY, [-HALF_LENGTH, HALF_LENGTH]);
  panel('bus:left-windows', glass, glassX, glassY, [-5.42, 5.42], false);
  for (const [index, z] of ARCH_CUTS.entries()) {
    panel(`bus:left-skirt-${index}`, lowerRed, [WALL_INNER, HALF_WIDTH], skirtY, z);
  }

  // The kerb side carries the doorway, so its lower panel and window band are cut either
  // side of it. The door posts overlap both cuts, which is what hides the joint.
  const doorPostBack: Span = [BUS_DOOR_BACK_Z - 0.06, BUS_DOOR_BACK_Z + 0.06];
  const doorPostFront: Span = [BUS_DOOR_FRONT_Z - 0.06, BUS_DOOR_FRONT_Z + 0.06];
  const rightX: Span = [-HALF_WIDTH, -WALL_INNER];
  const rightGlassX: Span = [-1.295, -1.215];
  panel('bus:right-sill-rear', lowerRed, rightX, sillY, [-HALF_LENGTH, doorPostBack[1]]);
  panel('bus:right-sill-front', lowerRed, rightX, sillY, [doorPostFront[0], HALF_LENGTH]);
  panel('bus:right-fascia', red, rightX, fasciaY, [-HALF_LENGTH, HALF_LENGTH]);
  // The doorway takes a bite out of the kerb-side skirt as well as the sill, so each cut
  // is clipped against it; the middle one is the only cut the doorway actually reaches.
  // The rear arch on this side stops at the door's rear post instead of running on under
  // the doorway, so the skirt there starts at the post too.
  const kerbRearArchEnd = doorPostBack[1] - 0.005;
  const kerbSkirts = ARCH_CUTS.map((z, index): Span => (index === 1 ? [doorPostBack[1], z[1]] : z));
  for (const [index, z] of kerbSkirts.entries()) {
    if (z[1] <= doorPostBack[1] || z[0] >= doorPostFront[0]) {
      panel(`bus:right-skirt-${index}`, lowerRed, rightX, skirtY, z);
      continue;
    }
    if (z[0] < doorPostBack[1]) panel(`bus:right-skirt-${index}a`, lowerRed, rightX, skirtY, [z[0], doorPostBack[1]]);
    if (z[1] > doorPostFront[0]) panel(`bus:right-skirt-${index}b`, lowerRed, rightX, skirtY, [doorPostFront[0], z[1]]);
    // Under the doorway itself the skirt drops to a riser: the step well is open above
    // it, but the underframe below the floor still needs closing off.
    panel(`bus:right-step-riser-${index}`, lowerRed, rightX, [skirtY[0], BUS_FLOOR_Y + 0.01], [z[0], doorPostFront[0]]);
  }
  panel('bus:right-window-rear', glass, rightGlassX, glassY, [-5.42, doorPostBack[1] - 0.02], false);
  panel('bus:right-window-front', glass, rightGlassX, glassY, [doorPostFront[0] + 0.02, 5.42], false);
  for (const [name, z] of [['back', doorPostBack], ['front', doorPostFront]] as const) {
    panel(`bus:door-post-${name}`, red, [-1.31, -1.19], [BUS_FLOOR_Y, CANT_RAIL_Y + 0.08], z);
  }

  // --- Caps ----------------------------------------------------------------------
  // Front and rear panels are narrower than the shell so their side faces finish inside
  // the side walls: the corner pillars below are what closes the join.
  const capX: Span = [-1.2, 1.2];
  panel('bus:front-lower', lowerRed, capX, [0.44, WAIST_Y], [5.36, 5.5]);
  panel('bus:front-window', glass, [-1.18, 1.18], [1.72, 2.62], [5.4, 5.49], false);
  panel('bus:front-header', red, capX, [2.58, 2.96], [5.36, 5.5]);
  panel('bus:rear-lower', lowerRed, capX, [0.44, WAIST_Y], [-5.5, -5.36]);
  panel('bus:rear-window', glass, [-1.14, 1.14], [1.76, 2.56], [-5.49, -5.4], false);
  panel('bus:rear-header', red, capX, [2.52, 2.96], [-5.5, -5.36]);
  panel('bus:front-bumper', dark, [-1.28, 1.28], [0.28, 0.56], [5.34, 5.58]);
  panel('bus:rear-bumper', dark, [-1.28, 1.28], [0.28, 0.56], [-5.58, -5.34]);

  for (const x of [-1, 1] as const) {
    for (const z of [-1, 1] as const) {
      panel(
        `bus:corner-post-${x}-${z}`,
        red,
        x > 0 ? [1.2, 1.32] : [-1.32, -1.2],
        [1.7, 2.7],
        z > 0 ? [5.34, 5.52] : [-5.52, -5.34],
      );
    }
  }

  // Window pillars, sized so their top and bottom faces clear the glass band rather than
  // sitting exactly on its edges — the previous posts were the same 0.9m tall as the
  // glass, which put two horizontal faces in the same plane the whole length of the bus.
  const pillar = (side: number, z: number) => panel(
    `bus:window-post-${side}-${z}`,
    red,
    side > 0 ? [1.2, 1.32] : [-1.32, -1.2],
    [1.68, 2.72],
    [z - 0.07, z + 0.07],
  );
  // Same grid on both sides, so the pillars line up across the bus rather than drifting
  // out of rhythm — the kerb side just drops the one post the doorway would otherwise
  // stand in (-2.2, inside the clear opening between doorPostBack and doorPostFront).
  const WINDOW_POST_GRID = [-4.4, -2.2, 0, 2.2, 4.4] as const;
  for (const z of WINDOW_POST_GRID) pillar(1, z);
  for (const z of WINDOW_POST_GRID) {
    if (z > doorPostBack[1] && z < doorPostFront[0]) continue;
    pillar(-1, z);
  }

  // --- Running gear --------------------------------------------------------------
  // Tyres stay inside the body line (|x| < WALL_INNER) so nothing pokes through the side
  // panels; what reads as a wheel arch is the trim hoop, which sits just outside the skin.
  //
  // The rotational axis is baked into the geometry (rather than left as a per-mesh
  // rotation.z) so each wheel's own rotation.x is free to roll it as the bus moves,
  // with no Euler composition between a fixed tilt and a changing spin.
  const tyreGeometry = new THREE.CylinderGeometry(BUS_WHEEL_RADIUS, BUS_WHEEL_RADIUS, BUS_DIMENSIONS.tyreWidth, 20)
    .rotateZ(Math.PI / 2);
  const hubGeometry = new THREE.CylinderGeometry(0.2, 0.2, 0.3, 12).rotateZ(Math.PI / 2);

  /** One tyre and its hub on a shared roll axle, placed relative to `parent`. `side` is
   * which way the hub face points, so the dish is always on the outside of the wheel.
   * Returns the axle group so the runtime can spin the wheel as the bus travels. */
  const addWheel = (
    parent: THREE.Object3D,
    name: string,
    position: [number, number, number],
    side: number,
  ): THREE.Group => {
    const axle = new THREE.Group();
    axle.name = `${name}-axle`;
    axle.position.set(...position);
    const tyre = new THREE.Mesh(tyreGeometry, dark);
    tyre.name = name;
    tyre.castShadow = true;
    const hub = new THREE.Mesh(hubGeometry, hubMaterial);
    hub.name = `${name}-hub`;
    hub.position.x = side * 0.02;
    axle.add(tyre, hub);
    parent.add(axle);
    return axle;
  };

  // Twin tyres on the drive axle, single on the steered one — the giveaway that a vehicle
  // this long is a bus and not a coachbuilt lorry.
  const wheelRoll: THREE.Group[] = [];
  for (const side of [-1, 1] as const) {
    wheelRoll.push(addWheel(group, `bus:wheel-rear-outer-${side}`, [side * 1.02, BUS_AXLE_Y, BUS_REAR_AXLE_Z], side));
    wheelRoll.push(addWheel(group, `bus:wheel-rear-inner-${side}`, [side * 0.72, BUS_AXLE_Y, BUS_REAR_AXLE_Z], side));
  }

  // Each front wheel gets its own group standing on its kingpin, so steering turns the
  // wheel where it sits rather than swinging it about the centreline of the bus. The roll
  // axle nests inside it, so a steered wheel still spins about its own (now turned) axis.
  const frontWheels = [1, -1].map((side) => {
    const steerGroup = new THREE.Group();
    steerGroup.name = side > 0 ? 'bus:front-wheel-left' : 'bus:front-wheel-right';
    steerGroup.position.set(side * 1.02, BUS_AXLE_Y, BUS_FRONT_AXLE_Z);
    wheelRoll.push(addWheel(steerGroup, `bus:wheel-front-${side}`, [0, 0, 0], side));
    group.add(steerGroup);
    return steerGroup;
  }) as [THREE.Group, THREE.Group];

  // --- Wheel housings ------------------------------------------------------------
  // See WHEEL_WELLS for what these are sized against. Every part is batched by material:
  // there are dozens of them, and one draw call each would cost more than the whole
  // shell. The lids stand up into the saloon as the humps a real bus has over its wheels.
  const housingParts: THREE.BufferGeometry[] = [];
  /** Bright metal: the nosing round the humps and the frames of the ceiling lights. */
  const fittingParts: THREE.BufferGeometry[] = [];
  const housingOuter = WALL_INNER + 0.015;
  for (const well of WHEEL_WELLS) {
    const z0 = well.axleZ - well.halfLength - WELL_WALL;
    const z1 = well.axleZ + well.halfLength + WELL_WALL;
    const walls: Span = [WELL_BOTTOM_Y, WELL_TOP_Y];
    const saloonFace = well.inner - WELL_WALL;
    for (const side of [-1, 1] as const) {
      const kerbRear = side < 0 && well.axleZ === BUS_REAR_AXLE_Z;
      const across = sideSpan(side, saloonFace, housingOuter);
      housingParts.push(
        boxAt(sideSpan(side, saloonFace, well.inner), walls, [z0, z1]),
        boxAt(across, [WELL_LID_Y, WELL_TOP_Y], [z0, z1]),
        boxAt(across, walls, [z0, well.axleZ - well.halfLength]),
        boxAt(across, walls, [well.axleZ + well.halfLength, z1]),
        // Returns along the wall, closing the slot between each end wall and the cut end
        // of the skirt that would otherwise open the saloon to the arch band's back.
        boxAt(sideSpan(side, WALL_INNER - 0.07, housingOuter), walls, [well.axleZ - ARCH_CUT - 0.005, z0 + 0.01]),
        boxAt(
          sideSpan(side, WALL_INNER - 0.07, housingOuter),
          walls,
          [z1 - 0.01, kerbRear ? kerbRearArchEnd : well.axleZ + ARCH_CUT + 0.005],
        ),
      );
      fittingParts.push(
        boxAt(sideSpan(side, saloonFace - 0.012, saloonFace + 0.03), [WELL_TOP_Y - 0.02, WELL_TOP_Y + 0.012], [z0, z1]),
        boxAt(sideSpan(side, saloonFace, WALL_INNER), [WELL_TOP_Y - 0.02, WELL_TOP_Y + 0.012], [z0 - 0.012, z0 + 0.03]),
        boxAt(sideSpan(side, saloonFace, WALL_INNER), [WELL_TOP_Y - 0.02, WELL_TOP_Y + 0.012], [z1 - 0.03, z1 + 0.012]),
      );
    }
  }
  addBatch('bus:wheel-housings', dark, housingParts);

  /**
   * Outside, each opening gets a moulded band, a few centimetres proud of the skin, over
   * the top of the wheel and down both sides to the sill line; the rear duals are covered
   * by spats down to SPAT_BOTTOM_Y, and the front arches, which have to stay open for the
   * steered wheels, get infill panels squaring the round band off to the skirt's
   * rectangular cut. The band is the one part a front tyre reaches, when full lock swings
   * its leading edge out past the skin. Only a thin slice of the tyre gets that far out,
   * and the ellipse the band is faceted round clears that slice even at full bump.
   */
  const bandParts: THREE.BufferGeometry[] = [];
  const spatParts: THREE.BufferGeometry[] = [];
  const archFoot = skirtY[0] - BUS_AXLE_Y;
  const infillTop = sillY[0] + 0.01 - BUS_AXLE_Y;
  for (const axleZ of [BUS_REAR_AXLE_Z, BUS_FRONT_AXLE_Z]) {
    const rear = axleZ === BUS_REAR_AXLE_Z;
    for (const side of [-1, 1] as const) {
      const limit = rear && side < 0 ? kerbRearArchEnd - axleZ : Infinity;
      const band = [
        ...archOutline(ARCH_HALF_WIDTH + ARCH_BAND, ARCH_HEIGHT + ARCH_BAND, archFoot),
        ...archOutline(ARCH_HALF_WIDTH, ARCH_HEIGHT, archFoot).reverse(),
      ];
      bandParts.push(sidePlate(Number.isFinite(limit) ? clipAlong(band, limit) : band, sideSpan(side, 1.25, 1.34), axleZ));
      if (rear) {
        // Set a centimetre back from the skin so it reads as a panel of its own, and
        // finished along its bottom edge with a rubber lip in the band's colour.
        const spatFront = Math.min(axleZ + ARCH_CUT + 0.01, axleZ + limit);
        spatParts.push(boxAt(sideSpan(side, 1.235, 1.29), [SPAT_BOTTOM_Y, sillY[0] + 0.01], [axleZ - ARCH_CUT - 0.01, spatFront]));
        bandParts.push(boxAt(
          sideSpan(side, 1.24, 1.315),
          [SPAT_BOTTOM_Y - 0.01, SPAT_BOTTOM_Y + 0.03],
          [axleZ - ARCH_HALF_WIDTH - 0.02, Math.min(axleZ + ARCH_HALF_WIDTH + 0.02, axleZ + limit)],
        ));
        continue;
      }
      const corner = archInfill(infillTop, ARCH_CUT + 0.01);
      for (const sense of [1, -1]) {
        spatParts.push(sidePlate(corner.map(([along, up]) => [along * sense, up]), sideSpan(side, 1.225, 1.295), axleZ));
      }
    }
  }
  addBatch('bus:wheel-arches', trim, bandParts);
  addBatch('bus:wheel-spats', lowerRed, spatParts, true);

  // --- Saloon --------------------------------------------------------------------
  const cushionGeometry = new THREE.BoxGeometry(0.52, 0.1, 0.5);
  const backrestGeometry = new THREE.BoxGeometry(0.52, 0.6, 0.09);
  /** Where each seat's cushion top is, for the lamps and the light falling on it. */
  const seatTops: [number, number, number][] = [];
  const rearWell = WHEEL_WELLS[0];
  for (let row = 0; row < 7; row += 1) {
    const z = busSeatRowZ(row);
    // A row standing over the rear axle rides on its wheel housing, the way the seats
    // over a real saloon's arches do, instead of the duals coming up through it: the
    // cushion's underside (1.01) is set a centimetre into the housing's lid.
    const overArch = Math.abs(z - rearWell.axleZ) < rearWell.halfLength + WELL_WALL;
    const lift = overArch ? WELL_TOP_Y - 0.01 - 1.01 : 0;
    for (const x of [-BUS_SEAT_X, BUS_SEAT_X]) {
      if (x < 0 && z > BUS_DOOR_BACK_Z - 0.35 && z < BUS_DOOR_FRONT_Z + 0.35) continue;
      addMesh(`bus:seat-cushion-${row}-${x}`, cushionGeometry, seatMaterial, [x, BUS_SEAT_CUSHION_TOP_Y - 0.05 + lift, z], false);
      addMesh(`bus:seat-back-${row}-${x}`, backrestGeometry, seatMaterial, [x, 1.41 + lift, z - 0.2], false);
      seatTops.push([x, BUS_SEAT_CUSHION_TOP_Y + lift, z]);
    }
  }

  const poleGeometry = new THREE.CylinderGeometry(0.028, 0.028, 2.2, 8);
  const POLES: ReadonlyArray<readonly [number, number]> = [-0.46, 0.46].flatMap((x) => [-3.4, -0.2, 3].map((z) => [x, z] as const));
  for (const [x, z] of POLES) addMesh(`bus:pole-${x}-${z}`, poleGeometry, metal, [x, 1.71, z], false);

  // --- Cab -----------------------------------------------------------------------
  panel('bus:driver-console', dark, [0.32, 1.04], [BUS_FLOOR_Y, 1.3], [4.58, 5.13], false);
  // The cab is boxed in on two sides: a solid panel to waist height, tinted glass above.
  // The transverse pair is the partition directly behind the driver's shoulder.
  panel('bus:driver-partition', lowerRed, [0.14, 0.22], [BUS_FLOOR_Y, 1.5], [4.0, 5.05], false);
  panel('bus:driver-screen', tintedGlass, [0.145, 0.215], [1.5, 2.3], [4.0, 5.05], false);
  // Stepped over the front housing, which comes up under the driver's seat: run down to
  // the floor, the panel went straight through the wheel.
  const frontWell = WHEEL_WELLS[1];
  const frontHump = frontWell.inner - WELL_WALL;
  addBatch('bus:cab-back', lowerRed, [
    boxAt([0.14, frontHump + 0.01], [BUS_FLOOR_Y, 1.3], [3.9, 3.96]),
    boxAt([frontHump, 1.22], [WELL_TOP_Y - 0.01, 1.3], [3.9, 3.96]),
  ]);
  panel('bus:cab-back-screen', tintedGlass, [0.145, 1.215], [1.3, 2.2], [3.905, 3.955], false);

  /**
   * The driver, sat on a seat the front housing carries: the wheel comes up under the
   * cab, so they sit high over a nearly flat wheel, the way a bus driver does, with their
   * feet down in the well between the housing and the console. Each material's parts are
   * one mesh, so the cap, the arms and the legs cost nothing over the old block figure.
   * Built in the group's own frame, whose origin is BUS_DRIVER_POSITION.
   */
  const driver = new THREE.Group();
  driver.name = 'bus:driver';
  driver.position.set(BUS_DRIVER_POSITION.x, BUS_DRIVER_POSITION.y, BUS_DRIVER_POSITION.z);
  const driverMaterial = new THREE.MeshStandardMaterial({ color: 0x273d4c, roughness: 0.9 });
  const skinMaterial = new THREE.MeshStandardMaterial({ color: 0xc89f7c, roughness: 0.85 });
  const limb = (from: THREE.Vector3, to: THREE.Vector3, thickness: number) => {
    const geometry = new THREE.BoxGeometry(thickness, thickness, from.distanceTo(to));
    geometry.lookAt(to.clone().sub(from));
    return geometry.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
  };
  const shoulders = [-0.19, 0.19].map((x) => new THREE.Vector3(x, 0.66, -0.13));
  const hands = [-0.21, 0.21].map((x) => new THREE.Vector3(x, 0.44, 0.21));
  const driverPart = (name: string, material: THREE.Material, parts: THREE.BufferGeometry[]) => {
    const mesh = new THREE.Mesh(mergeParts(parts), material);
    mesh.name = name;
    driver.add(mesh);
  };
  driverPart('bus:driver-seat', dark, [
    boxAt([-0.2, 0.2], [0.07, 0.15], [-0.35, 0.07]),
    boxAt([-0.2, 0.2], [0.15, 0.78], [-0.365, -0.29]),
  ]);
  driverPart('bus:driver-body', driverMaterial, [
    boxAt([-0.18, 0.18], [0.16, 0.72], [-0.28, -0.04]),
    boxAt([-0.17, 0.17], [0.15, 0.27], [-0.15, 0.2]),
    boxAt([-0.155, -0.045], [-0.59, 0.2], [0.1, 0.21]),
    boxAt([0.045, 0.155], [-0.59, 0.2], [0.1, 0.21]),
    ...shoulders.map((shoulder, index) => limb(shoulder, hands[index], 0.08)),
    // A uniform cap: a crown over the head and a peak out over the face.
    new THREE.CylinderGeometry(0.125, 0.138, 0.075, 8).translate(0, 0.955, -0.14),
    boxAt([-0.11, 0.11], [0.917, 0.933], [-0.08, 0.03]),
  ]);
  driverPart('bus:driver-skin', skinMaterial, [
    new THREE.SphereGeometry(0.13, 8, 6).translate(0, 0.86, -0.14),
    ...hands.map((hand) => boxAt([hand.x - 0.035, hand.x + 0.035], [hand.y - 0.035, hand.y + 0.035], [hand.z - 0.035, hand.z + 0.035])),
  ]);
  group.add(driver);

  // Laid nearly flat on its column, the way a bus wheel is. The tilt lives on the group
  // so the rim can spin about its own axis when the front wheels turn. High enough to
  // clear the driver's lap now that they sit up on the housing.
  const steeringWheel = new THREE.Group();
  steeringWheel.name = 'bus:steering-wheel';
  steeringWheel.position.set(BUS_DRIVER_POSITION.x, 1.62, 4.6);
  steeringWheel.rotation.x = 1.15;
  const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.035, 8, 20), dark);
  wheelRim.name = 'bus:steering-wheel-rim';
  steeringWheel.add(wheelRim);
  group.add(steeringWheel);

  // --- Doors ---------------------------------------------------------------------
  // A pivot door, not a hinged flap: each leaf hangs on a vertical axle down its own
  // centre line, so opening swings its outer half into the street and its inner half back
  // along the saloon wall. That is the movement a bus door actually makes, and unlike a
  // hinged leaf it never sweeps through the kerb.
  const door = new THREE.Group();
  door.name = 'bus:door';
  door.position.set(BUS_DOOR_SIDE_X, 0, 0);
  const clearOpening: Span = [doorPostBack[1], doorPostFront[0]];
  const leafSpan = (clearOpening[1] - clearOpening[0]) / 2;
  const leafGeometry = new THREE.BoxGeometry(0.05, BUS_DOOR_HEIGHT - 0.1, leafSpan - 0.02);
  const doorLeaves = ([-1, 1] as const).map((side) => {
    const pivot = new THREE.Group();
    pivot.name = side < 0 ? 'bus:door-leaf-rear' : 'bus:door-leaf-front';
    pivot.position.set(0, 0, clearOpening[0] + leafSpan * (side < 0 ? 0.5 : 1.5));
    const leaf = new THREE.Mesh(leafGeometry, glass);
    leaf.name = `${pivot.name}-glass`;
    leaf.position.y = BUS_FLOOR_Y + (BUS_DOOR_HEIGHT - 0.1) / 2;
    pivot.add(leaf);
    door.add(pivot);
    return pivot;
  }) as [THREE.Group, THREE.Group];
  group.add(door);

  // Step lamps low in both door posts and a strip over the doorway, which come on as the
  // doors open (see applyInteriorGlow), with a pool of their light on the floor inside.
  // Unlit flat colour rather than emissive: they light nothing, and a basic material is
  // the cheapest thing that can glow.
  const stepLampMaterial = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false });
  addBatch('bus:step-lights', stepLampMaterial, [
    boxAt([-1.225, -1.19], [0.66, 0.74], [doorPostBack[1] - 0.005, doorPostBack[1] + 0.015]),
    boxAt([-1.225, -1.19], [0.66, 0.74], [doorPostFront[0] - 0.015, doorPostFront[0] + 0.005]),
    boxAt([-1.225, -1.17], [2.66, 2.69], [clearOpening[0] + 0.1, clearOpening[1] - 0.1]),
  ]);
  const stepPool = addMesh(
    'bus:step-pool',
    lightPool(-0.9, BUS_FLOOR_Y + 0.004, (clearOpening[0] + clearOpening[1]) / 2, 0.3, 0.7),
    createPoolMaterial(),
    [0, 0, 0],
    false,
  );
  stepPool.raycast = () => {};

  // The stop-requested lamp over the doorway: dark until the rider asks to get off, then
  // red until they are off (setBusStopRequested). One box straight through the side wall,
  // so the same lamp reads from the aisle and from the street. Flat colour, like the step
  // lamps: it lights nothing, it is only seen.
  const stopLampMaterial = new THREE.MeshBasicMaterial({ color: STOP_LAMP_OFF, toneMapped: false });
  const stopLampZ = (clearOpening[0] + clearOpening[1]) / 2;
  panel('bus:stop-lamp', stopLampMaterial, [-1.34, -1.14], [2.74, 2.86], [stopLampZ - 0.16, stopLampZ + 0.16], false);

  // Paint patches sit a few millimetres proud of the panel they are on, which is under
  // the depth buffer's resolution at any distance the bus is seen from. polygonOffset is
  // inert under this scene's log depth buffer, so the separation comes from the bias.
  const scruffMaterial = applyLogDepthBias(new THREE.MeshStandardMaterial({
    color: 0x6e3530,
    roughness: 1,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  }), DEPTH_BIAS.decal);
  // The low ones on the sides are kept clear of the arch bands, which they would
  // otherwise run into and float across.
  const patchGeometry = new THREE.BoxGeometry(0.012, 0.22, 0.7);
  const patchTransforms: ReadonlyArray<readonly [number, number, number, number]> = [
    [1.307, 0.83, -4.8, 0], [1.307, 1.24, -1.1, 0],
    [1.307, 0.91, 2.6, 0], [-1.307, 0.79, -4.85, 0],
    [-1.307, 1.18, 0.4, 0], [-1.307, 0.87, 2.55, 0],
    [-0.72, 0.86, 5.51, Math.PI / 2], [0.74, 1.26, -5.51, Math.PI / 2],
  ];
  patchTransforms.forEach(([x, y, z, rotation], index) => {
    const patch = addMesh(`bus:scruff-${index}`, patchGeometry, scruffMaterial, [x, y, z], false);
    patch.rotation.y = rotation;
  });

  // The destination blind, on the outside of the windscreen header facing the street.
  // It is read by people waiting at a stop, not by anyone aboard — which is why it sits
  // just proud of the front glass and faces forward, +z.
  const displayCanvas = createDisplayCanvas();
  const displayTexture = new THREE.CanvasTexture(displayCanvas.canvas);
  displayTexture.colorSpace = THREE.SRGBColorSpace;
  const display = addMesh(
    'bus:display',
    new THREE.PlaneGeometry(1.55, 0.29),
    new THREE.MeshBasicMaterial({ color: 0xffad32, map: displayTexture, toneMapped: false }),
    [0, 2.76, 5.52],
    false,
  );
  display.userData.displayCanvas = displayCanvas;
  paintDisplay(display, DISPLAY_FALLBACK);

  // --- Exterior lamps ------------------------------------------------------------
  const headlightLensMaterial = new THREE.MeshStandardMaterial({
    color: 0xffeccb,
    emissive: 0xffca80,
    emissiveIntensity: 0.9,
    toneMapped: false,
  });
  const lensGeometry = new THREE.CircleGeometry(0.17, 18);
  const headlights = [0.72, -0.72].map((x, index) => {
    addMesh(`bus:headlight-lens-${index}`, lensGeometry, headlightLensMaterial, [x, 1.02, 5.51], false);
    // Warm, wide and soft rather than a hard white cone: an old bus runs tungsten sealed
    // beams, and the pool they lay down is the cosiest thing about driving one at night.
    const light = new THREE.SpotLight(0xffd6a0, 0, 60, Math.PI / 6, 0.65, 1.5);
    light.name = index === 0 ? 'bus:headlight-left' : 'bus:headlight-right';
    light.position.set(x, 1.02, 5.5);
    light.castShadow = false;
    const target = new THREE.Object3D();
    target.position.set(x, 0.1, 22);
    group.add(light, target);
    light.target = target;
    return light;
  }) as [THREE.SpotLight, THREE.SpotLight];

  /**
   * Marker and tail lamps: emissive only. They illuminate nothing, which is also true of
   * the real things — what they do is give the bus an outline after dark, and a row of
   * warm amber pinpricks along the roofline is most of what makes an old one look alive
   * from across a junction.
   */
  const markerLampMaterial = new THREE.MeshStandardMaterial({
    color: 0xffc463,
    emissive: 0xffa32e,
    emissiveIntensity: 0,
    toneMapped: false,
  });
  const tailLampMaterial = new THREE.MeshStandardMaterial({
    color: 0x7d1a14,
    emissive: 0xff3a1c,
    emissiveIntensity: 0,
    toneMapped: false,
  });
  // On the header face and the cant rail, both just proud of the panel behind them —
  // above the roof line they would be swallowed by the roof's own overhang.
  for (const x of [-0.78, 0, 0.78]) {
    panel(`bus:marker-front-${x}`, markerLampMaterial, [x - 0.07, x + 0.07], [2.82, 2.9], [5.5, 5.55], false);
  }
  for (const side of [-1, 1] as const) {
    panel(
      `bus:marker-side-${side}`,
      markerLampMaterial,
      side > 0 ? [1.301, 1.34] : [-1.34, -1.301],
      [2.74, 2.84],
      [-1.2, -1.0],
      false,
    );
  }
  for (const x of [-0.82, 0.82]) {
    panel(`bus:tail-lamp-${x}`, tailLampMaterial, [x - 0.13, x + 0.13], [0.86, 1.16], [-5.56, -5.5], false);
  }

  /**
   * Saloon lighting: a row of panels down the middle of the ceiling, a fluorescent
   * luminaire down each side over the seats, and one point light between them.
   *
   * The emissive surfaces are what you see from outside — a lit bus at night is
   * recognisable by its row of windows glowing long before you can make out the vehicle —
   * and the point light is what makes the seats and grab rails inside actually visible
   * from the cockpit seat. One light for the whole saloon is affordable in a way the
   * city's lamp posts are not (see SceneLighting.nightFill for why those are faked):
   * there is only ever one bus. Everything else that reads as light in here is faked
   * the way the PS2 faked it, because a second real light would put another term in
   * every lit fragment in the scene and recompile every lit material's shader: pools of
   * vertex-coloured light added onto the floor and the seats under the fixtures, and
   * small unlit lamps that glow without lighting anything. All of it follows
   * setBusNightFactor, and the step lamps follow the doors as well.
   */
  const interiorPanelMaterial = new THREE.MeshStandardMaterial({
    color: 0xffe7c4,
    emissive: 0xffcf92,
    emissiveIntensity: 0,
    toneMapped: false,
  });
  // A cream liner under the roof. The roof panel's underside is body colour, which in the
  // saloon's own dim light reads as a black void overhead however warm the lamps are;
  // lining it is what gives the ceiling something for them to fall on. The side
  // luminaires' housings are the same cream, so they share its draw.
  const ceilingParts = [boxAt([-1.2, 1.2], [2.885, 2.94], [-5.4, 5.4])];
  const tubeParts: THREE.BufferGeometry[] = [];
  // A row of fixtures on an even pitch, the way a real saloon's strip lights run, rather
  // than two long panels either side of one wide gap — from a seat near the middle the
  // gap read as a single fixture floating in an otherwise dark ceiling instead of a row
  // of light running the length of the bus. Each sits in a metal frame.
  const CEILING_LIGHT_PITCH = 1.3;
  const CEILING_LIGHT_LENGTH = 0.85;
  const ceilingLightZ: number[] = [];
  for (let z = -4.55; z < 4.6; z += CEILING_LIGHT_PITCH) {
    ceilingLightZ.push(z);
    const span: Span = [z - CEILING_LIGHT_LENGTH / 2, z + CEILING_LIGHT_LENGTH / 2];
    tubeParts.push(boxAt([-0.34, 0.34], [2.84, 2.92], span));
    fittingParts.push(boxAt([-0.38, 0.38], [2.865, 2.89], [span[0] - 0.04, span[1] + 0.04]));
  }
  // The side luminaires: a housing the length of the saloon where the ceiling meets the
  // wall, with a diffuser let into its underside every window bay or so. The gaps between
  // diffusers are what make it read as a run of fluorescent fittings rather than one
  // glowing bar. The driver's side stops at the cab, which has its own console glow.
  const DIFFUSER_PITCH = 1.75;
  const DIFFUSER_LENGTH = 1.4;
  for (const side of [-1, 1] as const) {
    ceilingParts.push(boxAt(sideSpan(side, 0.9, 1.225), [2.735, 2.89], [-5.37, 5.37]));
    const lastZ = side > 0 ? 3.9 : 5.3;
    for (let z = -4.55; z + DIFFUSER_LENGTH / 2 < lastZ; z += DIFFUSER_PITCH) {
      tubeParts.push(boxAt(sideSpan(side, 0.935, 1.17), [2.722, 2.742], [z - DIFFUSER_LENGTH / 2, z + DIFFUSER_LENGTH / 2]));
    }
  }
  // Cream, not white: the liner is the largest surface the night ambient lights in here,
  // and a bright one turned the dimmed lamps back into a lit saloon.
  addBatch('bus:ceiling-liner', new THREE.MeshStandardMaterial({ color: 0x8e8574, roughness: 0.95 }), ceilingParts);
  addBatch('bus:light-tubes', interiorPanelMaterial, tubeParts);
  addBatch('bus:saloon-fittings', metal, fittingParts);

  // Where the fixtures would throw their light: down the aisle under the middle row, on
  // each seat under the side runs, and on the one housing lid with nothing standing on
  // it. Lifted a few millimetres off what they lie on.
  // The last of the middle row is over the cab's back wall, which would cut its pool in two.
  const poolParts = ceilingLightZ
    .filter((z) => z + CEILING_LIGHT_LENGTH / 2 < 3.9)
    .map((z) => lightPool(0, BUS_FLOOR_Y + 0.004, z, 0.4, 0.52));
  for (const [x, y, z] of seatTops) poolParts.push(lightPool(x, y + 0.004, z, 0.21, 0.19));
  poolParts.push(lightPool(-(frontHump + WALL_INNER) / 2, WELL_TOP_Y + 0.004, BUS_FRONT_AXLE_Z, 0.26, 0.42));
  const lightPools = addBatch('bus:light-pools', createPoolMaterial(), poolParts);
  lightPools.raycast = () => {};

  /**
   * The small lamps, in one draw because each is a colour on a flat, unlit material: a
   * stop-request button on every pole and on the wall by every seat, and the driver's
   * instruments glowing on the console. Red buttons stay red by day, just unlit.
   */
  const STOP_BUTTON = 0xff2a14;
  const indicatorParts: THREE.BufferGeometry[] = [];
  for (const [x, z] of POLES) {
    // On the aisle side of the pole, at hand height.
    const across = sideSpan(Math.sign(x), Math.abs(x) - 0.06, Math.abs(x) - 0.015);
    indicatorParts.push(tinted(boxAt(across, [1.49, 1.55], [z - 0.025, z + 0.025]), STOP_BUTTON));
  }
  for (const [x, , z] of seatTops) {
    indicatorParts.push(tinted(boxAt(sideSpan(Math.sign(x), 1.195, 1.225), [1.58, 1.64], [z - 0.03, z + 0.03]), STOP_BUTTON));
  }
  indicatorParts.push(
    tinted(boxAt([0.5, 0.86], [1.3, 1.318], [4.64, 4.8]), 0x56d6b4),
    tinted(boxAt([0.52, 0.55], [1.3, 1.322], [4.84, 4.87]), 0xffa629),
    tinted(boxAt([0.6, 0.63], [1.3, 1.322], [4.84, 4.87]), 0x5cff6e),
    tinted(boxAt([0.76, 0.79], [1.3, 1.322], [4.84, 4.87]), 0xff3020),
  );
  const indicatorMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  addBatch('bus:indicator-lamps', indicatorMaterial, indicatorParts);

  // Mounted high at the front of the saloon facing back down the bus, which is where a
  // real one goes and what the passenger seat (back-left, see BUS_SEAT_OFFSET) looks at.
  // It hangs clear of the cab screen behind it so neither cuts through the other.
  const SIGN_Z = 3.7;
  const signCanvas = createDisplayCanvas();
  signCanvas.canvas.height = 128;
  const signTexture = new THREE.CanvasTexture(signCanvas.canvas);
  signTexture.colorSpace = THREE.SRGBColorSpace;
  const interiorSign = addMesh(
    'bus:interior-sign',
    new THREE.PlaneGeometry(1.7, 0.42),
    new THREE.MeshBasicMaterial({ map: signTexture, toneMapped: false }),
    [0, 2.5, SIGN_Z],
    false,
  );
  // Turned to face back down the saloon: the seats are at negative z, and a sign facing
  // the windscreen is a sign nobody aboard can read.
  interiorSign.rotation.y = Math.PI;
  interiorSign.userData.displayCanvas = signCanvas;
  paintInteriorSign(interiorSign, DISPLAY_FALLBACK, '');

  // Directly under the next-stop sign, where a real bus puts its running info line.
  const proximityCanvas = createDisplayCanvas();
  proximityCanvas.canvas.height = 64;
  const proximityTexture = new THREE.CanvasTexture(proximityCanvas.canvas);
  proximityTexture.colorSpace = THREE.SRGBColorSpace;
  const proximitySign = addMesh(
    'bus:proximity-sign',
    new THREE.PlaneGeometry(1.7, 0.21),
    new THREE.MeshBasicMaterial({ map: proximityTexture, toneMapped: false }),
    [0, 2.18, SIGN_Z],
    false,
  );
  proximitySign.rotation.y = Math.PI;
  proximitySign.userData.displayCanvas = proximityCanvas;
  paintProximitySign(proximitySign, PROXIMITY_FALLBACK);

  const interiorLight = new THREE.PointLight(0xffc98d, 0, 11, 1.6);
  interiorLight.name = 'bus:interior-light';
  interiorLight.position.set(0, 2.62, 0.4);
  interiorLight.castShadow = false;
  group.add(interiorLight);

  let disposed = false;
  const model: BusModel = {
    group,
    door,
    frontWheels,
    wheelRoll,
    steeringWheel,
    headlights,
    interiorLight,
    interiorPanelMaterial,
    interiorSign,
    proximitySign,
    display,
    dispose() {
      if (disposed) return;
      disposed = true;
      const slShell = slBusShells.get(model);
      if (slShell) {
        // The SL bus shell shares geometry and materials with trafficVehicles' template cache;
        // only the cloned exterior lamp materials belong to this instance.
        slShell.removeFromParent();
        slBusShells.delete(model);
      }
      for (const cloned of slClonedLampMaterials.get(model) ?? []) cloned.dispose();
      slClonedLampMaterials.delete(model);
      disposeBus(group);
    },
  };

  // Everything but the lights, under one group that showing and hiding the bus toggles:
  // see setBusShown for why the lights have to stay out of it.
  const body = new THREE.Group();
  body.name = 'bus:body';
  for (const child of [...group.children]) {
    if (!(child as THREE.Light).isLight) body.add(child);
  }
  group.add(body);
  const presence = { body, shown: true, night: 0, braking: false };
  busPresence.set(model, presence);

  busExteriorLamps.set(model, {
    headlights: [headlightLensMaterial],
    markers: [markerLampMaterial],
    tails: [tailLampMaterial],
  });
  doorLeafGroups.set(model, doorLeaves);
  stopLamps.set(model, stopLampMaterial);
  interiorGlows.set(model, {
    indicators: indicatorMaterial,
    pools: lightPools,
    stepLamps: stepLampMaterial,
    stepPool,
    night: 0,
    door: 0,
  });
  setBusDoorOpen(model, 0);
  setBusSteer(model, 0);
  applyBusLights(model, presence);
  void instantiateTrafficScene({ file: 'bus_sl_red.glb', label: 'SL bus', length: BUS_DIMENSIONS.length })
    .then((slScene) => {
      if (disposed) return;
      attachSlBusShell(model, slScene);
    })
    .catch(() => {
      // Headless unit tests without a GLB fetch handler keep the procedural shell.
    });
  return model;
}

const PROCEDURAL_EXTERIOR_PREFIXES = [
  'bus:body-roof',
  'bus:left-',
  'bus:right-',
  'bus:door-post-',
  'bus:front-',
  'bus:rear-',
  'bus:corner-post-',
  'bus:window-post-',
  'bus:wheel-',
  'bus:door',
  'bus:scruff-',
  'bus:headlight-lens-',
  'bus:marker-',
  'bus:tail-lamp-',
];

const _slBox = new THREE.Box3();
const _slSize = new THREE.Vector3();
const _slCenter = new THREE.Vector3();

type EmissiveLampMaterial = THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;

interface BusExteriorLamps {
  headlights: EmissiveLampMaterial[];
  markers: EmissiveLampMaterial[];
  tails: EmissiveLampMaterial[];
}

/**
 * Replaces the procedural exterior shell on `model` with the red SL bus GLB while keeping
 * the walkable interior saloon, signs, cab, and lights aligned to `BUS_DIMENSIONS`.
 */
export function attachSlBusShell(model: BusModel, slScene: THREE.Object3D): void {
  const presence = busPresence.get(model);
  if (!presence) return;
  const previous = slBusShells.get(model);
  if (previous) previous.removeFromParent();
  for (const cloned of slClonedLampMaterials.get(model) ?? []) cloned.dispose();

  slScene.name = 'bus:sl-shell';
  slScene.updateMatrixWorld(true);
  _slBox.setFromObject(slScene);
  _slBox.getSize(_slSize);
  if (_slSize.x > _slSize.z) {
    slScene.rotation.y += Math.PI / 2;
    slScene.updateMatrixWorld(true);
    _slBox.setFromObject(slScene);
    _slBox.getSize(_slSize);
  }
  const scale = BUS_DIMENSIONS.length / Math.max(_slSize.z, 1e-3);
  slScene.scale.multiplyScalar(scale);
  slScene.updateMatrixWorld(true);
  _slBox.setFromObject(slScene);
  _slBox.getCenter(_slCenter);
  slScene.position.x -= _slCenter.x;
  slScene.position.z -= _slCenter.z;
  slScene.position.y -= _slBox.min.y;

  const lamps = busExteriorLamps.get(model);
  const clonedBySource = new Map<THREE.Material, EmissiveLampMaterial>();
  const clonedList: EmissiveLampMaterial[] = [];
  const cloneLamp = (source: THREE.Material, emissiveHex: number, bucket: EmissiveLampMaterial[] | undefined): THREE.Material => {
    if (!(source instanceof THREE.MeshStandardMaterial || source instanceof THREE.MeshLambertMaterial)) return source;
    let clone = clonedBySource.get(source);
    if (!clone) {
      clone = source.clone();
      clone.emissive.setHex(emissiveHex);
      clone.toneMapped = false;
      clonedBySource.set(source, clone);
      clonedList.push(clone);
      bucket?.push(clone);
    }
    return clone;
  };

  slScene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    // Hide the GLB's static interior so the walkable saloon (seats, aisle, signs) is what
    // sits inside the red SL shell without overlapping geometry.
    if (materials.some((material) => material.name === 'interior')) {
      object.visible = false;
      return;
    }
    const replaced = materials.map((material) => {
      if (material.name === 'glass') {
        material.side = THREE.DoubleSide;
        material.transparent = true;
        material.opacity = Math.min(material.opacity, 0.35);
        material.depthWrite = false;
        return material;
      }
      if (material.name === 'headlght') return cloneLamp(material, 0xffca80, lamps?.headlights);
      if (material.name === 'rearlght') return cloneLamp(material, 0xff3a1c, lamps?.tails);
      return material;
    });
    object.material = Array.isArray(object.material) ? replaced : replaced[0];
  });
  slClonedLampMaterials.set(model, clonedList);

  for (const child of presence.body.children) {
    if (PROCEDURAL_EXTERIOR_PREFIXES.some((prefix) => child.name.startsWith(prefix))) {
      child.visible = false;
    }
  }
  presence.body.add(slScene);
  slBusShells.set(model, slScene);
  applyBusLights(model, presence);
}

/**
 * The saloon's faked lighting, which answers to two setters at once: the night level
 * (setBusNightFactor) and, for the step lamps, the doors (setBusDoorOpen). Each setter
 * records its own input and then everything is recomputed from both, so what is lit
 * depends only on the latest night factor and door fraction, never on which setter ran
 * last or how often.
 */
interface InteriorGlow {
  indicators: THREE.MeshBasicMaterial;
  pools: THREE.Mesh;
  stepLamps: THREE.MeshBasicMaterial;
  stepPool: THREE.Mesh;
  /** Night factor, clamped to 0..1. */
  night: number;
  /** Door fraction, clamped to 0..1. */
  door: number;
}

/**
 * Per-model state that only the setters below touch. Kept off BusModel because it is
 * plumbing rather than something a caller has any reason to reach into, and a WeakMap
 * means a disposed bus takes its entries with it.
 */
const busExteriorLamps = new WeakMap<BusModel, BusExteriorLamps>();
const slClonedLampMaterials = new WeakMap<BusModel, EmissiveLampMaterial[]>();
/** Whether the bus is in the world, the group its body hangs in, and the latest night and
 * brake states, to restore its lamps when it comes back. */
const busPresence = new WeakMap<BusModel, { body: THREE.Group; shown: boolean; night: number; braking: boolean }>();
const slBusShells = new WeakMap<BusModel, THREE.Object3D>();
const doorLeafGroups = new WeakMap<BusModel, [THREE.Group, THREE.Group]>();
const interiorGlows = new WeakMap<BusModel, InteriorGlow>();
const stopLamps = new WeakMap<BusModel, THREE.MeshBasicMaterial>();

/** The stop lamp unlit: a dark red lens, so it reads as a lamp that is off rather than a
 * hole in the bodywork. Lit, it is past 1 and untonemapped, which is what makes it glow. */
const STOP_LAMP_OFF = 0x2a0606;
const STOP_LAMP_ON = new THREE.Color(1.6, 0.08, 0.04);

/** Lights the red stop-requested lamp by the doors, or puts it out. */
export function setBusStopRequested(model: BusModel, requested: boolean): void {
  const material = stopLamps.get(model);
  if (!material) return;
  if (requested) material.color.copy(STOP_LAMP_ON);
  else material.color.setHex(STOP_LAMP_OFF);
}

/** Peak opacity of the light pools. Additive, so this is how much light they add onto
 * the floor and the seats: enough to read as a pool under each fitting, not so much the
 * floor reads as lit from below. */
const LIGHT_POOL_OPACITY = 0.15;
const STEP_LAMP_COLOR = new THREE.Color(0xffd29a);

function setPoolOpacity(pool: THREE.Mesh, opacity: number): void {
  (pool.material as THREE.MeshBasicMaterial).opacity = opacity;
  // Hidden outright rather than drawn at nothing, which still costs the draw.
  pool.visible = opacity > 0;
}

function applyInteriorGlow(glow: InteriorGlow): void {
  const level = interiorLevel(glow.night);
  glow.indicators.color.setScalar(level);
  // The pools fade in with dusk and are gone by day: under the roof in daylight the
  // saloon is shaded, not lamplit, and a glow on the floor at noon reads as a fault.
  setPoolOpacity(glow.pools, LIGHT_POOL_OPACITY * glow.night);
  glow.stepLamps.color.copy(STEP_LAMP_COLOR).multiplyScalar(glow.door * level);
  setPoolOpacity(glow.stepPool, LIGHT_POOL_OPACITY * glow.door * glow.night);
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
  const glow = interiorGlows.get(model);
  if (glow) {
    glow.door = open;
    applyInteriorGlow(glow);
  }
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
 * wheel: all six run the same tyre and this bus never skids or drives in reverse, so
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
 * Where each wheel sits within its arch, in metres from the axle's resting height.
 *
 * `model.wheelRoll` is built rear-first — outer then inner on the left, outer then inner
 * on the right — and then the two front wheels, which are the axles nested inside their
 * own kingpin groups. Those front axles sit at the origin of a group already placed at
 * BUS_AXLE_Y, so their travel is written straight to the axle's y; the rear four are
 * placed at BUS_AXLE_Y themselves, so theirs is written relative to it.
 *
 * `travel` must have one entry per wheel in that order; short arrays leave the rest
 * where they are, so a caller with a four-corner model can drive just the corners.
 */
export const BUS_WHEEL_LAYOUT: ReadonlyArray<{ x: number; z: number; front: boolean }> = [
  { x: -BUS_HALF_TRACK, z: BUS_REAR_AXLE_Z, front: false },
  { x: -BUS_INNER_HALF_TRACK, z: BUS_REAR_AXLE_Z, front: false },
  { x: BUS_HALF_TRACK, z: BUS_REAR_AXLE_Z, front: false },
  { x: BUS_INNER_HALF_TRACK, z: BUS_REAR_AXLE_Z, front: false },
  { x: BUS_HALF_TRACK, z: BUS_FRONT_AXLE_Z, front: true },
  { x: -BUS_HALF_TRACK, z: BUS_FRONT_AXLE_Z, front: true },
];

export function setBusWheelTravel(model: BusModel, travel: readonly number[]): void {
  for (let index = 0; index < model.wheelRoll.length && index < travel.length; index += 1) {
    const layout = BUS_WHEEL_LAYOUT[index];
    // Travel is measured in the world, against the road; the wheel moves in the scaled body.
    model.wheelRoll[index].position.y = (layout?.front ? 0 : BUS_AXLE_Y) + travel[index] / BUS_SCALE;
  }
}

/**
 * Peak saloon brightness. A bus at night is dim and warm inside, not a second pair of
 * headlights pointed at its own seats — and at twice the first of these values it read as
 * the latter: the ceiling panels blew out to flat white, the seats and grab rails lost all
 * of their shading to the fill, and the windows glared rather than glowed. Halved once to
 * keep the world outside the windows the brighter thing to look at, and roughly halved
 * again for the opening, a night bus half asleep: at 1.35 the saloon still read as a lit
 * room the rider was waking up in, not a dim one carrying them through the dark. The
 * seats and the aisle stay legible on the night ambient, which reaches in through every
 * window whatever the lamps do.
 */
const INTERIOR_LIGHT_INTENSITY = 0.7;
const INTERIOR_PANEL_EMISSIVE = 0.17;
/**
 * What the saloon runs at in broad daylight. Not zero: the roof shades the whole interior
 * from the sun, so with the lamps fully off the seats, the liner and the grab rails all
 * collapse to near-black in the middle of the afternoon — which is both unlike a real bus
 * (they run their interior lighting all day) and the least inviting thing a vehicle you
 * spend the whole ride sitting inside could do.
 */
const INTERIOR_DAY_FLOOR = 0.3;
/** Marker and tail lamps run with the headlights all day, with brake lamps much brighter
 * when the bus slows for a junction or pulls into a stop. */
const BUS_HEADLIGHT_PEAK = 34;
const BUS_HEADLIGHT_DAY_FACTOR = 0.55;
const HEADLIGHT_LENS_PEAK = 1.2;
const MARKER_EMISSIVE = 1.1;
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
  presence.body.visible = shown;
  applyBusLights(model, presence);
}

export function isBusShown(model: BusModel): boolean {
  return busPresence.get(model)?.shown ?? model.group.visible;
}

function applyBusLights(model: BusModel, presence: { shown: boolean; night: number; braking: boolean }): void {
  const night = Math.max(0, Math.min(1, presence.night));
  const beamScale = BUS_HEADLIGHT_DAY_FACTOR + (1 - BUS_HEADLIGHT_DAY_FACTOR) * night;
  const intensity = presence.shown ? BUS_HEADLIGHT_PEAK * beamScale : 0;
  for (const headlight of model.headlights) headlight.intensity = intensity;
  // The saloon comes up with dusk and never goes fully out, for the reason INTERIOR_DAY_FLOOR gives.
  const level = interiorLevel(night);
  model.interiorLight.intensity = presence.shown ? INTERIOR_LIGHT_INTENSITY * level : 0;

  const lamps = busExteriorLamps.get(model);
  if (lamps) {
    const lensGlow = presence.shown ? HEADLIGHT_LENS_PEAK * (0.75 + 0.25 * night) : 0;
    const markerGlow = presence.shown ? MARKER_EMISSIVE * (0.7 + 0.3 * night) : 0;
    const tailGlow = !presence.shown ? 0 : presence.braking ? BUS_BRAKE_EMISSIVE : markerGlow;
    for (const lamp of lamps.headlights) lamp.emissiveIntensity = lensGlow;
    for (const lamp of lamps.markers) lamp.emissiveIntensity = markerGlow;
    for (const lamp of lamps.tails) lamp.emissiveIntensity = tailGlow;
  }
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
  const interior = Math.max(0, Math.min(1, nightFactor));
  const level = interiorLevel(interior);
  model.interiorPanelMaterial.emissiveIntensity = INTERIOR_PANEL_EMISSIVE * level;
  const saloon = interiorGlows.get(model);
  if (saloon) {
    saloon.night = interior;
    applyInteriorGlow(saloon);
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
  paintInteriorSign(model.interiorSign, stop, remaining);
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
