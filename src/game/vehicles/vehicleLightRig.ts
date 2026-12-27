/**
 * Headlights, tail/brake/reverse lamps, aircraft landing/navigation lights, and the
 * fixed pool of real THREE.SpotLights shared across dynamic vehicles and trains.
 *
 * Adding or removing a THREE.SpotLight at runtime changes NUM_SPOT_LIGHTS and forces
 * Three.js to recompile every lit shader program in the city. Spawned GTA vehicles,
 * streamed roadside cars, and scheduled trains come and go throughout a session, so they
 * never carry SpotLights of their own:
 *
 * - Every vehicle carries lightweight emissive lamp meshes on its body (headlights,
 *   tail/brake and reverse lenses on road vehicles; landing and port/starboard nav lamps
 *   on aircraft), so every lit vehicle in view visibly glows day and night at zero
 *   light-count cost.
 * - `VehicleLightRig` pre-allocates a small fixed number of shadowless SpotLight pairs in
 *   the scene before shader warm-up and moves them onto the player's driven vehicle and
 *   the nearest other lit vehicles or approaching train heads each frame, matching the
 *   pooling strategy in `lampLightRig.ts`.
 */
import * as THREE from 'three';
import { GTA_VEHICLES, type GtaVehicleKind } from './gtaVehicleCatalog';
import type { GtaVehicleMetadata } from './gtaVehicleModel';
import { trainSpec, type TrainCarPlacement } from './trainTimetable';

/** Fixed number of real SpotLight pairs in the scene (2 SpotLights per pair). */
const VEHICLE_LIGHT_RIG_PAIRS = 3;
/** Maximum distance (metres) at which a non-driven vehicle or train claims a real beam. */
const MAX_VEHICLE_LIGHT_DISTANCE = 110;

const DEFAULT_HEADLIGHT_COLOR = 0xffe6bd;
const DEFAULT_HEADLIGHT_PEAK = 32;
const DEFAULT_HEADLIGHT_RANGE = 55;
const DEFAULT_HEADLIGHT_ANGLE = Math.PI / 8;
const HEADLIGHT_PENUMBRA = 0.5;
const HEADLIGHT_DECAY = 1;

const AIRCRAFT_HEADLIGHT_PEAK = 42;
const AIRCRAFT_HEADLIGHT_RANGE = 75;
const AIRCRAFT_HEADLIGHT_ANGLE = Math.PI / 7;

const TRAIN_HEADLIGHT_COLOR = 0xffdfaa;
const TRAIN_HEADLIGHT_PEAK = 40;
const TRAIN_HEADLIGHT_RANGE = 70;
const TRAIN_HEADLIGHT_ANGLE = Math.PI / 7;

const BEAM_DAY_FACTOR = 0.55;
const LENS_PEAK_EMISSIVE = 1.5;
const LENS_DAY_FACTOR = 0.75;
const TAIL_PEAK_EMISSIVE = 0.5;
const TAIL_DAY_FACTOR = 0.7;
const BRAKE_EMISSIVE = 2.2;
const REVERSE_EMISSIVE = 1.6;
const NAV_EMISSIVE = 1.3;

const SHARED_LENS_BOX = new THREE.BoxGeometry(1, 1, 0.04);
const SHARED_NAV_SPHERE = new THREE.SphereGeometry(0.055, 8, 6);

export interface VehicleLampState {
  headlightsOn: boolean;
  braking: boolean;
  reversing: boolean;
  wrecked: boolean;
  nightFactor: number;
}

export interface GtaVehicleLights {
  readonly group: THREE.Group;
  readonly headlightLensMaterial: THREE.MeshStandardMaterial;
  readonly tailLensMaterial: THREE.MeshStandardMaterial | null;
  readonly reverseLensMaterial: THREE.MeshStandardMaterial | null;
  readonly navPortMaterial: THREE.MeshStandardMaterial | null;
  readonly navStarboardMaterial: THREE.MeshStandardMaterial | null;
  /** Local-space lamp origins and forward aim points in the vehicle group's frame. */
  readonly leftOrigin: THREE.Vector3;
  readonly rightOrigin: THREE.Vector3;
  readonly leftAim: THREE.Vector3;
  readonly rightAim: THREE.Vector3;
  readonly beamPeak: number;
  readonly beamRange: number;
  readonly beamAngle: number;
  dispose(): void;
}

const _meshBox = new THREE.Box3();
const _bounds = new THREE.Box3();
const _invRoot = new THREE.Matrix4();
const _toRoot = new THREE.Matrix4();

/**
 * Measures the visible bodywork bounds in `root`'s own local frame, skipping hidden
 * collision/navmesh subtrees, rotors, and detached wheel nodes. Falls back to the
 * metadata collider AABB when no mesh primitives are present (such as skeleton-only
 * test fixtures).
 */
function measureVehicleBodyBounds(root: THREE.Object3D, metadata: GtaVehicleMetadata): THREE.Box3 {
  root.updateMatrixWorld(true);
  _invRoot.copy(root.matrixWorld).invert();
  _bounds.makeEmpty();
  const excluded = new Set<THREE.Object3D>([
    ...metadata.rotors,
    ...metadata.wheels.map((wheel) => wheel.node),
  ]);

  const visit = (node: THREE.Object3D) => {
    if (!node.visible || excluded.has(node)) return;
    if (node instanceof THREE.Mesh && node.geometry) {
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
      if (node.geometry.boundingBox && !node.geometry.boundingBox.isEmpty()) {
        _toRoot.multiplyMatrices(_invRoot, node.matrixWorld);
        _meshBox.copy(node.geometry.boundingBox).applyMatrix4(_toRoot);
        _bounds.union(_meshBox);
      }
    }
    for (const child of node.children) visit(child);
  };
  visit(root);

  if (!_bounds.isEmpty()) return _bounds.clone();

  for (const part of metadata.colliders) {
    if (part.shape.kind === 'box') {
      const half = part.shape.halfExtents;
      _bounds.expandByPoint(new THREE.Vector3(part.offset.x - half.x, part.offset.y - half.y, part.offset.z - half.z));
      _bounds.expandByPoint(new THREE.Vector3(part.offset.x + half.x, part.offset.y + half.y, part.offset.z + half.z));
    } else if (part.shape.kind === 'sphere') {
      const r = part.shape.radius;
      _bounds.expandByPoint(new THREE.Vector3(part.offset.x - r, part.offset.y - r, part.offset.z - r));
      _bounds.expandByPoint(new THREE.Vector3(part.offset.x + r, part.offset.y + r, part.offset.z + r));
    }
  }
  if (!_bounds.isEmpty()) return _bounds.clone();

  return new THREE.Box3(
    new THREE.Vector3(-0.9, 0, -2.1),
    new THREE.Vector3(0.9, 1.4, 2.1),
  );
}

/**
 * Builds and attaches the emissive lamp meshes for a `GtaVehicle`, sized and placed from
 * its normalized bodywork bounds.
 */
export function attachGtaVehicleLights(
  vehicleGroup: THREE.Group,
  kind: GtaVehicleKind,
  metadata: GtaVehicleMetadata,
  initialHeadlightsOn = true,
): GtaVehicleLights {
  const handling = GTA_VEHICLES[kind].handling;
  const bounds = measureVehicleBodyBounds(vehicleGroup, metadata);
  const width = Math.max(0.8, bounds.max.x - bounds.min.x);
  const height = Math.max(0.6, bounds.max.y - bounds.min.y);
  const centerX = (bounds.min.x + bounds.max.x) * 0.5;

  const lampsGroup = new THREE.Group();
  lampsGroup.name = 'gta-vehicle:lights';

  const headlightLensMaterial = new THREE.MeshStandardMaterial({
    color: 0xfff0cf,
    emissive: 0xffd79a,
    emissiveIntensity: 0,
    toneMapped: false,
  });

  let tailLensMaterial: THREE.MeshStandardMaterial | null = null;
  let reverseLensMaterial: THREE.MeshStandardMaterial | null = null;
  let navPortMaterial: THREE.MeshStandardMaterial | null = null;
  let navStarboardMaterial: THREE.MeshStandardMaterial | null = null;

  let leftOrigin: THREE.Vector3;
  let rightOrigin: THREE.Vector3;
  let leftAim: THREE.Vector3;
  let rightAim: THREE.Vector3;
  let beamPeak = DEFAULT_HEADLIGHT_PEAK;
  let beamRange = DEFAULT_HEADLIGHT_RANGE;
  let beamAngle = DEFAULT_HEADLIGHT_ANGLE;

  if (handling === 'car') {
    let headY = bounds.min.y + THREE.MathUtils.clamp(height * 0.38, 0.52, 0.98);
    const tailY = bounds.min.y + THREE.MathUtils.clamp(height * 0.41, 0.56, 1.04);
    const reverseY = tailY - THREE.MathUtils.clamp(height * 0.09, 0.11, 0.18);
    let headHalfX = THREE.MathUtils.clamp(width * 0.34, 0.45, 0.95);
    const tailHalfX = THREE.MathUtils.clamp(width * 0.36, 0.48, 0.98);
    const reverseHalfX = THREE.MathUtils.clamp(width * 0.2, 0.26, 0.56);
    const frontZ = bounds.max.z + 0.02;
    const rearZ = bounds.min.z - 0.02;
    // A model with lenses of its own has those lit; boxes over them would hide them.
    const ownLamps = metadata.lamps?.length ? metadata.lamps : null;

    const headW = THREE.MathUtils.clamp(width * 0.18, 0.26, 0.42);
    const headH = THREE.MathUtils.clamp(height * 0.09, 0.13, 0.2);
    for (const side of ownLamps ? [] : [1, -1] as const) {
      const lens = new THREE.Mesh(SHARED_LENS_BOX, headlightLensMaterial);
      lens.name = side > 0 ? 'gta-vehicle:headlight-left' : 'gta-vehicle:headlight-right';
      lens.scale.set(headW, headH, 1);
      lens.position.set(centerX + side * headHalfX, headY, frontZ);
      lampsGroup.add(lens);
    }

    tailLensMaterial = new THREE.MeshStandardMaterial({
      color: 0x7a1512,
      emissive: 0xff2a18,
      emissiveIntensity: 0,
      toneMapped: false,
    });
    const tailW = THREE.MathUtils.clamp(width * 0.17, 0.24, 0.4);
    const tailH = THREE.MathUtils.clamp(height * 0.1, 0.14, 0.22);
    for (const side of ownLamps ? [] : [1, -1] as const) {
      const lens = new THREE.Mesh(SHARED_LENS_BOX, tailLensMaterial);
      lens.name = side > 0 ? 'gta-vehicle:taillight-left' : 'gta-vehicle:taillight-right';
      lens.scale.set(tailW, tailH, 1);
      lens.position.set(centerX + side * tailHalfX, tailY, rearZ);
      lampsGroup.add(lens);
    }

    reverseLensMaterial = new THREE.MeshStandardMaterial({
      color: 0xd8dee2,
      emissive: 0xf2f6ff,
      emissiveIntensity: 0,
      toneMapped: false,
    });
    for (const side of ownLamps ? [] : [1, -1] as const) {
      const lens = new THREE.Mesh(SHARED_LENS_BOX, reverseLensMaterial);
      lens.name = side > 0 ? 'gta-vehicle:reverselight-left' : 'gta-vehicle:reverselight-right';
      lens.scale.set(tailW * 0.55, tailH * 0.65, 1);
      lens.position.set(centerX + side * reverseHalfX, reverseY, rearZ);
      lampsGroup.add(lens);
    }

    if (ownLamps) {
      const materials = { head: headlightLensMaterial, tail: tailLensMaterial, reverse: reverseLensMaterial };
      const lens = new THREE.Box3();
      for (const { mesh, role } of ownLamps) {
        mesh.material = materials[role];
        if (role !== 'head') continue;
        // The beams leave from the middle of the lenses, which the model has where its
        // nose is, not at a share of its height.
        mesh.geometry.computeBoundingBox();
        lens.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld).applyMatrix4(_invRoot);
        headY = (lens.min.y + lens.max.y) / 2;
        headHalfX = lens.max.x * 0.75;
      }
    }

    leftOrigin = new THREE.Vector3(centerX + headHalfX, headY, frontZ);
    rightOrigin = new THREE.Vector3(centerX - headHalfX, headY, frontZ);
    leftAim = new THREE.Vector3(centerX + headHalfX * 1.45, headY - 1.45, frontZ + 22);
    rightAim = new THREE.Vector3(centerX - headHalfX * 1.45, headY - 1.45, frontZ + 22);
  } else {
    beamPeak = AIRCRAFT_HEADLIGHT_PEAK;
    beamRange = AIRCRAFT_HEADLIGHT_RANGE;
    beamAngle = AIRCRAFT_HEADLIGHT_ANGLE;
    // A boat's lamps are an aircraft's: a pair ahead, red to port and green to starboard.
    const isHeli = handling === 'helicopter';
    const spots = metadata.lampSpots;
    const headHalfX = spots?.head.x ?? (isHeli ? 0.3 : 0.44);
    const headY = spots?.head.y ?? bounds.min.y + height * (isHeli ? 0.26 : 0.34);
    const frontZ = spots?.head.z ?? (isHeli ? bounds.max.z + 0.02 : bounds.max.z - 0.1);

    for (const side of [1, -1] as const) {
      const lens = new THREE.Mesh(SHARED_LENS_BOX, headlightLensMaterial);
      lens.name = side > 0 ? 'gta-vehicle:headlight-left' : 'gta-vehicle:headlight-right';
      lens.scale.set(0.2, 0.13, 1);
      lens.position.set(centerX + side * headHalfX, headY, frontZ);
      lampsGroup.add(lens);
    }

    // +x is left (port, red) and -x is right (starboard, green) when facing +z.
    navPortMaterial = new THREE.MeshStandardMaterial({
      color: 0x7a1512,
      emissive: 0xff2a18,
      emissiveIntensity: 0,
      toneMapped: false,
    });
    navStarboardMaterial = new THREE.MeshStandardMaterial({
      color: 0x125e28,
      emissive: 0x28ff6a,
      emissiveIntensity: 0,
      toneMapped: false,
    });
    const navX = spots?.nav.x ?? width * (isHeli ? 0.48 : 0.49);
    const navY = spots?.nav.y ?? bounds.min.y + height * (isHeli ? 0.36 : 0.44);
    const navZ = spots?.nav.z ?? (isHeli ? centerX : (bounds.min.z + bounds.max.z) * 0.5 + 0.25);
    const portLamp = new THREE.Mesh(SHARED_NAV_SPHERE, navPortMaterial);
    portLamp.name = 'gta-vehicle:nav-port';
    portLamp.position.set(centerX + navX, navY, navZ);
    const starboardLamp = new THREE.Mesh(SHARED_NAV_SPHERE, navStarboardMaterial);
    starboardLamp.name = 'gta-vehicle:nav-starboard';
    starboardLamp.position.set(centerX - navX, navY, navZ);
    lampsGroup.add(portLamp, starboardLamp);

    leftOrigin = new THREE.Vector3(centerX + headHalfX, headY, frontZ);
    rightOrigin = new THREE.Vector3(centerX - headHalfX, headY, frontZ);
    const drop = isHeli ? 4.2 : 1.8;
    const reach = isHeli ? 22 : 28;
    leftAim = new THREE.Vector3(centerX + headHalfX * 1.4, headY - drop, frontZ + reach);
    rightAim = new THREE.Vector3(centerX - headHalfX * 1.4, headY - drop, frontZ + reach);
  }

  vehicleGroup.add(lampsGroup);

  const lights: GtaVehicleLights = {
    group: lampsGroup,
    headlightLensMaterial,
    tailLensMaterial,
    reverseLensMaterial,
    navPortMaterial,
    navStarboardMaterial,
    leftOrigin,
    rightOrigin,
    leftAim,
    rightAim,
    beamPeak,
    beamRange,
    beamAngle,
    dispose() {
      lampsGroup.removeFromParent();
      headlightLensMaterial.dispose();
      tailLensMaterial?.dispose();
      reverseLensMaterial?.dispose();
      navPortMaterial?.dispose();
      navStarboardMaterial?.dispose();
    },
  };
  updateGtaVehicleLights(lights, {
    headlightsOn: initialHeadlightsOn,
    braking: false,
    reversing: false,
    wrecked: false,
    nightFactor: 0,
  });
  return lights;
}

/** Updates a vehicle's emissive lamp materials for the current frame. */
export function updateGtaVehicleLights(lights: GtaVehicleLights, state: VehicleLampState): void {
  const night = Math.max(0, Math.min(1, state.nightFactor));
  const active = !state.wrecked && state.headlightsOn;
  const lensScale = LENS_DAY_FACTOR + (1 - LENS_DAY_FACTOR) * night;
  const tailScale = TAIL_DAY_FACTOR + (1 - TAIL_DAY_FACTOR) * night;

  lights.headlightLensMaterial.emissiveIntensity = active ? LENS_PEAK_EMISSIVE * lensScale : 0;
  if (lights.tailLensMaterial) {
    lights.tailLensMaterial.emissiveIntensity = state.wrecked ? 0
      : state.braking ? BRAKE_EMISSIVE
        : active ? TAIL_PEAK_EMISSIVE * tailScale : 0;
  }
  if (lights.reverseLensMaterial) {
    lights.reverseLensMaterial.emissiveIntensity = !state.wrecked && state.reversing ? REVERSE_EMISSIVE : 0;
  }
  const navGlow = active ? NAV_EMISSIVE * lensScale : 0;
  if (lights.navPortMaterial) lights.navPortMaterial.emissiveIntensity = navGlow;
  if (lights.navStarboardMaterial) lights.navStarboardMaterial.emissiveIntensity = navGlow;
}

export interface VehicleLightSource {
  id: string;
  x: number;
  z: number;
  /** True when the local player is driving or piloting this vehicle: guaranteed a beam pair. */
  driven?: boolean;
  leftPosition: THREE.Vector3;
  leftTarget: THREE.Vector3;
  rightPosition: THREE.Vector3;
  rightTarget: THREE.Vector3;
  peakIntensity?: number;
  distance?: number;
  angle?: number;
  color?: number;
}

/**
 * Pure selection of which lit dynamic vehicles / train heads receive a real SpotLight
 * pair this frame, and at what distance-fade weight (0..1).
 *
 * The player's driven vehicle always claims the first pair at weight 1; remaining pairs
 * go to the nearest candidates within `maxDistance`, fading smoothly near the hand-off
 * distance so beams never pop when passing traffic or trains.
 */
export function selectVehicleLightSources(
  sources: readonly Pick<VehicleLightSource, 'x' | 'z' | 'driven'>[],
  x: number,
  z: number,
  count = VEHICLE_LIGHT_RIG_PAIRS,
  maxDistance = MAX_VEHICLE_LIGHT_DISTANCE,
): Array<{ index: number; weight: number }> {
  if (count <= 0 || sources.length === 0) return [];
  const chosen: Array<{ index: number; weight: number }> = [];
  let drivenIndex = -1;
  for (let index = 0; index < sources.length; index += 1) {
    if (sources[index].driven) {
      drivenIndex = index;
      chosen.push({ index, weight: 1 });
      break;
    }
  }
  const remaining = count - chosen.length;
  if (remaining <= 0) return chosen;

  const nearest: Array<{ index: number; distance: number }> = [];
  for (let index = 0; index < sources.length; index += 1) {
    if (index === drivenIndex) continue;
    const distance = Math.hypot(sources[index].x - x, sources[index].z - z);
    if (distance > maxDistance) continue;
    if (nearest.length === remaining + 1 && distance >= nearest[remaining].distance) continue;
    let at = nearest.length;
    while (at > 0 && nearest[at - 1].distance > distance) at -= 1;
    nearest.splice(at, 0, { index, distance });
    if (nearest.length > remaining + 1) nearest.pop();
  }

  const cutoff = nearest.length > remaining ? nearest[remaining].distance : maxDistance;
  const start = cutoff * 0.65;
  for (const { index, distance } of nearest.slice(0, remaining)) {
    const t = Math.min(1, Math.max(0, (distance - start) / Math.max(1e-6, cutoff - start)));
    chosen.push({ index, weight: 1 - t * t * (3 - 2 * t) });
  }
  return chosen;
}

export interface VehicleLightRig {
  readonly lights: readonly THREE.SpotLight[];
  attach(parent: THREE.Object3D): void;
  update(
    sources: readonly VehicleLightSource[],
    playerX: number,
    playerZ: number,
    nightFactor: number,
    /** Fewer pairs than there are, where the scene has room for no more. */
    maxPairs?: number,
  ): void;
  dispose(): void;
}

/**
 * Creates the fixed pool of shadowless SpotLight pairs shared across dynamic GTA/traffic
 * vehicles and approaching train heads.
 */
export function createVehicleLightRig(pairCount = VEHICLE_LIGHT_RIG_PAIRS): VehicleLightRig {
  const pairs = Array.from({ length: pairCount }, (_, slot) => {
    const makeLight = (side: 'left' | 'right') => {
      const light = new THREE.SpotLight(
        DEFAULT_HEADLIGHT_COLOR,
        0,
        DEFAULT_HEADLIGHT_RANGE,
        DEFAULT_HEADLIGHT_ANGLE,
        HEADLIGHT_PENUMBRA,
        HEADLIGHT_DECAY,
      );
      light.name = `world:vehicle-headlight-${slot}-${side}`;
      light.castShadow = false;
      light.position.set(0, -1000, 0);
      light.target.position.set(0, -1001, 0);
      return light;
    };
    return [makeLight('left'), makeLight('right')] as const;
  });
  const lights = pairs.flatMap(([left, right]) => [left, right]);

  return {
    lights,
    attach(parent) {
      for (const light of lights) parent.add(light, light.target);
    },
    update(sources, playerX, playerZ, nightFactor, maxPairs = pairs.length) {
      const night = Math.max(0, Math.min(1, nightFactor));
      const beamScale = BEAM_DAY_FACTOR + (1 - BEAM_DAY_FACTOR) * night;
      const picks = selectVehicleLightSources(sources, playerX, playerZ, Math.min(pairs.length, maxPairs));

      for (let slot = 0; slot < pairs.length; slot += 1) {
        const [left, right] = pairs[slot];
        const pick = picks[slot];
        if (!pick) {
          left.intensity = 0;
          right.intensity = 0;
          continue;
        }
        const source = sources[pick.index];
        const peak = source.peakIntensity ?? DEFAULT_HEADLIGHT_PEAK;
        const range = source.distance ?? DEFAULT_HEADLIGHT_RANGE;
        const angle = source.angle ?? DEFAULT_HEADLIGHT_ANGLE;
        const color = source.color ?? DEFAULT_HEADLIGHT_COLOR;
        const intensity = peak * beamScale * pick.weight;

        for (const [light, origin, aim] of [
          [left, source.leftPosition, source.leftTarget],
          [right, source.rightPosition, source.rightTarget],
        ] as const) {
          light.color.setHex(color);
          light.distance = range;
          light.angle = angle;
          light.intensity = intensity;
          light.position.copy(origin);
          light.target.position.copy(aim);
          light.target.updateMatrixWorld();
        }
      }
    },
    dispose() {
      for (const light of lights) {
        light.removeFromParent();
        light.target.removeFromParent();
        light.dispose();
      }
    },
  };
}

const _trainEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _trainQuat = new THREE.Quaternion();
const _trainCenter = new THREE.Vector3();

/** Computes world-space headlamp positions and aim targets for a lead train car (`car === 0`). */
export function trainLeadLightSource(car: TrainCarPlacement): VehicleLightSource {
  const spec = trainSpec(car.kind);
  const frontZ = spec.carLength * 0.5 + 0.05;
  const lampY = 1.38;
  const halfX = spec.width * 0.3;

  _trainEuler.set(-car.pitch, car.yaw, 0, 'YXZ');
  _trainQuat.setFromEuler(_trainEuler);
  _trainCenter.set(car.x, car.y, car.z);

  const toWorld = (lx: number, ly: number, lz: number) =>
    new THREE.Vector3(lx, ly, lz).applyQuaternion(_trainQuat).add(_trainCenter);

  return {
    id: `train:${car.runId}:${car.train}`,
    x: car.x,
    z: car.z,
    leftPosition: toWorld(halfX, lampY, frontZ),
    rightPosition: toWorld(-halfX, lampY, frontZ),
    leftTarget: toWorld(halfX * 1.2, lampY - 1.4, frontZ + 30),
    rightTarget: toWorld(-halfX * 1.2, lampY - 1.4, frontZ + 30),
    peakIntensity: TRAIN_HEADLIGHT_PEAK,
    distance: TRAIN_HEADLIGHT_RANGE,
    angle: TRAIN_HEADLIGHT_ANGLE,
    color: TRAIN_HEADLIGHT_COLOR,
  };
}
