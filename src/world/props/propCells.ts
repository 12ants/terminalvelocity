import { SKYLINE_CELL_METERS, skylineCellDistanceSq, skylineCellKey, skylineCellOf } from '@/world/buildings/buildingSkyline';

/**
 * Street lamps and trees grouped into the skyline's 128 m cells, so each cell is its own
 * batch: drawn, culled and cast into the shadow map on its own, and kept from one street
 * layer to the next while what stands in it has not changed.
 */
export const PROP_CELL_METERS = SKYLINE_CELL_METERS;

export interface PropCell<T> {
  key: number;
  cx: number;
  cz: number;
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
): Map<number, PropCell<T>> {
  const cells = new Map<number, PropCell<T>>();
  for (const item of items) {
    const { cx, cz } = skylineCellOf(item.x, item.z);
    const key = skylineCellKey(cx, cz);
    let cell = cells.get(key);
    if (!cell) {
      cell = { key, cx, cz, items: [], signature: hashMix(FNV_OFFSET, salt) };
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
  build.sort((a, b) => skylineCellDistanceSq(a.cx, a.cz, x, z) - skylineCellDistanceSq(b.cx, b.cz, x, z));
  return { keep, build, drop };
}
