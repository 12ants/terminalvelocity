/**
 * The roofs of the stone city: blocks built wall to wall, each under a slope toward the
 * street and another toward the yard, with a level deck between them.
 *
 * Such a house is rarely the rectangle roofShape.ts can raise a ridge over, so all of them
 * had flat lids, and Gamla stan and Södermalm ended in a level line of boxes against the sky. This
 * roof takes any outline: every wall that stands free leans in by the same distance, and a
 * wall shared with the next house (a brandvägg) carries straight up as a gable. Where two
 * neighbours are of one height the slope then runs on from the one to the other.
 *
 * Only a house that stands against another, or round a yard of its own, gets one. The tiles do not say how old a block
 * is, and that is what tells the old city from the freestanding slabs, whose roofs are flat.
 *
 * Pure geometry: no THREE. The slopes are two triangles a wall, over the lid the flat roof
 * had anyway.
 */
import { pointInRing, ringBounds } from '@/world/geo';
import { polygonArea } from '@/world/orientedRect';
import { courtyardsOf } from './courtyards';
import type { LocalPoint, WorldBuilding } from '@/world/types';

/** Below is a house's own roof (roofShape.ts); above is a tower, whose top is flat. */
const BLOCK_MIN_HEIGHT = 9;
const BLOCK_MAX_HEIGHT = 27;
const BLOCK_MIN_AREA = 60;
const BLOCK_MAX_AREA = 2600;
/** The same round a yard, where the wings are what has a roof each. */
const BLOCK_MAX_YARD_AREA = 9000;
/** An outline past this is a whole traced quarter: its roofs are many, not one. */
const BLOCK_MAX_CORNERS = 60;

/** How far in the slope runs, tried from the widest: a narrow wing has no room for more. */
const SLOPE_DEPTHS = [3, 2.2, 1.5] as const;
/** Rise per metre in, about 44 degrees: steep enough to be seen from the street. */
const BLOCK_SLOPE = 0.96;
/** How far the eaves stand out over the street. */
const BLOCK_OVERHANG = 0.28;
/** Shortest edge the deck may be left with. Under it the outline has folded over itself. */
const MIN_DECK_EDGE = 0.25;
const MIN_DECK_AREA = 6;
/** How far a corner may run off from its own when its two walls lean in, in slope depths:
 * a needle of a corner shoots across the house. */
const MAX_MITRE = 3;

/** Two traced corners this close are one: the tiles round to some 0.3 m, a feature at a time. */
const SHARED_CORNER = 0.45;
const CORNER_CELL = 1;
/** A neighbour lower than this share of the house is a shed in its yard, not the next house. */
const NEIGHBOUR_HEIGHT_SHARE = 0.55;

/** One closed line of walls: the outline, or a yard's. */
export interface BlockWalls {
  /** Open, and wound with the house on its left: the outline's shoelace area is positive, a
   * yard's negative. */
  ring: LocalPoint[];
  /** Per edge, from corner i to the next: whether it is shared with the next house. */
  party: boolean[];
  /** The eaves' and the deck's corners, one of each to each corner of `ring`. */
  eaves: LocalPoint[];
  deck: LocalPoint[];
}

export interface BlockRoof {
  /** The outline first, then the yards. */
  walls: BlockWalls[];
  /** How far in the slopes run, and how far up. */
  depth: number;
  rise: number;
}

function eligible(building: WorldBuilding): boolean {
  if ((building.minHeight ?? 0) > 0 || building.partOf) return false;
  if (!(building.height > BLOCK_MIN_HEIGHT) || building.height > BLOCK_MAX_HEIGHT) return false;
  const corners = building.rings.reduce((sum, ring) => sum + ring.length, 0);
  return corners >= 3 && corners <= BLOCK_MAX_CORNERS;
}

/** Buildings looked at between yields. */
const PARTY_CHUNK = 256;

/**
 * Tells every block which of its walls are shared (`partyEdges`), for the roof to be the same
 * wherever it is asked about: the drawn one, the skyline's and the one stood on. By corners
 * alone, since OSM traces adjoining houses along one line: an edge both of whose ends are
 * corners of the same neighbour is the wall between them. partyWalls.ts probes instead, and
 * finds more, at a cost only the houses near the player are worth.
 */
export function* markPartyEdgesJob(buildings: readonly WorldBuilding[]): Generator<void, WorldBuilding[]> {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  const tall: number[] = [];
  buildings.forEach((building, index) => {
    if (!(building.height > BLOCK_MIN_HEIGHT * NEIGHBOUR_HEIGHT_SHARE) || !building.rings[0]?.length) return;
    const bounds = ringBounds(building.rings[0]);
    if (!Number.isFinite(bounds.minX + bounds.maxX + bounds.minZ + bounds.maxZ)) return;
    tall.push(index);
    minX = Math.min(minX, bounds.minX);
    minZ = Math.min(minZ, bounds.minZ);
    maxX = Math.max(maxX, bounds.maxX);
    maxZ = Math.max(maxZ, bounds.maxZ);
  });
  if (tall.length < 2) return [...buildings];
  // A cell to spare on every side, so the cells round a corner never wrap onto another row.
  const columns = Math.floor((maxX - minX) / CORNER_CELL) + 3;
  const cellOf = (point: LocalPoint) => (Math.floor((point.z - minZ) / CORNER_CELL) + 1) * columns
    + Math.floor((point.x - minX) / CORNER_CELL) + 1;
  const corners = new Map<number, { point: LocalPoint; index: number }[]>();
  let work = 0;
  for (const index of tall) {
    for (const point of buildings[index].rings[0]) {
      const cell = cellOf(point);
      const known = corners.get(cell);
      if (known) known.push({ point, index });
      else corners.set(cell, [{ point, index }]);
    }
    if (++work % PARTY_CHUNK === 0) yield;
  }
  const neighboursAt = (point: LocalPoint, own: number, minHeight: number): number[] => {
    const found: number[] = [];
    const cell = cellOf(point);
    for (let row = -1; row <= 1; row += 1) {
      for (let column = -1; column <= 1; column += 1) {
        for (const corner of corners.get(cell + row * columns + column) ?? []) {
          if (corner.index === own || buildings[corner.index].height < minHeight) continue;
          const dx = corner.point.x - point.x;
          const dz = corner.point.z - point.z;
          if (dx * dx + dz * dz <= SHARED_CORNER * SHARED_CORNER) found.push(corner.index);
        }
      }
    }
    return found;
  };
  const marked = [...buildings];
  for (const index of tall) {
    if (++work % PARTY_CHUNK === 0) yield;
    const building = buildings[index];
    if (!eligible(building)) continue;
    const ring = building.rings[0];
    const near = ring.map((point) => neighboursAt(point, index, building.height * NEIGHBOUR_HEIGHT_SHARE));
    const partyEdges = ring.map((point, at) => {
      const next = (at + 1) % ring.length;
      // Two corners of one neighbour a step apart are one corner of it.
      if (Math.hypot(ring[next].x - point.x, ring[next].z - point.z) < 1) return false;
      return near[at].some((other) => near[next].includes(other));
    });
    if (partyEdges.includes(true)) marked[index] = { ...building, partyEdges };
  }
  return marked;
}

function signedArea(ring: readonly LocalPoint[]): number {
  let sum = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum / 2;
}

/** `ring` with edge i moved in by `insets[i]`, corner for corner, or null where two walls in
 * one line move by different amounts, or a corner runs off. */
function insetEdges(ring: readonly LocalPoint[], insets: readonly number[]): LocalPoint[] | null {
  const count = ring.length;
  const normals = ring.map((point, index) => {
    const next = ring[(index + 1) % count];
    const length = Math.hypot(next.x - point.x, next.z - point.z);
    // Inward, for a ring of positive area.
    return { x: -(next.z - point.z) / length, z: (next.x - point.x) / length };
  });
  const reach = Math.max(...insets.map(Math.abs)) * MAX_MITRE;
  const moved: LocalPoint[] = [];
  for (let index = 0; index < count; index += 1) {
    const before = (index + count - 1) % count;
    const p = normals[before];
    const q = normals[index];
    const cross = p.x * q.z - p.z * q.x;
    let dx: number;
    let dz: number;
    if (Math.abs(cross) < 0.03) {
      if (p.x * q.x + p.z * q.z < 0 || Math.abs(insets[before] - insets[index]) > 1e-6) return null;
      dx = q.x * insets[index];
      dz = q.z * insets[index];
    } else {
      // Where the two moved lines meet: p.d = insets[before], q.d = insets[index].
      dx = (insets[before] * q.z - insets[index] * p.z) / cross;
      dz = (insets[index] * p.x - insets[before] * q.x) / cross;
    }
    if (Math.hypot(dx, dz) > reach) return null;
    moved.push({ x: ring[index].x + dx, z: ring[index].z + dz });
  }
  return moved;
}

function crosses(a: LocalPoint, b: LocalPoint, c: LocalPoint, d: LocalPoint): boolean {
  const side = (p: LocalPoint, q: LocalPoint, r: LocalPoint) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** Whether every edge of the moved line still runs its own way, and none crosses another. */
function soundLine(ring: readonly LocalPoint[], deck: readonly LocalPoint[]): boolean {
  const count = ring.length;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    const ex = ring[next].x - ring[index].x;
    const ez = ring[next].z - ring[index].z;
    const along = (deck[next].x - deck[index].x) * ex + (deck[next].z - deck[index].z) * ez;
    if (along < MIN_DECK_EDGE * Math.hypot(ex, ez)) return false;
    for (let other = index + 2; other < count; other += 1) {
      if ((other + 1) % count === index) continue;
      if (crosses(deck[index], deck[next], deck[other], deck[(other + 1) % count])) return false;
    }
  }
  return true;
}

/** Whether the lines leave a deck between them: the yards' inside the outline's, clear of it
 * and of each other. */
function soundDeck(decks: readonly LocalPoint[][]): boolean {
  let area = 0;
  for (let a = 0; a < decks.length; a += 1) {
    area += signedArea(decks[a]);
    if (a > 0 && !pointInRing(decks[a][0], decks[0])) return false;
    for (let b = a + 1; b < decks.length; b += 1) {
      if (a > 0 && (pointInRing(decks[b][0], decks[a]) || pointInRing(decks[a][0], decks[b]))) return false;
      for (let i = 0; i < decks[a].length; i += 1) {
        for (let j = 0; j < decks[b].length; j += 1) {
          if (crosses(decks[a][i], decks[a][(i + 1) % decks[a].length], decks[b][j], decks[b][(j + 1) % decks[b].length])) return false;
        }
      }
    }
  }
  return area >= MIN_DECK_AREA;
}

/** Corners the outline can do without: doubled, or in the middle of a straight wall. Two walls
 * in a line are one only when both are shared or neither is. */
function tidy(ring: readonly LocalPoint[], party: readonly boolean[]): { ring: LocalPoint[]; party: boolean[] } {
  const points: LocalPoint[] = [];
  const shared: boolean[] = [];
  ring.forEach((point, index) => {
    const next = ring[(index + 1) % ring.length];
    if (Math.hypot(next.x - point.x, next.z - point.z) < 0.05) return;
    points.push(point);
    shared.push(party[index]);
  });
  for (let index = points.length - 1; index >= 0 && points.length > 3; index -= 1) {
    const before = (index + points.length - 1) % points.length;
    const a = points[before];
    const b = points[index];
    const c = points[(index + 1) % points.length];
    if (shared[before] !== shared[index]) continue;
    const off = Math.abs((c.x - a.x) * (b.z - a.z) - (c.z - a.z) * (b.x - a.x)) / Math.max(Math.hypot(c.x - a.x, c.z - a.z), 1e-6);
    const forward = (b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z) > 0;
    if (!forward || off > 0.05) continue;
    points.splice(index, 1);
    shared.splice(index, 1);
  }
  return { ring: points, party: shared };
}

/** `ring` tidied and wound with the house on its left. */
function wound(outline: readonly LocalPoint[], shared: readonly boolean[], yard: boolean): { ring: LocalPoint[]; party: boolean[] } {
  const { ring, party } = tidy(outline, shared);
  if (signedArea(ring) > 0 !== yard) return { ring, party };
  // Edge i of the reversed ring is the one that led into its corner.
  return { ring: ring.reverse(), party: party.map((_, index) => party[(2 * party.length - 2 - index) % party.length]) };
}

/** The roof over a block that stands against its neighbours or round a yard of its own, or
 * null where it has none, or no slope fits its outline. */
export function planBlockRoof(building: WorldBuilding): BlockRoof | null {
  const yards = courtyardsOf(building);
  if (!(building.partyEdges || yards.length) || !eligible(building)) return null;
  const outline = building.rings[0];
  const area = yards.reduce((sum, yard) => sum - polygonArea(yard), polygonArea(outline));
  if (area < BLOCK_MIN_AREA || area > (yards.length ? BLOCK_MAX_YARD_AREA : BLOCK_MAX_AREA)) return null;
  const lines = [
    wound(outline, building.partyEdges ?? outline.map(() => false), false),
    ...yards.map((yard) => wound(yard, yard.map(() => false), true)),
  ];
  if (lines.some(({ ring }) => ring.length < 3) || !lines[0].party.includes(false)) return null;
  const moved = (inset: number) => lines.map(({ ring, party }) => insetEdges(ring, party.map((shared) => (shared ? 0 : inset))));
  const eaves = moved(-BLOCK_OVERHANG);
  if (eaves.includes(null)) return null;
  for (const depth of SLOPE_DEPTHS) {
    const decks = moved(depth);
    if (!decks.every((deck, index) => deck && soundLine(lines[index].ring, deck))) continue;
    if (!soundDeck(decks as LocalPoint[][])) continue;
    return { walls: lines.map((line, index) => ({ ...line, eaves: eaves[index]!, deck: decks[index]! })), depth, rise: depth * BLOCK_SLOPE };
  }
  return null;
}

/** How far the eaves' edge hangs under the slope's height at the wall. */
export const BLOCK_EAVE_DROP = BLOCK_OVERHANG * BLOCK_SLOPE;

/** Height of the roof over the eave line at the walls, or null outside the outline. */
export function blockRoofHeight(roof: BlockRoof, x: number, z: number): number | null {
  let nearest = Infinity;
  for (let line = 0; line < roof.walls.length; line += 1) {
    const { ring, party } = roof.walls[line];
    if (pointInRing({ x, z }, ring) !== (line === 0)) return null;
    for (let index = 0; index < ring.length; index += 1) {
      if (party[index]) continue;
      const a = ring[index];
      const b = ring[(index + 1) % ring.length];
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / (ex * ex + ez * ez)));
      nearest = Math.min(nearest, Math.hypot(x - a.x - ex * t, z - a.z - ez * t));
    }
  }
  return Math.min(roof.rise, nearest * BLOCK_SLOPE);
}
