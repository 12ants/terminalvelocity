/**
 * The lines the ground bends along under a road: the contours of every landuse bank.
 *
 * Each landuse polygon is a mound: flat on top, with a bank inside its outline whose
 * height depends only on how far in from the outline a point is (terrain.ts). A contour of
 * the bank is therefore the outline itself moved in by some distance, rounded where the
 * outline turns outward, which is exactly what offsetting a polygon inward gives. A surface
 * cut along the contours the drape puts a vertex on (terrainContourDepths) lies on every
 * bank to the drape's own tolerance, with no triangle of it across a bend of the ground.
 *
 * A mound's contours are worked out once and kept by its ring, which is the snapshot's own
 * array: every tile, every layer and every rebuild of that snapshot asks for the same ones.
 */
import { cutPathsToBox, offsetPaths, ringsToPaths, type Box, type ClipPaths } from './polygonOps';
import { terrainContourDepths, terrainIndexCandidatesInBox, type TerrainClearance, type TerrainIndex } from '@/world/terrain/terrain';

/** How far outside a box its contours are kept: past anything a path cut here could move
 * inside it, so two tiles cut the same contour edge where it crosses the seam between them. */
const CONTOUR_MARGIN = 4;

const kept = new WeakMap<object, Map<string, ClipPaths>>();

/** A mound's contours for a surface standing at `floor` until the bank comes up under it. */
function contoursOf(bounds: TerrainClearance, floor: number): ClipPaths {
  // By what decides them: the same ring under another height or ramp (the terrain
  // settings changed) has other contours.
  const key = `${floor.toFixed(3)}:${bounds.height.toFixed(3)}:${bounds.ramp.toFixed(3)}`;
  let byKey = kept.get(bounds.ring);
  if (!byKey) {
    byKey = new Map();
    kept.set(bounds.ring, byKey);
  }
  const known = byKey.get(key);
  if (known) return known;
  const depths = terrainContourDepths(bounds, floor);
  const contours: Array<ClipPaths[number]> = [];
  if (depths.length) {
    const outline = ringsToPaths([bounds.ring]);
    for (const depth of depths) {
      if (depth < 0.005) contours.push(...outline);
      else contours.push(...offsetPaths(outline, -depth));
    }
  }
  byKey.set(key, contours);
  return contours;
}

/**
 * Every contour that crosses `box`, closed, cut to a little outside it: what a surface in
 * the box is partitioned along (polygonOps.ts's partitionPolygons).
 */
export function reliefContoursIn(box: Box, index: TerrainIndex, floor: number): ClipPaths {
  const reach: Box = {
    minX: box.minX - CONTOUR_MARGIN, minZ: box.minZ - CONTOUR_MARGIN,
    maxX: box.maxX + CONTOUR_MARGIN, maxZ: box.maxZ + CONTOUR_MARGIN,
  };
  const contours: Array<ClipPaths[number]> = [];
  // Copied out: the candidate list is the index's own scratch, and offsetting asks nothing
  // of the index, but a caller's ground query between two of these would refill it.
  const candidates = terrainIndexCandidatesInBox(box.minX, box.maxX, box.minZ, box.maxZ, index).slice();
  // Two mounds on one outline (the map has the same polygon twice often enough, under two
  // ids) have contours that lie exactly on each other, and a line drawn twice is no line to
  // a partition that counts how many curves a point is inside: one of the pair is enough.
  const seen = new Set<string>();
  const twins = curveTwins();
  for (const bounds of candidates) {
    const all = contoursOf(bounds, floor);
    if (all.length === 0) continue;
    const twin = `${bounds.ring.length}:${bounds.minX.toFixed(2)}:${bounds.maxX.toFixed(2)}:${bounds.minZ.toFixed(2)}:${bounds.maxZ.toFixed(2)}:${bounds.ramp.toFixed(2)}`;
    if (seen.has(twin)) continue;
    seen.add(twin);
    // A mound wholly inside the reach needs no cutting.
    const inside = bounds.minX >= reach.minX && bounds.maxX <= reach.maxX && bounds.minZ >= reach.minZ && bounds.maxZ <= reach.maxZ;
    for (const curve of inside ? all : cutPathsToBox(all, reach)) {
      if (!twins.has(curve)) contours.push(curve);
    }
  }
  return contours;
}

type Curve = ClipPaths[number];

/** A record of the curves kept so far, which says whether a curve lies exactly on one of
 * them, whatever point it starts at and whichever way round it runs. Mounds the twin test
 * above lets through can still share one: the same park under two kinds, or under two
 * outlines a vertex apart, has the same contour along the stretch they share.
 *
 * Two copies of one curve cancel to a partition that counts how many curves a point is
 * inside, so the line they were drawn for is cut by neither. Clipper's strictly-simple
 * pass also turns the cancelled pair into a tangle of touching pieces and untangles them
 * in quadratic time: one tile's sidewalk at the Étoile took 600 ms over 22 curves. */
function curveTwins(): { has(curve: Curve): boolean } {
  const byKey = new Map<string, Curve[]>();
  return {
    has(curve) {
      let sumX = 0;
      let sumY = 0;
      let minX = Infinity;
      let minY = Infinity;
      for (const point of curve) {
        sumX += point.X;
        sumY += point.Y;
        if (point.X < minX || (point.X === minX && point.Y < minY)) {
          minX = point.X;
          minY = point.Y;
        }
      }
      const key = `${curve.length}:${sumX}:${sumY}:${minX}:${minY}`;
      const known = byKey.get(key);
      if (!known) {
        byKey.set(key, [curve]);
        return false;
      }
      if (known.some((other) => samePoints(curve, other))) return true;
      known.push(curve);
      return false;
    },
  };
}

function samePoints(a: Curve, b: Curve): boolean {
  if (a.length !== b.length) return false;
  const points = new Set<string>();
  for (const point of a) points.add(`${point.X},${point.Y}`);
  return b.every((point) => points.has(`${point.X},${point.Y}`));
}
