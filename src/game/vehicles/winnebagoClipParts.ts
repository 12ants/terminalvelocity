/**
 * The Winnebago's one clip, taken apart.
 *
 * "Take 001" is a 1.5s showcase: the front wheels steer, the steering wheel turns, the
 * side door swings open and the three interior doors open, all at once. Played as a clip
 * it is a demo; here each track becomes a part that is posed at a fraction of its own
 * travel by whatever in the game it stands for, so the artist's hinges, axes and angles
 * are kept and only the timing is the game's.
 *
 * Posing is a pure function of the fraction, never an accumulation, so a part looks the
 * same however many ticks it took to get there.
 */
import * as THREE from 'three';

export interface ClipPart {
  node: THREE.Object3D;
  /** 'quaternion' or 'position': the one property this part's track moves. */
  property: 'quaternion' | 'position';
  /** The track's first and last key times, seconds: the fraction's 0 and 1. */
  start: number;
  end: number;
  interpolant: THREE.Interpolant;
  /** The pose at fraction 0, which is the node as the model was authored. */
  rest: THREE.Quaternion | THREE.Vector3;
}

/** The name the GLB gave a node. GLTFLoader renames a node whose name another already
 * has (`Cylinder009` and its mesh child share one), and keeps the original here. */
export function sourceName(node: THREE.Object3D): string {
  return typeof node.userData.name === 'string' ? node.userData.name : node.name;
}

/**
 * The parts of `clip` that move nodes under `root`, by the source name of the node each
 * moves. A track is matched to its node the way the mixer would (by the name in the
 * track), not by searching for a source name, because two nodes share each one.
 */
export function splitClip(clip: THREE.AnimationClip, root: THREE.Object3D): Map<string, ClipPart> {
  const parts = new Map<string, ClipPart>();
  for (const track of clip.tracks) {
    const parsed = THREE.PropertyBinding.parseTrackName(track.name);
    const property = parsed.propertyName;
    if (property !== 'quaternion' && property !== 'position') continue;
    const node = THREE.PropertyBinding.findNode(root, parsed.nodeName) as THREE.Object3D | null;
    if (!node || track.times.length === 0) continue;
    const start = track.times[0];
    const end = track.times[track.times.length - 1];
    // Its own result buffer per part: the default is shared by every interpolant made
    // from the track, and two vehicles pose the same track.
    // (`createInterpolant` is set per instance by `setInterpolation`, which is why the
    // type declarations do not list it.)
    const interpolant = (track as unknown as { createInterpolant(result: Float32Array): THREE.Interpolant })
      .createInterpolant(new Float32Array(track.getValueSize()));
    const rest = property === 'quaternion'
      ? new THREE.Quaternion().fromArray(interpolant.evaluate(start) as ArrayLike<number>)
      : new THREE.Vector3().fromArray(interpolant.evaluate(start) as ArrayLike<number>);
    parts.set(sourceName(node), { node, property, start, end, interpolant, rest });
  }
  return parts;
}

/**
 * Poses a part `fraction` of the way through its travel, 0 to 1. `mirrored` poses it the
 * same distance the other way from rest, for a part the clip only moves one way (the
 * steering wheel is only ever turned left in it).
 */
export function poseClipPart(part: ClipPart, fraction: number, mirrored = false): void {
  const t = part.start + THREE.MathUtils.clamp(fraction, 0, 1) * (part.end - part.start);
  const value = part.interpolant.evaluate(t) as ArrayLike<number>;
  if (part.property === 'quaternion') {
    const rest = part.rest as THREE.Quaternion;
    _sample.fromArray(value);
    // rest * (rest^-1 * sample)^-1: the same turn about the same local axis, reversed.
    if (mirrored) _sample.copy(_scratch.copy(_sample).invert().premultiply(rest).multiply(rest));
    part.node.quaternion.copy(_sample).normalize();
  } else {
    const rest = part.rest as THREE.Vector3;
    _offset.fromArray(value);
    if (mirrored) _offset.sub(rest).negate().add(rest);
    part.node.position.copy(_offset);
  }
}

const _sample = new THREE.Quaternion();
const _scratch = new THREE.Quaternion();
const _offset = new THREE.Vector3();
