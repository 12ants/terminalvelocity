/**
 * On-foot collision for the pill/blob: a small sphere probe swept against the same
 * static colliders buildings/props already register with the world (buildingLayer.ts,
 * propLayer.ts), resolved by iterative de-penetration rather than the full velocity
 * solver — a walking character needs its position corrected directly, not nudged by an
 * impulse that only shows up next tick.
 *
 * Deliberately not routed through `PhysicsWorld.step`'s own broadphase/solver: the pill
 * is a positionally-driven body (see `carryDrivenBody` in terminalVelocityRuntime.tsx) whose pose
 * is overwritten from the model every tick, so any velocity-based correction the solver
 * made would be discarded before it ever reached the model. This resolves the *desired*
 * position against the world before the model commits to it instead.
 *
 * Reuses `collideBodies` (collision.ts) for the actual narrowphase test — a probe body
 * with one sphere collider stands in for the capsule, which is exact for the horizontal
 * slide this is used for (vertical is handled separately by the caller's own ground
 * height / jump / climb logic).
 */
import * as THREE from 'three';
import { createBody, updateBodyDerived, type RigidBody } from './rigidBody';
import { collider, sphere, aabbOverlaps, bodyCategory, CATEGORY_BUILDINGS, type Aabb, type SphereShape } from './types';
import { collideBodies } from './collision';
import { raycastBody } from './raycast';
import type { PhysicsWorld } from './world';

export interface CharacterMoveResult {
  x: number;
  z: number;
  /** Highest top surface, in world Y, of a low obstacle blocking the way that is short
   * enough to step onto — null when nothing needs mantling this tick. */
  mantleTop: number | null;
  /** Highest top surface of a climbable obstacle the character is pressed against while
   * attempting to climb — null otherwise. Which obstacles count is `ClimbSurfaces`. */
  climbTop: number | null;
}

/**
 * Which blocking obstacles a climb may go up.
 *
 * - `'marked'`: only those marked `userData.climbable` (building edges, tree trunks), the
 *   pill's and the blob's jump-climb.
 * - `'any'`: every obstacle that would otherwise block, the ball's climb (ballMotion.ts).
 *
 * Either way the obstacle still blocks: the climber is held against the face it is going
 * up. A marked climb used to skip the push-out, so the pill walked on into what it climbed
 * while it rose, about 11 m into a building over a 6 m climb, and came out on the roof far
 * from the edge or inside the building's shell. The ball has always been held at the face.
 */
type ClimbSurfaces = 'marked' | 'any';

/** De-penetration passes per call — enough to settle a corner (two overlapping
 * colliders resolved one after another can reintroduce a small overlap with the other)
 * without iterating for a case this simple. */
const RESOLVE_ITERATIONS = 3;
/** Query margin, in meters, added to the probe's own AABB before testing candidates —
 * covers the last iteration's worth of push-out without re-querying every pass. */
const QUERY_MARGIN = 0.6;

let probeBody: RigidBody | null = null;
let probeShape: SphereShape | null = null;

function getProbe(radius: number, offsetY: number): RigidBody {
  if (!probeBody || !probeShape) {
    probeShape = sphere(radius);
    probeBody = createBody({
      id: 'physics:character-probe',
      colliders: [collider(probeShape, new THREE.Vector3(0, offsetY, 0))],
      neverSleep: true,
    });
  } else {
    probeShape.radius = radius;
    probeBody.colliders[0].offset.y = offsetY;
  }
  return probeBody;
}

function expandAabb(aabb: Aabb, margin: number): Aabb {
  return {
    min: new THREE.Vector3(aabb.min.x - margin, aabb.min.y - margin, aabb.min.z - margin),
    max: new THREE.Vector3(aabb.max.x + margin, aabb.max.y + margin, aabb.max.z + margin),
  };
}

/**
 * Resolves a desired horizontal move against the world's static buildings/props,
 * sliding along whatever it touches instead of stopping dead, and reports whether the
 * blocking obstacle should instead be mantled or climbed (see gameplayConfig.CHARACTER).
 *
 * `feetY` is the character's current ground height — the probe's sphere collider is
 * placed `colliderOffsetY` above it, and only obstacles taller than `mantleHeight` above
 * it are treated as a wall rather than a step. `climbSurfaces` says which walls a climb
 * may go up, and whether they still block while it does (see ClimbSurfaces).
 * `movingSolids` is a category mask of dynamic bodies that block as walls do as well; none
 * by default, since the walker shoves what it walks into through its own physics body.
 */
export function resolveCharacterMovement(
  world: PhysicsWorld,
  feetY: number,
  desiredX: number,
  desiredZ: number,
  radius: number,
  colliderOffsetY: number,
  categoryMask: number,
  mantleHeight: number,
  attemptClimb: boolean,
  climbSurfaces: ClimbSurfaces = 'marked',
  movingSolids = 0,
): CharacterMoveResult {
  const body = getProbe(radius, colliderOffsetY);
  body.type = 'dynamic';
  body.position.set(desiredX, feetY, desiredZ);
  updateBodyDerived(body);

  let mantleTop: number | null = null;
  let climbTop: number | null = null;

  for (let pass = 0; pass < RESOLVE_ITERATIONS; pass += 1) {
    let pushed = false;
    const queryAabb = expandAabb(body.aabb, QUERY_MARGIN);
    for (const other of world.bodies()) {
      // Static colliders, bodies the game carries along a path of its own (a train's
      // cars, trainBodies.ts), which stand still for the walker as a wall does, and any
      // loose body the caller names in movingSolids.
      // Where it stands first: it rules out nearly every body, for the least work.
      if (other === body || !aabbOverlaps(queryAabb, other.aabb)) continue;
      const category = bodyCategory(other.userData);
      if (other.type !== 'static' && !other.userData.carried && (category & movingSolids) === 0) continue;
      if ((category & categoryMask) === 0) continue;

      const out: Parameters<typeof collideBodies>[2] = [];
      collideBodies(body, other, out);
      for (const manifold of out) {
        let penetration = 0;
        for (const point of manifold.points) penetration = Math.max(penetration, point.penetration);
        if (penetration <= 0) continue;

        const top = other.aabb.max.y;
        if (top - feetY <= mantleHeight) {
          mantleTop = mantleTop === null ? top : Math.max(mantleTop, top);
          continue;
        }
        if (attemptClimb && (climbSurfaces === 'any' || other.userData.climbable)) {
          climbTop = climbTop === null ? top : Math.max(climbTop, top);
        }

        // manifold.normal points from the probe (a) toward the obstacle (b) — push the
        // probe back along -normal by the horizontal share of the penetration. Vertical
        // collision (standing on something) is left to the caller's own ground height.
        const normal = manifold.normal;
        const horizontal = Math.hypot(normal.x, normal.z);
        if (horizontal < 1e-4) continue;
        const scale = penetration / horizontal;
        body.position.x -= normal.x * scale;
        body.position.z -= normal.z * scale;
        pushed = true;
      }
    }
    if (!pushed) break;
    updateBodyDerived(body);
  }

  return { x: body.position.x, z: body.position.z, mantleTop, climbTop };
}

/** Horizontal movement cannot resolve a ceiling. Sweep the head before accepting an
 * upward step, so jumping beneath a thin deck cannot put the feet onto its top surface. */
export function resolveCharacterCeiling(
  world: PhysicsWorld, x: number, z: number, previousY: number, desiredY: number,
  height: number, radius = 0.42,
): number {
  if (desiredY <= previousY) return desiredY;
  let allowed = desiredY;
  for (const [dx, dz] of [[0, 0], [-radius, 0], [radius, 0], [0, -radius], [0, radius]]) {
    const hit = world.raycast(
      new THREE.Vector3(x + dx, previousY + height, z + dz),
      new THREE.Vector3(0, 1, 0), desiredY - previousY, null, CATEGORY_BUILDINGS,
    );
    if (hit) allowed = Math.min(allowed, previousY + hit.distance - 0.001);
  }
  return allowed;
}

const _down = new THREE.Vector3(0, -1, 0);
const _supportOrigin = new THREE.Vector3();

/**
 * The top of the highest static obstacle straight under (x, z) that a body with its feet at
 * `feetY` is on or above: no higher than `stepReach` over the feet, and null when there is
 * none, which leaves the body to the ground and the roofs.
 *
 * The movement resolve only knows obstacles the body is *in*, and a body standing on a flat
 * roof is exactly touching it, not in it. So the roof never reached the ground height, and
 * a pill or blob standing on a flat 10 m roof went straight through it to the street: the
 * blob in one tick, the pill (eased down by its ground snap) within two seconds. This is
 * what holds either of them, and the ball, up there.
 *
 * Exact for a tilted top (a bridge slab across a bank), because the answer is a ray down
 * through the collider rather than its bounding box. Cast per candidate from just above that
 * body's own top, so a ray never starts inside the box it is measuring. Only the column
 * under the body's centre counts: a ball rolls off an edge once its centre passes it, which
 * is where a ball would.
 */
export function resolveCharacterSupport(
  world: PhysicsWorld,
  x: number,
  z: number,
  feetY: number,
  stepReach: number,
  categoryMask: number,
  movingSolids = 0,
): number | null {
  let best: number | null = null;
  for (const body of world.bodies()) {
    const category = bodyCategory(body.userData);
    if (body.type !== 'static' && !body.userData.carried && (category & movingSolids) === 0) continue;
    if ((category & categoryMask) === 0) continue;
    const aabb = body.aabb;
    if (x < aabb.min.x || x > aabb.max.x || z < aabb.min.z || z > aabb.max.z) continue;
    if (aabb.min.y > feetY + stepReach) continue;
    if (best !== null && aabb.max.y <= best) continue;
    _supportOrigin.set(x, aabb.max.y + 0.01, z);
    const hit = raycastBody(_supportOrigin, _down, aabb.max.y - aabb.min.y + 0.02, body);
    if (!hit) continue;
    const top = hit.point.y;
    if (top > feetY + stepReach) continue;
    if (best === null || top > best) best = top;
  }
  return best;
}
