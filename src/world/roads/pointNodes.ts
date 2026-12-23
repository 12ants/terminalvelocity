/**
 * Points of the map that are one node, found by where they are: the ways of a snapshot share
 * no ids, only places a few centimetres apart.
 */
import type { LocalPoint } from '@/world/types';

const CELL_OFFSET = 1_048_576;

export class PointNodes<T> {
  // Filed under every cell the reach touches, so a vertex asks its own cell only. Keyed by a
  // number, as every grid here is; a world is far inside 2^20 m of its origin.
  private readonly cells = new Map<number, Array<{ point: LocalPoint; value: T }>>();
  readonly values: T[] = [];

  constructor(private readonly reach: number) {}

  private key(ix: number, iz: number): number {
    return (ix + CELL_OFFSET) * 2 * CELL_OFFSET + (iz + CELL_OFFSET);
  }

  at(point: LocalPoint): T | undefined {
    return this.cells.get(this.key(Math.floor(point.x), Math.floor(point.z)))
      ?.find((node) => Math.hypot(node.point.x - point.x, node.point.z - point.z) <= this.reach)?.value;
  }

  /** The node at `point`, or `make`'s put there. */
  ensure(point: LocalPoint, make: () => T): T {
    const known = this.at(point);
    if (known !== undefined) return known;
    const value = make();
    this.values.push(value);
    for (let ix = Math.floor(point.x - this.reach); ix <= Math.floor(point.x + this.reach); ix += 1) {
      for (let iz = Math.floor(point.z - this.reach); iz <= Math.floor(point.z + this.reach); iz += 1) {
        const key = this.key(ix, iz);
        const cell = this.cells.get(key);
        if (cell) cell.push({ point, value });
        else this.cells.set(key, [{ point, value }]);
      }
    }
    return value;
  }
}
