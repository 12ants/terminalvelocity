import * as THREE from 'three';
import type { WorldProp } from './propRegistry';
import { instanceArrivals, orderArrivals, shownAt, type ArrivalFront, type ArrivalPace, type Arrivals } from './propArrivals';
import { planCellSwap, type PropCell } from './propCells';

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
  /** How they come in outwards; at ARRIVAL_SPEED unless given. */
  arrivalPace?: ArrivalPace;
  /** The most seconds one frame moves the arrivals on by. Without it whatever fell due during a
   * long frame comes in at once, and a world going in is long frames: a whole wood in one. */
  arrivalStep?: number;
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
  /** The animation clock when `now` was last moved on. */
  let clock = 0;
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
    const { arrivals } = entry;
    if (!arrivals) return;
    const before = arrivals.shown;
    const shown = shownAt(arrivals, seconds);
    for (let index = before; index < shown; index += 1) options.onArrive?.(entry.items[index]);
    if (shown < entry.items.length) return;
    entry.arrivals = null;
    arrivingCells.delete(entry);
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
      ? orderArrivals(cell.items, standing, { x: playerX, z: playerZ }, now, front, options.arrivalPace)
      : { items: cell.items, times: null };
    const batch = options.build(items, cell);
    options.prepare?.(batch, cell);
    remove(cell.key);
    options.parent.add(batch.group);
    const entry: LiveCell<T, B> = { items, batch, props: [], arrivals: null };
    entry.props = propsWhole(entry);
    if (times) {
      entry.arrivals = instanceArrivals(options.arriving!(batch, items), times);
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
      // Its own clock where steps are capped: times are only ever compared with each other.
      now += Math.min(seconds - clock, options.arrivalStep ?? Infinity);
      clock = seconds;
      for (const entry of [...arrivingCells]) bringIn(entry, now);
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
