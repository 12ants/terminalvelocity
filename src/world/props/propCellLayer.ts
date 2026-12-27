import * as THREE from 'three';
import type { WorldProp } from './propRegistry';
import { instanceArrivals, orderArrivals, showFirst, shownAt, type ArrivalFront, type Arrivals } from './propArrivals';
import { planCellSwap, type PropCell } from './propCells';

/** `now`: nobody sees it come. `turn`: one a frame. `wait`: not yet. */
export type Turn = 'now' | 'turn' | 'wait';

/** One cell's drawn batch. */
export interface CellBatch {
  group: THREE.Object3D;
}

export interface PropCellLayerOptions<T, B extends CellBatch> {
  /** Parent the cells' groups are added to. */
  parent: THREE.Object3D;
  /** Draws one cell's placements. */
  build(items: T[], cell: PropCell<T>): B;
  /** The collision frames of a built cell, round the street layer's anchor. Asked again for
   * every live cell when the layer is retargeted, since a kept cell's anchor has moved. */
  propsOf(batch: B, items: T[], anchorX: number, anchorZ: number): WorldProp[];
  /** Placement ids against their instance in the batch, for whatever switches one off. */
  idsOf?(items: T[]): readonly string[];
  /** Frees a batch taken out of the scene. */
  dispose(batch: B): void;
  /** Called with each batch before it goes into the scene: what has to happen off screen,
   * such as compiling its programs. */
  prepare?(batch: B, cell: PropCell<T>): void;
  /** Which item each instance of a batch's meshes belongs to, ascending within a mesh. With
   * it a cell's items come in one by one, nearest first (propArrivals.ts); without, a cell
   * is all there the moment it goes in. */
  arriving?(batch: B, items: readonly T[]): ReadonlyArray<{ mesh: THREE.InstancedMesh; itemOf: readonly number[] }>;
  /** Called with each item as it comes in, one already standing in the cell's last batch
   * excepted. */
  onArrive?(item: T): void;
  /** When an item may come in. With it the clock brings in none: each frame has in whatever may
   * come at once, up to the first in each cell that has to take turns or wait, and of those
   * whose turn it could be the nearest one alone. */
  turnOf?(item: T): Turn;
  /** The share of a frame's turn an item takes up, 1 unless given: with a third, three may come
   * in one frame. */
  turnShare?(item: T): number;
}

interface LiveCell<T, B> {
  /** In the order they arrive, which is the order the batch draws them in. */
  items: T[];
  batch: B;
  props: WorldProp[];
  /** Null once every item is in. */
  arrivals: Arrivals | null;
}

export interface PropCellLayer<T, B extends CellBatch> {
  /** Moves the layer onto `cells`: drops the cells that have emptied at once, keeps the
   * unchanged ones, and queues the rest nearest the player first (the anchor, unless told:
   * the street layer's lies ahead of a moving player). A changed cell's
   * old batch stays up until its new one replaces it, so nothing blinks out meanwhile. */
  retarget(cells: ReadonlyMap<number, PropCell<T>>, anchorX: number, anchorZ: number, player?: { x: number; z: number }): void;
  /** Builds queued cells until `deadline` (performance.now() time), at least one when
   * `atLeastOne`. Returns how many were built. */
  pump(deadline: number, atLeastOne: boolean): number;
  /** Builds every queued cell, and has everything in at once. */
  flush(): void;
  /** Queued cells not built yet. */
  pending(): number;
  /** Brings in the items due by `seconds`, on the world's animation clock. */
  setTime(seconds: number): void;
  /** Every item that is in. */
  standing(): IterableIterator<T>;
  /** Whether any built cell still has items to come in. */
  arriving(): boolean;
  /** Bumped whenever a cell goes in or comes out. */
  version(): number;
  batches(): IterableIterator<B>;
  /** Every live cell's collision frames, one array until the next change. */
  props(): WorldProp[];
  /** The batch and instance index drawing the placement `id`. */
  find(id: string): { batch: B; index: number } | null;
  /** How many cells were built and how many kept by the last retarget, for the build log. */
  lastRetarget(): { kept: number; queued: number; dropped: number };
  clear(): void;
}

export function createPropCellLayer<T extends { x: number; z: number }, B extends CellBatch>(options: PropCellLayerOptions<T, B>): PropCellLayer<T, B> {
  const live = new Map<number, LiveCell<T, B>>();
  const signatures = new Map<number, { signature: number }>();
  let queue: PropCell<T>[] = [];
  let anchorX = 0;
  let anchorZ = 0;
  let version = 0;
  let propsCache: WorldProp[] | null = null;
  let idIndex: Map<string, { batch: B; index: number }> | null = null;
  let last = { kept: 0, queued: 0, dropped: 0 };
  let now = 0;
  let playerX = 0;
  let playerZ = 0;
  /** When the front the queued cells' items come in along set off, and from how far out. */
  let front: ArrivalFront = { since: 0, from: null };
  const arrivingCells = new Set<LiveCell<T, B>>();

  const changed = () => {
    version += 1;
    propsCache = null;
    idIndex = null;
  };

  const remove = (key: number) => {
    const entry = live.get(key);
    if (!entry) return;
    entry.batch.group.removeFromParent();
    options.dispose(entry.batch);
    arrivingCells.delete(entry);
    live.delete(key);
    signatures.delete(key);
  };

  const bringIn = (entry: LiveCell<T, B>, seconds: number) => {
    if (entry.arrivals) arrived(entry, entry.arrivals.shown, shownAt(entry.arrivals, seconds));
  };

  const arrived = (entry: LiveCell<T, B>, before: number, shown: number) => {
    for (let index = before; index < shown; index += 1) options.onArrive?.(entry.items[index]);
    if (shown < entry.items.length) return;
    entry.arrivals = null;
    arrivingCells.delete(entry);
  };

  /** One frame's worth, where items take turns. */
  const takeTurns = (turnOf: (item: T) => Turn) => {
    for (let left = 1; left > 1e-6;) left -= takeTurn(turnOf, left);
  };

  /** Has in what comes at once, and the nearest item if its share is `left` of the turn.
   * Returns the share it took, or all that was left if nothing came. */
  const takeTurn = (turnOf: (item: T) => Turn, left: number): number => {
    let next: LiveCell<T, B> | null = null;
    let nearest = Infinity;
    for (const entry of [...arrivingCells]) {
      const arrivals = entry.arrivals!;
      const before = arrivals.shown;
      let shown = before;
      let turn: Turn = 'now';
      while (shown < entry.items.length && (turn = turnOf(entry.items[shown])) === 'now') shown += 1;
      arrived(entry, before, showFirst(arrivals, shown));
      if (turn !== 'turn') continue;
      const { x, z } = entry.items[shown];
      const distance = Math.hypot(x - playerX, z - playerZ);
      if (distance >= nearest) continue;
      nearest = distance;
      next = entry;
    }
    if (!next) return left;
    const { shown } = next.arrivals!;
    const share = options.turnShare?.(next.items[shown]) ?? 1;
    if (share > left + 1e-6) return left;
    arrived(next, shown, showFirst(next.arrivals!, shown + 1));
    return share;
  };

  /** A batch's frames are read off its meshes, each part up to its mesh's `count`: asked
   * for with every instance counted, or an item still to come in would have none. */
  const propsWhole = (entry: LiveCell<T, B>): WorldProp[] => {
    const meshes = entry.arrivals?.meshes ?? [];
    const counts = meshes.map(({ mesh }) => mesh.count);
    for (const { mesh, itemOf } of meshes) mesh.count = itemOf.length;
    const props = options.propsOf(entry.batch, entry.items, anchorX, anchorZ);
    meshes.forEach(({ mesh }, index) => { mesh.count = counts[index]; });
    return props;
  };

  const buildOne = (cell: PropCell<T>, atOnce: boolean) => {
    const before = live.get(cell.key);
    const standing = before ? before.items.slice(0, before.arrivals?.shown) : [];
    const { items, times } = options.arriving
      ? orderArrivals(cell.items, standing, { x: playerX, z: playerZ }, now, front)
      : { items: cell.items, times: null };
    const batch = options.build(items, cell);
    options.prepare?.(batch, cell);
    remove(cell.key);
    options.parent.add(batch.group);
    const entry: LiveCell<T, B> = { items, batch, props: [], arrivals: null };
    entry.props = propsWhole(entry);
    if (times) {
      // Due by the clock only if it stood here already; flush() has everything in all the same.
      const due = options.turnOf ? times.map((time) => (time === -Infinity ? time : Infinity)) : times;
      entry.arrivals = instanceArrivals(options.arriving!(batch, items), due);
      arrivingCells.add(entry);
      bringIn(entry, atOnce ? Infinity : now);
    }
    live.set(cell.key, entry);
    signatures.set(cell.key, { signature: cell.signature });
    changed();
  };

  const layer: PropCellLayer<T, B> = {
    retarget(cells, x, z, player) {
      anchorX = x;
      anchorZ = z;
      playerX = player?.x ?? x;
      playerZ = player?.z ?? z;
      const plan = planCellSwap(signatures, cells, playerX, playerZ);
      front = { since: now, from: null };
      for (const key of plan.drop) remove(key);
      for (const key of plan.keep) {
        const entry = live.get(key)!;
        entry.props = propsWhole(entry);
      }
      queue = plan.build;
      last = { kept: plan.keep.length, queued: plan.build.length, dropped: plan.drop.length };
      changed();
    },
    pump(deadline, atLeastOne) {
      let built = 0;
      while (queue.length && ((atLeastOne && built === 0) || performance.now() < deadline)) {
        buildOne(queue.shift()!, false);
        built += 1;
      }
      return built;
    },
    flush() {
      while (queue.length) buildOne(queue.shift()!, true);
      for (const entry of [...arrivingCells]) bringIn(entry, Infinity);
    },
    pending: () => queue.length,
    setTime(seconds) {
      now = seconds;
      if (options.turnOf) takeTurns(options.turnOf);
      else for (const entry of [...arrivingCells]) bringIn(entry, now);
    },
    *standing() {
      for (const { items, arrivals } of live.values()) {
        const shown = arrivals?.shown ?? items.length;
        for (let index = 0; index < shown; index += 1) yield items[index];
      }
    },
    arriving: () => arrivingCells.size > 0,
    version: () => version,
    batches() {
      const batches: B[] = [];
      for (const entry of live.values()) batches.push(entry.batch);
      return batches.values();
    },
    props() {
      if (!propsCache) {
        propsCache = [];
        for (const entry of live.values()) {
          for (const prop of entry.props) propsCache.push(prop);
        }
      }
      return propsCache;
    },
    find(id) {
      if (!options.idsOf) return null;
      if (!idIndex) {
        idIndex = new Map();
        for (const entry of live.values()) {
          options.idsOf(entry.items).forEach((itemId, index) => idIndex!.set(itemId, { batch: entry.batch, index }));
        }
      }
      return idIndex.get(id) ?? null;
    },
    lastRetarget: () => last,
    clear() {
      for (const key of [...live.keys()]) remove(key);
      queue = [];
      changed();
    },
  };
  return layer;
}
