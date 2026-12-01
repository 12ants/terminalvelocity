/**
 * The CRT TV as one thing the runtime can place: the model, the clip on its screen, and a
 * dynamic box body that a shot knocks about and that lies where it fell, still playing.
 *
 * The sedan and the walker go over it rather than into it: the sedan's collision hull
 * starts 0.53 m up and the walker's sphere 0.43 m up, and the set is 0.43 m tall. Kept so
 * on purpose (2026-11-29): a small TV on the ground, not one raised on a stand to be hit.
 *
 * Deliberately not a world prop (no `propId`, no `propKind`): those are rebuilt with the
 * world and remembered by mapped id, and this one belongs to the sedan it was put beside.
 */
import * as THREE from 'three';
import { collideBodies } from '@/physics/collision';
import { createBody, updateBodyDerived, type RigidBody } from '@/physics/rigidBody';
import { aabbOverlaps, CATEGORY_ALL, CATEGORY_PROPS } from '@/physics/types';
import { createCrtTelevisionModel, CRT_TV_SIZE } from './crtTelevisionModel';
import { createCrtVideo, CRT_CLIP_URL, type CrtVideo } from './crtTelevisionVideo';

/** A 14-inch set's weight, so what does reach it (a shot, a low body) moves it as much as
 * it would move the real thing. */
const MASS = 18;
/** Set down this far over the ground, so it settles onto it instead of starting in it. */
const SET_DOWN_CLEARANCE = 0.01;
/** Overlap with something solid past which a spot is taken: the solver answers a TV set
 * down inside a post or a car by shoving it out, over or through. The same tolerance the
 * walker's exit from a vehicle is held to (gtaVehicleExit.ts). */
const FIT_TOLERANCE = 0.015;

export interface CrtTelevision {
  group: THREE.Group;
  body: RigidBody;
  /** Stands it on `groundY` at (x, z), its screen facing `yaw`, at rest. */
  place(x: number, groundY: number, z: number, yaw: number): void;
  /** Whether it could stand at that spot without overlapping any of `bodies` but those
   * in `ignore`: its own body at the pose `place` would give it. */
  fitsAt(bodies: readonly RigidBody[], x: number, groundY: number, z: number, yaw: number, ignore: readonly RigidBody[]): boolean;
  /** Copies the body's pose onto the model. Once per physics tick. */
  sync(): void;
  dispose(): void;
}

const _up = new THREE.Vector3(0, 1, 0);

export function createCrtTelevision(video: CrtVideo = createCrtVideo(CRT_CLIP_URL)): CrtTelevision {
  const model = createCrtTelevisionModel(video.texture);
  const body = createBody({
    id: 'crt-television',
    type: 'dynamic',
    mass: MASS,
    friction: 0.8,
    colliders: [{
      shape: {
        kind: 'box',
        halfExtents: new THREE.Vector3(CRT_TV_SIZE.width / 2, CRT_TV_SIZE.height / 2, CRT_TV_SIZE.depth / 2),
      },
      offset: new THREE.Vector3(),
      rotation: new THREE.Quaternion(),
    }],
    userData: { kind: 'crt-television', category: CATEGORY_PROPS, mask: CATEGORY_ALL },
  });

  const restPose = (x: number, groundY: number, z: number, yaw: number, into: RigidBody) => {
    into.position.set(x, groundY + CRT_TV_SIZE.height / 2 + SET_DOWN_CLEARANCE, z);
    into.quaternion.setFromAxisAngle(_up, yaw);
  };
  const probe = createBody({ id: 'crt-television-probe', type: 'static', colliders: body.colliders });

  const sync = () => {
    model.group.position.copy(body.position);
    model.group.quaternion.copy(body.quaternion);
  };

  return {
    group: model.group,
    body,
    place(x, groundY, z, yaw) {
      restPose(x, groundY, z, yaw, body);
      body.linearVelocity.set(0, 0, 0);
      body.angularVelocity.set(0, 0, 0);
      body.sleeping = false;
      body.sleepTimer = 0;
      sync();
    },
    fitsAt(bodies, x, groundY, z, yaw, ignore) {
      restPose(x, groundY, z, yaw, probe);
      updateBodyDerived(probe);
      for (const other of bodies) {
        if (ignore.includes(other) || !aabbOverlaps(probe.aabb, other.aabb)) continue;
        const contacts: Parameters<typeof collideBodies>[2] = [];
        collideBodies(probe, other, contacts);
        if (contacts.some((contact) => contact.points.some((point) => point.penetration > FIT_TOLERANCE))) return false;
      }
      return true;
    },
    sync,
    dispose() {
      model.dispose();
      video.dispose();
    },
  };
}
