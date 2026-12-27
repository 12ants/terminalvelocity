/**
 * What the camera sees, for whatever picks out the part of the world to draw by it.
 *
 * Picking is a walk over thousands of things and an upload, so it is done again only once the
 * camera has turned or moved far enough, or the fog has changed, and with a margin that lasts
 * past then: what was picked for a view is good until it is outgrown, so the picking can be
 * spread over the frames between.
 */
import { hypot3 } from '@/world/hypot';
import * as THREE from 'three';

/** How far the camera turns, radians, or moves, metres, before there is another view, and
 * before what was picked for one is outgrown. A lens that widens, as it does all the while a
 * vehicle gathers speed, counts as a turn: it moves the sides of the view no other way. */
const NEXT_TURN = 7 * Math.PI / 180;
const NEXT_MOVE = 8;
const VIEW_TURN = 12 * Math.PI / 180;
export const VIEW_MOVE = 16;
/** How much the fog changes before there is another view. */
const FOG_CHANGE = 0.05;
/** The margin round the view that lasts until it is outgrown: metres for the move, and a share
 * of the distance for the turn. */
const MARGIN = VIEW_MOVE + 4;
const MARGIN_PER_METER = 0.22;

interface Pose {
  view: number;
  at: THREE.Vector3;
  back: THREE.Vector3;
  /** Half the angle the camera sees across and up. */
  across: number;
  up: number;
  depth: number;
}

export interface ViewWatch {
  /** Looks through `camera`, into fog that is opaque from a view depth of `opaque`. The
   * number of the view: another one when what is picked by it had better be picked again. */
  look(camera: THREE.Camera, opaque: number): number;
  /** Whether what was picked for `view` may lack something the camera now sees. */
  outgrown(view: number): boolean;
  /** Whether any of a box, given by its middle and half its size, may be in view before
   * the view is outgrown. */
  sees(x: number, y: number, z: number, halfX: number, halfY: number, halfZ: number): boolean;
  /** Whether any of a box may come within `reach` metres before the view is outgrown. */
  within(reach: number, x: number, y: number, z: number, halfX: number, halfY: number, halfZ: number): boolean;
}

export function createViewWatch(): ViewWatch {
  /** The latest view, and those before it that something may still be picked for. */
  let pose: Pose = { view: 0, at: new THREE.Vector3(Infinity, 0, 0), back: new THREE.Vector3(), across: 0, up: 0, depth: -1 };
  let past: Pose[] = [];
  const frustum = new THREE.Frustum();
  /** The side planes of the frustum and the fog's: a, b, c, d each. The near and far planes
   * cut nothing the fog and the sides leave. */
  const planes = new Float64Array(5 * 4);

  const isWithin = (from: Pose, move: number, turn: number): boolean =>
    _back.angleTo(from.back) + Math.max(0, _across - from.across, _up - from.up) < turn
    && _at.distanceTo(from.at) < move
    && (_depth === from.depth || Math.abs(_depth - from.depth) < from.depth * FOG_CHANGE);

  return {
    look(camera, opaque) {
      _at.setFromMatrixPosition(camera.matrixWorld);
      _back.setFromMatrixColumn(camera.matrixWorld, 2).normalize();
      const { elements } = camera.projectionMatrix;
      _across = Math.atan(1 / elements[0]);
      _up = Math.atan(1 / elements[5]);
      _depth = opaque;
      // A view outgrown stays so: turned back to, it is another.
      past = past.filter((from) => isWithin(from, VIEW_MOVE, VIEW_TURN));
      // One far wider than the lens still does, but has much picked for it that is not seen.
      const narrowed = Math.max(pose.across - _across, pose.up - _up) > NEXT_TURN;
      if (pose.view && !narrowed && isWithin(pose, NEXT_MOVE, NEXT_TURN)) return pose.view;
      if (pose.view && isWithin(pose, VIEW_MOVE, VIEW_TURN)) past.push(pose);
      const { at, back } = pose = { view: pose.view + 1, at: _at.clone(), back: _back.clone(), across: _across, up: _up, depth: opaque };
      frustum.setFromProjectionMatrix(
        _viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth,
      );
      for (let side = 0; side < 4; side += 1) {
        const { normal, constant } = frustum.planes[side];
        planes.set([normal.x, normal.y, normal.z, constant], side * 4);
      }
      // The camera looks down its own -Z. With no fog, no plane at all.
      if (Number.isFinite(opaque)) planes.set([back.x, back.y, back.z, opaque * (1 + FOG_CHANGE) - back.dot(at)], 16);
      else planes.fill(0, 16);
      return pose.view;
    },
    outgrown: (view) => view !== pose.view && !past.some((from) => from.view === view),
    sees(x, y, z, halfX, halfY, halfZ) {
      const margin = MARGIN + MARGIN_PER_METER * hypot3(x - pose.at.x, y - pose.at.y, z - pose.at.z);
      for (let plane = 0; plane < 20; plane += 4) {
        const a = planes[plane];
        const b = planes[plane + 1];
        const c = planes[plane + 2];
        if (a * x + b * y + c * z + planes[plane + 3]
          + Math.abs(a) * halfX + Math.abs(b) * halfY + Math.abs(c) * halfZ < -margin) return false;
      }
      return true;
    },
    within(reach, x, y, z, halfX, halfY, halfZ) {
      const awayX = Math.max(0, Math.abs(x - pose.at.x) - halfX);
      const awayY = Math.max(0, Math.abs(y - pose.at.y) - halfY);
      const awayZ = Math.max(0, Math.abs(z - pose.at.z) - halfZ);
      return awayX * awayX + awayY * awayY + awayZ * awayZ < (reach + VIEW_MOVE) ** 2;
    },
  };
}

const _at = new THREE.Vector3();
const _back = new THREE.Vector3();
const _viewProjection = new THREE.Matrix4();
let _across = 0;
let _up = 0;
let _depth = 0;
