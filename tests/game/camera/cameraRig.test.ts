import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  applyCameraSettings, CABIN_CAMERA_BOUNDS, clampPlacementAboveGround, clampPointToCabin,
  CAMPER_CABIN_RIG, createBoomOcclusionState, FOOT_RIG, GTA_VEHICLE_RIGS, HORSE_RIG, INTERIOR_RIG, MIN_OCCLUDED_BOOM,
  resolveBoomOcclusion, resolveCameraPlacement, resolveCameraSubject, smootherstep, TRAIN_RIG, VEHICLE_RIG,
  type BoomCaster, type CameraSubjectInput,
} from '@/game/camera/cameraRig';
import {
  createFollowCameraPose, createFollowCameraState, stepFollowCamera,
} from '@/game/camera/followCamera';
import {
  CAMERA_SETTING_BOUNDS, DEFAULT_CAMERA_SETTINGS, type CameraSettings,
} from '@/game/camera/cameraSettings';
import { BUS_FLOOR_Y, BUS_INTERIOR_HALF_LENGTH, computeRiderWorldPosition } from '@/game/vehicles/busModel';
import type { CameraMode } from '@/game/camera/cameraModes';

/** Facing due north in this renderer's convention: forward = (sin h, 0, cos h). */
const NORTH = 0;
const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe('resolveCameraPlacement', () => {
  it('puts the chase camera behind and above whatever it follows', () => {
    const { position, lookAt } = resolveCameraPlacement('chase', VEHICLE_RIG, at(0, 0, 0), NORTH);

    expect(position.z).toBeCloseTo(-VEHICLE_RIG.chaseBack, 6);
    expect(position.y).toBeCloseTo(VEHICLE_RIG.chaseUp, 6);
    expect(lookAt.y).toBeCloseTo(VEHICLE_RIG.targetUp, 6);
    expect(lookAt.z).toBeCloseTo(0, 6);
  });

  it('follows the body rather than the world origin', () => {
    const { position, lookAt } = resolveCameraPlacement('chase', VEHICLE_RIG, at(120, 0, -80), NORTH);

    expect(position.x).toBeCloseTo(120, 6);
    expect(position.z).toBeCloseTo(-80 - VEHICLE_RIG.chaseBack, 6);
    expect(lookAt.x).toBeCloseTo(120, 6);
  });

  it('swings with the heading, staying behind a body facing east', () => {
    const east = Math.PI / 2;
    const { position } = resolveCameraPlacement('chase', VEHICLE_RIG, at(0, 0, 0), east);

    expect(position.x).toBeCloseTo(-VEHICLE_RIG.chaseBack, 6);
    expect(position.z).toBeCloseTo(0, 6);
  });

  it('offsets the cinematic camera to one flank, behind and above', () => {
    const { position } = resolveCameraPlacement('cinematic', VEHICLE_RIG, at(0, 0, 0), NORTH);

    expect(position.z).toBeCloseTo(-VEHICLE_RIG.cinematicBack, 6);
    expect(Math.abs(position.x)).toBeCloseTo(VEHICLE_RIG.cinematicSide, 6);
    expect(position.y).toBeCloseTo(VEHICLE_RIG.cinematicUp, 6);
  });

  it('frames a 1.7m pill closer than a 4.25m car in every mode', () => {
    const modes: CameraMode[] = ['chase', 'cinematic'];
    for (const mode of modes) {
      const vehicle = resolveCameraPlacement(mode, VEHICLE_RIG, at(0, 0, 0), NORTH);
      const foot = resolveCameraPlacement(mode, FOOT_RIG, at(0, 0, 0), NORTH);
      expect(foot.position.length()).toBeLessThanOrEqual(vehicle.position.length());
    }
  });

  it('returns fresh vectors each call, since callers ease toward them', () => {
    const first = resolveCameraPlacement('chase', VEHICLE_RIG, at(0, 0, 0), NORTH);
    const second = resolveCameraPlacement('chase', VEHICLE_RIG, at(0, 0, 0), NORTH);

    expect(first.position).not.toBe(second.position);
    expect(first.lookAt).not.toBe(second.lookAt);
    first.position.set(999, 999, 999);
    expect(second.position.length()).toBeLessThan(100);
  });
});

describe('smootherstep', () => {
  it('runs from 0 to 1 and holds there either side', () => {
    expect(smootherstep(-1)).toBe(0);
    expect(smootherstep(0)).toBe(0);
    expect(smootherstep(0.5)).toBeCloseTo(0.5, 9);
    expect(smootherstep(1)).toBe(1);
    expect(smootherstep(2)).toBe(1);
  });

  it('leaves and arrives at rest, so neither end of a move is a jolt', () => {
    const step = 1e-3;
    expect(smootherstep(step) - smootherstep(0)).toBeLessThan(1e-8);
    expect(smootherstep(1) - smootherstep(1 - step)).toBeLessThan(1e-8);
  });
});

describe('resolveCameraSubject', () => {
  const base: CameraSubjectInput = {
    mode: 'bus',
    busPhase: 'driving',
    busPresent: true,
    cameraMode: 'chase',
    busHeading: 0,
    personHeading: 0,
    blobHeading: 0,
    horseHeading: 0,
    carHeading: 0,
  };
  const subject = (patch: Partial<CameraSubjectInput>) => resolveCameraSubject({ ...base, ...patch });

  it('frames a ridden train from behind its last car, on the train\'s heading', () => {
    const riding = subject({ mode: 'train', busPhase: 'hidden', trainHeading: 1.2 });
    expect(riding.kind).toBe('train');
    expect(riding.heading).toBe(1.2);
    expect(riding.rig).toBe(TRAIN_RIG);
    // Further back and higher than a car's: a car's length behind a 21 m car was inside it.
    expect(TRAIN_RIG.chaseBack).toBeGreaterThan(VEHICLE_RIG.chaseBack);
  });

  it('frames a spawned gta11 vehicle on its own heading and its own rig', () => {
    const flying = subject({ mode: 'vehicle', busPhase: 'hidden', vehicle: { kind: 'helicopter', heading: 0.4 } });
    expect(flying.kind).toBe('vehicle');
    expect(flying.heading).toBe(0.4);
    expect(flying.rig).toBe(GTA_VEHICLE_RIGS.helicopter);
    // Not yet known which one: the car rig rather than nothing.
    expect(subject({ mode: 'vehicle', busPhase: 'hidden', vehicle: null }).rig).toBe(VEHICLE_RIG);
  });

  it('goes in with a walker in a camper cabin, and frames the camper from the seat', () => {
    const walking = subject({
      mode: 'vehicle', busPhase: 'hidden', vehicle: { kind: 'winnebago', heading: 0.4, cabinHeading: 2.1 },
    });
    // The walker, by the way they face in the world, not the camper by the way it does.
    expect(walking.kind).toBe('person');
    expect(walking.heading).toBe(2.1);
    expect(walking.rig).toBe(CAMPER_CABIN_RIG);
    // High enough to look down into the cabin over its two-metre walls.
    expect(CAMPER_CABIN_RIG.chaseUp).toBeGreaterThan(2.5);
    const seated = subject({
      mode: 'vehicle', busPhase: 'hidden', vehicle: { kind: 'winnebago', heading: 0.4, cabinHeading: null },
    });
    expect(seated.kind).toBe('vehicle');
    expect(seated.heading).toBe(0.4);
    expect(seated.rig).toBe(GTA_VEHICLE_RIGS.winnebago);
    // The exterior shot stays an exterior shot.
    expect(subject({
      mode: 'vehicle', busPhase: 'hidden', cameraMode: 'cinematic', vehicle: { kind: 'winnebago', heading: 0.4, cabinHeading: 2.1 },
    }).kind).toBe('vehicle');
  });

  it('frames the rider by the bus heading plus their heading inside the cabin', () => {
    // The rider's heading is bus-local; reading it as a world heading pointed the boom
    // along world +z whatever way the bus was going.
    for (const busHeading of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
      const rider = subject({ busHeading, personHeading: 0 });
      expect(rider.kind).toBe('rider');
      expect(rider.rig).toBe(INTERIOR_RIG);

      const riderAt = at(3, BUS_FLOOR_Y, -7);
      const { position } = resolveCameraPlacement('chase', rider.rig, riderAt, rider.heading);
      const busForward = new THREE.Vector3(Math.sin(busHeading), 0, Math.cos(busHeading));
      const offset = position.clone().sub(riderAt).setY(0);
      expect(offset.dot(busForward)).toBeLessThan(0);
      expect(Math.abs(offset.x * busForward.z - offset.z * busForward.x)).toBeLessThan(1e-6);
    }
    const turned = subject({ busHeading: 1, personHeading: 0.5 });
    expect(turned.heading).toBeCloseTo(1.5, 9);
  });

  it('keeps following the rider while the door opens, rather than cutting out to the bus', () => {
    const opening = subject({ busPhase: 'door-opening' });
    expect(opening.kind).toBe('rider');
    expect(subject({ busPhase: 'braking' }).kind).toBe('rider');
  });

  it('shoots the exterior mode from outside, around the bus and by its heading', () => {
    const exterior = subject({ cameraMode: 'cinematic', busHeading: 2, personHeading: 1 });
    expect(exterior.kind).toBe('bus');
    expect(exterior.heading).toBe(2);
    expect(exterior.rig).toBe(VEHICLE_RIG);
  });

  it('hands over to the pill on its world heading once the rider is walking off', () => {
    const alighting = subject({ busPhase: 'alighting', personHeading: 0.7 });
    expect(alighting).toMatchObject({ kind: 'person', heading: 0.7, rig: FOOT_RIG });
  });

  it('follows the free bodies on their own headings', () => {
    expect(subject({ mode: 'foot', busPhase: 'hidden', personHeading: 0.3 }))
      .toMatchObject({ kind: 'person', heading: 0.3, rig: FOOT_RIG });
    expect(subject({ mode: 'blob', busPhase: 'hidden', blobHeading: 0.4 }))
      .toMatchObject({ kind: 'blob', heading: 0.4, rig: FOOT_RIG });
    expect(subject({ mode: 'horse', busPhase: 'hidden', horseHeading: 0.5 }))
      .toMatchObject({ kind: 'horse', heading: 0.5, rig: HORSE_RIG });
    expect(subject({ mode: 'car', busPhase: 'hidden', carHeading: 0.6 }))
      .toMatchObject({ kind: 'car', heading: 0.6, rig: VEHICLE_RIG });
    // No bus to ride: there is nothing aboard to frame.
    expect(subject({ busPresent: false }).kind).toBe('car');
  });
});

/** Bus-local coordinates of a world point: the inverse of computeRiderWorldPosition. */
const toBusLocal = (point: THREE.Vector3, busPosition: THREE.Vector3, busHeading: number) => {
  const dx = point.x - busPosition.x;
  const dz = point.z - busPosition.z;
  const cos = Math.cos(busHeading);
  const sin = Math.sin(busHeading);
  return { x: dx * cos - dz * sin, y: point.y - busPosition.y, z: dx * sin + dz * cos };
};

describe('clampPointToCabin', () => {
  it('keeps the chase camera behind a rear-seat rider inside the saloon, whichever way the bus faces', () => {
    for (const busHeading of [0, Math.PI / 2, -Math.PI / 2, Math.PI, 0.4]) {
      const busPosition = at(40, 0.2, -12);
      const seat = computeRiderWorldPosition(busPosition, busHeading, { x: 0.88, z: -4.35 });
      const rider = resolveCameraSubject({
        mode: 'bus', busPhase: 'driving', busPresent: true, cameraMode: 'chase',
        busHeading, personHeading: 0, blobHeading: 0, horseHeading: 0, carHeading: 0,
      });
      const placement = resolveCameraPlacement(
        'chase', rider.rig, at(seat.x, BUS_FLOOR_Y + 0.2, seat.z), rider.heading,
      );
      // Unclamped, 2.2m behind the rear seat is past the back wall.
      expect(Math.abs(toBusLocal(placement.position, busPosition, busHeading).z)).toBeGreaterThan(BUS_INTERIOR_HALF_LENGTH);

      clampPointToCabin(placement.position, busPosition, busHeading);
      const local = toBusLocal(placement.position, busPosition, busHeading);
      expect(Math.abs(local.x)).toBeLessThanOrEqual(1.05 + 1e-9);
      expect(Math.abs(local.z)).toBeLessThanOrEqual(5.15 + 1e-9);
      expect(local.y).toBeLessThanOrEqual(CABIN_CAMERA_BOUNDS.maxY + 1e-9);
      // Still behind the rider, not pushed past them.
      expect(local.z).toBeLessThan(-4.35);
    }
  });

  it('leaves a point that is already inside exactly where it was', () => {
    const busPosition = at(5, 0, 5);
    const inside = computeRiderWorldPosition(busPosition, 1.1, { x: 0.3, z: 2 });
    const point = at(inside.x, 2, inside.z);
    const before = point.clone();
    clampPointToCabin(point, busPosition, 1.1);
    expect(point.distanceTo(before)).toBeLessThan(1e-9);
  });
});

describe('INTERIOR_RIG', () => {
  it('frames the pill closer than the on-foot rig, to fit inside the bus cabin', () => {
    expect(INTERIOR_RIG.chaseBack).toBeLessThan(FOOT_RIG.chaseBack);
    expect(INTERIOR_RIG.chaseUp).toBeLessThan(FOOT_RIG.chaseUp);
  });

  it('never places the chase camera beyond the interior floor bounds', () => {
    expect(INTERIOR_RIG.chaseBack).toBeLessThan(BUS_INTERIOR_HALF_LENGTH);
    expect(INTERIOR_RIG.chaseUp).toBeLessThan(3); // below the roof line
  });
});

/** The defaults, but at distance 1: the default now sits closer than the rigs were tuned
 * to, and these tests are about the transform, measured from the tuned framing. */
const settings = (patch: Partial<CameraSettings> = {}): CameraSettings =>
  ({ ...DEFAULT_CAMERA_SETTINGS, distance: 1, ...patch });

describe('applyCameraSettings', () => {
  it('is the identity on framing at distance 1 and no pitch, where the rigs were tuned', () => {
    const applied = applyCameraSettings(VEHICLE_RIG, settings());
    for (const key of ['chaseBack', 'chaseUp', 'cinematicBack', 'cinematicSide', 'cinematicUp'] as const) {
      expect(applied[key]).toBeCloseTo(VEHICLE_RIG[key], 6);
    }
  });

  it('scales every boom with distance', () => {
    const far = applyCameraSettings(VEHICLE_RIG, settings({ distance: 2 }));
    expect(far.chaseBack).toBeCloseTo(VEHICLE_RIG.chaseBack * 2, 6);
    expect(far.cinematicBack).toBeCloseTo(VEHICLE_RIG.cinematicBack * 2, 6);
  });

  it('means the same thing on foot as in the car — a transform, not absolute metres', () => {
    const factor = 0.6;
    const car = applyCameraSettings(VEHICLE_RIG, settings({ distance: factor }));
    const foot = applyCameraSettings(FOOT_RIG, settings({ distance: factor }));
    expect(car.chaseBack / VEHICLE_RIG.chaseBack).toBeCloseTo(foot.chaseBack / FOOT_RIG.chaseBack, 6);
    // ...and the two rigs still differ, which is the whole reason they exist.
    expect(car.chaseBack).toBeGreaterThan(foot.chaseBack);
  });

  it('raises the boom without lengthening it: pitch changes elevation, distance changes reach', () => {
    const base = Math.hypot(VEHICLE_RIG.chaseBack, VEHICLE_RIG.chaseUp);
    const up = applyCameraSettings(VEHICLE_RIG, settings({ pitch: 20 }));
    expect(Math.hypot(up.chaseBack, up.chaseUp)).toBeCloseTo(base, 6);
    expect(up.chaseUp).toBeGreaterThan(VEHICLE_RIG.chaseUp);
    expect(up.chaseBack).toBeLessThan(VEHICLE_RIG.chaseBack);

    const down = applyCameraSettings(VEHICLE_RIG, settings({ pitch: -15 }));
    expect(Math.hypot(down.chaseBack, down.chaseUp)).toBeCloseTo(base, 6);
    expect(down.chaseUp).toBeLessThan(VEHICLE_RIG.chaseUp);
  });

  it('keeps the cinematic shot on its own bearing while its elevation moves', () => {
    const raised = applyCameraSettings(VEHICLE_RIG, settings({ pitch: 25 }));
    // Back and side scale together, so the flank the shot is taken from is unchanged.
    expect(raised.cinematicBack / raised.cinematicSide)
      .toBeCloseTo(VEHICLE_RIG.cinematicBack / VEHICLE_RIG.cinematicSide, 6);
    expect(raised.cinematicUp).toBeGreaterThan(VEHICLE_RIG.cinematicUp);
  });

  it('never swings the boom below the body or straight overhead, whatever the dial says', () => {
    for (const pitch of [CAMERA_SETTING_BOUNDS.pitch.min, CAMERA_SETTING_BOUNDS.pitch.max]) {
      const applied = applyCameraSettings(VEHICLE_RIG, settings({ pitch }));
      expect(applied.chaseUp).toBeGreaterThan(0);
      expect(applied.chaseBack).toBeGreaterThan(0);
      expect(applied.cinematicUp).toBeGreaterThan(0);
      expect(applied.cinematicBack).toBeGreaterThan(0);
    }
  });

});

describe('clampPlacementAboveGround', () => {
  const placementAt = (y: number) => ({
    position: new THREE.Vector3(4, y, -7),
    lookAt: new THREE.Vector3(0, 1.2, 0),
  });

  it('lifts a camera that has ended up under the ground, and leaves a clear one alone', () => {
    const sunk = clampPlacementAboveGround(placementAt(-3), () => 2, 0.6);
    expect(sunk.position.y).toBeCloseTo(2.6, 6);

    const clear = clampPlacementAboveGround(placementAt(9), () => 2, 0.6);
    expect(clear.position.y).toBeCloseTo(9, 6);
  });

  it('moves only the camera, never the shot: the look target is untouched', () => {
    const placement = placementAt(-3);
    const lookAt = placement.lookAt.clone();
    clampPlacementAboveGround(placement, () => 2, 0.6);
    expect(placement.lookAt).toEqual(lookAt);
    // ...and it does not slide the camera horizontally either.
    expect(placement.position.x).toBeCloseTo(4, 6);
    expect(placement.position.z).toBeCloseTo(-7, 6);
  });

  it('samples the surface under the camera, not under the body it is following', () => {
    const asked: Array<[number, number]> = [];
    clampPlacementAboveGround(placementAt(0), (x, z) => { asked.push([x, z]); return 0; }, 0.6);
    expect(asked).toEqual([[4, -7]]);
  });

  it('reads the deck a bridge puts underfoot, not just the terrain below it', () => {
    // The sampler the runtime injects answers with the road profile where one covers the
    // point, which is what keeps the camera on top of a deck rather than under it.
    const deckHeight = 6.4;
    const onDeck = clampPlacementAboveGround(placementAt(5), () => deckHeight, 0.6);
    expect(onDeck.position.y).toBeCloseTo(deckHeight + 0.6, 6);
  });
});

describe('resolveBoomOcclusion', () => {
  const lookAt = at(0, 1.2, 0);
  const boom = () => at(0, 1.2, -16);
  /** A wall across the boom (the plane z = -distance), or none. */
  const wallAt = (distance: number | null): BoomCaster => (origin, direction, max) => {
    if (distance === null || direction.z >= -1e-9) return null;
    const hit = (origin.z + distance) / -direction.z;
    return hit <= max ? hit : null;
  };

  it('pulls the camera in front of a wall in the same frame', () => {
    const state = createBoomOcclusionState();
    const position = resolveBoomOcclusion(lookAt, boom(), wallAt(5), state, 1 / 60);
    expect(position.distanceTo(lookAt)).toBeCloseTo(4.65, 6);
    // Still on the same line, behind the subject.
    expect(position.x).toBeCloseTo(0, 9);
    expect(position.z).toBeLessThan(0);
  });

  it('leaves the camera exactly where it was with nothing in the way', () => {
    const state = createBoomOcclusionState();
    const position = resolveBoomOcclusion(lookAt, boom(), wallAt(null), state, 1 / 60);
    expect(position.distanceTo(boom())).toBe(0);
    expect(state.limit).toBe(Infinity);
  });

  it('lets the boom back out slowly once the wall is gone, so a gap does not pump it', () => {
    const state = createBoomOcclusionState();
    resolveBoomOcclusion(lookAt, boom(), wallAt(5), state, 1 / 60);
    const lengthAfter = (seconds: number) => {
      let position = boom();
      for (let t = 0; t < seconds - 1e-9; t += 1 / 60) {
        position = resolveBoomOcclusion(lookAt, boom(), wallAt(null), state, 1 / 60);
      }
      return position.distanceTo(lookAt);
    };
    // A tenth of a second after the wall: still most of the way in.
    expect(lengthAfter(0.1)).toBeLessThan(7);
    const pulled = 4.65;
    // 1.8s in all, three time constants.
    const recovered = (lengthAfter(1.7) - pulled) / (16 - pulled);
    expect(recovered).toBeGreaterThan(0.94);
    expect(recovered).toBeLessThan(0.97);
  });

  it('lets out at the same rate at 30 and 144 fps', () => {
    const release = (fps: number) => {
      const state = createBoomOcclusionState();
      resolveBoomOcclusion(lookAt, boom(), wallAt(5), state, 1 / fps);
      let position = boom();
      for (let frame = 0; frame < fps; frame += 1) {
        position = resolveBoomOcclusion(lookAt, boom(), wallAt(null), state, 1 / fps);
      }
      return position;
    };
    expect(release(30).distanceTo(release(144))).toBeLessThan(0.01);
  });

  it('never pulls in past the minimum boom, and lifts a boom it has had to shorten', () => {
    const state = createBoomOcclusionState();
    const start = at(0, 1.2 + 16 * Math.sin(0.2), -16 * Math.cos(0.2));
    const position = resolveBoomOcclusion(lookAt, start, wallAt(0.4), state, 1 / 60);
    const offset = position.clone().sub(lookAt);
    expect(offset.length()).toBeCloseTo(MIN_OCCLUDED_BOOM, 6);
    const elevation = Math.atan2(offset.y, Math.hypot(offset.x, offset.z));
    expect(THREE.MathUtils.radToDeg(elevation - 0.2)).toBeCloseTo(15, 6);
  });

  it('takes the nearest of its three rays, so a gap narrower than the camera is not threaded', () => {
    const state = createBoomOcclusionState();
    // Only the ray to one side meets the corner of a building.
    const corner: BoomCaster = (_origin, direction, max) => (direction.x > 1e-3 ? Math.min(7, max) : null);
    const position = resolveBoomOcclusion(lookAt, boom(), corner, state, 1 / 60);
    // 7m along a ray fanned 0.4m out over 16m is a hair under 7m along the boom.
    const fanned = Math.hypot(16, 0.4);
    expect(position.distanceTo(lookAt)).toBeCloseTo((7 / fanned) * 16 - 0.35, 6);
  });

  it('casts every ray from the subject, so a facade it walks along is not a wall behind it', () => {
    // A building whose face runs along the boom 0.3m to the subject's right. A ray
    // started inside it reports where it leaves, 6m back; one from the subject never
    // enters it.
    const facade: BoomCaster = (origin, _direction, max) => (origin.x > 0.3 ? Math.min(6, max) : null);
    const state = createBoomOcclusionState();
    const position = resolveBoomOcclusion(lookAt, boom(), facade, state, 1 / 60);
    expect(position.distanceTo(boom())).toBe(0);
  });

  it('pulls in the eased camera, not just its target, when the swing crosses a wall', () => {
    // A wall along x = 3. The chase target directly behind is clear of it, but the camera
    // is swinging round from out at x = 8 on the far side.
    const wall: BoomCaster = (origin, direction, max) => {
      if (direction.x <= 1e-9) return null;
      const distance = (3 - origin.x) / direction.x;
      return distance >= 0 && distance <= max ? distance : null;
    };
    const target = resolveCameraPlacement('chase', FOOT_RIG, at(0, 0, 0), NORTH);
    expect(wall(target.lookAt, target.position.clone().sub(target.lookAt).normalize(), 20)).toBeNull();
    const camera = { position: at(8, 3.4, 0), quaternion: new THREE.Quaternion() };
    camera.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().lookAt(camera.position, target.lookAt, new THREE.Vector3(0, 1, 0)),
    );
    const pose = stepFollowCamera(createFollowCameraState(), {
      key: 'person', anchor: at(0, 0, 0), frameYaw: 0, target, dt: 1 / 60, tau: 0.45, anchorTau: 0.15,
    }, camera, createFollowCameraPose());
    expect(pose.position.x).toBeGreaterThan(3);
    resolveBoomOcclusion(pose.lookAt, pose.position, wall, createBoomOcclusionState(), 1 / 60);
    expect(pose.position.x).toBeLessThan(3);
  });
});
