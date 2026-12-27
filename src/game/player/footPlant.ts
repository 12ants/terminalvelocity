/**
 * Keeps a character's soles on the ground it stands on.
 *
 * The model is stood with its feet on its origin in the pose it was modelled in, straight-legged
 * (boxmanModel.ts). Its clips were made for another body: standing at ease, the knees bend and
 * the soles go three to five centimetres under the ground. No one height is right for a whole
 * clip, so each tick the body is lifted by as much as its lowest sole is under, and never let
 * down: a running foot is meant to leave the ground.
 */
import * as THREE from 'three';

/** The part of the body's height, from the bottom, that a sole is in. */
const SOLE_SHARE = 0.03;
/** How fast the lift goes once the feet leave the ground, seconds. */
const LIFT_FADE = 0.1;
/** More than this is a pose lying down or rolling, which goes about the hips, not the feet. */
const MOST_LIFT = 0.12;

export interface FootPlant {
  /** After the clips have moved the skeleton: `standing`, whether its feet are on the ground. */
  update(standing: boolean, dt: number): void;
}

interface Sole {
  mesh: THREE.SkinnedMesh;
  vertex: number;
}

/** The outermost of the lowest vertices of each foot, eight ways round: the sole's outline. */
function findSoles(group: THREE.Object3D): Sole[] {
  const found = new Map<string, { sole: Sole; reach: number }>();
  const lowest = new THREE.Box3().setFromObject(group, true);
  const top = lowest.min.y + (lowest.max.y - lowest.min.y) * SOLE_SHARE;
  const middle = (lowest.min.x + lowest.max.x) / 2;
  const point = new THREE.Vector3();
  const low: Array<{ sole: Sole; x: number; z: number; foot: number }> = [];
  group.traverse((object) => {
    if (!(object instanceof THREE.SkinnedMesh)) return;
    for (let vertex = 0; vertex < object.geometry.attributes.position.count; vertex += 1) {
      object.getVertexPosition(vertex, point).applyMatrix4(object.matrixWorld);
      if (point.y <= top) low.push({ sole: { mesh: object, vertex }, x: point.x, z: point.z, foot: point.x < middle ? 0 : 1 });
    }
  });
  for (const { sole, x, z, foot } of low) {
    for (let way = 0; way < 8; way += 1) {
      const angle = (way * Math.PI) / 4;
      const reach = x * Math.cos(angle) + z * Math.sin(angle);
      const key = `${foot}:${way}`;
      const best = found.get(key);
      if (!best || reach > best.reach) found.set(key, { sole, reach });
    }
  }
  const soles = new Map<string, Sole>();
  for (const { sole } of found.values()) soles.set(`${sole.mesh.id}:${sole.vertex}`, sole);
  return [...soles.values()];
}

/** Every matrix under `group` as it is now. Not updateWorldMatrix alone: a skinned mesh keeps its
 * bind matrix in step in updateMatrixWorld only, and without it a vertex comes out moved twice. */
function settle(group: THREE.Object3D): void {
  group.updateWorldMatrix(true, false);
  group.updateMatrixWorld(true);
}

/** `character` is what is lifted, in `group`, whose origin is on the ground. Made while the
 * skeleton is in the pose it was modelled in. */
export function createFootPlant(group: THREE.Object3D, character: THREE.Object3D): FootPlant {
  settle(group);
  const soles = findSoles(group);
  const base = character.position.y;
  const point = new THREE.Vector3();
  const origin = new THREE.Vector3();
  const size = new THREE.Vector3();
  let lift = 0;
  return {
    update(standing, dt) {
      if (!soles.length) return;
      if (!standing) {
        lift *= Math.exp(-dt / LIFT_FADE);
      } else {
        character.position.y = base;
        settle(group);
        let lowest = Infinity;
        for (const { mesh, vertex } of soles) {
          lowest = Math.min(lowest, mesh.getVertexPosition(vertex, point).applyMatrix4(mesh.matrixWorld).y);
        }
        // The walker shrinks into the ball and grows out of it: in its own metres.
        const scale = group.getWorldScale(size).y;
        const under = scale > 1e-3 ? (origin.setFromMatrixPosition(group.matrixWorld).y - lowest) / scale : 0;
        lift = Math.min(MOST_LIFT, Math.max(0, under));
      }
      character.position.y = base + lift;
    },
  };
}
