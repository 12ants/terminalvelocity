/**
 * The bridge between the world's instanced street furniture and the physics bodies that
 * can knock it over.
 *
 * Everything standing on a pavement here — lamp posts, trees, signal heads, post boxes,
 * shelters — is drawn as instances inside a handful of InstancedMeshes, because that is
 * the only way a district's worth of it costs a handful of draw calls. The catch is that
 * an instance has no object to move: it is sixteen floats in a shared buffer.
 *
 * So each generator registers, per item it places, the (mesh, instance) pairs that make
 * it up, together with the transform it was placed at. `finalize` then measures each
 * part's placement *relative to the item as a whole*, which is what turns a scattered set
 * of instance matrices back into a rigid object: from then on the item can be given any
 * position and orientation and every part follows, still drawn from the same instanced
 * batch it always was. A lamp post lying in the gutter is the same draw call as one
 * standing up.
 */
import * as THREE from 'three';
import type { Collider } from '@/physics/types';
import type { PropKind } from './propProfiles';

/** One instance inside one InstancedMesh, and where it sits within its prop. */
interface PropPart {
  mesh: THREE.InstancedMesh;
  index: number;
  /** The part's placement in the prop's own frame, including any scale it was given. */
  local: THREE.Matrix4;
}

/**
 * One of the pieces a prop breaks into once it is knocked loose (propLayer.ts): which of
 * its instances go with it, where its centre of mass is, and what it collides as. Named by
 * mesh and slot rather than by instance, because the generators that know what a lamp is
 * made of do not know where in the batch its instances landed.
 */
export interface PropPieceSpec {
  name: string;
  /** Mesh names, and the slot within the item where a mesh holds more than one of it. */
  parts: ReadonlyArray<{ mesh: string; slot?: number }>;
  /** Centre of mass in the prop's frame. The engine turns a loose body about its own
   * origin, so a piece whose origin sat at the prop's base spun round the wrong point. */
  origin: THREE.Vector3;
  /** In the piece's own frame, round its origin. */
  colliders: Collider[];
  /** Left where it stands, drawn only and with no body: a lamp's base. */
  stays?: boolean;
  /** How hard it is thrown off at the split: m/s on along the whole prop's motion, m/s
   * up, and rad/s of tumble over that motion. */
  kick?: { along: number; up: number; spin: number };
}

export interface PropPiece {
  id: string;
  /** Each part's placement relative to the piece's origin. */
  parts: PropPart[];
  origin: THREE.Vector3;
  colliders: Collider[];
  stays: boolean;
  kick: { along: number; up: number; spin: number };
}

export interface WorldProp {
  id: string;
  kind: PropKind;
  /** Ground-level origin the prop was placed at. */
  position: THREE.Vector3;
  yaw: number;
  /** Physics collision frame, in the prop's own frame with y=0 at its base. */
  colliders: Collider[];
  parts: PropPart[];
  /** What it breaks into once knocked loose; absent, it goes over in one piece. */
  pieces?: PropPiece[];
}

export interface PropEntry {
  id: string;
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  colliders: Collider[];
  /** `slot` is the part's place among its item's instances in that mesh, which is what a
   * piece spec names it by. */
  parts: Array<{ mesh: THREE.InstancedMesh; index: number; slot?: number }>;
  pieces?: PropPieceSpec[];
}

interface PropRegistry {
  add(entry: PropEntry): void;
  /** Resolves every part's local placement. Call once, after all instance matrices for
   * the batch have been written. */
  finalize(): WorldProp[];
}

export function createPropRegistry(): PropRegistry {
  const entries: PropEntry[] = [];
  return {
    add(entry) {
      entries.push(entry);
    },
    finalize() {
      const props: WorldProp[] = [];
      const base = new THREE.Matrix4();
      const inverse = new THREE.Matrix4();
      const instance = new THREE.Matrix4();
      const quaternion = new THREE.Quaternion();
      const scale = new THREE.Vector3(1, 1, 1);
      for (const entry of entries) {
        const position = new THREE.Vector3(entry.x, entry.y, entry.z);
        quaternion.setFromAxisAngle(_up, entry.yaw);
        base.compose(position, quaternion, scale);
        inverse.copy(base).invert();
        const parts: PropPart[] = [];
        for (const part of entry.parts) {
          part.mesh.getMatrixAt(part.index, instance);
          parts.push({
            mesh: part.mesh,
            index: part.index,
            local: new THREE.Matrix4().multiplyMatrices(inverse, instance),
          });
        }
        props.push({
          id: entry.id,
          kind: entry.kind,
          position,
          yaw: entry.yaw,
          colliders: entry.colliders,
          parts,
          ...(entry.pieces ? { pieces: resolvePieces(entry, parts) } : {}),
        });
      }
      return props;
    },
  };
}

/** Each spec's parts, out of the entry's own, measured from the piece's origin. */
function resolvePieces(entry: PropEntry, parts: readonly PropPart[]): PropPiece[] {
  const fromOrigin = new THREE.Matrix4();
  return (entry.pieces ?? []).map((spec) => {
    fromOrigin.makeTranslation(-spec.origin.x, -spec.origin.y, -spec.origin.z);
    const own: PropPart[] = [];
    entry.parts.forEach((part, at) => {
      const named = spec.parts.some((wanted) => wanted.mesh === part.mesh.name
        && (wanted.slot === undefined || wanted.slot === (part.slot ?? 0)));
      if (named) own.push({ mesh: part.mesh, index: part.index, local: new THREE.Matrix4().multiplyMatrices(fromOrigin, parts[at].local) });
    });
    return {
      id: spec.name,
      parts: own,
      origin: spec.origin.clone(),
      colliders: spec.colliders,
      stays: spec.stays ?? false,
      kick: spec.kick ?? { along: 0, up: 0, spin: 0 },
    };
  });
}

/** Bumped whenever a prop is drawn at a new pose: the props are part of the still city in
 * the sun's shadow cache (layeredShadowPasses.ts), which has to be redrawn when one moves. */
let posesMoved = 0;

/** How many times a prop or a piece of one has been drawn at a new pose. */
export function propPoseRevision(): number {
  return posesMoved;
}

/**
 * Redraws a prop at a new pose. Only the instances belonging to this prop are uploaded —
 * marking the whole matrix buffer dirty would push a five-thousand-tree batch to the GPU
 * every frame one tree happened to be falling over. At a `scale` of 0 it is not seen, and
 * keeps its place in the batch.
 */
export function applyPropTransform(
  prop: WorldProp,
  position: THREE.Vector3,
  quaternion: THREE.Quaternion,
  scale = 1,
): void {
  posesMoved += 1;
  _base.compose(position, quaternion, _scale.setScalar(scale));
  for (const part of prop.parts) {
    _world.multiplyMatrices(_base, part.local);
    part.mesh.setMatrixAt(part.index, _world);
    part.mesh.instanceMatrix.addUpdateRange(part.index * 16, 16);
    part.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Redraws one piece of a broken prop at its body's pose, as applyPropTransform does a
 * whole one. */
export function applyPieceTransform(
  piece: PropPiece,
  position: THREE.Vector3,
  quaternion: THREE.Quaternion,
  scale = 1,
): void {
  posesMoved += 1;
  _base.compose(position, quaternion, _scale.setScalar(scale));
  for (const part of piece.parts) {
    _world.multiplyMatrices(_base, part.local);
    part.mesh.setMatrixAt(part.index, _world);
    part.mesh.instanceMatrix.addUpdateRange(part.index * 16, 16);
    part.mesh.instanceMatrix.needsUpdate = true;
  }
}

const _up = new THREE.Vector3(0, 1, 0);
const _base = new THREE.Matrix4();
const _world = new THREE.Matrix4();
const _scale = new THREE.Vector3();
