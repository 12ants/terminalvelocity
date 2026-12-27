/**
 * Lamps and trees coming in one by one, rather than a whole 256 m cell of them at a time.
 *
 * A cell is still one batch, built and handed to the GPU whole; what grows is how many of
 * its instances are drawn (`InstancedMesh.count`). They are put in the batch in the order
 * they arrive, so a count is all it takes: no buffer is written again and no shader has to
 * know. A front runs out from the player at ARRIVAL_SPEED and each stands as it passes, so
 * the street fills in from where the player is, across cells as within one.
 *
 * What is in is a function of the animation clock alone, like everything else that moves. The
 * trees are the exception: they come in one a frame, so that no frame brings a crowd of them
 * however late it is (propCellLayer.ts' `turnOf`).
 */
import type * as THREE from 'three';
import { hashMix } from './propCells';

/** Metres a second the front runs out at. A street's lamps, some 25 m apart, then come in
 * about six a second each way, which reads as one after another, and the whole street layer
 * (400 m) is in within three seconds: no later than a driver through town could reach any. */
export const ARRIVAL_SPEED = 160;

interface Standing { x: number; z: number }

/** The front queued cells come in along: when it set off, and how far out it began. Null until
 * the first cell with anything new in it says: what is new only at the far edge, as all of it
 * is to someone driving on, does not wait for the front to cross the ground before it. */
export interface ArrivalFront { since: number; from: number | null }

const placeKey = (item: Standing): number => hashMix(hashMix(0x811c9dc5, item.x), item.z);

/**
 * A cell's items in the order they come in, and when. Those `standing` in the batch this one
 * replaces are first and in already: a cell is drawn again when one lamp in it changes, and
 * the rest must not go out and come back.
 */
export function orderArrivals<T extends Standing>(
  items: readonly T[],
  standing: readonly Standing[],
  player: Standing,
  now: number,
  front: ArrivalFront,
): { items: T[]; times: number[] } {
  const there = new Set(standing.map(placeKey));
  const ranked = items.map((item) => ({
    item,
    distance: there.has(placeKey(item)) ? -1 : Math.hypot(item.x - player.x, item.z - player.z),
  }));
  ranked.sort((a, b) => a.distance - b.distance);
  const nearest = ranked.find(({ distance }) => distance >= 0)?.distance;
  const first = nearest ?? 0;
  front.from ??= nearest ?? null;
  // From when the cell is built if the front has passed it by then: caught up with all at
  // once, a cell that was late would pop in whole.
  const start = Math.max(now, front.since + Math.max(0, first - (front.from ?? first)) / ARRIVAL_SPEED);
  return {
    items: ranked.map(({ item }) => item),
    times: ranked.map(({ distance }) => (distance < 0 ? -Infinity : start + (distance - first) / ARRIVAL_SPEED)),
  };
}

export interface Arrivals {
  meshes: ReadonlyArray<{ mesh: THREE.InstancedMesh; itemOf: readonly number[] }>;
  /** When each item comes in, ascending. */
  times: readonly number[];
  /** How many are in. */
  shown: number;
}

/** Starts a built batch off with nothing of it drawn. */
export function instanceArrivals(meshes: Arrivals['meshes'], times: readonly number[]): Arrivals {
  for (const { mesh } of meshes) {
    // Over all of them, while all are counted: three works it out from `count` the first time
    // it culls the mesh and keeps it, and would cull the batch by its first lamp for good.
    if (!mesh.boundingSphere) mesh.computeBoundingSphere();
    mesh.count = 0;
  }
  return { meshes, times, shown: 0 };
}

/** Draws every item due by `seconds`. Returns how many are in. */
export function shownAt(arrivals: Arrivals, seconds: number): number {
  const { times } = arrivals;
  let shown = arrivals.shown;
  while (shown < times.length && times[shown] <= seconds) shown += 1;
  return showFirst(arrivals, shown);
}

/** Draws the first `shown` items. Returns how many are in. */
export function showFirst(arrivals: Arrivals, shown: number): number {
  const { meshes } = arrivals;
  if (shown === arrivals.shown) return shown;
  arrivals.shown = shown;
  for (const { mesh, itemOf } of meshes) {
    let count = mesh.count;
    while (count < itemOf.length && itemOf[count] < shown) count += 1;
    mesh.count = count;
  }
  return shown;
}
