/**
 * Water shoreline and shallows bands. Extracted from threeWorld.ts unchanged
 * (see docs/plans/2026-12-05-decompose-threeworld.md).
 */
import * as THREE from 'three';
import type { LocalPoint, WorldArea } from '@/world/types';
import { pointSegmentDistanceSquared, ringBounds } from '@/world/geo';
import { insetRing } from '@/world/terrain/terrain';
import { WATER_SHELF_WIDTH } from '@/world/terrain/waterIndex';

/**
 * A ring of quads running inward from a polygon's own boundary, with a colour and an
 * opacity at each edge of the band — and the same running outward from each of its holes,
 * which in a water polygon are islands with a shore of their own. Both water bands are
 * this shape; the only differences are how far they reach and what they fade between.
 *
 * **The width is clamped to what the polygon can actually hold.** `insetRing` miters each
 * corner inward but has no notion of the ring running out of interior, so an inset wider
 * than the polygon's own half-width folds the inner ring inside-out — the band then draws
 * back over itself, and on the shallows band (which reaches 7m in, not 1.6m) that is the
 * difference between a shelving beach and a bright crease down the middle of every stream.
 * Bounding-box half-extent is the cheap bound: it is an over-estimate of the true inradius,
 * so the 0.85 factor covers the gap for anything but a pathological spiral. An island's
 * band is bounded the same way by the island (outward, its own concave bays fold instead),
 * and by the water between it and the outer shore, so a band round an island just off the
 * mainland stops short of painting shallows up the beach opposite.
 *
 * **No band crosses an island.** The sheet is cut round them, so a band drawn over one
 * paints a stripe of wash or foam on dry land. An island's band stops short of its
 * neighbours as it does of the outer shore. The outer band narrows only along the stretch
 * of shore an island lies off, never as a whole: a bay holds hundreds of islands, and the
 * one islet a few metres off some beach would otherwise take the shallows off all of it.
 */
function buildShoreBands(
  ring: LocalPoint[],
  holes: readonly LocalPoint[][],
  y: number,
  width: number,
  shore: { color: THREE.Color; alpha: number },
  open: { color: THREE.Color; alpha: number },
  // WorldArea.seams of the polygon `ring` and `holes` are the rings of, in that order.
  seams?: WorldArea['seams'],
): THREE.BufferGeometry | null {
  if (ring.length < 3) return null;
  const limit = width / 0.85;
  /** How near an island comes to each edge of the outer ring, edge `i` ending at vertex `i`,
   * where one comes within reach of the band at all. */
  const outerClearance = holes.length > 0 ? new Float64Array(ring.length).fill(Infinity) : null;
  const holeBounds = holes.map((hole) => ringBounds(hole));
  /** Each band's ring and its signed inset: positive runs into the polygon, negative out of a hole. */
  const bands: Array<{ edge: LocalPoint[]; offset: number; clearance?: Float64Array | null; seam?: readonly boolean[] }> = [];
  const effective = Math.min(width, holdableWidth(ring));
  if (effective > 0.05) bands.push({ edge: ring, offset: effective, clearance: outerClearance, seam: seams?.[0] });
  for (let index = 0; index < holes.length; index += 1) {
    const hole = holes[index];
    if (hole.length < 3) continue;
    let clearance = clearanceToRing(hole, ring, limit, outerClearance);
    const box = holeBounds[index];
    for (let other = 0; other < holes.length; other += 1) {
      const near = holeBounds[other];
      if (other === index || holes[other].length < 3) continue;
      // On the boxes first: a bay holds hundreds of islands, and walking every pair of them
      // edge by edge would be the square of that inside one slice of the build.
      if (near.minX - limit > box.maxX || near.maxX + limit < box.minX) continue;
      if (near.minZ - limit > box.maxZ || near.maxZ + limit < box.minZ) continue;
      clearance = Math.min(clearance, clearanceToRing(hole, holes[other], limit));
    }
    const reach = Math.min(width, holdableWidth(hole), clearance * 0.85);
    if (reach > 0.05) bands.push({ edge: hole, offset: -reach, seam: seams?.[index + 1] });
  }
  if (bands.length === 0) return null;

  let vertexCount = 0;
  for (const { edge } of bands) vertexCount += edge.length * 2;
  const positions = new Float32Array(vertexCount * 3);
  // Four components, not three: the shallows band fades to fully transparent at its inner
  // edge rather than to another colour, which is the only way a 7m band can end without
  // drawing a seam across open water. Alpha 1 throughout leaves a band exactly as it was.
  const colors = new Float32Array(vertexCount * 4);
  const indices: number[] = [];
  let written = 0;
  const writeVertex = (point: LocalPoint, tint: { color: THREE.Color; alpha: number }) => {
    positions[written * 3] = point.x;
    positions[written * 3 + 1] = y;
    positions[written * 3 + 2] = point.z;
    colors[written * 4] = tint.color.r;
    colors[written * 4 + 1] = tint.color.g;
    colors[written * 4 + 2] = tint.color.b;
    colors[written * 4 + 3] = tint.alpha;
    written += 1;
  };
  for (const { edge, offset, clearance, seam } of bands) {
    const count = edge.length;
    const first = written;
    // The same winding-aware inset used for the mounds (terrain.ts's insetRing), rather
    // than a bespoke step toward the centroid — that degenerates on concave rings, where
    // "toward the centroid" is not the same direction as "into the water" at a reflex vertex.
    for (const point of edge) writeVertex(point, shore);
    const inner = insetRing(edge, offset);
    if (seam) endBandsOnSeams(edge, inner, seam);
    for (let index = 0; index < count; index += 1) {
      const from = edge[index];
      const to = inner[index];
      // A vertex ends one edge and starts the next, so it is drawn back toward its shore
      // point until it lies no further from it than an island lies from either edge; then
      // both quads it is a corner of keep within that distance of their own edges. That is
      // the distance it moves, not the offset: a sharp corner's miter throws it up to four
      // offsets out, past the ends of its edges and at whatever lies there.
      const reach = Math.hypot(to.x - from.x, to.z - from.z);
      const allowed = clearance ? Math.min(clearance[index], clearance[(index + 1) % count]) * 0.85 : reach;
      if (allowed >= reach) {
        writeVertex(to, open);
        continue;
      }
      const t = Math.max(0, allowed) / reach;
      writeVertex({ x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t }, open);
    }
    for (let index = 0; index < count; index += 1) {
      // Water goes on past a seam: no shore, so no band (WorldArea.seams).
      if (seam?.[index]) continue;
      const next = (index + 1) % count;
      // Quad between this edge's shore pair and its open-water pair, as two triangles.
      // Winding is drawn both ways by the DoubleSide material this pairs with, since the
      // source ring's own winding isn't guaranteed either.
      indices.push(first + index, first + count + index, first + count + next, first + index, first + count + next, first + next);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Moves each inset corner where a shore meets a seam onto the seam (buildShoreBands), the
 * shore's band reaching its full width in along it. The miter went in along the bisector of
 * the two edges, so at a shore crossing a tile seam square on, each copy's shallows stopped
 * a band's width short of the seam, and the shore had a 14m gap in its wash at every seam.
 */
function endBandsOnSeams(edge: readonly LocalPoint[], inner: LocalPoint[], seam: readonly boolean[]): void {
  const count = edge.length;
  // The nearest vertex not where this one is: a ring repeats its first point as its last.
  const distinct = (index: number, step: 1 | -1) => {
    for (let offset = 1; offset < count; offset += 1) {
      const candidate = (index + step * offset + count) % count;
      if (edge[candidate].x !== edge[index].x || edge[candidate].z !== edge[index].z) return candidate;
    }
    return index;
  };
  for (let index = 0; index < count; index += 1) {
    const before = distinct(index, -1);
    const after = distinct(index, 1);
    const seamBefore = seam[before] ?? false;
    const seamAfter = seam[(after - 1 + count) % count] ?? false;
    if (seamBefore === seamAfter) continue;
    const corner = edge[index];
    const along = edge[seamAfter ? after : before];
    const shoreward = edge[seamAfter ? before : after];
    const seamLength = Math.hypot(along.x - corner.x, along.z - corner.z);
    const shoreLength = Math.hypot(shoreward.x - corner.x, shoreward.z - corner.z);
    if (seamLength < 1e-6 || shoreLength < 1e-6) continue;
    const sx = (along.x - corner.x) / seamLength;
    const sz = (along.z - corner.z) / seamLength;
    // The shore's normal toward the band, which the miter already went in along.
    let nx = -(shoreward.z - corner.z) / shoreLength;
    let nz = (shoreward.x - corner.x) / shoreLength;
    const dx = inner[index].x - corner.x;
    const dz = inner[index].z - corner.z;
    if (dx * nx + dz * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const depth = dx * nx + dz * nz;
    const slant = sx * nx + sz * nz;
    // A seam running nearly along the shore: the miter's corner is as good as any.
    if (depth <= 0 || slant < 0.2) continue;
    const reach = Math.min(depth / slant, seamLength);
    inner[index] = { x: corner.x + sx * reach, z: corner.z + sz * reach };
  }
}

/** How far a band can run from this ring before folding through itself — see buildShoreBands. */
function holdableWidth(edge: readonly LocalPoint[]): number {
  const bounds = ringBounds(edge);
  return Math.min(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2 * 0.85;
}

/**
 * The least distance between the rings `from` and `to`, or `limit` when that is nearer.
 * Only the edges of `to` that come within `limit` of `from`'s box can be nearer, so those
 * are found in one pass first: a lake's shore runs to hundreds of vertices, and asking all
 * of them about every vertex of every island in it was most of the water build.
 *
 * Measured from both rings' vertices, not just `from`'s: where two rings come nearest can
 * be a corner of either against the side of the other, and a skerry's point a metre off an
 * island's long side is nowhere near any corner of the island.
 *
 * `byEdge` also keeps the answer per edge of `to` (edge `i` ending at vertex `i`), lowered
 * wherever `from` comes within `limit` and nearer than what it already holds.
 */
function clearanceToRing(
  from: readonly LocalPoint[],
  to: readonly LocalPoint[],
  limit: number,
  byEdge?: Float64Array | null,
): number {
  const box = ringBounds(from);
  const near: number[] = [];
  for (let index = 0, previous = to.length - 1; index < to.length; previous = index, index += 1) {
    const a = to[previous];
    const b = to[index];
    if (Math.min(a.x, b.x) - limit > box.maxX || Math.max(a.x, b.x) + limit < box.minX) continue;
    if (Math.min(a.z, b.z) - limit > box.maxZ || Math.max(a.z, b.z) + limit < box.minZ) continue;
    near.push(index);
  }
  let best = limit;
  for (const edge of near) {
    const a = to[edge === 0 ? to.length - 1 : edge - 1];
    const b = to[edge];
    let squared = limit * limit;
    for (let index = 0, previous = from.length - 1; index < from.length; previous = index, index += 1) {
      const p = from[previous];
      const q = from[index];
      // Two segments that do not cross are nearest at an end of one or the other, and
      // every vertex of `from` is the `q` of some edge.
      squared = Math.min(
        squared,
        pointSegmentDistanceSquared(q.x, q.z, a, b),
        pointSegmentDistanceSquared(a.x, a.z, p, q),
        pointSegmentDistanceSquared(b.x, b.z, p, q),
      );
    }
    const nearest = Math.sqrt(squared);
    if (nearest < best) best = nearest;
    if (byEdge && nearest < limit && nearest < byEdge[edge]) byEdge[edge] = nearest;
  }
  return best;
}

/**
 * Stands a batch of street furniture on the surface under each item.
 *
 * Every batch but the lamps was planted at `y = 0` regardless of what was underneath, so a
 * shelter beside a landuse mound stood knee-deep in the bank and a post box on a raised
 * verge was buried to the slot. `y = 0` is the *base* ground plane, not the ground.
 *
 * A post-step rather than something the generators do themselves, which is the opposite of
 * how the lamps handle it — deliberately. A lamp's height changes its *horizontal*
 * placement too (a deck lamp moves inboard of the kerb and skips the pavement-occupancy
 * check), so it has to be decided during generation. Nothing here works that way: where a
 * shelter goes is a question about roads and footprints, and how high it stands is a
 * question about the ground, and keeping the two apart leaves three generators that are
 * still purely about the map.
 *
 * **Road decks are deliberately not consulted.** The obvious way to add them is a point
 * query against the elevation profiles, and that is wrong: a point query answers with the
 * *highest* deck covering a point, so a shelter on the street running under a viaduct
 * would be hoisted onto the viaduct. Doing it properly needs each placement to carry the
 * road and the distance along it that it came from, the way `LampSurface.deckHeightAlong`
 * is keyed — which none of these three generators track today.
 */
export function standOnGround<T extends { x: number; z: number }>(
  items: T[],
  heightAt: (x: number, z: number) => number,
): Array<T & { y: number }> {
  return items.map((item) => ({ ...item, y: heightAt(item.x, item.z) }));
}

/** How wide the foam band reaches in from a water polygon's own boundary, in meters. */
export const SHORELINE_WIDTH = 1.6;
/** Foam is near-white at the true shoreline, fading to the water's own tint at the
 * band's inner edge so it blends into the plain surface mesh underneath rather than
 * needing its own alpha channel. */
const SHORELINE_FOAM_COLOR = new THREE.Color(0xeaf6f5);
const SHORELINE_WATER_COLOR = new THREE.Color(0x2d7186);

/**
 * A band of foam-to-water-tint vertex colour running just inside a water polygon's own
 * boundary, and out from the shore of each island in it — replaces the hard edge a flat,
 * uniformly-tinted surface reads as where it meets land. Always offset into the water,
 * never out over land: the rings alone are the shoreline, so a band on their other side
 * would draw foam on top of the ground/park mesh instead of the water it belongs to.
 * Returns null for a ring too small to form a polygon at all.
 */
export function buildShorelineGeometry(
  ring: LocalPoint[],
  y: number,
  width = SHORELINE_WIDTH,
  holes: readonly LocalPoint[][] = [],
  seams?: WorldArea['seams'],
): THREE.BufferGeometry | null {
  return buildShoreBands(
    ring, holes, y, width,
    { color: SHORELINE_FOAM_COLOR, alpha: 1 },
    { color: SHORELINE_WATER_COLOR, alpha: 1 },
    seams,
  );
}

/**
 * The shallows: a wash of pale bottom-colour running in from the shore, fading to nothing
 * exactly where the water stops being wadeable.
 *
 * This is what makes the depth model *visible*. `waterIndex.ts` shelves the bed from
 * nothing at the boundary to `WATER_OPEN_DEPTH` over `WATER_SHELF_WIDTH`, and everything
 * that moves reads that — but nothing drew it, so a bay was one uniform blue slab right up
 * to the beach and the only cue that the water got deeper was the player suddenly
 * swimming. The band uses the same shelf width on purpose: where the wash ends is where
 * you can no longer stand.
 *
 * Drawn *over* the surface rather than under it, which is the wrong way round physically
 * and the right way round here. This water is nearly opaque looking down (see the
 * view-angle tint), so a band underneath it would barely show through; a pale tint at low
 * alpha on top blends to almost exactly what shallow water over a light bottom looks like,
 * without the lake bed geometry this flat world has nowhere to put.
 */
const SHALLOWS_COLOR = new THREE.Color(0x9fb8a8);
const SHALLOWS_ALPHA = 0.5;

export function buildShallowsGeometry(
  ring: LocalPoint[],
  y: number,
  width = WATER_SHELF_WIDTH,
  holes: readonly LocalPoint[][] = [],
  seams?: WorldArea['seams'],
): THREE.BufferGeometry | null {
  return buildShoreBands(
    ring, holes, y, width,
    { color: SHALLOWS_COLOR, alpha: SHALLOWS_ALPHA },
    // Fades out entirely rather than into the water's tint: the band's inner edge is in
    // open water, where any colour at all would read as a seam ringing the polygon.
    { color: SHALLOWS_COLOR, alpha: 0 },
    seams,
  );
}