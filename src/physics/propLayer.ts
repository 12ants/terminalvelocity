/**
 * Gives the world's street furniture a physical presence, and puts what happens to it
 * back on screen.
 *
 * Two things this layer is careful about:
 *
 * **Only what is near matters.** A streamed snapshot can hold nine thousand trees. All of
 * them get a collision frame in principle, but a body is only created for the ones inside
 * a radius of wherever the player is, and the set is recomputed only once the player has
 * actually moved a meaningful distance. Simulating a forest six hundred metres away that
 * nothing can reach is pure cost.
 *
 * **A prop that has been knocked over must stay knocked over.** Its pose is remembered by
 * id, so driving away and back — which rebuilds bodies, and can rebuild the rendered
 * world entirely — finds the post still lying where it was left rather than standing
 * innocently back up.
 */
import * as THREE from 'three';
import { createBody, type RigidBody } from './rigidBody';
import { propHitColliders, propProfile, type PropKind } from '@/world/props/propProfiles';
import { CATEGORY_ALL, CATEGORY_PROPS } from './types';
import type { PhysicsWorld } from './world';
import { applyPieceTransform, applyPropTransform, type PropPiece, type WorldProp } from '@/world/props/propRegistry';

interface PropLayerOptions {
  /** Radius around the focus point within which props are given bodies. */
  activeRadius?: number;
  /** How far the focus must move before the active set is recomputed. */
  refreshDistance?: number;
  /** Ceiling on simultaneous prop bodies, nearest first. */
  maxBodies?: number;
  /** Fired once when a standing prop is knocked loose, before pieces split. */
  onBreak?: (propId: string, kind: PropKind) => void;
}

export interface PropLayer {
  /** Adopts a new set of props — call whenever the rendered world is rebuilt. */
  setProps(props: WorldProp[]): void;
  /** Rebuilds the active body set if `focus` has moved far enough. Cheap otherwise. */
  update(focus: THREE.Vector3): void;
  /** Pushes every disturbed prop's pose back into its instanced meshes. Once per frame. */
  sync(): void;
  /** How many props have been knocked over this session. */
  dislodgedCount(): number;
  dispose(): void;
}

const PROP_LAYER = 'props';

/** Poses are remembered by prop id, which the world generators derive from stable OSM
 * ids and placement indices — so the same post box is the same prop across rebuilds. */
interface DislodgedPose {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** The body moving it, kept while it sleeps: a car driving into a post lying in the
   * road wakes it, and a body let go of at its first sleep was pushed along undrawn. */
  body: RigidBody | null;
  /** Drawn where it fell asleep: nothing to write again until it wakes. */
  asleep?: boolean;
}

/** Writes a loose body's pose into what remembers it and, through `draw`, onto its
 * instances: every frame while it moves, once more as it falls asleep, and not again until
 * something wakes it. */
function followBody(pose: DislodgedPose, draw: (body: RigidBody) => void): void {
  const body = pose.body;
  if (!body || (body.sleeping && pose.asleep)) return;
  pose.position.copy(body.position);
  pose.quaternion.copy(body.quaternion);
  draw(body);
  pose.asleep = body.sleeping;
}

/** A piece of a broken prop: where it lies, and the body still moving it, as DislodgedPose
 * is for a whole one. `piece` is the one drawn in the current world's meshes. */
interface PiecePose extends DislodgedPose {
  piece: PropPiece;
}

/** Horizontal speed under which a struck prop counts as not going anywhere, and its pieces
 * are thrown along its own +x instead. */
const KICK_MIN_SPEED = 0.5;

export function createPropLayer(world: PhysicsWorld, options: PropLayerOptions = {}): PropLayer {
  const activeRadius = options.activeRadius ?? 220;
  const refreshDistance = options.refreshDistance ?? 45;
  // Railing sections are props too (registerWorldProps.ts' railingProps), and a bridge
  // beside the street brings a few hundred of them: at 900 the nearest lamps lost out.
  const maxBodies = options.maxBodies ?? 1600;

  let props: WorldProp[] = [];
  const active = new Map<string, { prop: WorldProp; body: RigidBody }>();
  const dislodged = new Map<string, DislodgedPose>();
  /** Props that came apart, by id, and each piece's pose by `${prop}#${piece}`. */
  const broken = new Set<string>();
  const piecePoses = new Map<string, PiecePose>();
  /** Struck loose since the last sync, waiting to come apart. Split there rather than in
   * the listener, which runs inside the step between finding contacts and solving them: the
   * whole prop takes the blow that step, and its pieces leave with what it was given. */
  const pendingSplits: Array<{ prop: WorldProp; body: RigidBody }> = [];
  const lastFocus = new THREE.Vector3(Infinity, 0, Infinity);
  let disposed = false;

  world.onDislodge((body) => {
    const id = body.userData.propId;
    if (typeof id !== 'string') return;
    const entry = active.get(id);
    const kind = entry?.prop.kind ?? (body.userData.propKind as PropKind | undefined);
    if (kind) options.onBreak?.(id, kind);
    if (entry && entry.body === body && entry.prop.pieces?.some((piece) => !piece.stays)) {
      pendingSplits.push({ prop: entry.prop, body });
      return;
    }
    dislodged.set(id, {
      position: body.position.clone(),
      quaternion: body.quaternion.clone(),
      body,
    });
  });

  const pieceBody = (prop: WorldProp, piece: PropPiece, position: THREE.Vector3, quaternion: THREE.Quaternion): RigidBody => {
    const profile = propProfile(prop.kind, piece.colliders);
    const key = `${prop.id}#${piece.id}`;
    return createBody({
      id: `prop:${key}`,
      type: 'dynamic',
      mass: profile.mass,
      colliders: piece.colliders,
      position,
      quaternion,
      friction: profile.friction,
      restitution: profile.restitution,
      userData: {
        layer: PROP_LAYER,
        propId: key,
        propKind: prop.kind,
        mass: profile.mass,
        category: CATEGORY_PROPS,
        mask: CATEGORY_ALL,
      },
    });
  };

  /**
   * Swaps a prop struck loose for its pieces: the ones that stay are drawn back where the
   * prop stood, and each of the others leaves at the pose the whole had, moving as that
   * point of the whole was (v + w x r), thrown on by its kick.
   */
  const split = (prop: WorldProp, whole: RigidBody) => {
    world.removeBody(whole);
    if (active.get(prop.id)?.body === whole) active.delete(prop.id);
    broken.add(prop.id);
    dislodged.delete(prop.id);
    const standing = _standing.setFromAxisAngle(_up, prop.yaw);
    const along = _along.set(whole.linearVelocity.x, 0, whole.linearVelocity.z);
    if (along.length() < KICK_MIN_SPEED) along.set(1, 0, 0).applyQuaternion(standing);
    along.normalize();
    const tumble = _tumble.crossVectors(_up, along);
    for (const piece of prop.pieces ?? []) {
      if (piece.stays) {
        applyPieceTransform(piece, _at.copy(piece.origin).applyQuaternion(standing).add(prop.position), standing);
        continue;
      }
      const arm = _arm.copy(piece.origin).applyQuaternion(whole.quaternion);
      const position = arm.clone().add(whole.position);
      const body = pieceBody(prop, piece, position, whole.quaternion);
      body.linearVelocity.copy(whole.angularVelocity).cross(arm).add(whole.linearVelocity)
        .addScaledVector(along, piece.kick.along)
        .addScaledVector(_up, piece.kick.up);
      body.angularVelocity.copy(whole.angularVelocity).addScaledVector(tumble, piece.kick.spin);
      world.addBody(body);
      piecePoses.set(`${prop.id}#${piece.id}`, { piece, position: body.position.clone(), quaternion: body.quaternion.clone(), body });
      applyPieceTransform(piece, body.position, body.quaternion);
    }
  };

  const clearBodies = () => {
    // One reverse pass over the world's body list rather than an indexOf-and-splice per
    // body: with 900 props active, the per-body form is a quarter of a million
    // comparisons plus 900 array shifts, all landing in the single frame that a refresh
    // happens to fall on.
    world.removeLayer(PROP_LAYER);
    active.clear();
  };

  const bodyFor = (prop: WorldProp): RigidBody => {
    const profile = propProfile(prop.kind, prop.colliders);
    const remembered = dislodged.get(prop.id);
    // Standing, it is hit by its widened hitbox; loose, it lies on what is drawn. A post
    // knocked over on its hitbox floated a hand's breadth over the road.
    const hit = remembered ? prop.colliders : propHitColliders(prop.kind, prop.colliders);
    const body = createBody({
      id: `prop:${prop.id}`,
      // A prop already knocked over comes back as what it became, not as what it was.
      type: remembered ? 'dynamic' : 'static',
      mass: profile.mass,
      colliders: hit,
      position: remembered ? remembered.position : prop.position,
      quaternion: remembered
        ? remembered.quaternion
        : new THREE.Quaternion().setFromAxisAngle(_up, prop.yaw),
      friction: profile.friction,
      restitution: profile.restitution,
      userData: {
        layer: PROP_LAYER,
        propId: prop.id,
        // What it is, for whatever has to know how much it takes to break (combat/health.ts).
        propKind: prop.kind,
        mass: profile.mass,
        looseColliders: hit === prop.colliders ? undefined : prop.colliders,
        // Masonry stays static; omitting the anchor disables breakaway promotion.
        anchorImpulse: prop.kind === 'fountain' ? undefined : profile.anchorImpulse,
        category: CATEGORY_PROPS,
        mask: CATEGORY_ALL,
        // Marks this prop as scalable by the pill's climb ability (task 3) — trees only;
        // street furniture is either too short to need climbing (mantled instead) or not
        // something a person should be able to shin up.
        climbable: prop.kind === 'tree',
      },
    });
    if (remembered) {
      remembered.body = body;
      remembered.asleep = false;
      // Restored already at rest; it must not re-enact its fall every time it is rebuilt.
      body.sleeping = true;
    }
    return body;
  };

  /** Before anything else reads the set: a split left waiting while a rebuilt world
   * landed stood the whole prop back up beside its own pieces. */
  const flushSplits = () => {
    for (const { prop, body } of pendingSplits) split(prop, body);
    pendingSplits.length = 0;
  };

  /** A broken prop in a rebuilt set: no whole body, its pieces back where they lie. One
   * still moving keeps its body, rather than being frozen asleep in mid-air. */
  const restorePieces = (prop: WorldProp) => {
    for (const piece of prop.pieces ?? []) {
      if (piece.stays) continue;
      const pose = piecePoses.get(`${prop.id}#${piece.id}`);
      if (!pose) continue;
      pose.piece = piece;
      let body = pose.body;
      if (!body || body.sleeping) {
        body = pieceBody(prop, piece, pose.position, pose.quaternion);
        body.sleeping = true;
        pose.body = body;
      }
      pose.asleep = false;
      world.addBody(body);
      applyPieceTransform(piece, body.position, body.quaternion);
    }
  };

  const rebuildActive = (focus: THREE.Vector3) => {
    clearBodies();
    const radiusSq = activeRadius * activeRadius;
    const candidates: Array<{ prop: WorldProp; distanceSq: number }> = [];
    for (const prop of props) {
      const dx = prop.position.x - focus.x;
      const dz = prop.position.z - focus.z;
      const distanceSq = dx * dx + dz * dz;
      if (distanceSq > radiusSq) continue;
      candidates.push({ prop, distanceSq });
    }
    // Nearest first, so the cap costs the props furthest from the player rather than an
    // arbitrary slice of whatever order the generators happened to emit.
    candidates.sort((a, b) => a.distanceSq - b.distanceSq);
    for (const candidate of candidates.slice(0, maxBodies)) {
      if (broken.has(candidate.prop.id)) {
        restorePieces(candidate.prop);
        continue;
      }
      const body = bodyFor(candidate.prop);
      world.addBody(body);
      active.set(candidate.prop.id, { prop: candidate.prop, body });
      // A rebuilt world draws this prop standing up again until it is told otherwise, so
      // a remembered pose is written straight away rather than on the next sync.
      if (dislodged.has(candidate.prop.id)) {
        applyPropTransform(candidate.prop, body.position, body.quaternion);
      }
    }
    lastFocus.copy(focus);
  };

  return {
    setProps(next) {
      flushSplits();
      props = next;
      // Force the next update to rebuild: the bodies currently held refer to meshes that
      // the world has just replaced, and writing to those would draw nothing.
      lastFocus.set(Infinity, 0, Infinity);
      clearBodies();
    },
    update(focus) {
      if (disposed) return;
      flushSplits();
      const dx = focus.x - lastFocus.x;
      const dz = focus.z - lastFocus.z;
      if (dx * dx + dz * dz < refreshDistance * refreshDistance) return;
      rebuildActive(focus);
    },
    sync() {
      flushSplits();
      for (const pose of piecePoses.values()) {
        followBody(pose, (body) => applyPieceTransform(pose.piece, body.position, body.quaternion));
      }
      for (const [id, pose] of dislodged) {
        // Once it has settled it is not written every frame: it is already drawn where it
        // lies, and it is restored from `pose` if the world is rebuilt around it.
        followBody(pose, (body) => {
          const entry = active.get(id);
          if (entry) applyPropTransform(entry.prop, body.position, body.quaternion);
        });
      }
    },
    dislodgedCount: () => dislodged.size + broken.size,
    dispose() {
      disposed = true;
      clearBodies();
      world.removeLayer(PROP_LAYER);
      props = [];
    },
  };
}

const _up = new THREE.Vector3(0, 1, 0);
const _standing = new THREE.Quaternion();
const _along = new THREE.Vector3();
const _tumble = new THREE.Vector3();
const _arm = new THREE.Vector3();
const _at = new THREE.Vector3();
