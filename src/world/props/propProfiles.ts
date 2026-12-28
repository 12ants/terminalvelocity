/**
 * What each piece of street furniture is made of, and how hard it is to knock down.
 *
 * Everything here derives from two numbers per kind — a density and an anchor strength —
 * applied to the dimensions the world generator already chose for that particular
 * instance. Nothing is a hand-tuned per-object constant, so a nineteen-metre spruce is
 * heavier than a six-metre one because it is bigger, not because a table says so, and a
 * street tree planted by the same generator at half the height behaves like half the
 * tree.
 *
 * `anchorImpulse` is the momentum, in newton-seconds, needed to tear the thing out of the
 * ground. Momentum is the right currency: whether a bollard survives depends on the mass
 * and speed of whatever hits it, and their product is exactly an impulse. Expressed as a
 * multiple of the object's own weight-second so it scales with size the same way mass
 * does — a big tree is harder to fell than a sapling without that being stated twice.
 *
 * Rough calibration, for the numbers below: a 1500kg car at 10 m/s (36 km/h) carries
 * 15000 N·s. It should flatten a post box and a signal head, take a young street tree
 * with it, and come off worse against a mature forest pine.
 */
import * as THREE from 'three';
import { colliderVolume } from '@/physics/rigidBody';
import { box, collider, type Collider } from '@/physics/types';
import { NO_SIGN_SHAPE } from './noSigns';
import { FENCE_HEIGHT } from './parkFences';
import { GOAL_SHAPE, HOOP_SHAPE } from '@/world/terrain/sportsPitches';
import type { PropPieceSpec } from './propRegistry';
import {
  SHELTER_BENCH_DEPTH,
  SHELTER_BENCH_LENGTH,
  SHELTER_BENCH_Z,
  SHELTER_DEPTH,
  SHELTER_SEAT_HEIGHT,
  SHELTER_WALL_TOP,
  SHELTER_WIDTH,
} from '@/world/roads/busStops';

export type PropKind =
  | 'tree'
  | 'street-light'
  | 'traffic-signal'
  | 'mailbox'
  | 'bus-stop'
  | 'fountain'
  | 'bench'
  | 'small-furniture'
  | 'mast'
  | 'no-sign'
  | 'railing'
  | 'park-fence'
  | 'goal'
  | 'hoop';

interface PropProfile {
  colliders: Collider[];
  mass: number;
  /** Newton-seconds of impact needed before it comes loose. */
  anchorImpulse: number;
  friction: number;
  restitution: number;
}

interface KindProfile {
  /** kg/m^3 of the collider volume. Hollow steel sections are given the density they
   * behave as, not the density of steel — a lamp post is a thin tube, not a solid bar. */
  density: number;
  /** Anchor strength as newton-seconds per kilogram of the object's own mass. A tree's
   * roots hold far better than four bolts through a base plate. */
  anchorPerKg: number;
  /**
   * Floor on that figure, in newton-seconds.
   *
   * Scaling anchor strength with mass alone gets small things badly wrong: a sapling
   * weighs sixty kilos and would come out of the ground at walking pace, which is not
   * how a sapling behaves. What holds a post down is mostly a property of how it is
   * *fixed* — a base plate, a socket, a root ball — and that barely shrinks with the
   * object above it. This is that fixed part.
   */
  minAnchor: number;
  friction: number;
  restitution: number;
}

const KINDS: Record<PropKind, KindProfile> = {
  // Green timber, roots in soil. The highest anchor here by a wide margin, and the one
  // thing on the list a car at town speed should regularly lose against: a mature pine
  // wants around 14 m/s (50 km/h) to fell, a street tree around half that.
  tree: { density: 700, anchorPerKg: 26, minAnchor: 9_000, friction: 0.85, restitution: 0.05 },
  // Hollow steel column on a bolted base plate, designed across most of Europe to shear
  // off rather than stop a car dead — around 20 km/h here.
  'street-light': { density: 620, anchorPerKg: 9, minAnchor: 7_000, friction: 0.5, restitution: 0.12 },
  'traffic-signal': { density: 560, anchorPerKg: 8, minAnchor: 6_000, friction: 0.5, restitution: 0.12 },
  // Sheet steel over a slim post, and lighter than it looks.
  mailbox: { density: 420, anchorPerKg: 7, minAnchor: 3_000, friction: 0.6, restitution: 0.15 },
  // A shelter is a big weak frame: no one leg is doing much, but there is a lot of it.
  'bus-stop': { density: 260, anchorPerKg: 5, minAnchor: 12_000, friction: 0.55, restitution: 0.1 },
  fountain: { density: 2200, anchorPerKg: 0, minAnchor: 0, friction: 0.85, restitution: 0.02 },
  // Not fixed down at all in most parks; a nudge moves it.
  bench: { density: 520, anchorPerKg: 2.5, minAnchor: 900, friction: 0.75, restitution: 0.05 },
  'small-furniture': { density: 380, anchorPerKg: 2, minAnchor: 1_500, friction: 0.7, restitution: 0.1 },
  // Tall, thin, and set in a concrete foundation.
  mast: { density: 700, anchorPerKg: 14, minAnchor: 12_000, friction: 0.5, restitution: 0.1 },
  // A lightbox, mostly air behind its face, about 435kg in all, on two pillars set in the
  // pavement: sturdier than a lamp's sheared base plate, so it takes a car at about 30 km/h.
  'no-sign': { density: 160, anchorPerKg: 12, minAnchor: 10_000, friction: 0.55, restitution: 0.1 },
  // A bridge railing's section, tall or a guardrail's, as the box round it and so given the
  // density it behaves as rather than steel's own, at which a section outweighed the car and
  // stopped it dead. Held by the floor alone, so it gives at about 24 km/h in a
  // 1500kg car whatever it is made of.
  railing: { density: 600, anchorPerKg: 0, minAnchor: 10_000, friction: 0.6, restitution: 0.05 },
  // Knee high, on two thin posts in a lawn: any car at all takes it along, and nobody on foot.
  'park-fence': { density: 260, anchorPerKg: 0, minAnchor: 2_500, friction: 0.6, restitution: 0.05 },
  // A tubular frame with a net on it, counted as the thick panels it collides as: about 170 kg,
  // and only pegged down, so a car at 15 km/h has it over.
  goal: { density: 34, anchorPerKg: 0, minAnchor: 6_000, friction: 0.6, restitution: 0.1 },
  // A steel pole in a concrete foot, as a lamp's is.
  hoop: { density: 420, anchorPerKg: 0, minAnchor: 8_000, friction: 0.5, restitution: 0.12 },
};

/**
 * How much wider than it is drawn a prop stands, on each side, in metres. A column a car
 * has to hit dead centre is a column it mostly misses: the game is more fun when a hit
 * connects. Only sideways, never up, and never in the mass (propProfile is given the drawn
 * colliders), so nothing got heavier or harder to knock over for being easier to hit. A
 * shelter's panels and a fountain's basin are already the size they are drawn at, and a
 * railing is a wall along the lane that a wider one would stand in.
 */
const HITBOX_MARGIN: Readonly<Record<PropKind, number>> = {
  'street-light': 0.21,
  'traffic-signal': 0.18,
  mast: 0.2,
  mailbox: 0.12,
  tree: 0.18,
  'small-furniture': 0.12,
  'no-sign': 0.12,
  bench: 0.06,
  'bus-stop': 0,
  fountain: 0,
  railing: 0,
  'park-fence': 0,
  goal: 0,
  hoop: 0.12,
};

/** The colliders a standing prop is hit by: its drawn boxes widened by HITBOX_MARGIN. The
 * drawn ones are left untouched, for the mass and for the prop once it is loose. */
export function propHitColliders(kind: PropKind, colliders: Collider[]): Collider[] {
  const margin = HITBOX_MARGIN[kind];
  if (!(margin > 0)) return colliders;
  return colliders.map((item) => item.shape.kind === 'box'
    ? collider(
      box(item.shape.halfExtents.x + margin, item.shape.halfExtents.y, item.shape.halfExtents.z + margin),
      item.offset.clone(),
      item.rotation.clone(),
    )
    : item);
}

/**
 * Builds a profile for one instance from its kind and its own collision geometry.
 * `colliders` are in the prop's own frame with the origin at ground level, which is where
 * every generator in this world already places these things.
 */
export function propProfile(kind: PropKind, colliders: Collider[]): PropProfile {
  const profile = KINDS[kind];
  // Same volume the inertia tensor is built from, so a prop's mass and how it spins
  // about its own axis can never be derived from two different shapes.
  const volume = colliders.reduce((total, item) => total + colliderVolume(item), 0);
  const mass = Math.max(1, volume * profile.density);
  return {
    colliders,
    mass,
    anchorImpulse: Math.max(profile.minAnchor, mass * profile.anchorPerKg),
    friction: profile.friction,
    restitution: profile.restitution,
  };
}

/**
 * A tree: a trunk that reaches most of the way up, plus an upper section carrying the
 * mass of the canopy. Two parts rather than one, because a tree's mass being high up is
 * what makes a struck one rotate over the impact rather than slide.
 *
 * Only the height is needed: crown radius is a silhouette, and this is a mass model.
 */
export function treeColliders(height: number): Collider[] {
  // Trunk radius from height, not from crown radius: a tree's girth tracks how tall it
  // has grown far more closely than how wide its canopy has spread, and this is the
  // number the mass comes out of. About 0.14m at fifteen metres, which is a real spruce.
  const trunkRadius = Math.max(0.06, height * 0.009);
  const trunkHeight = height * 0.62;
  const crownHeight = height - trunkHeight;
  return [
    collider(box(trunkRadius, trunkHeight / 2, trunkRadius), new THREE.Vector3(0, trunkHeight / 2, 0)),
    collider(
      // The canopy above the trunk is branches and needles: it is what makes a struck
      // tree rotate over rather than slide, so it needs mass and a lever arm, but almost
      // none of the canopy's *width* is solid. Modelled as the upper trunk continuing,
      // not as the silhouette the renderer draws.
      box(trunkRadius * 0.8, crownHeight / 2, trunkRadius * 0.8),
      new THREE.Vector3(0, trunkHeight + crownHeight / 2, 0),
    ),
  ];
}

/** A lamp post: column only. The lantern is small enough to fold into the column's top. */
export function streetLightColliders(poleHeight = 4.6): Collider[] {
  return [collider(box(0.09, poleHeight / 2, 0.09), new THREE.Vector3(0, poleHeight / 2, 0))];
}

/** A traffic light: the pole, and the heads hung round the top half of it. */
export function trafficSignalColliders(): Collider[] {
  return [
    collider(box(0.1, 2.1, 0.1), new THREE.Vector3(0, 2.1, 0)),
    collider(box(0.32, 1.05, 0.42), new THREE.Vector3(0, 3.05, 0)),
  ];
}

/**
 * A lit "no" board: its two pillars and the panel between them, where noSigns.ts draws
 * them. The panel is given the shelter walls' half-thickness rather than its own 7.5cm, for
 * the same reason as theirs: a car at speed would pass through anything thinner between
 * two physics steps.
 */
export function noSignColliders(): Collider[] {
  const { frameWidth, frameHeight, frameBottom, frameDepth, pillarOffset, pillarRadius, pillarHeight } = NO_SIGN_SHAPE;
  const pillar = (across: number) => collider(
    box(pillarRadius, pillarHeight / 2, pillarRadius),
    new THREE.Vector3(across, pillarHeight / 2, 0),
  );
  return [
    pillar(-pillarOffset),
    pillar(pillarOffset),
    collider(
      box(frameWidth / 2, frameHeight / 2, Math.max(frameDepth / 2, SHELTER_PANEL_HALF_THICKNESS)),
      new THREE.Vector3(0, frameBottom + frameHeight / 2, 0),
    ),
  ];
}

/**
 * What a board breaks into: each pillar, and the panel with both its posters and its glow,
 * so a board hit hard comes down as three things rather than toppling whole like a gantry.
 * The pillars fall where they are struck; the panel is thrown on and turns over.
 */
export function noSignPieces(): PropPieceSpec[] {
  const { frameWidth, frameHeight, frameBottom, frameDepth, pillarOffset, pillarRadius, pillarHeight } = NO_SIGN_SHAPE;
  const pillar = (name: string, slot: number, across: number): PropPieceSpec => ({
    name,
    parts: [{ mesh: 'world:no-signs:posts', slot }],
    origin: new THREE.Vector3(across, pillarHeight / 2, 0),
    colliders: [collider(box(pillarRadius, pillarHeight / 2, pillarRadius))],
  });
  return [
    pillar('left', 0, -pillarOffset),
    pillar('right', 1, pillarOffset),
    {
      name: 'panel',
      parts: [{ mesh: 'world:no-signs:frames' }, { mesh: 'world:no-signs:faces' }, { mesh: 'world:no-signs:glow' }],
      origin: new THREE.Vector3(0, frameBottom + frameHeight / 2, 0),
      colliders: [collider(box(frameWidth / 2, frameHeight / 2, Math.max(frameDepth / 2, SHELTER_PANEL_HALF_THICKNESS)))],
      kick: { along: 0.8, up: 0.6, spin: 1.2 },
    },
  ];
}

/** A section of park fence (parkFences.ts) as one level board, `length` down local +z. Thicker
 * than its rails, or a car would be through it between two physics steps. */
export function parkFenceColliders(length: number): Collider[] {
  return [collider(box(0.05, FENCE_HEIGHT / 2, length / 2), new THREE.Vector3(0, FENCE_HEIGHT / 2, 0))];
}

/**
 * A goal `width` wide, its mouth toward local +x: open there, so it can be walked and driven
 * into, and shut at the net's sides, back and top. One box for the lot would have been a wall
 * across the mouth. The nets are as thick as a shelter's glass, for the same reason.
 */
export function goalColliders(width: number): Collider[] {
  const { height, depth, postRadius } = GOAL_SHAPE;
  const panel = SHELTER_PANEL_HALF_THICKNESS;
  // The sides run from the front of the posts to the back net, their inner faces at the posts'.
  const side = (across: number) => collider(
    box((depth + postRadius) / 2, height / 2, panel),
    new THREE.Vector3((postRadius - depth) / 2, height / 2, across * (width / 2 - postRadius + panel)),
  );
  return [
    side(-1),
    side(1),
    // Between the sides, so that no volume is counted twice.
    collider(box(panel, height / 2, width / 2 - postRadius), new THREE.Vector3(panel - depth, height / 2, 0)),
    collider(
      box((depth + postRadius) / 2 - panel, postRadius, width / 2 - postRadius),
      new THREE.Vector3((postRadius - depth) / 2 + panel, height, 0),
    ),
  ];
}

/** A basket: the pole, the board, and the ring as the flat box round it. */
export function hoopColliders(): Collider[] {
  const shape = HOOP_SHAPE;
  const ring = shape.ringRadius + shape.ringTube;
  return [
    collider(box(shape.poleRadius, shape.poleHeight / 2, shape.poleRadius), new THREE.Vector3(0, shape.poleHeight / 2, 0)),
    collider(
      box(SHELTER_PANEL_HALF_THICKNESS, shape.boardHeight / 2, shape.boardWidth / 2),
      new THREE.Vector3(shape.boardOut, shape.boardY, 0),
    ),
    collider(box(ring, 0.04, ring), new THREE.Vector3(shape.ringOut, shape.ringY, 0)),
  ];
}

export function mailboxColliders(): Collider[] {
  return [
    collider(box(0.06, 0.5, 0.06), new THREE.Vector3(0, 0.5, 0)),
    collider(box(0.26, 0.32, 0.19), new THREE.Vector3(0, 1.16, 0)),
  ];
}

/**
 * Half-thickness of a shelter's wall colliders. Thicker than the 3cm glass on purpose: a
 * car at speed covers more than a few centimetres per physics step, and would pass
 * through a box as thin as the pane without ever being found inside it.
 */
const SHELTER_PANEL_HALF_THICKNESS = 0.08;

/**
 * A shelter: the two glazed ends, the back wall, the roof and the bench, at the drawn
 * shelter's own dimensions (busStops.ts). The frame used to be sized for a much narrower
 * shelter — its end panels stood inside the drawn one, cutting through the bench, while
 * the real glass ends and the outer metre of roof had no collision at all.
 */
export function busStopColliders(): Collider[] {
  const halfWidth = SHELTER_WIDTH / 2;
  const halfDepth = SHELTER_DEPTH / 2;
  const halfWall = SHELTER_WALL_TOP / 2;
  const panel = SHELTER_PANEL_HALF_THICKNESS;
  const seatHalfHeight = (SHELTER_SEAT_HEIGHT + 0.04) / 2;
  return [
    collider(box(panel, halfWall, halfDepth), new THREE.Vector3(-halfWidth, halfWall, 0)),
    collider(box(panel, halfWall, halfDepth), new THREE.Vector3(halfWidth, halfWall, 0)),
    // Between the end panels rather than overlapping them, so no volume (and so no mass)
    // is counted twice.
    collider(box(halfWidth - panel, halfWall, panel), new THREE.Vector3(0, halfWall, -halfDepth)),
    // The arch's own overhang past the end walls, at the height it springs from.
    collider(box(halfWidth + 0.12, 0.06, halfDepth), new THREE.Vector3(0, SHELTER_WALL_TOP, 0)),
    // The bench, solid down to the ground it stands on: something to sit on and bump
    // into, rather than a seat a player walks straight through.
    collider(
      box(SHELTER_BENCH_LENGTH / 2, seatHalfHeight, SHELTER_BENCH_DEPTH / 2),
      new THREE.Vector3(0, seatHalfHeight, SHELTER_BENCH_Z),
    ),
  ];
}

export function benchColliders(): Collider[] {
  return [
    collider(box(0.9, 0.355, 0.26), new THREE.Vector3(0, 0.355, 0)),
    collider(box(0.9, 0.2, 0.05), new THREE.Vector3(0, 0.88, -0.22)),
  ];
}

/** Anything short and stubby the world scatters: bins and bollards. */
export function smallFurnitureColliders(radius: number, height: number): Collider[] {
  return [collider(box(radius, height / 2, radius), new THREE.Vector3(0, height / 2, 0))];
}

export function mastColliders(height = 8): Collider[] {
  return [collider(box(0.08, height / 2, 0.08), new THREE.Vector3(0, height / 2, 0))];
}
