/**
 * The ground round the player as the horde knows it, and the way over it to the player.
 *
 * Three hundred zombies cannot each ask the physics world what is in their way, sixty times a
 * second: eight enemies doing so cost what eight walkers do. So the ground is asked once for
 * a square metre and remembered, a few hundred squares a tick, and one search outward from the
 * player answers for everyone at once which way to go. A square is one height, the top of
 * whatever stands there, which makes a car, a wall and a house the same thing at different
 * heights: something to go round, to climb, or to be climbed over the others onto.
 *
 * Flat arrays keyed by square modulo the size, so the map moves with the player without being
 * copied. A square is only what it says if `keyX`/`keyZ` agree: one outside the map shares its
 * place with one inside it.
 */

/** Squares along a side, a metre each. */
export const FIELD_SIZE = 96;
const HALF = FIELD_SIZE / 2;
const CELLS = FIELD_SIZE * FIELD_SIZE;

/** Most a zombie takes in its stride, metres. */
export const STEP_UP = 0.6;
/** Most it hauls itself up with nobody under it: a car's bonnet, a garden wall. */
export const HAUL_UP = 1.35;

const UNKNOWN = 0;
const GROUND = 1;
/** On top of something: a roof, a car. */
const RAISED = 2;
const WATER = 3;
export type SurfaceKind = typeof GROUND | typeof RAISED | typeof WATER;
export const SURFACE = { ground: GROUND, raised: RAISED, water: WATER } as const;

/** What the search pays, in metres walked, for a height it must haul itself or be piled up to:
 * enough that it goes round a house and not so much that it goes round a street. */
const HAUL_COST = 2.5;
const PILE_COST = 4;
const PILE_COST_PER_METRE = 5;
/** And for water, which nothing enters: whoever has only that way stands on the shore. */
const WATER_COST = 40;

/** Squares asked for a tick while some are unknown, and when all are known, going round them
 * again: a parked car drives off, a house streams in. */
const FILL_PER_TICK = 260;
const REFRESH_PER_TICK = 24;
/** Squares the search settles a tick: a whole one in nine ticks, and none of them a stutter. */
const SEARCH_PER_TICK = 1100;
/** Seconds between the start of one search and the next, while the player moves and while they
 * stand: then only for what may have changed on the way. */
const SEARCH_EVERY = 0.25;
const SEARCH_STANDING = 1;

/** Heights this near are one level, metres. */
const LEVEL = 0.5;

const STEP_X = [1, 1, 0, -1, -1, -1, 0, 1] as const;
const STEP_Z = [0, 1, 1, 1, 0, -1, -1, -1] as const;
const DIAGONAL = Math.SQRT2;
const ARRIVED = 8;

/** Writes what is at (x, z) for someone at height `near`: the top of it, and what it is. */
export interface SurfaceProbe {
  (x: number, z: number, near: number, out: { height: number; kind: SurfaceKind }): void;
}

/** One search's answer, and the middle it was made round. */
interface Way {
  cx: number;
  cz: number;
  ready: boolean;
  cost: Float32Array;
  /** Which neighbour is next on the way, an index into STEP_X/STEP_Z. */
  next: Uint8Array;
  /** The highest the way from here goes, and how many metres on that is. */
  crest: Float32Array;
  crestAt: Float32Array;
  length: Float32Array;
}

const createWay = (): Way => ({
  cx: 0, cz: 0, ready: false,
  cost: new Float32Array(CELLS), next: new Uint8Array(CELLS),
  crest: new Float32Array(CELLS), crestAt: new Float32Array(CELLS), length: new Float32Array(CELLS),
});

export interface WayOn {
  /** Unit, toward the next square. Both 0 in the player's own. */
  dirX: number;
  dirZ: number;
  /** Metres still to walk. */
  length: number;
  /** The highest the way goes from here, and the metres to it. */
  crest: number;
  crestAway: number;
}

/** Every square of the map as an offset from the middle, nearest first. */
const OUTWARD = (() => {
  const all: Array<[number, number]> = [];
  for (let z = -HALF; z < HALF; z += 1) for (let x = -HALF; x < HALF; x += 1) all.push([x, z]);
  all.sort((a, b) => a[0] * a[0] + a[1] * a[1] - b[0] * b[0] - b[1] * b[1]);
  return new Int8Array(all.flat());
})();

const mod = (value: number) => ((value % FIELD_SIZE) + FIELD_SIZE) % FIELD_SIZE;
const slotOf = (cx: number, cz: number) => mod(cz) * FIELD_SIZE + mod(cx);

export interface HordeField {
  /** One tick: asks after some squares round (x, z) and takes the search on. */
  update(x: number, z: number, near: number, now: number, probe: SurfaceProbe): void;
  /** Height of the square at (x, z), NaN where it is not known. */
  topAt(x: number, z: number): number;
  /** What a foot at (x, z) stands on: as `topAt`, but smooth over sloping ground. */
  standAt(x: number, z: number): number;
  kindAt(x: number, z: number): SurfaceKind | 0;
  /** The way from (x, z) to the player: false where no search has reached. */
  wayFrom(x: number, z: number, out: WayOn): boolean;
  /** Whether (ax, az) to (bx, bz) can be walked in a straight line. */
  clear(ax: number, az: number, bx: number, bz: number): boolean;
  /** Squares known, for tests and the debug bridge. */
  known(): number;
  /** Whether it holds anything to reset. */
  active(): boolean;
  reset(): void;
}

export function createHordeField(): HordeField {
  const keyX = new Int32Array(CELLS);
  const keyZ = new Int32Array(CELLS);
  const height = new Float32Array(CELLS);
  const kind = new Uint8Array(CELLS);
  let midX = 0;
  let midZ = 0;
  let placed = false;
  /** Place in OUTWARD everything before which is known. */
  let filled = 0;
  let refreshed = 0;
  /** Whether the last search began before every square was known. */
  let patchy = true;
  const answer: { height: number; kind: SurfaceKind } = { height: 0, kind: GROUND };

  const ask = (cx: number, cz: number, slot: number, near: number, probe: SurfaceProbe) => {
    probe(cx + 0.5, cz + 0.5, near, answer);
    keyX[slot] = cx;
    keyZ[slot] = cz;
    height[slot] = answer.height;
    kind[slot] = answer.kind;
  };

  const fill = (near: number, probe: SurfaceProbe) => {
    let left = FILL_PER_TICK;
    while (filled < CELLS && left > 0) {
      const cx = midX + OUTWARD[filled * 2];
      const cz = midZ + OUTWARD[filled * 2 + 1];
      const slot = slotOf(cx, cz);
      if (kind[slot] === UNKNOWN || keyX[slot] !== cx || keyZ[slot] !== cz) {
        ask(cx, cz, slot, near, probe);
        left -= 1;
      }
      filled += 1;
    }
    if (filled < CELLS) return;
    for (let k = 0; k < REFRESH_PER_TICK; k += 1) {
      const cx = midX + OUTWARD[refreshed * 2];
      const cz = midZ + OUTWARD[refreshed * 2 + 1];
      ask(cx, cz, slotOf(cx, cz), near, probe);
      refreshed = (refreshed + 1) % CELLS;
    }
  };

  /** The slot of a square if it is known, or -1. */
  const find = (cx: number, cz: number) => {
    const slot = slotOf(cx, cz);
    return kind[slot] !== UNKNOWN && keyX[slot] === cx && keyZ[slot] === cz ? slot : -1;
  };

  // --- The search: Dijkstra outward from the player, a slice a tick into `making`, which
  // takes the place of `way` when it is whole. -------------------------------------------
  let way = createWay();
  let making = createWay();
  let searching = false;
  let searchedAt = Number.NEGATIVE_INFINITY;
  // A binary heap in two arrays. A square is put in again when a shorter way to it turns up
  // and the old entry left to be passed over; half are, at the very most, from every side.
  const heapCost = new Float32Array(CELLS * 8);
  const heapSlot = new Int32Array(CELLS * 8);
  const cellX = new Int32Array(CELLS);
  const cellZ = new Int32Array(CELLS);
  let heap = 0;
  const push = (cost: number, slot: number) => {
    let at = heap;
    heap += 1;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (heapCost[parent] <= cost) break;
      heapCost[at] = heapCost[parent];
      heapSlot[at] = heapSlot[parent];
      at = parent;
    }
    heapCost[at] = cost;
    heapSlot[at] = slot;
  };
  const pop = () => {
    heap -= 1;
    const cost = heapCost[heap];
    const slot = heapSlot[heap];
    let at = 0;
    for (;;) {
      let child = at * 2 + 1;
      if (child >= heap) break;
      if (child + 1 < heap && heapCost[child + 1] < heapCost[child]) child += 1;
      if (heapCost[child] >= cost) break;
      heapCost[at] = heapCost[child];
      heapSlot[at] = heapSlot[child];
      at = child;
    }
    heapCost[at] = cost;
    heapSlot[at] = slot;
  };

  const beginSearch = (now: number) => {
    const start = find(midX, midZ);
    if (start < 0) return;
    searchedAt = now;
    patchy = filled < CELLS;
    searching = true;
    heap = 0;
    making.cx = midX;
    making.cz = midZ;
    making.cost.fill(Infinity);
    making.cost[start] = 0;
    making.next[start] = ARRIVED;
    making.crest[start] = height[start];
    making.crestAt[start] = 0;
    making.length[start] = 0;
    cellX[start] = midX;
    cellZ[start] = midZ;
    push(0, start);
  };

  const search = () => {
    const { cost, next, crest, crestAt, length, cx: sx, cz: sz } = making;
    for (let left = SEARCH_PER_TICK; left > 0 && heap > 0;) {
      const reached = heapCost[0];
      const slot = heapSlot[0];
      pop();
      if (reached > cost[slot]) continue;
      left -= 1;
      const cx = cellX[slot];
      const cz = cellZ[slot];
      for (let k = 0; k < 8; k += 1) {
        const nx = cx + STEP_X[k];
        const nz = cz + STEP_Z[k];
        if (nx < sx - HALF || nx >= sx + HALF || nz < sz - HALF || nz >= sz + HALF) continue;
        const from = find(nx, nz);
        if (from < 0) continue;
        const foot = height[from];
        const rise = height[slot] - foot;
        let step = 1;
        if (k & 1) {
          // Not across the corner of a house.
          const one = find(cx, nz);
          const other = find(nx, cz);
          if (one < 0 || other < 0 || height[one] - foot > STEP_UP || height[other] - foot > STEP_UP) continue;
          step = DIAGONAL;
        }
        let total = reached + step;
        if (rise > HAUL_UP) total += PILE_COST + rise * PILE_COST_PER_METRE;
        else if (rise > STEP_UP) total += HAUL_COST;
        if (kind[slot] === WATER) total += WATER_COST;
        if (total >= cost[from]) continue;
        cost[from] = total;
        next[from] = (k + 4) & 7;
        length[from] = length[slot] + step;
        // The near edge of a roof is what has to be got up, not the far end of it.
        if (crest[slot] - foot > LEVEL) {
          crest[from] = crest[slot];
          crestAt[from] = crestAt[slot];
        } else {
          crest[from] = foot;
          crestAt[from] = length[from];
        }
        cellX[from] = nx;
        cellZ[from] = nz;
        push(total, from);
      }
    }
    if (heap > 0) return;
    searching = false;
    making.ready = true;
    [way, making] = [making, way];
  };

  const topAt = (x: number, z: number) => {
    const slot = find(Math.floor(x), Math.floor(z));
    return slot < 0 ? NaN : height[slot];
  };

  return {
    update(x, z, near, now, probe) {
      const cx = Math.floor(x);
      const cz = Math.floor(z);
      if (!placed || cx !== midX || cz !== midZ) {
        midX = cx;
        midZ = cz;
        placed = true;
        filled = 0;
      }
      fill(near, probe);
      // As good as moved while there is ground a search has not had to go over.
      const moved = cx !== way.cx || cz !== way.cz || patchy;
      if (!searching && now >= searchedAt + (moved ? SEARCH_EVERY : SEARCH_STANDING)) beginSearch(now);
      if (searching) search();
    },
    topAt,
    standAt(x, z) {
      const left = Math.floor(x - 0.5);
      const back = Math.floor(z - 0.5);
      const own = find(Math.floor(x), Math.floor(z));
      if (own < 0) return NaN;
      const a = find(left, back);
      const b = find(left + 1, back);
      const c = find(left, back + 1);
      const d = find(left + 1, back + 1);
      const top = height[own];
      if (a < 0 || b < 0 || c < 0 || d < 0) return top;
      // A wall's foot is not a slope up the wall.
      if (Math.abs(height[a] - top) > STEP_UP || Math.abs(height[b] - top) > STEP_UP
        || Math.abs(height[c] - top) > STEP_UP || Math.abs(height[d] - top) > STEP_UP) return top;
      const u = x - 0.5 - left;
      const v = z - 0.5 - back;
      return (height[a] * (1 - u) + height[b] * u) * (1 - v) + (height[c] * (1 - u) + height[d] * u) * v;
    },
    kindAt(x, z) {
      const slot = find(Math.floor(x), Math.floor(z));
      return slot < 0 ? UNKNOWN : kind[slot] as SurfaceKind;
    },
    wayFrom(x, z, out) {
      const cx = Math.floor(x);
      const cz = Math.floor(z);
      if (!way.ready || cx < way.cx - HALF || cx >= way.cx + HALF || cz < way.cz - HALF || cz >= way.cz + HALF) return false;
      const slot = slotOf(cx, cz);
      if (!(way.cost[slot] < Infinity)) return false;
      const step = way.next[slot];
      out.dirX = out.dirZ = 0;
      if (step !== ARRIVED) {
        // To the middle of the next square, not along the step: whoever is pushed off the
        // line comes back to it rather than scraping along a wall beside it.
        const toX = cx + STEP_X[step] + 0.5 - x;
        const toZ = cz + STEP_Z[step] + 0.5 - z;
        const away = Math.hypot(toX, toZ) || 1;
        out.dirX = toX / away;
        out.dirZ = toZ / away;
      }
      out.length = way.length[slot];
      out.crest = way.crest[slot];
      out.crestAway = way.length[slot] - way.crestAt[slot];
      return true;
    },
    clear(ax, az, bx, bz) {
      const away = Math.hypot(bx - ax, bz - az);
      const steps = Math.ceil(away / 0.6);
      let last = topAt(ax, az);
      if (Number.isNaN(last)) return false;
      for (let k = 1; k <= steps; k += 1) {
        const x = ax + (bx - ax) * (k / steps);
        const z = az + (bz - az) * (k / steps);
        const slot = find(Math.floor(x), Math.floor(z));
        if (slot < 0 || kind[slot] === WATER || Math.abs(height[slot] - last) > STEP_UP) return false;
        last = height[slot];
      }
      return true;
    },
    known() {
      let count = 0;
      for (let slot = 0; slot < CELLS; slot += 1) if (kind[slot] !== UNKNOWN) count += 1;
      return count;
    },
    active: () => placed,
    reset() {
      kind.fill(UNKNOWN);
      placed = false;
      filled = refreshed = 0;
      searching = false;
      way.ready = making.ready = false;
      searchedAt = Number.NEGATIVE_INFINITY;
    },
  };
}
