/**
 * Street lamps and trees grouped into square cells, so each cell is its own batch: drawn,
 * culled and cast into the shadow map on its own, and kept from one street layer to the
 * next while what stands in it has not changed.
 *
 * Coarser than the skyline's 128 m: a cell is five or six draws of lamp parts and four or
 * five of tree kinds, and at 128 m the cells in view cost about a hundred draw calls where
 * one batch had cost nine. At 256 m a quarter as many cells stand in view, and the cell a
 * rebuild leaves unchanged is still most of what is out there.
 */
export const PROP_CELL_METERS = 256;

export function propCellOf(x: number, z: number, size = PROP_CELL_METERS): { cx: number; cz: number } {
  return { cx: Math.floor(x / size), cz: Math.floor(z / size) };
}

/** A flat integer key, as the skyline's: queried for every placement, so not a string. The
 * scheme holds for cells within a million of the origin, which a 50 km world is. */
function propCellKey(cx: number, cz: number): number {
  return (cz + 1_048_576) * 2_097_152 + (cx + 1_048_576);
}

/** Squared metres from (x, z) to the nearest point of a cell; 0 inside it. */
export function propCellDistanceSq(cx: number, cz: number, x: number, z: number, size = PROP_CELL_METERS): number {
  const minX = cx * size;
  const minZ = cz * size;
  const dx = Math.max(minX - x, 0, x - (minX + size));
  const dz = Math.max(minZ - z, 0, z - (minZ + size));
  return dx * dx + dz * dz;
}

export interface PropCell<T> {
  key: number;
  cx: number;
  cz: number;
  /** Metres a side. */
  size: number;
  items: T[];
  /** What stands in the cell, hashed: equal signatures draw the same thing. */
  signature: number;
}

/** FNV-1a over 32-bit words. A placement's numbers go in at the millimetre: they come out of
 * the same deterministic walk each time, so a cell that differs at all differs there. */
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

export function hashMix(hash: number, value: number): number {
  const word = Number.isFinite(value) ? Math.round(value * 1000) | 0 : 0x7fffffff;
  let h = hash;
  for (let shift = 0; shift < 32; shift += 8) {
    h ^= (word >>> shift) & 0xff;
    h = Math.imul(h, FNV_PRIME);
  }
  return h >>> 0;
}

export function hashString(hash: number, value: string): number {
  let h = hash;
  for (let index = 0; index < value.length; index += 1) {
    h ^= value.charCodeAt(index) & 0xff;
    h = Math.imul(h, FNV_PRIME);
  }
  return h >>> 0;
}

/**
 * Groups placements into cells, in the order they were given, and signs each cell from
 * `sign` (which folds one placement into a running hash) and `salt` (anything outside the
 * placements that changes how the cell is drawn, such as whether lamps carry halos).
 */
export function groupIntoCells<T extends { x: number; z: number }>(
  items: readonly T[],
  sign: (hash: number, item: T) => number,
  salt = 0,
  size = PROP_CELL_METERS,
): Map<number, PropCell<T>> {
  const cells = new Map<number, PropCell<T>>();
  for (const item of items) {
    const { cx, cz } = propCellOf(item.x, item.z, size);
    const key = propCellKey(cx, cz);
    let cell = cells.get(key);
    if (!cell) {
      cell = { key, cx, cz, size, items: [], signature: hashMix(FNV_OFFSET, salt) };
      cells.set(key, cell);
    }
    cell.items.push(item);
    cell.signature = sign(cell.signature, item);
  }
  return cells;
}

export interface CellSwapPlan<T> {
  /** Live cells whose contents are unchanged: kept as they are. */
  keep: number[];
  /** Cells to build, nearest `(x, z)` first: new ones, and changed ones whose old batch
   * stays up until the new one replaces it. */
  build: PropCell<T>[];
  /** Live cells with nothing in them any more. */
  drop: number[];
}

/** What to do to go from the live cells to `next`. */
export function planCellSwap<T>(
  live: ReadonlyMap<number, { signature: number }>,
  next: ReadonlyMap<number, PropCell<T>>,
  x: number,
  z: number,
): CellSwapPlan<T> {
  const keep: number[] = [];
  const build: PropCell<T>[] = [];
  const drop: number[] = [];
  for (const key of live.keys()) if (!next.has(key)) drop.push(key);
  for (const cell of next.values()) {
    if (live.get(cell.key)?.signature === cell.signature) keep.push(cell.key);
    else build.push(cell);
  }
  build.sort((a, b) => propCellDistanceSq(a.cx, a.cz, x, z, a.size) - propCellDistanceSq(b.cx, b.cz, x, z, b.size));
  return { keep, build, drop };
}
