/**
 * Where the camera goes, for each camera mode and each thing it can be following.
 *
 * Pulled out of terminalVelocityRuntime's frame loop because it is pure: given what the camera is
 * following and which mode it is in, the answer is a position and a look target, with no
 * reference to the scene, the clock, or React. That makes every rig testable without a
 * WebGL context, and leaves the frame loop with only the part that genuinely belongs to
 * it — easing the camera toward the answer.
 *
 * Convention throughout: forward is `(sin h, 0, cos h)`, so `+x` is left of forward.
 */
import * as THREE from 'three';

import type { BusPhase } from '@/game/vehicles/busLifecycle';
import { BUS_FLOOR_Y, BUS_INTERIOR_HALF_LENGTH, BUS_INTERIOR_HALF_WIDTH } from '@/game/vehicles/busModel';
import type { CameraMode } from './cameraModes';
import type { CameraSettings } from './cameraSettings';
import type { GtaVehicleKind } from '@/game/vehicles/gtaVehicleCatalog';

/**
 * Framing distances for one kind of body. Every mode's numbers were tuned around a
 * 4.25m car; reused unchanged for a 1.7m pill they frame mostly empty street, so on foot
 * the whole rig pulls in and drops. Only the distances differ — resolveCameraPlacement
 * below is one implementation reading whichever rig the current mode selects.
 */
export interface CameraRig {
  targetUp: number;
  chaseBack: number;
  chaseUp: number;
  cinematicBack: number;
  cinematicSide: number;
  cinematicUp: number;
}

export const VEHICLE_RIG: CameraRig = {
  targetUp: 1.2,
  chaseBack: 16, chaseUp: 8.5,
  cinematicBack: 22, cinematicSide: 9, cinematicUp: 6,
};

export const FOOT_RIG: CameraRig = {
  targetUp: 1.1,
  chaseBack: 6.5, chaseUp: 3.4,
  cinematicBack: 10, cinematicSide: 4.5, cinematicUp: 2.8,
};

/**
 * Used while the camera follows the rider walking around inside the bus (chase;
 * the modes that frame the bus from outside switch to it and VEHICLE_RIG instead, see
 * resolveCameraSubject). Every other field is inherited from FOOT_RIG, with chase
 * distance/height pulled in to frame the cabin instead of the open street. The bus does
 * not constrain the boom (2026-10-31): a rider near either end of the saloon, a longer
 * distance dial or a look drag takes it out through the shell, which is allowed.
 */
export const INTERIOR_RIG: CameraRig = {
  ...FOOT_RIG,
  chaseBack: 2.2,
  chaseUp: 1.6,
};

/**
 * Walking the Winnebago's cabin (winnebagoCabin.ts). The cabin is 2.4m across, so a boom
 * of any use is outside it, and the vehicle is drawn cut away while it is walked
 * (setCamperCutaway). Higher than the bus's rig for that reason: looking down into the
 * opened cabin over its furniture, where the bus's looks along an aisle from inside.
 */
export const CAMPER_CABIN_RIG: CameraRig = {
  ...FOOT_RIG,
  chaseBack: 3.2,
  chaseUp: 3.1,
};

/** Riding a train, framed from behind its last car: far enough back and up to see the train
 * ahead of it on its track rather than the back of one car. */
export const TRAIN_RIG: CameraRig = {
  targetUp: 2,
  chaseBack: 24, chaseUp: 10,
  cinematicBack: 30, cinematicSide: 12, cinematicUp: 7,
};

/** Riding the horse: framed a bit farther back and higher than on-foot, since a rider's
 * eye height and the animal's own length both sit above a pedestrian's. */
export const HORSE_RIG: CameraRig = {
  ...FOOT_RIG,
  targetUp: 1.7,
  chaseBack: 8, chaseUp: 4.4,
  cinematicBack: 12, cinematicSide: 5, cinematicUp: 3.4,
};

/**
 * The gta11 vehicles (gtaVehicles.ts). Their origin is the body's, about a metre up inside
 * the hull rather than on the road like the game's own car's, so every height here is measured
 * from there.
 */
export const GTA_VEHICLE_RIGS: Record<GtaVehicleKind, CameraRig> = {
  sedan: {
    ...VEHICLE_RIG,
    targetUp: 0.4, chaseUp: 7.6, cinematicUp: 5,
  },
  helicopter: {
    ...VEHICLE_RIG,
    targetUp: 0.6, chaseBack: 15, chaseUp: 5,
    cinematicBack: 20, cinematicSide: 8, cinematicUp: 5,
  },
  airplane: {
    ...VEHICLE_RIG,
    targetUp: 0.8, chaseBack: 17, chaseUp: 4.5,
    cinematicBack: 22, cinematicSide: 9, cinematicUp: 5,
  },
  // Twice the sedan's length and three metres tall, with its origin on the cabin floor:
  // further back, and aimed at the middle of the coachwork rather than at its skirts.
  winnebago: {
    ...VEHICLE_RIG,
    targetUp: 1.3, chaseBack: 20, chaseUp: 9,
    cinematicBack: 26, cinematicSide: 11, cinematicUp: 6,
  },
  // The ambient parked cars are ordinary saloons; framed like the sedan.
  traffic: {
    ...VEHICLE_RIG,
    targetUp: 0.4, chaseUp: 7.6, cinematicUp: 5,
  },
};

/** The signed equivalent of `radians` in (-pi, pi]. */
export function wrapAngle(radians: number): number {
  return Math.atan2(Math.sin(radians), Math.cos(radians));
}

/**
 * Which body the camera follows, named for what it is to the camera rather than for what
 * the player is: aboard, the player "is" the bus, but the camera frames either the rider
 * walking its cabin or the bus from outside, depending on the shot.
 */
type CameraSubjectKind = 'rider' | 'bus' | 'person' | 'blob' | 'horse' | 'car' | 'vehicle' | 'train';

export interface CameraSubjectInput {
  /** What the player currently is (terminalVelocityRuntime's PlayerMode). */
  mode: 'car' | 'bus' | 'foot' | 'blob' | 'horse' | 'vehicle' | 'train';
  busPhase: BusPhase;
  /** Whether a bus model exists at all; a ride cannot be followed without one. */
  busPresent: boolean;
  cameraMode: CameraMode;
  busHeading: number;
  /**
   * The pill's heading as the runtime keeps it, which is bus-local while aboard (0 faces
   * the front of the bus, whichever way the bus faces) and a world heading otherwise.
   */
  personHeading: number;
  blobHeading: number;
  horseHeading: number;
  carHeading: number;
  /** The ridden train's last car, the way it faces: what 'train' frames. */
  trainHeading?: number;
  /**
   * The spawned vehicle the player is in, if any: which kind and its heading. `cabinHeading`
   * is set while the player is on foot inside it (the Winnebago's cabin), and is the way
   * they face in the world.
   */
  vehicle?: { kind: GtaVehicleKind; heading: number; cabinHeading?: number | null } | null;
}

interface CameraSubject {
  kind: CameraSubjectKind;
  /** World heading, in the `(sin h, 0, cos h)` convention every rig reads. */
  heading: number;
  rig: CameraRig;
}

/**
 * The phases in which the rider is inside the cabin. 'door-opening' belongs here: the
 * rider is still standing in the aisle while the door swings, and leaving it out handed
 * the camera to the bus and its 16m rig for the second before alighting begins, so the
 * view pulled out of the cabin and back in at every stop.
 */
const ABOARD_PHASES: ReadonlySet<BusPhase> = new Set<BusPhase>(['driving', 'braking', 'door-opening']);

/**
 * The mode that frames the bus from outside while aboard. Built around the rider, a 10m
 * flank cuts through the cabin walls; built around the bus it is the exterior shot of the
 * ride the mode exists for.
 */
const EXTERIOR_MODE: CameraMode = 'cinematic';

/**
 * The body the camera follows, the world heading to frame it by, and the rig to frame it
 * with.
 *
 * The heading is the reason this exists. Aboard, the runtime keeps the rider's heading
 * relative to the bus, and reading that as a world heading pointed the chase boom along
 * world +z whatever the bus was doing: sideways through the wall of a westbound bus, in
 * front of the rider's face on a northbound one, and never swinging with the bus through
 * a corner.
 */
export function resolveCameraSubject(input: CameraSubjectInput): CameraSubject {
  const riding = input.mode === 'bus' && input.busPhase !== 'hidden' && input.busPresent;
  // Mode is still 'bus' while the rider walks down the steps; the pill is what is moving.
  if (input.busPhase === 'alighting') {
    return { kind: 'person', heading: input.personHeading, rig: FOOT_RIG };
  }
  if (riding && ABOARD_PHASES.has(input.busPhase)) {
    if (input.cameraMode === EXTERIOR_MODE) {
      return { kind: 'bus', heading: input.busHeading, rig: VEHICLE_RIG };
    }
    return {
      kind: 'rider',
      heading: wrapAngle(input.busHeading + input.personHeading),
      rig: INTERIOR_RIG,
    };
  }
  if (riding) return { kind: 'bus', heading: input.busHeading, rig: VEHICLE_RIG };
  switch (input.mode) {
    case 'foot':
      return { kind: 'person', heading: input.personHeading, rig: FOOT_RIG };
    case 'blob':
      return { kind: 'blob', heading: input.blobHeading, rig: FOOT_RIG };
    case 'horse':
      return { kind: 'horse', heading: input.horseHeading, rig: HORSE_RIG };
    case 'train':
      return { kind: 'train', heading: input.trainHeading ?? 0, rig: TRAIN_RIG };
    case 'vehicle':
      // Walking its cabin, the camera is in there with the walker, as it is aboard the bus.
      // Not in the mode that frames a ride from outside, for the same reason as there.
      if (input.vehicle && input.vehicle.cabinHeading != null && input.cameraMode !== EXTERIOR_MODE) {
        return { kind: 'person', heading: input.vehicle.cabinHeading, rig: CAMPER_CABIN_RIG };
      }
      if (input.vehicle) {
        return { kind: 'vehicle', heading: input.vehicle.heading, rig: GTA_VEHICLE_RIGS[input.vehicle.kind] };
      }
      return { kind: 'car', heading: input.carHeading, rig: VEHICLE_RIG };
    default:
      return { kind: 'car', heading: input.carHeading, rig: VEHICLE_RIG };
  }
}

export interface CameraPlacement {
  position: THREE.Vector3;
  lookAt: THREE.Vector3;
}

/**
 * The camera's target pose this frame: chase straight behind the body along `heading`,
 * which is the way it faces (plus whatever the look drag has swung it by), or the
 * cinematic flank. Freecam is not here: it follows no body, so the frame loop drives it
 * directly.
 *
 * Always returns fresh vectors. Callers ease toward them, so handing back shared
 * instances would mean the previous frame's target moved under the interpolation.
 */
export function resolveCameraPlacement(
  mode: CameraMode,
  rig: CameraRig,
  bodyPosition: THREE.Vector3,
  heading: number,
): CameraPlacement {
  const forward = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading));
  const lookAt = bodyPosition.clone().setY(bodyPosition.y + rig.targetUp);
  const from = (offset: THREE.Vector3) => bodyPosition.clone().add(offset);
  if (mode === 'cinematic') {
    // +x is left of forward, so this side vector puts the camera off the right flank.
    const side = new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading));
    return {
      position: from(forward.clone().multiplyScalar(-rig.cinematicBack)
        .add(side.multiplyScalar(rig.cinematicSide))
        .setY(rig.cinematicUp)),
      lookAt,
    };
  }
  return {
    position: from(forward.clone().multiplyScalar(-rig.chaseBack).setY(rig.chaseUp)),
    lookAt,
  };
}

/** 6t^5 - 15t^4 + 10t^3: zero velocity *and* acceleration at both ends, so a scripted
 * move leaves its first pose and lands on its last without a visible kick. */
export function smootherstep(t: number): number {
  const x = THREE.MathUtils.clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * Elevation the follow booms are held between.
 *
 * The floor is above zero because a boom swung down to the horizontal puts the camera
 * inside whatever it is following and, on a slope, underground. The ceiling stops short of
 * vertical because a boom straight overhead leaves the look-at matrix's up vector parallel
 * to its view direction, and the horizon flips at random.
 */
const MIN_BOOM_ELEVATION = THREE.MathUtils.degToRad(3);
const MAX_BOOM_ELEVATION = THREE.MathUtils.degToRad(78);

/**
 * Re-aims one camera boom and scales its reach: same bearing, elevation moved by
 * `pitchDeg` and clamped, the whole thing then multiplied by `distance`.
 *
 * Rotating rather than simply scaling the height is what makes the pitch dial mean
 * "higher up, looking further down" instead of "further away and higher", which is what
 * `distance` is already for. Returns the scale to apply to the horizontal reach and the
 * new height, so a boom with two horizontal components (cinematic's back *and* side) can
 * keep its bearing while changing its elevation.
 */
function pitchBoom(
  horizontal: number,
  up: number,
  pitchDeg: number,
  distance: number,
): { horizontalScale: number; up: number } {
  const radius = Math.hypot(horizontal, up);
  if (radius < 1e-6) return { horizontalScale: distance, up: up * distance };
  const elevation = THREE.MathUtils.clamp(
    Math.atan2(up, horizontal) + THREE.MathUtils.degToRad(pitchDeg),
    MIN_BOOM_ELEVATION,
    MAX_BOOM_ELEVATION,
  );
  const reach = radius * distance;
  return {
    horizontalScale: horizontal > 1e-6 ? (reach * Math.cos(elevation)) / horizontal : distance,
    up: reach * Math.sin(elevation),
  };
}

/**
 * The active rig with the player's dials applied — the value `resolveCameraPlacement`
 * should actually be handed. `distance` scales each boom and `pitch` swings it up or
 * down; cinematic's reach is its back and side together, so both scale by one factor and
 * the shot keeps its bearing while its elevation moves.
 */
export function applyCameraSettings(rig: CameraRig, settings: CameraSettings): CameraRig {
  const { distance, pitch } = settings;
  const chase = pitchBoom(rig.chaseBack, rig.chaseUp, pitch, distance);
  const cinematic = pitchBoom(
    Math.hypot(rig.cinematicBack, rig.cinematicSide), rig.cinematicUp, pitch, distance,
  );
  return {
    ...rig,
    chaseBack: rig.chaseBack * chase.horizontalScale,
    chaseUp: chase.up,
    cinematicBack: rig.cinematicBack * cinematic.horizontalScale,
    cinematicSide: rig.cinematicSide * cinematic.horizontalScale,
    cinematicUp: cinematic.up,
  };
}

/**
 * Holds a placement's camera above the surface under it, leaving its look target alone.
 *
 * A boom swung down a rising slope, or over the edge of a bridge deck, ends up under the
 * ground it is meant to be looking across, where it sees the backs of the world's faces
 * and the shot goes black. Only the position moves: being pushed up off the ground should
 * not also tilt the shot.
 *
 * The height sampler is injected rather than imported so this stays what the rest of the
 * module is — pure, and testable with no scene and no physics world.
 */
export function clampPlacementAboveGround(
  placement: CameraPlacement,
  groundHeightAt: (x: number, z: number, maxHeight?: number) => number,
  clearance: number,
): CameraPlacement {
  const ground = groundHeightAt(placement.position.x, placement.position.z, placement.position.y + clearance);
  placement.position.y = Math.max(placement.position.y, ground + clearance);
  return placement;
}

/**
 * The box, in bus-local metres, a camera following the rider is kept inside. Inset from
 * the saloon's walls so the near plane (0.1m) never reaches through a wall face, and
 * under the roof with the same margin. Measured from the bus body's origin, whose height
 * is the road it is standing on.
 */
export const CABIN_CAMERA_BOUNDS = {
  halfWidth: BUS_INTERIOR_HALF_WIDTH - 0.15,
  halfLength: BUS_INTERIOR_HALF_LENGTH - 0.15,
  minY: BUS_FLOOR_Y + 0.3,
  maxY: BUS_FLOOR_Y + 2.2,
} as const;

/**
 * Pulls a world point back inside the saloon of a bus at `busPosition` facing
 * `busHeading`, in place. No longer applied to the chase camera, which may leave the bus
 * (2026-10-31); kept as the definition of the cabin's camera-safe box.
 *
 * INTERIOR_RIG's boom is short, but the rider can walk to the back row, 4.35m behind the
 * body's centre, and a 2.2m boom behind that is a metre past the back wall: the camera
 * sat in the street looking at the outside of the bus. Clamped in the bus's own frame
 * (the inverse of computeRiderWorldPosition) rather than in world axes, because the
 * cabin is a box only in that frame.
 */
export function clampPointToCabin(
  point: THREE.Vector3,
  busPosition: THREE.Vector3,
  busHeading: number,
): THREE.Vector3 {
  const cos = Math.cos(busHeading);
  const sin = Math.sin(busHeading);
  const dx = point.x - busPosition.x;
  const dz = point.z - busPosition.z;
  const { halfWidth, halfLength, minY, maxY } = CABIN_CAMERA_BOUNDS;
  const localX = THREE.MathUtils.clamp(dx * cos - dz * sin, -halfWidth, halfWidth);
  const localZ = THREE.MathUtils.clamp(dx * sin + dz * cos, -halfLength, halfLength);
  const localY = THREE.MathUtils.clamp(point.y - busPosition.y, minY, maxY);
  return point.set(
    busPosition.x + localX * cos + localZ * sin,
    busPosition.y + localY,
    busPosition.z - localX * sin + localZ * cos,
  );
}

/**
 * Distance to the nearest building along a ray, or null when nothing is hit within
 * `maxDistance`. Injected for the same reason clampPlacementAboveGround's sampler is: this
 * module stays pure, and the runtime decides what counts (buildings only, so the bus and
 * street furniture never shove the camera about).
 */
export type BoomCaster = (origin: THREE.Vector3, direction: THREE.Vector3, maxDistance: number) => number | null;

interface BoomOcclusionState {
  /** How long the boom is currently allowed to be; Infinity when nothing is limiting it. */
  limit: number;
}

export function createBoomOcclusionState(): BoomOcclusionState {
  return { limit: Infinity };
}

/** Shortest a boom is pulled in to. Any closer and the camera is inside the subject. */
export const MIN_OCCLUDED_BOOM = 1.2;
/** How far in front of a wall the camera stops, so the near plane (0.1m) never reaches it. */
const BOOM_WALL_MARGIN = 0.35;
/**
 * Time constant, in seconds, of the boom growing back once a wall is no longer in the way.
 * Pulling in is instant, because a frame inside a building is a frame of the subject
 * hidden; letting out is slow, so driving past a gap between two buildings does not pump
 * the camera out and back in.
 */
const BOOM_RELEASE_TAU = 0.6;
/**
 * How far either side of the camera the other two rays end. A single ray threads a gap
 * the camera's own frustum does not fit through; three approximate a sphere cast for the
 * price of three ray tests. They fan out from the subject rather than running parallel to
 * the centre ray: a parallel ray offset sideways starts inside the facade of a player
 * walking along it, and a ray cast from inside a box reports where it leaves, which
 * would pull the boom in for a wall that is nowhere near the camera.
 */
const BOOM_RAY_SPREAD = 0.4;
/** Below this boom length the shot is lifted, up to BOOM_SHORT_LIFT. */
const BOOM_SHORT_LENGTH = 4;
/** A boom pulled right in at its old elevation frames the subject from the knees. */
const BOOM_SHORT_LIFT = THREE.MathUtils.degToRad(15);

const nearerHit = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b));
const boomShortness = (length: number) => THREE.MathUtils.clamp(
  (BOOM_SHORT_LENGTH - length) / (BOOM_SHORT_LENGTH - MIN_OCCLUDED_BOOM), 0, 1,
);

const boomDirectionScratch = new THREE.Vector3();
const boomSideScratch = new THREE.Vector3();
const boomFanScratch = new THREE.Vector3();

/** The nearer of `nearest` and a hit on the ray from `lookAt` to `end`, measured as the
 * same fraction of the centre boom's `length` as it is of the fanned ray's own. */
function fannedHit(
  lookAt: THREE.Vector3, end: THREE.Vector3, length: number, cast: BoomCaster, nearest: number | null,
): number | null {
  const fan = end.sub(lookAt);
  const reach = fan.length();
  const hit = cast(lookAt, fan.divideScalar(reach), reach);
  return nearerHit(nearest, hit === null ? null : (hit / reach) * length);
}

/**
 * Pulls a follow camera in front of any building between it and what it is looking at,
 * moving `position` in place.
 *
 * Without it the booms only cleared the ground: a 16m chase or a flank 9m to the side of
 * a street narrower than 18m routinely put the camera inside a building
 * (where its walls vanish, being single-sided) or behind one (where it hides the
 * subject). Applied to the camera's actual position after easing, not to its target,
 * because the swing toward a target can cross a wall the target itself is clear of.
 */
export function resolveBoomOcclusion(
  lookAt: THREE.Vector3,
  position: THREE.Vector3,
  cast: BoomCaster,
  state: BoomOcclusionState,
  dt: number,
): THREE.Vector3 {
  const direction = boomDirectionScratch.copy(position).sub(lookAt);
  const length = direction.length();
  if (length <= MIN_OCCLUDED_BOOM) return position;
  direction.divideScalar(length);

  let nearest = cast(lookAt, direction, length);
  const side = boomSideScratch.set(direction.z, 0, -direction.x);
  if (side.lengthSq() > 1e-8) {
    side.normalize().multiplyScalar(BOOM_RAY_SPREAD);
    nearest = fannedHit(lookAt, boomFanScratch.copy(position).add(side), length, cast, nearest);
    nearest = fannedHit(lookAt, boomFanScratch.copy(position).sub(side), length, cast, nearest);
  }

  if (nearest === null && !Number.isFinite(state.limit)) return position;
  const allowed = nearest === null ? length : Math.max(MIN_OCCLUDED_BOOM, nearest - BOOM_WALL_MARGIN);
  if (allowed < state.limit) {
    state.limit = allowed;
  } else {
    state.limit += (allowed - state.limit) * (1 - Math.exp(-Math.max(0, dt) / BOOM_RELEASE_TAU));
    // Back to full length with nothing in the way: stop limiting rather than chase the
    // boom's own changes in length with a second, slower ease.
    if (nearest === null && state.limit >= length - 0.01) {
      state.limit = Infinity;
      return position;
    }
  }

  const reach = Math.min(length, state.limit);
  // Only the shortening the wall caused is lifted for: a boom the player dialled in short
  // keeps the elevation they chose, and the lift fades out continuously as the boom
  // grows back to its own length.
  const lift = BOOM_SHORT_LIFT * Math.max(0, boomShortness(reach) - boomShortness(length));
  const horizontal = Math.hypot(direction.x, direction.z);
  const natural = Math.atan2(direction.y, horizontal);
  const elevation = Math.min(natural + lift, Math.max(natural, MAX_BOOM_ELEVATION));
  const scale = horizontal > 1e-8 ? (reach * Math.cos(elevation)) / horizontal : 0;
  return position.set(
    lookAt.x + direction.x * scale,
    lookAt.y + reach * Math.sin(elevation),
    lookAt.z + direction.z * scale,
  );
}
