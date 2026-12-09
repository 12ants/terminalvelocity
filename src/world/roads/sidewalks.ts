/**
 * The sidewalk: the band of paving the road surface plan grows round the carriageway
 * (roadSurface.ts's planTileSidewalk), raised a kerb's height where it meets the road and
 * falling to the ground behind it.
 *
 * It used to be planned a street at a time, a station every two metres along each kerb
 * asking what stood in the way, with a case for a junction's corner, a driveway, a path
 * across it and a facade behind it. As the outline of the carriageway moved out and the
 * carriageway cut back out of it, it has a rounded corner wherever the road has one and
 * goes round every island, with none of them a case.
 *
 * The paving is laid like the road surface, on the same triangles (roadSurfaceMesh.ts): a
 * surface a few centimetres over the ground, cut along the banks so no lawn comes up
 * through it. Then every corner of it that lies on the carriageway's edge is raised to the
 * kerb's height, which only ever lifts it further clear, and a face is stood along that
 * edge. So the paving slopes away from the kerb and ends level with what is behind it,
 * rather than on a step, and a footway leaving the street is the same paving carrying on.
 * On the ground its back edge is let down a few centimetres under the ground
 * (`SidewalkGround.backSink`), so the lawn behind meets the paving rather than a step of it.
 *
 * Along the kerb a granite stone stands a little proud of the paving, its road-side edge
 * bevelled: the lip that catches the light along every street edge. It is drawn from the
 * kerb face's own line, mitered where two faces meet, so it bends round a corner unbroken.
 *
 * Not a collider, like the pavement it replaces: a body on foot steps up through
 * `PavementIndex.topAt`, and a wheel rolls through the kerb.
 */
import * as THREE from 'three';

import { droppedAt, KERB_DROP, withKerbDropVertices, type KerbDrop } from './kerbDrops';
import { outlinePlace, outlineProbe, type Box, type OutlinePlace, type Polygon } from './polygonOps';
import { triangulateOnGroundJob, type SurfaceGround, type SurfaceTriangles } from './roadSurfaceMesh';
import { hypot2, hypot3 } from '@/world/hypot';

/** How far the kerb stands above the carriageway: subtle enough that the paving behind
 * it slopes gently to meet the ground. */
export const KERB_HEIGHT = 0.06;
/** The granite kerb stone's top, from the kerb face back to where the paving starts: what
 * the paving material offsets its slabs by (pavements.ts). */
export const KERB_STONE_WIDTH = 0.16;
/** The paving's back edge stands this far over the ground before being let down: a low
 * lip, keeping the cross-slope gentle. */
export const BACK_LIP = 0.025;
/** The kerb face reaches this far below the road surface it rises from, so no slit of
 * ground shows at its foot where the carriageway's edge is a centimetre off it. */
const KERB_FOOT = 0.06;
/** Down past the ground on the back edge, so a pavement over a gentle bank shows no gap. */
const SKIRT = 0.08;
/** How far the kerb stone's top stands over the paving's own edge at the kerb, and how far
 * in from the face its bevel reaches: subtle sawn-granite arris along the street edge. */
export const KERB_STONE_LIP = 0.012;
export const KERB_STONE_BEVEL = 0.015;
/** How far under the paving the stone's back face reaches, so the paving's slope away from
 * the kerb never opens a slit under it. */
const STONE_BACK_FOOT = 0.03;
/** The most a mitered corner of the stone is stretched: past it, at a hairpin of the kerb,
 * the miter would spike out across the paving. */
const MAX_MITER = 2.5;
/** How far behind the kerb a vertex's distance is measured (`SidewalkPiece.behind`): past
 * the widest pavement, so a triangle from the kerb to the back interpolates it exactly. */
const BEHIND_REACH = 10;
/** Paving vertices placed from the kerb between two yields. */
const PLACED_PER_YIELD = 4_000;
/** How far under the ground the paving's back edge is laid where it is let down: just
 * enough to meet the ground and landuse cleanly without creating a steep drop. */
export const BACK_SINK = BACK_LIP + 0.025;

/** A corner of the paving within this of the carriageway's edge is on the kerb. The two
 * outlines come from one clip, so they agree to the centimetre the clipper works in. */
const KERB_REACH = 0.03;
/** An edge of the paving's triangles whose middle is within this of the paving's own
 * outline lies along it. */
const OUTLINE_REACH = 0.02;

export interface SidewalkGround {
  /** The ground the paving lies on, in the frame it is built in: its `heightAt` already
   * BACK_LIP over it. */
  paving: SurfaceGround;
  /** The carriageway's surface height at (x, z): the kerb's foot. */
  roadAt(x: number, z: number): number;
  /** How far the paving's back edge is let down from `paving`'s height, into the ground
   * behind it. None on a deck or an island, whose back is a deck's edge or another kerb. */
  backSink?: number;
}

/** One tile's sidewalk: the paving's triangles and the faces standing along its edges. */
export interface SidewalkPiece {
  top: SurfaceTriangles;
  /** Faces, eight numbers each: ax, az, a's top, a's foot, bx, bz, b's top, b's foot. */
  faces: number[];
  /** How many of `faces`, from the first, are kerb faces; the rest are the back's skirt. */
  kerbFaces: number;
  /** A kerb stone along each kerb face, six numbers a face: the stone's reach into the
   * paving at a (x, z) and at b, mitered where two faces meet, then whether the stone ends
   * at a and at b and is capped there (1) or carries on (0). None for a piece without
   * stones, such as a platform, whose faces are drawn plain. */
  stones?: number[];
  /** Per vertex of `top`, metres behind the kerb line, up to BEHIND_REACH: what the paving's
   * grit along the kerb is laid by. None reads as far from any kerb. */
  behind?: number[];
  /** Per vertex of `top`, metres along the kerb line it is behind, NaN with no kerb within
   * BEHIND_REACH: kept for diagnostics and geometry tests. */
  along?: number[];
  /** Per vertex of `top`, 1 on the sunk outer edge where paving meets the ground and 0
   * elsewhere, used to soften the outer border into the ground. */
  backBlend?: number[];
}

/**
 * One tile's sidewalk from its outlines: `sidewalk` laid on the ground, its corners on the
 * edge of `carriageway` raised to the kerb, a kerb face along that edge and a skirt along
 * the back. `box` is the tile's own: an edge of the paving on it carries on in the next
 * tile and gets neither. Over each of `drops` the kerb is lowered (kerbDrops.ts).
 */
export function buildSidewalkPiece(
  sidewalk: readonly Polygon[],
  carriageway: readonly Polygon[],
  ground: SidewalkGround,
  box: Box,
  drops: readonly KerbDrop[] = [],
): SidewalkPiece {
  return runJob(buildSidewalkPieceJob(sidewalk, carriageway, ground, box, drops));
}

/** Runs a job straight through. */
function runJob<T>(job: Generator<void, T, void>): T {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** `buildSidewalkPiece` in slices: a tile of a dense street grid laid in one took up to
 * 35ms, two frames, in a street layer rebuilt while the player drives. */
export function* buildSidewalkPieceJob(
  sidewalk: readonly Polygon[],
  carriageway: readonly Polygon[],
  ground: SidewalkGround,
  box: Box,
  drops: readonly KerbDrop[] = [],
): Generator<void, SidewalkPiece, void> {
  // A corner on the kerb at each drop's sides and the foot of its ramps, to stand at the
  // drop's height or its own.
  const outline = drops.length ? withKerbDropVertices(sidewalk, drops) : sidewalk;
  const top = yield* triangulateOnGroundJob(outline, ground.paving, box);
  yield;
  const { x, y, z, indices } = top;
  const onKerbLine = outlineProbe(carriageway, KERB_REACH);
  const onOwnEdge = outlineProbe(sidewalk, OUTLINE_REACH);
  const lowered = droppedAt(drops);
  const kerb = new Uint8Array(x.length);
  const foot = new Float64Array(x.length);
  yield;
  for (let index = 0; index < x.length; index += 1) {
    if (!onKerbLine(x[index], z[index])) continue;
    kerb[index] = 1;
    const road = ground.roadAt(x[index], z[index]);
    foot[index] = road - KERB_FOOT;
    y[index] = Math.max(y[index], road + (lowered(x[index], z[index]) ? KERB_DROP : KERB_HEIGHT));
  }
  // The paving's own edges: used by one triangle. Vertices are one a place, so an edge
  // between two triangles is the same pair of them in both.
  const uses = new Map<number, number>();
  const span = x.length + 1;
  for (let at = 0; at < indices.length; at += 3) {
    for (let corner = 0; corner < 3; corner += 1) {
      const a = indices[at + corner];
      const b = indices[at + ((corner + 1) % 3)];
      const key = a < b ? a * span + b : b * span + a;
      // Signed by direction, so the one use left knows which way the triangle ran.
      uses.set(key, (uses.get(key) ?? 0) + (a < b ? 1 : -1) + 1_000);
    }
  }
  const onSeam = (index: number) => Math.abs(x[index] - box.minX) < 1e-6 || Math.abs(x[index] - box.maxX) < 1e-6
    || Math.abs(z[index] - box.minZ) < 1e-6 || Math.abs(z[index] - box.maxZ) < 1e-6;
  yield;
  /** Pairs of vertices, a then b in the paving's own winding. */
  const kerbEdges: number[] = [];
  const backEdges: number[] = [];
  for (const [key, used] of uses) {
    // One use is 1001 or 999; two, in opposite directions, 2000.
    if (used > 1_500) continue;
    const low = Math.floor(key / span);
    const high = key - low * span;
    // In the triangle's own direction, so the face looks out of the paving.
    const a = used > 1_000 ? low : high;
    const b = used > 1_000 ? high : low;
    if (onSeam(a) && onSeam(b)) continue;
    // An edge one triangle uses is not always an edge of the paving: where three points of
    // a straight run made a triangle with no area, which is left out, the run's two halves
    // and the whole of it are each used once. Only what lies on the outline is outline.
    if (!onOwnEdge((x[a] + x[b]) / 2, (z[a] + z[b]) / 2)) continue;
    if (kerb[a] && kerb[b]) kerbEdges.push(a, b);
    else backEdges.push(a, b);
  }
  // The back let down into the ground. Only a corner of a back edge: one on a tile's seam
  // in the middle of the paving is the next tile's paving carrying on, and let down it
  // would be a trench along the seam.
  const sink = ground.backSink ?? 0;
  const sunk = new Uint8Array(x.length);
  if (sink > 0) {
    for (const index of backEdges) {
      if (kerb[index] || sunk[index]) continue;
      sunk[index] = 1;
      y[index] -= sink;
    }
  }
  const kerbFaces: number[] = [];
  for (let at = 0; at < kerbEdges.length; at += 2) {
    const a = kerbEdges[at], b = kerbEdges[at + 1];
    kerbFaces.push(x[a], z[a], y[a], foot[a], x[b], z[b], y[b], foot[b]);
  }
  const skirts: number[] = [];
  for (let at = 0; at < backEdges.length; at += 2) {
    const a = backEdges[at], b = backEdges[at + 1];
    // Under the ground from end to end: nothing for a skirt to hide.
    if (sunk[a] && sunk[b]) continue;
    skirts.push(x[a], z[a], y[a], y[a] - (kerb[a] ? KERB_HEIGHT + KERB_FOOT : SKIRT), x[b], z[b], y[b], y[b] - (kerb[b] ? KERB_HEIGHT + KERB_FOOT : SKIRT));
  }
  yield;
  // The stone's reach into the paving at each end of each kerb face: the face's own inward
  // normal where the kerb ends, the miter of the two where it carries on.
  const sumX = new Float64Array(x.length);
  const sumZ = new Float64Array(x.length);
  const meets = new Uint8Array(x.length);
  const inward = new Float64Array(kerbEdges.length);
  for (let at = 0; at < kerbEdges.length; at += 2) {
    const a = kerbEdges[at], b = kerbEdges[at + 1];
    const dx = x[b] - x[a], dz = z[b] - z[a];
    const length = hypot2(dx, dz) || 1;
    // The paving's triangle faces up running a to b, so the paving lies to this side.
    const nx = dz / length, nz = -dx / length;
    inward[at] = nx;
    inward[at + 1] = nz;
    for (const index of [a, b]) {
      sumX[index] += nx;
      sumZ[index] += nz;
      if (meets[index] < 255) meets[index] += 1;
    }
  }
  const stones: number[] = [];
  for (let at = 0; at < kerbEdges.length; at += 2) {
    const nx = inward[at], nz = inward[at + 1];
    for (const index of [kerbEdges[at], kerbEdges[at + 1]]) {
      if (meets[index] === 2) {
        const length = hypot2(sumX[index], sumZ[index]);
        const mx = length > 1e-9 ? sumX[index] / length : nx;
        const mz = length > 1e-9 ? sumZ[index] / length : nz;
        const scale = Math.min(MAX_MITER, 1 / Math.max(1 / MAX_MITER, mx * nx + mz * nz));
        stones.push(mx * scale, mz * scale);
      } else {
        stones.push(nx, nz);
      }
    }
    const a = kerbEdges[at], b = kerbEdges[at + 1];
    // A stone ends where no other kerb face carries it on, except on a seam, where the
    // next tile's does.
    stones.push(meets[a] === 1 && !onSeam(a) ? 1 : 0, meets[b] === 1 && !onSeam(b) ? 1 : 0);
  }
  yield;
  const fromKerb = outlinePlace(carriageway, BEHIND_REACH);
  yield;
  const place: OutlinePlace = { distance: Infinity, along: NaN };
  const behind = new Array<number>(x.length);
  const along = new Array<number>(x.length);
  for (let index = 0; index < x.length; index += 1) {
    if (index > 0 && index % PLACED_PER_YIELD === 0) yield;
    fromKerb(x[index], z[index], place);
    behind[index] = kerb[index] ? 0 : Math.min(BEHIND_REACH, place.distance);
    along[index] = place.along;
  }
  // The caller's own work after a piece (a deck's slab and parapets) starts a slice fresh.
  yield;
  const backBlend = sink > 0 ? Array.from(sunk) : undefined;
  return { top, faces: kerbFaces.concat(skirts), kerbFaces: kerbFaces.length / 8, stones, behind, along, backBlend };
}

/** Each tile's piece so far, with the ground it was built on: kept by the tile, like its
 * road triangles (roadSurfaceMesh.ts), so a street layer rebuilt a hundred metres on, or a
 * snapshot streamed in over the same streets, lays only the tiles it has not seen. */
const kept = new WeakMap<object, { signature: number; piece: SidewalkPiece }>();

/** `buildSidewalkPieceJob` for a tile, once for each ground it is asked over. */
export function* tileSidewalkPieceJob(
  tile: { box: Box; carriageway: readonly Polygon[] },
  sidewalk: readonly Polygon[],
  ground: SidewalkGround,
  groundSignature: number,
  drops: readonly KerbDrop[] = [],
): Generator<void, SidewalkPiece, void> {
  const known = kept.get(tile);
  if (known && known.signature === groundSignature) return known.piece;
  const piece = yield* buildSidewalkPieceJob(sidewalk, tile.carriageway, ground, tile.box, drops);
  kept.set(tile, { signature: groundSignature, piece });
  return piece;
}

/**
 * The pieces as one geometry for the paving material (pavements.ts's withPavingPattern):
 * `aPave` is the kind of surface in z (0 paving, -1 paving with no kerb in reach, 1 kerb
 * stone, 2 the back's edging), and in x and y a stone's metres along its face, or on the
 * paving its metres along the kerb and behind it, which its slabs are laid by. Null with
 * nothing to draw.
 */
export function sidewalkGeometry(pieces: readonly SidewalkPiece[]): THREE.BufferGeometry | null {
  return runJob(sidewalkGeometryJob(pieces));
}

/** Pieces filled between two yields of `sidewalkGeometryJob` and `buildSidewalkIndexJob`. */
const PIECES_PER_YIELD = 2;

/** Vertices and corners a kerb face's stone takes: four quads, and a cap of five corners
 * (three triangles) at an end that has one. */
const STONE_VERTICES = 16;
const STONE_CORNERS = 24;
const CAP_VERTICES = 5;
const CAP_CORNERS = 9;

/** `sidewalkGeometry` a few pieces a slice: the whole street layer's paving in one took up
 * to 23ms. */
export function* sidewalkGeometryJob(pieces: readonly SidewalkPiece[]): Generator<void, THREE.BufferGeometry | null, void> {
  let vertices = 0;
  let corners = 0;
  for (const piece of pieces) {
    const faces = piece.faces.length / 8;
    const stoned = piece.stones ? piece.kerbFaces : 0;
    vertices += piece.top.x.length + (faces - stoned) * 4 + stoned * STONE_VERTICES;
    corners += piece.top.indices.length + (faces - stoned) * 6 + stoned * STONE_CORNERS;
    if (piece.stones) {
      for (let face = 0; face < piece.kerbFaces; face += 1) {
        const caps = piece.stones[face * 6 + 4] + piece.stones[face * 6 + 5];
        vertices += caps * CAP_VERTICES;
        corners += caps * CAP_CORNERS;
      }
    }
  }
  if (corners === 0) return null;
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const pave = new Float32Array(vertices * 3);
  const paveBlend = new Float32Array(vertices);
  const index = vertices > 65_535 ? new Uint32Array(corners) : new Uint16Array(corners);
  let vertex = 0;
  let corner = 0;
  const put = (px: number, py: number, pz: number, u: number, v: number, kind: number, blend = 0) => {
    positions[vertex * 3] = px;
    positions[vertex * 3 + 1] = py;
    positions[vertex * 3 + 2] = pz;
    pave[vertex * 3] = u;
    pave[vertex * 3 + 1] = v;
    pave[vertex * 3 + 2] = kind;
    paveBlend[vertex] = blend;
    vertex += 1;
  };
  /** Triangle (a, b, c) of vertex numbers, wound so it faces along (wx, wy, wz). */
  const facing = (a: number, b: number, c: number, wx: number, wy: number, wz: number) => {
    const e1x = positions[b * 3] - positions[a * 3], e1y = positions[b * 3 + 1] - positions[a * 3 + 1], e1z = positions[b * 3 + 2] - positions[a * 3 + 2];
    const e2x = positions[c * 3] - positions[a * 3], e2y = positions[c * 3 + 1] - positions[a * 3 + 1], e2z = positions[c * 3 + 2] - positions[a * 3 + 2];
    const along = (e1y * e2z - e1z * e2y) * wx + (e1z * e2x - e1x * e2z) * wy + (e1x * e2y - e1y * e2x) * wz;
    index[corner++] = a;
    if (along >= 0) { index[corner++] = b; index[corner++] = c; } else { index[corner++] = c; index[corner++] = b; }
  };
  /** Quad p, q, r, s (in order round it) as two triangles facing along w. */
  const quad = (p: number, q: number, r: number, t: number, wx: number, wy: number, wz: number) => {
    facing(p, q, r, wx, wy, wz);
    facing(p, r, t, wx, wy, wz);
  };
  /** Each triangle's normal, area-weighted, added to its corners' and then made unit: what
   * computeVertexNormals does, a piece at a time, since no vertex is shared between two. */
  const addNormals = (fromCorner: number, toCorner: number, fromVertex: number, toVertex: number) => {
    for (let at = fromCorner; at < toCorner; at += 3) {
      const a = index[at] * 3, b = index[at + 1] * 3, c = index[at + 2] * 3;
      const e1x = positions[b] - positions[a], e1y = positions[b + 1] - positions[a + 1], e1z = positions[b + 2] - positions[a + 2];
      const e2x = positions[c] - positions[a], e2y = positions[c + 1] - positions[a + 1], e2z = positions[c + 2] - positions[a + 2];
      // (c - b) x (a - b), as three.js takes it, is e1 x e2.
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      for (const corner of [a, b, c]) {
        normals[corner] += nx;
        normals[corner + 1] += ny;
        normals[corner + 2] += nz;
      }
    }
    for (let at = fromVertex * 3; at < toVertex * 3; at += 3) {
      const length = hypot3(normals[at], normals[at + 1], normals[at + 2]);
      if (length > 0) {
        normals[at] /= length;
        normals[at + 1] /= length;
        normals[at + 2] /= length;
      }
    }
  };
  /** The stone's profile at one end of a face, five points x, y, z into `into`: the face's
   * foot, the face's top where the bevel starts, the bevel's back, the top's back, the
   * back's foot. */
  const profile = (into: Float64Array, px: number, pz: number, top: number, foot: number, ix: number, iz: number) => {
    const crown = top + KERB_STONE_LIP;
    into.set([
      px, foot, pz,
      px, crown - KERB_STONE_BEVEL, pz,
      px + ix * KERB_STONE_BEVEL, crown, pz + iz * KERB_STONE_BEVEL,
      px + ix * KERB_STONE_WIDTH, crown, pz + iz * KERB_STONE_WIDTH,
      px + ix * KERB_STONE_WIDTH, top - STONE_BACK_FOOT, pz + iz * KERB_STONE_WIDTH,
    ]);
  };
  const atA = new Float64Array(15);
  const atB = new Float64Array(15);
  /** The stone's sides between the two profiles, by point: from, to, and the way it faces
   * (out over the road, up, or back into the paving) as how much of out and up. */
  const STONE_SIDES = [[0, 1, 1, 0], [1, 2, 1, 1], [2, 3, 0, 1], [3, 4, -1, 0]] as const;
  let filled = 0;
  for (const piece of pieces) {
    if (filled > 0 && filled % PIECES_PER_YIELD === 0) yield;
    filled += 1;
    const { x, y, z, indices } = piece.top;
    const base = vertex;
    const firstCorner = corner;
    for (let at = 0; at < x.length; at += 1) {
      const along = piece.along ? piece.along[at] : NaN;
      const blend = piece.backBlend ? piece.backBlend[at] : 0;
      if (Number.isNaN(along)) put(x[at], y[at], z[at], x[at], BEHIND_REACH, -1, blend);
      else put(x[at], y[at], z[at], along, piece.behind ? piece.behind[at] : BEHIND_REACH, 0, blend);
    }
    for (let at = 0; at < indices.length; at += 1) index[corner++] = base + indices[at];
    const stones = piece.stones;
    for (let at = 0, face = 0; at < piece.faces.length; at += 8, face += 1) {
      const [ax, az, aTop, aFoot, bx, bz, bTop, bFoot] = piece.faces.slice(at, at + 8);
      const kind = face < piece.kerbFaces ? 1 : 2;
      // Stones along the face: its own direction, measured from the world's origin so two
      // faces in a line carry one row of joints.
      const length = hypot2(bx - ax, bz - az) || 1;
      const ux = (bx - ax) / length;
      const uz = (bz - az) / length;
      if (stones && kind === 1) {
        const s = face * 6;
        // Out of the paving, toward the road: the reverse of the stone's reach at a and b.
        const ox = -(stones[s] + stones[s + 2]), oz = -(stones[s + 1] + stones[s + 3]);
        const uA = ax * ux + az * uz;
        const uB = bx * ux + bz * uz;
        profile(atA, ax, az, aTop, aFoot, stones[s], stones[s + 1]);
        profile(atB, bx, bz, bTop, bFoot, stones[s + 2], stones[s + 3]);
        // Each side a quad of vertices of its own, so it is shaded flat.
        for (const [from, to, out, up] of STONE_SIDES) {
          const first = vertex;
          put(atA[from * 3], atA[from * 3 + 1], atA[from * 3 + 2], uA, 0, 1);
          put(atA[to * 3], atA[to * 3 + 1], atA[to * 3 + 2], uA, 0, 1);
          put(atB[to * 3], atB[to * 3 + 1], atB[to * 3 + 2], uB, 0, 1);
          put(atB[from * 3], atB[from * 3 + 1], atB[from * 3 + 2], uB, 0, 1);
          quad(first, first + 1, first + 2, first + 3, ox * out, up, oz * out);
        }
        // Each end the stone stops at, closed by its own profile, looking along the face.
        for (const [cap, points, u, sign] of [[stones[s + 4], atA, uA, -1], [stones[s + 5], atB, uB, 1]] as const) {
          if (!cap) continue;
          const first = vertex;
          for (let point = 0; point < 5; point += 1) put(points[point * 3], points[point * 3 + 1], points[point * 3 + 2], u, 0, 1);
          facing(first, first + 1, first + 2, ux * sign, 0, uz * sign);
          facing(first, first + 2, first + 3, ux * sign, 0, uz * sign);
          facing(first, first + 3, first + 4, ux * sign, 0, uz * sign);
        }
        continue;
      }
      const first = vertex;
      put(ax, aTop, az, ax * ux + az * uz, 0, kind);
      put(bx, bTop, bz, bx * ux + bz * uz, 0, kind);
      put(bx, bFoot, bz, bx * ux + bz * uz, 0, kind);
      put(ax, aFoot, az, ax * ux + az * uz, 0, kind);
      // a→b runs the way the paving's own triangle did, so this winds the face to look
      // out of the paving.
      index[corner++] = first; index[corner++] = first + 2; index[corner++] = first + 1;
      index[corner++] = first; index[corner++] = first + 3; index[corner++] = first + 2;
    }
    addNormals(firstCorner, corner, base, vertex);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aPave', new THREE.BufferAttribute(pave, 3));
  geometry.setAttribute('aPaveTactile', new THREE.BufferAttribute(new Float32Array(vertices), 1));
  geometry.setAttribute('aPaveBlend', new THREE.BufferAttribute(paveBlend, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

export interface PavementIndex {
  /** The paving's top under (x, z) at or below `maxHeight`, or null off every pavement. */
  topAt(x: number, z: number, maxHeight?: number): number | null;
}

/** Cell of the grid the paving's triangles are looked up in, metres. */
const INDEX_CELL = 4;

/**
 * What stands on the paving asks here how high it is: the triangle of it under a point.
 * `lift` is added to every answer's height, for a world whose real ground the pieces were
 * built without (the elevation under the relief).
 */
export function buildSidewalkIndex(pieces: readonly SidewalkPiece[], lift: (x: number, z: number) => number = () => 0): PavementIndex {
  return runJob(buildSidewalkIndexJob(pieces, lift));
}

/** `buildSidewalkIndex` a few pieces a slice: a street layer's paving at once took up to
 * 13ms. */
export function* buildSidewalkIndexJob(
  pieces: readonly SidewalkPiece[],
  lift: (x: number, z: number) => number = () => 0,
): Generator<void, PavementIndex, void> {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const { top } of pieces) {
    for (let at = 0; at < top.x.length; at += 1) {
      if (top.x[at] < minX) minX = top.x[at];
      if (top.x[at] > maxX) maxX = top.x[at];
      if (top.z[at] < minZ) minZ = top.z[at];
      if (top.z[at] > maxZ) maxZ = top.z[at];
    }
  }
  if (!(maxX >= minX)) return { topAt: () => null };
  const columns = Math.floor((maxX - minX) / INDEX_CELL) + 1;
  // Per cell: (piece, triangle start) pairs, flat.
  const cells = new Map<number, number[]>();
  for (let piece = 0; piece < pieces.length; piece += 1) {
    if (piece > 0 && piece % PIECES_PER_YIELD === 0) yield;
    const { x, z, indices } = pieces[piece].top;
    for (let at = 0; at < indices.length; at += 3) {
      const a = indices[at], b = indices[at + 1], c = indices[at + 2];
      const fromColumn = Math.floor((Math.min(x[a], x[b], x[c]) - minX) / INDEX_CELL);
      const toColumn = Math.floor((Math.max(x[a], x[b], x[c]) - minX) / INDEX_CELL);
      const fromRow = Math.floor((Math.min(z[a], z[b], z[c]) - minZ) / INDEX_CELL);
      const toRow = Math.floor((Math.max(z[a], z[b], z[c]) - minZ) / INDEX_CELL);
      for (let row = fromRow; row <= toRow; row += 1) {
        for (let column = fromColumn; column <= toColumn; column += 1) {
          const key = row * columns + column;
          const cell = cells.get(key);
          if (cell) cell.push(piece, at);
          else cells.set(key, [piece, at]);
        }
      }
    }
  }
  return {
    topAt(px, pz, maxHeight = Infinity) {
      // Off the grid's own extent first: a key built outside it lands in another row.
      if (px < minX || px > maxX || pz < minZ || pz > maxZ) return null;
      const cell = cells.get(Math.floor((pz - minZ) / INDEX_CELL) * columns + Math.floor((px - minX) / INDEX_CELL));
      if (!cell) return null;
      let best: number | null = null;
      for (let entry = 0; entry < cell.length; entry += 2) {
        const { x, y, z, indices } = pieces[cell[entry]].top;
        const at = cell[entry + 1];
        const a = indices[at], b = indices[at + 1], c = indices[at + 2];
        const det = (z[b] - z[c]) * (x[a] - x[c]) + (x[c] - x[b]) * (z[a] - z[c]);
        if (Math.abs(det) < 1e-12) continue;
        const u = ((z[b] - z[c]) * (px - x[c]) + (x[c] - x[b]) * (pz - z[c])) / det;
        const v = ((z[c] - z[a]) * (px - x[c]) + (x[a] - x[c]) * (pz - z[c])) / det;
        if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
        const height = u * y[a] + v * y[b] + (1 - u - v) * y[c] + lift(px, pz);
        if (height <= maxHeight && (best === null || height > best)) best = height;
      }
      return best;
    },
  };
}
