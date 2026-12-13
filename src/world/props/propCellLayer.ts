import * as THREE from 'three';
import type { WorldProp } from './propRegistry';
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
  /** Called with each batch as it goes into the scene. */
  onShown?(batch: B, cell: PropCell<T>): void;
}

interface LiveCell<T, B> {
  cell: PropCell<T>;
  batch: B;
  props: WorldProp[];
}

export interface PropCellLayer<T, B extends CellBatch> {
  /** Moves the layer onto `cells`: drops the cells that have emptied at once, keeps the
   * unchanged ones, and queues the rest nearest `(anchorX, anchorZ)` first. A changed cell's
   * old batch stays up until its new one replaces it, so nothing blinks out meanwhile. */
  retarget(cells: ReadonlyMap<number, PropCell<T>>, anchorX: number, anchorZ: number): void;
  /** Builds queued cells until `deadline` (performance.now() time), at least one when
   * `atLeastOne`. Returns how many were built. */
  pump(deadline: number, atLeastOne: boolean): number;
  /** Builds every queued cell. */
  flush(): void;
  pending(): number;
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

export function createPropCellLayer<T, B extends CellBatch>(options: PropCellLayerOptions<T, B>): PropCellLayer<T, B> {
  const live = new Map<number, LiveCell<T, B>>();
  const signatures = new Map<number, { signature: number }>();
  let queue: PropCell<T>[] = [];
  let anchorX = 0;
  let anchorZ = 0;
  let version = 0;
  let propsCache: WorldProp[] | null = null;
  let idIndex: Map<string, { batch: B; index: number }> | null = null;
  let last = { kept: 0, queued: 0, dropped: 0 };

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
    live.delete(key);
    signatures.delete(key);
  };

  const buildOne = (cell: PropCell<T>) => {
    const batch = options.build(cell.items, cell);
    options.prepare?.(batch, cell);
    remove(cell.key);
    options.parent.add(batch.group);
    live.set(cell.key, { cell, batch, props: options.propsOf(batch, cell.items, anchorX, anchorZ) });
    signatures.set(cell.key, { signature: cell.signature });
    options.onShown?.(batch, cell);
    changed();
  };

  const layer: PropCellLayer<T, B> = {
    retarget(cells, x, z) {
      anchorX = x;
      anchorZ = z;
      const plan = planCellSwap(signatures, cells, x, z);
      for (const key of plan.drop) remove(key);
      for (const key of plan.keep) {
        const entry = live.get(key)!;
        entry.props = options.propsOf(entry.batch, entry.cell.items, x, z);
      }
      queue = plan.build;
      last = { kept: plan.keep.length, queued: plan.build.length, dropped: plan.drop.length };
      changed();
    },
    pump(deadline, atLeastOne) {
      let built = 0;
      while (queue.length && ((atLeastOne && built === 0) || performance.now() < deadline)) {
        buildOne(queue.shift()!);
        built += 1;
      }
      return built;
    },
    flush() {
      while (queue.length) buildOne(queue.shift()!);
    },
    pending: () => queue.length,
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
          options.idsOf(entry.cell.items).forEach((itemId, index) => idIndex!.set(itemId, { batch: entry.batch, index }));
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
