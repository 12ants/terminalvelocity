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
 * **A prop that has been knocked over must not stand up again.** It lies for LIES_SECONDS
 * and is then taken away, whole, for the session. Until then its pose, and after that its
 * absence, is remembered by id, so driving away and back — which rebuilds bodies, and can
 * rebuild the rendered world entirely — does not find it standing innocently back up.
 */
import * as THREE from 'three';
import { createBody, wakeBody, type RigidBody } from './rigidBody';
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
  /** Fired once when a prop that was knocked over is taken away. */
  onRemove?: (prop: WorldProp) => void;
}

export interface PropLayer {
  /** Adopts a new set of props — call whenever the rendered world is rebuilt. */
  setProps(props: WorldProp[]): void;
  /** Rebuilds the active body set if `focus` has moved far enough. Cheap otherwise. */
  update(focus: THREE.Vector3): void;
  /** Pushes every disturbed prop's pose back into its instanced meshes, and takes away those
   * that have lain long enough by `seconds`, the simulation's clock. Once per frame. */
  sync(seconds?: number): void;
  /** How many props have been knocked over this session. */
  dislodgedCount(): number;
  dispose(): void;
}

const PROP_LAYER = 'props';

/** How long a prop lies once it is knocked over (leonel, 2026-12-27). */
export const LIES_SECONDS = 10;
/** The last of that, over which it shrinks away rather than blinking out. */
const SHRINK_SECONDS = 0.4;
/** Metres round a prop taken away within which whatever sleeps is woken: it may have been
 * lying on it, and asleep it would hang in the air. */
const WAKE_REACH = 8;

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
  /** The simulation's clock at the last sync. */
  let clock = 0;
  /** When each prop still lying was knocked over, and the prop in the current world. */
  const lying = new Map<string, { since: number; prop: WorldProp | null }>();
  /** Those taken away. */
  const gone = new Set<string>();
  const lastFocus = new THREE.Vector3(Infinity, 0, Infinity);
  let disposed = false;

  world.onDislodge((body) => {
    const id = body.userData.propId;
    if (typeof id !== 'string') return;
    const entry = active.get(id);
    const kind = entry?.prop.kind ?? (body.userData.propKind as PropKind | undefined);
    if (kind) options.onBreak?.(id, kind);
    if (!lying.has(id)) lying.set(id, { since: clock, prop: entry?.prop ?? null });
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

  /** Draws a prop at its standing place at no size, which leaves it out of sight. */
  const hide = (prop: WorldProp) => {
    applyPropTransform(prop, prop.position, _standing.setFromAxisAngle(_up, prop.yaw), 0);
  };

  const remove = (id: string, prop: WorldProp | null) => {
    const bodies: RigidBody[] = [];
    const take = (pose: DislodgedPose | undefined) => {
      if (pose?.body) bodies.push(pose.body);
    };
    take(dislodged.get(id));
    dislodged.delete(id);
    for (const key of [...piecePoses.keys()]) {
      if (key.slice(0, key.lastIndexOf('#')) !== id) continue;
      take(piecePoses.get(key));
      piecePoses.delete(key);
    }
    broken.delete(id);
    active.delete(id);
    lying.delete(id);
    gone.add(id);
    for (const body of bodies) {
      world.removeBody(body);
      for (const other of world.bodies()) {
        if (other.type === 'dynamic' && other.sleeping && other.position.distanceTo(body.position) < WAKE_REACH) wakeBody(other);
      }
    }
    if (!prop) return;
    hide(prop);
    options.onRemove?.(prop);
  };

  /** The end of a prop's lying there, at `scale` of its size. */
  const shrink = (prop: WorldProp, scale: number) => {
    const whole = dislodged.get(prop.id);
    if (whole) applyPropTransform(prop, whole.position, whole.quaternion, scale);
    if (!broken.has(prop.id)) return;
    const standing = _standing.setFromAxisAngle(_up, prop.yaw);
    for (const piece of prop.pieces ?? []) {
      const pose = piecePoses.get(`${prop.id}#${piece.id}`);
      if (pose) applyPieceTransform(piece, pose.position, pose.quaternion, scale);
      else if (piece.stays) applyPieceTransform(piece, _at.copy(piece.origin).applyQuaternion(standing).add(prop.position), standing, scale);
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
      if (distanceSq > radiusSq || gone.has(prop.id)) continue;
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
      if (lying.size || gone.size) {
        for (const fallen of lying.values()) fallen.prop = null;
        for (const prop of props) {
          const fallen = lying.get(prop.id);
          if (fallen) fallen.prop = prop;
          // The new world draws it standing, however far off it is.
          else if (gone.has(prop.id)) hide(prop);
        }
      }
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
    sync(seconds = clock) {
      clock = seconds;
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
      for (const [id, { since, prop }] of lying) {
        const left = since + LIES_SECONDS - clock;
        if (left <= 0) remove(id, prop);
        else if (prop && left < SHRINK_SECONDS) shrink(prop, left / SHRINK_SECONDS);
      }
    },
    dislodgedCount: () => dislodged.size + broken.size + gone.size,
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
