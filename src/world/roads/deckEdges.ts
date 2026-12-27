/**
 * The dirt along the edges of a deck's carriageway: against the kerb of its sidewalk, and
 * against the foot of its parapet where it has none.
 *
 * On the ground a gutter follows the outline of the carriageway (roadEdges.ts). A deck's is
 * not among those outlines, so a street lost its gutter at every bridge's abutment. Nor does
 * it need one planned: where the deck's kerbs and railings stand has been worked out by now,
 * openings and joints and all, and the gutter runs along them.
 *
 * Pure planning, like the ground's: rows of points, laid as strips by roadMarkings.ts.
 */
import type { RailingSection } from './bridgeRailings';
import { bends, fadeStart, type EdgePoint } from './roadEdges';
import { ROAD_EDGE_STRIPS } from './roadStyle';
import type { SidewalkPiece } from './sidewalks';

/** A railing foot this much over the deck's roadway stands on its sidewalk, metres: half a kerb. */
const ON_SIDEWALK = 0.06;
/** From a parapet's middle to the face the dirt collects against, metres. */
const PARAPET_FACE = 0.12;
/** Two pieces that end this near one another are one line, metres. */
const JOINED = 0.05;
/** A shorter run is a scrap in a corner. */
const MIN_RUN = 3;
/** Pieces or points worked through between two yields. A long bridge has thousands, and each
 * asks the deck's height or looks for the piece that follows it: one deck in one go stopped a
 * slow machine for a tenth of a second (2026-12-27). */
const PIECES_PER_YIELD = 48;

interface Piece {
  ax: number; az: number; bx: number; bz: number;
  /** Out of the carriageway, a unit long. */
  outX: number; outZ: number;
}

/** The gutters of one deck: `heightAt` is its roadway's surface. */
export function* deckGuttersJob(
  heightAt: (x: number, z: number) => number,
  railing: readonly RailingSection[],
  sidewalk: Pick<SidewalkPiece, 'faces' | 'kerbFaces' | 'stones'> | null,
): Generator<void, EdgePoint[][], void> {
  const pieces: Piece[] = [];
  const add = (ax: number, az: number, bx: number, bz: number, inset: number, side: number) => {
    const length = Math.hypot(bx - ax, bz - az);
    if (length < 1e-3) return;
    const outX = (-side * (bz - az)) / length;
    const outZ = (side * (bx - ax)) / length;
    pieces.push({ ax: ax - outX * inset, az: az - outZ * inset, bx: bx - outX * inset, bz: bz - outZ * inset, outX, outZ });
  };
  // A railing's line has the deck on the one hand all the way round (bridgeDecks.ts).
  for (let section = 0; section < railing.length; section += 1) {
    if (section % PIECES_PER_YIELD === PIECES_PER_YIELD - 1) yield;
    const { a, b } = railing[section];
    if (a.y - heightAt(a.x, a.z) > ON_SIDEWALK || b.y - heightAt(b.x, b.z) > ON_SIDEWALK) continue;
    add(a.x, a.z, b.x, b.z, PARAPET_FACE, 1);
  }
  if (sidewalk?.stones) {
    for (let face = 0; face < sidewalk.kerbFaces; face += 1) {
      if (face % PIECES_PER_YIELD === PIECES_PER_YIELD - 1) yield;
      const [ax, az, , , bx, bz] = sidewalk.faces.slice(face * 8, face * 8 + 6);
      // The stone reaches into the paving, which is out of the carriageway.
      const [atAX, atAZ, atBX, atBZ] = sidewalk.stones.slice(face * 6, face * 6 + 4);
      const into = (atAX + atBX) * -(bz - az) + (atAZ + atBZ) * (bx - ax);
      add(ax, az, bx, bz, 0, into >= 0 ? 1 : -1);
    }
  }
  // As high as the deck is under the strip's middle, which lies in from the edge.
  const { middle } = ROAD_EDGE_STRIPS.gutter;
  const lines: EdgePoint[][] = [];
  let raised = 0;
  for (const line of yield* chainedJob(pieces)) {
    const onDeck: EdgePoint[] = [];
    for (const point of line) {
      raised += 1;
      if (raised % PIECES_PER_YIELD === 0) yield;
      onDeck.push({ ...point, y: heightAt(point.x + point.outX * middle, point.z + point.outZ * middle) });
    }
    lines.push(bends(onDeck));
  }
  return lines;
}

/** The pieces joined end to end into lines, mitered where they meet and faded at open ends. */
function* chainedJob(pieces: readonly Piece[]): Generator<void, EdgePoint[][], void> {
  const keyOf = (x: number, z: number) => (Math.round(x / JOINED) + 67_108_864) * 134_217_728 + (Math.round(z / JOINED) + 67_108_864);
  const startsAt = new Map<number, number[]>();
  pieces.forEach(({ ax, az }, index) => {
    const key = keyOf(ax, az);
    const known = startsAt.get(key);
    if (known) known.push(index);
    else startsAt.set(key, [index]);
  });
  /** The piece that carries `index` on. An end rounds to a cell beside its fellow's as often as not. */
  const following = ({ bx, bz }: Piece, index: number) => {
    let best = -1;
    let nearest = JOINED + PARAPET_FACE;
    for (let dx = -3; dx <= 3; dx += 1) {
      for (let dz = -3; dz <= 3; dz += 1) {
        for (const other of startsAt.get(keyOf(bx + dx * JOINED, bz + dz * JOINED)) ?? []) {
          const away = Math.hypot(pieces[other].ax - bx, pieces[other].az - bz);
          if (other === index || away > nearest) continue;
          nearest = away;
          best = other;
        }
      }
    }
    return best;
  };
  const next: number[] = [];
  for (let index = 0; index < pieces.length; index += 1) {
    if (index % PIECES_PER_YIELD === PIECES_PER_YIELD - 1) yield;
    next.push(following(pieces[index], index));
  }
  const hasBefore = new Uint8Array(pieces.length);
  for (const other of next) if (other >= 0) hasBefore[other] = 1;
  const used = new Uint8Array(pieces.length);
  const lines: EdgePoint[][] = [];
  const order = [...pieces.keys()].sort((a, b) => hasBefore[a] - hasBefore[b] || a - b);
  for (const start of order) {
    if (used[start]) continue;
    const run: Piece[] = [];
    let at = start;
    let length = 0;
    while (at >= 0 && !used[at]) {
      used[at] = 1;
      run.push(pieces[at]);
      length += Math.hypot(pieces[at].bx - pieces[at].ax, pieces[at].bz - pieces[at].az);
      at = next[at];
    }
    if (length < MIN_RUN) continue;
    const closed = at === start;
    const line = [...run, null].map((piece, index): EdgePoint => {
      const before = run[index - 1] ?? (closed ? run[run.length - 1] : piece!);
      const after = piece ?? (closed ? run[0] : before);
      const mx = before.outX + after.outX;
      const mz = before.outZ + after.outZ;
      const along = Math.hypot(mx, mz) || 1;
      return { x: piece ? piece.ax : before.bx, z: piece ? piece.az : before.bz, outX: mx / along, outZ: mz / along, strength: 1 };
    });
    if (!closed) {
      fadeStart(line);
      line.reverse();
      fadeStart(line);
      line.reverse();
    }
    // The outside always on the one hand going along, so every strip faces up.
    const { outX, outZ } = run[0];
    if ((run[0].bz - run[0].az) * outX - (run[0].bx - run[0].ax) * outZ > 0) line.reverse();
    lines.push(line);
  }
  return lines;
}
