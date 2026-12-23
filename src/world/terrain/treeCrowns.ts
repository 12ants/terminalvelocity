/**
 * Tree crowns as something a camera's sightline can be tested against.
 *
 * Trees have collision frames, but only a trunk-thin column (propProfiles.ts): a car
 * glances off a spruce's trunk, not off its needles. That is the right answer for physics
 * and the wrong one for a camera, which a crown hides a subject from just as well as a
 * wall does. So the crowns get their own index, built from the same placements and the
 * same proportions (TREE_CROWN_SHAPES) the renderer draws them with.
 *
 * Each crown is tested as the vertical cylinder inscribed in its drawn shape, not as the
 * shape itself: a ray through a cone's tip or a sphere's flank hides a sliver of the
 * subject, not the subject, and counting it would cut a shot away for a leaf.
 *
 * The exception is the near end of the ray, where the camera is. A tree a few metres in
 * front of the lens fills the frame with its trunk and the underside of its crown however
 * clear the sightline beneath the crown runs, so near the camera a ray is stopped by the
 * whole column under a canopy, ground to treetop. Not near the subject: a bus driving
 * under an avenue of limes is still in view from the side.
 */
import { createSpatialGrid, type Bounds, type SpatialGrid } from '@/world/spatialGrid';
import { TREE_CROWN_SHAPES, treeFormOf, type TreePlacement } from './vegetation';

interface Vec3Like { x: number; y: number; z: number }

export interface CrownIndex {
  readonly grid: SpatialGrid<number>;
  readonly x: Float32Array;
  readonly z: Float32Array;
  /** The solid core a sightline is tested against. */
  readonly bottom: Float32Array;
  readonly top: Float32Array;
  readonly radius: Float32Array;
  /** The column under the crown as drawn: how far its canopy reaches, from the ground the
   * tree stands on to its top. */
  readonly canopyRadius: Float32Array;
  readonly canopyBottom: Float32Array;
  readonly canopyTop: Float32Array;
}

/** Cell side, metres. A sightline is tens of metres long and walked a cell at a time, so
 * a cell about the size of a big crown keeps each step to a handful of buckets. */
const CELL_METERS = 16;

/** The cone's solid core: the cylinder up to half its height, where it is still half its
 * base radius wide. */
const CONE_CORE_HEIGHT = 0.5;
const CONE_CORE_RADIUS = 0.5;
/** The largest cylinder inside an ellipsoid: half-height a/sqrt(3), radius r*sqrt(2/3). */
const ELLIPSOID_CORE_HALF_HEIGHT = 1 / Math.sqrt(3);
const ELLIPSOID_CORE_RADIUS = Math.sqrt(2 / 3);
/** How far past a canopy's drawn edge its column reaches: a lens just outside the drip
 * line still films mostly leaves. */
const CANOPY_MARGIN = 1;
/** How far from the camera the whole column under a canopy stops a ray, metres, and at
 * most this fraction of the way to the subject, so trees standing over the subject never
 * do. */
const FOREGROUND_METERS = 15;
const FOREGROUND_FRACTION = 0.6;

export function buildCrownIndex(trees: readonly TreePlacement[]): CrownIndex {
  const count = trees.length;
  const x = new Float32Array(count);
  const z = new Float32Array(count);
  const bottom = new Float32Array(count);
  const top = new Float32Array(count);
  const radius = new Float32Array(count);
  const canopyRadius = new Float32Array(count);
  const canopyBottom = new Float32Array(count);
  const canopyTop = new Float32Array(count);
  const items = new Array<number>(count);
  for (let index = 0; index < count; index += 1) {
    const tree = trees[index];
    const shape = TREE_CROWN_SHAPES[treeFormOf(tree)];
    x[index] = tree.x;
    z[index] = tree.z;
    if (shape.outline === 'cone') {
      bottom[index] = tree.y + tree.height * shape.base;
      top[index] = bottom[index] + tree.height * shape.extent * CONE_CORE_HEIGHT;
      radius[index] = tree.radius * CONE_CORE_RADIUS;
    } else {
      const centre = tree.y + tree.height * shape.base;
      const half = tree.height * shape.extent * ELLIPSOID_CORE_HALF_HEIGHT;
      bottom[index] = centre - half;
      top[index] = centre + half;
      radius[index] = tree.radius * ELLIPSOID_CORE_RADIUS;
    }
    canopyRadius[index] = tree.radius + CANOPY_MARGIN;
    canopyBottom[index] = tree.y;
    canopyTop[index] = tree.y + tree.height;
    items[index] = index;
  }
  // Filed by the canopy, which contains the core, so a piece of ray finds every column it
  // passes through as well as every core.
  const grid = createSpatialGrid(items, (index) => ({
    minX: x[index] - canopyRadius[index],
    maxX: x[index] + canopyRadius[index],
    minZ: z[index] - canopyRadius[index],
    maxZ: z[index] + canopyRadius[index],
  }), { cellMeters: CELL_METERS });
  return { grid, x, z, bottom, top, radius, canopyRadius, canopyBottom, canopyTop };
}

// One cast's state, at module level so a cast made every frame allocates nothing.
const pieceBox: Bounds = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
let castIndex: CrownIndex | null = null;
let castOrigin: Vec3Like = { x: 0, y: 0, z: 0 };
let castDirection: Vec3Like = { x: 0, y: 0, z: 0 };
let castMax = 0;
let castForeground = 0;
let castBest = Infinity;

/** Where the ray enters a vertical cylinder about `item`'s trunk line, or Infinity. */
function enterColumn(item: number, radius: number, bottom: number, top: number, limit: number): number {
  const index = castIndex!;
  const fx = castOrigin.x - index.x[item];
  const fz = castOrigin.z - index.z[item];
  const dx = castDirection.x;
  const dz = castDirection.z;
  // Where the ray is within the radius, seen from above...
  let enter = 0;
  let exit = limit;
  const a = dx * dx + dz * dz;
  const c = fx * fx + fz * fz - radius * radius;
  if (a < 1e-12) {
    if (c > 0) return Infinity;
  } else {
    const b = 2 * (fx * dx + fz * dz);
    const discriminant = b * b - 4 * a * c;
    if (discriminant < 0) return Infinity;
    const root = Math.sqrt(discriminant);
    enter = Math.max(enter, (-b - root) / (2 * a));
    exit = Math.min(exit, (-b + root) / (2 * a));
  }
  // ...and between the bottom and the top.
  const dy = castDirection.y;
  const oy = castOrigin.y;
  if (Math.abs(dy) < 1e-12) {
    if (oy < bottom || oy > top) return Infinity;
  } else {
    const toBottom = (bottom - oy) / dy;
    const toTop = (top - oy) / dy;
    enter = Math.max(enter, Math.min(toBottom, toTop));
    exit = Math.min(exit, Math.max(toBottom, toTop));
  }
  return enter <= exit ? enter : Infinity;
}

function visitCrown(item: number): void {
  const index = castIndex!;
  const core = enterColumn(item, index.radius[item], index.bottom[item], index.top[item], castMax);
  if (core < castBest) castBest = core;
  const column = enterColumn(
    item, index.canopyRadius[item], index.canopyBottom[item], index.canopyTop[item], castForeground,
  );
  if (column < castBest) castBest = column;
}

/**
 * Distance along a ray to the first crown it enters, or null when none is within
 * `maxDistance`. `direction` must be unit length, and `maxDistance` should be the
 * distance to the subject: it sets how much of the ray is the camera's foreground. An
 * origin inside a crown or under a canopy answers 0. The same signature as the camera's
 * BoomCaster, so it can stand in for one.
 */
export function castCrowns(
  index: CrownIndex,
  origin: Vec3Like,
  direction: Vec3Like,
  maxDistance: number,
): number | null {
  if (!(maxDistance > 0)) return null;
  castIndex = index;
  castOrigin = origin;
  castDirection = direction;
  castMax = maxDistance;
  castForeground = Math.min(FOREGROUND_METERS, maxDistance * FOREGROUND_FRACTION);
  castBest = Infinity;
  // Walked a cell's length at a time, nearest first, so a hit lets the walk stop: a crown
  // the ray enters at distance t is filed in the cell holding that point, which the piece
  // covering t queries, so no later piece can hold a nearer one.
  const pieces = Math.ceil(maxDistance / CELL_METERS);
  for (let piece = 0; piece < pieces; piece += 1) {
    const from = piece * CELL_METERS;
    const to = Math.min(maxDistance, from + CELL_METERS);
    const x0 = origin.x + direction.x * from;
    const x1 = origin.x + direction.x * to;
    const z0 = origin.z + direction.z * from;
    const z1 = origin.z + direction.z * to;
    pieceBox.minX = Math.min(x0, x1);
    pieceBox.maxX = Math.max(x0, x1);
    pieceBox.minZ = Math.min(z0, z1);
    pieceBox.maxZ = Math.max(z0, z1);
    index.grid.forEachNear(pieceBox, visitCrown);
    if (castBest <= to) break;
  }
  castIndex = null;
  return castBest <= maxDistance ? castBest : null;
}
