/**
 * Plants trees inside the landuse polygons OSM already gives us, so a wood renders as
 * a wood rather than a green mound and a park has something standing in it.
 *
 * OSM maps individual trees only where a mapper bothered (`natural=tree`), which in
 * practice means a handful of street trees downtown and nothing at all in the forests
 * that cover most of Nacka. The polygons, by contrast, are mapped everywhere — so the
 * species mix, density and extent all come from real data even though the individual
 * trunks are procedural. Same division of labour as streetLights.ts: pure geometry in,
 * placements out, with threeWorld turning placements into instanced meshes.
 */
import type { LocalPoint, WorldArea, WorldBuilding, WorldObject, WorldRoad } from '@/world/types';
import { isInAnyWater as inWater, isInsideAnyBuilding, isPointOnAnyRoad, MAX_ROAD_HALF_WIDTH } from '@/world/roads/roadClearance';
import { boundsOfPoints } from '@/world/spatialGrid';
import { currentRegion } from '@/world/region';
import { formFrom, REGIONAL_TREES } from './regionalTrees';
// One point-in-ring for the whole codebase — see geo.ts. Re-exported because the tree
// scatter is where callers expect to find it.
export { pointInRing } from '@/world/geo';

export type TreeKind = 'needleleaf' | 'broadleaf';
/** What a tree is drawn as: the four that make up most of what grows round Stockholm, and
 * three for warmer places (regionalTrees.ts says what grows where). `umbrella` is a stone
 * pine or an acacia, a flat crown on a tall bare trunk. */
export type TreeForm = 'spruce' | 'pine' | 'broadleaf' | 'birch' | 'palm' | 'cypress' | 'umbrella';

export interface TreePlacement {
  x: number;
  z: number;
  /** Ground height at this point. Landuse polygons are extruded solids, not decals —
   * a forest rises up to 3.6m — so a tree planted at y=0 would be buried in the very
   * polygon that placed it. */
  y: number;
  kind: TreeKind;
  /** Absent, its kind's own: a spruce or a round broadleaf (treeFormOf). */
  form?: TreeForm;
  /** Meters, trunk base to crown top. */
  height: number;
  /** Crown radius in meters. */
  radius: number;
  yaw: number;
  /** 0..1 position within the foliage palette, so a stand of trees is not one colour. */
  tint: number;
  /** Grown in a wood, among others, and drawn simply close up too: from afar its crown comes
   * down to meet its neighbours'. A garden's small trees are drawn so as well. */
  stand?: boolean;
  /** The ground's rise a metre along x and along z, for the shade at its roots to lie on.
   * Asked only for the trees near the player; absent, level. */
  slopeX?: number;
  slopeZ?: number;
  /** The bushes at its foot, asked for with the slope (undergrowthAt). */
  undergrowth?: readonly Bush[];
}

export interface Bush {
  x: number;
  y: number;
  z: number;
  height: number;
  radius: number;
  yaw: number;
  /** 0..1 within the undergrowth's palette. */
  tint: number;
}

/** Bushes a tree in a wood may have at its foot, and how likely each is. */
const BUSHES_PER_TREE = 2;
const BUSH_SHARE = 0.8;

/**
 * What grows low between the trunks of a wood. Under pines and birches nothing hides the
 * ground at eye level, and a wood was poles on a lawn. Placed off its tree, a few metres out
 * on the tree's own slope, so it takes no look at the ground of its own; `clear` says whether a
 * spot is off the roads and out of the houses, which only the trunk was tested for.
 */
export function undergrowthAt(tree: TreePlacement, clear: (x: number, z: number, radius: number) => boolean): Bush[] {
  if (!tree.stand) return [];
  const bushes: Bush[] = [];
  // Told apart by the tree's place alone, as everything about it is.
  const column = Math.round(tree.x * 8);
  const row = Math.round(tree.z * 8);
  for (let index = 0; index < BUSHES_PER_TREE; index += 1) {
    const salt = 20 + index * 7;
    if (cellHash(column, row, salt) >= BUSH_SHARE) continue;
    const angle = tree.yaw + index * 2.6 + cellHash(column, row, salt + 1);
    const out = 1.2 + 3 * cellHash(column, row, salt + 2);
    const x = tree.x + Math.cos(angle) * out;
    const z = tree.z + Math.sin(angle) * out;
    const height = 0.4 + 1.1 * cellHash(column, row, salt + 3) ** 2;
    const radius = height * (0.6 + 0.4 * cellHash(column, row, salt + 4)) + 0.25;
    if (!clear(x, z, radius)) continue;
    bushes.push({
      x, z, y: tree.y + (tree.slopeX ?? 0) * (x - tree.x) + (tree.slopeZ ?? 0) * (z - tree.z),
      height, radius, yaw: angle * 3, tint: cellHash(column, row, salt + 5),
    });
  }
  return bushes;
}

interface Species {
  /** Trees per hectare. Zero means this landuse kind gets none. */
  density: number;
  /** Share of trees that are conifers — Nacka is largely pine and spruce, so the
   * forests skew hard that way while parks are planted broadleaf. */
  needleleafShare: number;
  minHeight: number;
  maxHeight: number;
  /** A closed stand, thicker than the table says (STAND_DENSITY_FACTOR). */
  stand?: boolean;
}

const SPECIES: Record<string, Species> = {
  forest: { density: 90, needleleafShare: 0.78, minHeight: 9, maxHeight: 19, stand: true },
  wood: { density: 90, needleleafShare: 0.7, minHeight: 8, maxHeight: 18, stand: true },
  scrub: { density: 55, needleleafShare: 0.15, minHeight: 1.6, maxHeight: 3.4 },
  heath: { density: 18, needleleafShare: 0.1, minHeight: 1.2, maxHeight: 2.4 },
  orchard: { density: 70, needleleafShare: 0, minHeight: 3.5, maxHeight: 5.5 },
  park: { density: 13, needleleafShare: 0.22, minHeight: 6, maxHeight: 13 },
  garden: { density: 9, needleleafShare: 0.2, minHeight: 3, maxHeight: 7 },
  cemetery: { density: 10, needleleafShare: 0.35, minHeight: 6, maxHeight: 12 },
  village_green: { density: 6, needleleafShare: 0.15, minHeight: 5, maxHeight: 10 },
  recreation_ground: { density: 5, needleleafShare: 0.2, minHeight: 5, maxHeight: 11 },
  allotments: { density: 6, needleleafShare: 0.05, minHeight: 2.5, maxHeight: 5 },
  grass: { density: 2, needleleafShare: 0.15, minHeight: 5, maxHeight: 10 },
  meadow: { density: 1.5, needleleafShare: 0.1, minHeight: 5, maxHeight: 9 },
  wetland: { density: 6, needleleafShare: 0.05, minHeight: 2, maxHeight: 5 },
};

/**
 * The ceiling `WorldArea.treeDensity` may scale a kind up to. The scatter grid is sized
 * for it (see GRID_SPACING), so a doubled forest really is twice as dense rather than
 * clipped back to one tree per default-sized cell.
 */
export const MAX_TREE_DENSITY_SCALE = 2;

/**
 * What the table's densities are scaled by, for every kind but a closed stand. The real
 * counts per hectare read as a wall across a park and put the most instances into every
 * frame; about half still reads as the same park.
 */
const TREE_DENSITY_FACTOR = 0.55;
/**
 * The same for a wood. At the parks' factor its crowns covered a tenth of the ground, a tree
 * every fourteen metres with the hillside showing between. A tree every eight closes the view
 * within a few dozen metres. Affordable since 2026-12-25: only the trees round the player are
 * drawn in full (nearTrees.ts), where a whole 256 m cell of them was.
 */
const STAND_DENSITY_FACTOR = 1.8;
const densityFactor = (species: Species): number => (species.stand ? STAND_DENSITY_FACTOR : TREE_DENSITY_FACTOR);

/**
 * Each crown's vertical place in its tree, as fractions of the tree's height: a spruce's
 * cone from `base` up through `extent`, any other's ellipsoid centred at `base` and
 * reaching `extent` above and below it. A pine carries its crown on the top half of a bare
 * trunk, and a birch's hangs lower and narrower than an oak's. One table for the renderer that draws them and the
 * camera's sightline test that has to see them (treeCrowns.ts), so the two cannot drift.
 */
export const TREE_CROWN_SHAPES: Readonly<Record<TreeForm, { outline: 'cone' | 'ellipsoid'; base: number; extent: number }>> = {
  spruce: { outline: 'cone', base: 0.18, extent: 0.82 },
  pine: { outline: 'ellipsoid', base: 0.76, extent: 0.24 },
  broadleaf: { outline: 'ellipsoid', base: 0.7, extent: 0.24 },
  birch: { outline: 'ellipsoid', base: 0.62, extent: 0.37 },
  palm: { outline: 'ellipsoid', base: 0.83, extent: 0.17 },
  cypress: { outline: 'ellipsoid', base: 0.53, extent: 0.47 },
  umbrella: { outline: 'ellipsoid', base: 0.83, extent: 0.17 },
};

export const treeFormOf = (tree: Pick<TreePlacement, 'kind' | 'form'>): TreeForm =>
  tree.form ?? (tree.kind === 'needleleaf' ? 'spruce' : 'broadleaf');

/** Crown radius over height. */
export const CROWN_SPREAD: Readonly<Record<TreeForm, number>> = {
  spruce: 0.19, pine: 0.2, broadleaf: 0.34, birch: 0.22, palm: 0.27, cypress: 0.09, umbrella: 0.36,
};
/** Kinds no taller than this are bushes, and a bush is a round one everywhere: a palm or a
 * cypress of a metre and a half reads as a toy. */
const BUSH_MAX_HEIGHT = 4;
const WARM_FORMS: ReadonlySet<TreeForm> = new Set(['palm', 'cypress', 'umbrella']);

/** Densest stand any kind can ask for, trees per hectare. */
const GRID_DENSITY = Math.max(...Object.values(SPECIES).map((species) => species.density * densityFactor(species)))
  * MAX_TREE_DENSITY_SCALE;

/**
 * One candidate tree per cell of a single grid anchored to the world origin, not to each
 * polygon. That is what makes a tree a property of *where it is* rather than of the polygon
 * that happened to plant it: the same forest arrives as a separate, overlapping polygon from
 * every tile whose buffer reaches it, and again from the landcover layer under the landuse
 * one, and a per-polygon grid planted a full second stand in every such overlap. On one
 * shared grid the copies land on the same cells and dedupe.
 */
const GRID_SPACING = Math.sqrt(10_000 / GRID_DENSITY);

/**
 * Share of a cell the jitter may move a tree within, centred. Jittering across the whole
 * cell let two neighbours land on the same spot; this keeps them at least
 * `(1 - JITTER) * GRID_SPACING` apart, a metre and two thirds.
 */
const JITTER = 0.7;

/**
 * Grid cells examined per polygon. A protected-area polygon can be kilometres across,
 * and at forest spacing its bounding box is millions of cells. The tree limit alone does
 * not bound that, because a long thin polygon rejects most of its own bounding box before
 * placing anything. Past this, only every k-th row and column (counted from the world
 * origin, so the choice is still a function of position) is examined; the visible result
 * is a sparser stand, which is the right trade at that size anyway.
 */
const MAX_CELLS_PER_AREA = 60_000;

/** Work between yields, counted in examined cells. A candidate that reaches the road,
 * building and water tests and the ground query costs several cells' worth (five building
 * probes alone), so it is charged BLOCKER_TEST_COST — counting cells only let a row of
 * accepted trees in a built-up wood run several milliseconds between yields. */
const WORK_PER_YIELD = 400;
const BLOCKER_TEST_COST = 8;

/**
 * Candidates are binned by priority (distance from the focus, or their own roll) and the
 * bins walked in order, so the expensive tests run nearest-first and stop once the limit
 * is filled. A dense forest offers several times the budget; sorting all of it was one
 * unyieldable block, and testing all of it was work for trees that were then thrown away.
 */
const PRIORITY_BINS = 64;

/**
 * How far a trunk stands off any road's paved edge, as a share of its crown radius. A
 * conifer's cone starts a couple of metres up and is as wide as the tree, so a trunk on
 * the kerb hung its foliage across the carriageway at bus-roof height.
 */
const ROAD_CLEARANCE_PER_CROWN = 0.75;
const MIN_ROAD_CLEARANCE = 1.5;
const MAX_ROAD_CLEARANCE = 4;

/** Probes around a trunk for the building test, in metres: a tree planted against a wall
 * pushes its crown through it. */
const BUILDING_CLEARANCE = 1.2;

/** Integer cell coordinates are offset by this before forming a key, so the key cannot
 * collide while `|cell| < CELL_KEY_OFFSET` — over 7000km either side of the origin. */
const CELL_KEY_OFFSET = 1 << 20;
const CELL_KEY_STRIDE = CELL_KEY_OFFSET * 2;

/** Largest scanned region, in cells, that gets a byte map for its claimed cells. Past it
 * (only an unfocused scatter over kilometres, which coarsens anyway) a Set is used. */
const MAX_CLAIM_MAP_CELLS = 8_000_000;

interface ClaimedCells {
  has(column: number, row: number, key: number): boolean;
  add(column: number, row: number, key: number): void;
}

/**
 * Cells already owned by a denser kind. A byte per cell of the scanned region rather than
 * a Set of keys: a focused build claims tens of thousands of cells, and a Set that size
 * rehashes as it grows, which landed as a multi-millisecond pause in whichever slice
 * crossed the threshold. Every cell asked about lies inside the region by construction —
 * each polygon's scan is clipped to it — and the index is range-checked regardless, so a
 * cell outside it can never alias one inside.
 */
function claimedCells(region: { firstColumn: number; lastColumn: number; firstRow: number; lastRow: number }): ClaimedCells {
  const columns = region.lastColumn - region.firstColumn + 1;
  const rows = region.lastRow - region.firstRow + 1;
  if (columns > 0 && rows > 0 && columns * rows <= MAX_CLAIM_MAP_CELLS) {
    const map = new Uint8Array(columns * rows);
    const indexOf = (column: number, row: number) => {
      const c = column - region.firstColumn;
      const r = row - region.firstRow;
      return c < 0 || c >= columns || r < 0 || r >= rows ? -1 : r * columns + c;
    };
    return {
      has: (column, row) => {
        const index = indexOf(column, row);
        return index >= 0 && map[index] === 1;
      },
      add: (column, row) => {
        const index = indexOf(column, row);
        if (index >= 0) map[index] = 1;
      },
    };
  }
  const set = new Set<number>();
  return { has: (_column, _row, key) => set.has(key), add: (_column, _row, key) => set.add(key) };
}

/** Deterministic 0..1 from a string and two integers. The whole point of hashing the
 * area id in is that a tree stays put across rebuilds: streaming the world again, or
 * re-evaluating visibility, must not shuffle the forest. */
export function hashed(seed: string, a: number, b: number): number {
  let hash = 2_166_136_261;
  for (const character of seed) hash = Math.imul(hash ^ character.charCodeAt(0), 16_777_619);
  hash = Math.imul(hash ^ a, 16_777_619);
  hash = Math.imul(hash ^ b, 16_777_619);
  hash ^= hash >>> 13;
  return (hash >>> 0) / 4_294_967_296;
}

/** Deterministic 0..1 per grid cell and purpose. Integer-only, because it runs for every
 * cell a build examines and `hashed` walks a string each time. */
function cellHash(column: number, row: number, salt: number): number {
  let hash = Math.imul(column, 0x27d4eb2d) ^ Math.imul(row, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4_294_967_296;
}

/** Metres across a stand: trees of one kind and age grow together. */
const STAND_METERS = 45;

/** Smooth 0..1 over the ground, a stand's worth apart. What the species and the heights lean
 * on, so a wood is pines on one rise and young spruce in the next hollow, where a roll a
 * tree made every spot of it the same even mixture. */
function standNoise(x: number, z: number, salt: number): number {
  const column = Math.floor(x / STAND_METERS);
  const row = Math.floor(z / STAND_METERS);
  const ease = (t: number) => t * t * (3 - 2 * t);
  const u = ease(x / STAND_METERS - column);
  const v = ease(z / STAND_METERS - row);
  const near = cellHash(column, row, salt) * (1 - u) + cellHash(column + 1, row, salt) * u;
  const far = cellHash(column, row + 1, salt) * (1 - u) + cellHash(column + 1, row + 1, salt) * u;
  return near * (1 - v) + far * v;
}

/** This share of trees stands in the others' shade, about half their height. More of them in a
 * wood, where they are what fills the view between bare trunks at eye level. */
const UNDERGROWTH_SHARE = 0.14;
const STAND_UNDERGROWTH_SHARE = 0.26;
/** Kinds planted or kept low already grow no undergrowth of their own. */
const UNDERGROWTH_MIN_HEIGHT = 6;

interface Edge {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  minZ: number;
  maxZ: number;
}

/** Every edge of every ring, so one even-odd count answers "inside the outer ring and
 * outside every hole" — a clearing or a lake mapped as an inner ring stays bare. */
function edgesOf(rings: readonly LocalPoint[][]): Edge[] {
  const edges: Edge[] = [];
  for (const ring of rings) {
    if (ring.length < 3) continue;
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
      const a = ring[index];
      const b = ring[previous];
      if (a.z === b.z) continue;
      edges.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) });
    }
  }
  return edges.sort((a, b) => a.minZ - b.minZ);
}

/** Same crossing rule as geo.ts's pointInRing, over the edges active in this row only. */
function insideEdges(x: number, z: number, edges: readonly Edge[]): boolean {
  let inside = false;
  for (const edge of edges) {
    if ((edge.az > z) !== (edge.bz > z)
      && x < ((edge.bx - edge.ax) * (z - edge.az)) / (edge.bz - edge.az) + edge.ax) {
      inside = !inside;
    }
  }
  return inside;
}

function nearBuilding(x: number, z: number, buildings: WorldBuilding[]): boolean {
  return isInsideAnyBuilding(x, z, buildings)
    || isInsideAnyBuilding(x + BUILDING_CLEARANCE, z, buildings)
    || isInsideAnyBuilding(x - BUILDING_CLEARANCE, z, buildings)
    || isInsideAnyBuilding(x, z + BUILDING_CLEARANCE, buildings)
    || isInsideAnyBuilding(x, z - BUILDING_CLEARANCE, buildings);
}

/** What else is on the ground. Every field is optional: a test fixture or the World
 * Editor sample may have no roads at all. */
interface TreeScatterOptions {
  limit?: number;
  /** Sampled per tree, not per polygon: landuse mounds slope down at their own edges, so
   * a tree taking its whole area's height would stand on stilts near the boundary. */
  groundHeight?: (point: LocalPoint) => number;
  /**
   * Where the trees are for. Cells further than `radius` from it are never examined, and
   * when there are more trees than `limit` the nearest are kept.
   *
   * Without it the build chose polygons by whether any *vertex* was in range, then kept
   * whichever trees the walk reached first — so a forest wrapping the player with every
   * vertex out of range planted nothing around them, and a far polygon earlier in the data
   * could spend the whole budget before a near one was reached.
   */
  focus?: { x: number; z: number; radius: number };
  roads?: WorldRoad[];
  buildings?: WorldBuilding[];
  water?: readonly WorldArea[];
}

/**
 * Candidates as columns of typed arrays rather than one object each. A focused build in a
 * forest collects tens of thousands of them and keeps every one alive until the budget is
 * spent, and that many surviving objects made each young-generation collection copy them
 * all — measured as 5-8 ms pauses landing in whichever cell slice triggered one. A tree's
 * own fields are a pure function of its cell, so they are derived only for the few
 * thousand that are actually tested.
 */
class CandidateList {
  length = 0;
  columns = new Int32Array(1_024);
  rows = new Int32Array(1_024);
  /** 0..1, what the limit trims by: distance over the focus radius, or the cell's own
   * roll, which thins every polygon evenly instead of starving whichever came last. */
  priorities = new Float64Array(1_024);
  /** Index into the scan list, for the species that owns the cell. */
  sources = new Uint32Array(1_024);

  push(column: number, row: number, priority: number, source: number): void {
    if (this.length === this.columns.length) {
      const grow = <T extends Int32Array | Float64Array | Uint32Array>(from: T, to: T): T => {
        to.set(from);
        return to;
      };
      const capacity = this.length * 2;
      this.columns = grow(this.columns, new Int32Array(capacity));
      this.rows = grow(this.rows, new Int32Array(capacity));
      this.priorities = grow(this.priorities, new Float64Array(capacity));
      this.sources = grow(this.sources, new Uint32Array(capacity));
    }
    this.columns[this.length] = column;
    this.rows[this.length] = row;
    this.priorities[this.length] = priority;
    this.sources[this.length] = source;
    this.length += 1;
  }

  /** Candidate indices binned by priority, each bin sorted by priority then cell, so the
   * walk is nearest-first and independent of the order the polygons were scanned in. */
  *orderedBins(): Generator<Int32Array, void> {
    const binOf = (index: number) => Math.min(PRIORITY_BINS - 1, Math.floor(this.priorities[index] * PRIORITY_BINS));
    const starts = new Int32Array(PRIORITY_BINS + 1);
    for (let index = 0; index < this.length; index += 1) starts[binOf(index) + 1] += 1;
    for (let bin = 0; bin < PRIORITY_BINS; bin += 1) starts[bin + 1] += starts[bin];
    const order = new Int32Array(this.length);
    const fill = starts.slice(0, PRIORITY_BINS);
    for (let index = 0; index < this.length; index += 1) order[fill[binOf(index)]++] = index;
    for (let bin = 0; bin < PRIORITY_BINS; bin += 1) {
      if (starts[bin] === starts[bin + 1]) continue;
      yield order.subarray(starts[bin], starts[bin + 1]).sort((a, b) =>
        this.priorities[a] - this.priorities[b] || this.rows[a] - this.rows[b] || this.columns[a] - this.columns[b]);
    }
  }
}

function intersectsFocus(
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
  focus: TreeScatterOptions['focus'],
): boolean {
  if (!focus) return true;
  const dx = Math.max(bounds.minX - focus.x, 0, focus.x - bounds.maxX);
  const dz = Math.max(bounds.minZ - focus.z, 0, focus.z - bounds.maxZ);
  return dx * dx + dz * dz <= focus.radius * focus.radius;
}

/**
 * Scatters trees over the shared jittered grid, clipped to each polygon. A grid keeps
 * spacing believable — trees never clump into a solid wall or leave a suspiciously bare
 * rectangle, which is what uniform random sampling does at these densities — and the
 * per-cell jitter is what stops it reading as a plantation. A kind sparser than the grid
 * keeps a stable random subset of its cells.
 *
 * Yields every few hundred cells, so a build slice stays short however large the stand.
 */
export function* scatterTrees(
  areas: readonly WorldArea[],
  options: TreeScatterOptions = {},
): Generator<void, TreePlacement[]> {
  const { limit = 4_000, groundHeight = () => 0, focus, buildings = [], water = [] } = options;
  if (limit <= 0) return [];
  const grows = REGIONAL_TREES[currentRegion()];
  // Only the roads that can reach a cell in range. The road grid is built per array, and
  // over a whole terrain-radius road set that build alone was a slice-sized block.
  const reach = MAX_ROAD_CLEARANCE + MAX_ROAD_HALF_WIDTH;
  const roads = focus && options.roads
    ? options.roads.filter((road) => {
      const bounds = boundsOfPoints(road.points);
      return Boolean(bounds && intersectsFocus(
        { minX: bounds.minX - reach, maxX: bounds.maxX + reach, minZ: bounds.minZ - reach, maxZ: bounds.maxZ + reach },
        focus,
      ));
    })
    : options.roads ?? [];

  const sources = areas.flatMap((area) => {
    const species = SPECIES[area.kind];
    const ring = area.rings[0];
    const scale = Math.max(0, Math.min(MAX_TREE_DENSITY_SCALE, area.treeDensity ?? 1));
    if (!species || !ring || ring.length < 3 || !(species.density * scale > 0)) return [];
    const bounds = boundsOfPoints(ring);
    if (!bounds || !(bounds.maxX > bounds.minX) || !(bounds.maxZ > bounds.minZ)) return [];
    if (!intersectsFocus(bounds, focus)) return [];
    return [{ area, species, bounds, share: Math.min(1, (species.density * scale * grows.densityScale * (area.kind === 'grass' ? grows.lawnScale : 1) * densityFactor(species)) / GRID_DENSITY) }];
  });
  // Densest first, so where two kinds overlap the cell takes the denser one's species — a
  // wood inside a park is a wood. Ties by id, never by input order.
  sources.sort((a, b) => b.share - a.share || (a.area.id < b.area.id ? -1 : a.area.id > b.area.id ? 1 : 0));
  if (!sources.length) return [];

  const scans = sources.map((source) => {
    const { bounds } = source;
    const minX = focus ? Math.max(bounds.minX, focus.x - focus.radius) : bounds.minX;
    const maxX = focus ? Math.min(bounds.maxX, focus.x + focus.radius) : bounds.maxX;
    const minZ = focus ? Math.max(bounds.minZ, focus.z - focus.radius) : bounds.minZ;
    const maxZ = focus ? Math.min(bounds.maxZ, focus.z + focus.radius) : bounds.maxZ;
    return {
      ...source,
      firstColumn: Math.floor(minX / GRID_SPACING),
      lastColumn: Math.floor(maxX / GRID_SPACING),
      firstRow: Math.floor(minZ / GRID_SPACING),
      lastRow: Math.floor(maxZ / GRID_SPACING),
    };
  });
  const region = { ...scans[0] };
  for (const scan of scans) {
    region.firstColumn = Math.min(region.firstColumn, scan.firstColumn);
    region.lastColumn = Math.max(region.lastColumn, scan.lastColumn);
    region.firstRow = Math.min(region.firstRow, scan.firstRow);
    region.lastRow = Math.max(region.lastRow, scan.lastRow);
  }
  const claimed = claimedCells(region);
  const candidates = new CandidateList();
  let work = 0;

  for (let source = 0; source < scans.length; source += 1) {
    const { area, bounds, share, firstColumn, lastColumn, firstRow, lastRow } = scans[source];
    yield;
    const cells = (lastColumn - firstColumn + 1) * (lastRow - firstRow + 1);
    const stride = Math.max(1, Math.ceil(Math.sqrt(cells / MAX_CELLS_PER_AREA)));
    // Examining one cell in stride^2 would thin the stand by that factor on top of its
    // own share; raising the share back up keeps a coarsened stand as close to its real
    // density as one tree per examined cell allows.
    const accept = Math.min(1, share * stride * stride);

    const edges = edgesOf(area.rings);
    const active: Edge[] = [];
    let nextEdge = 0;

    for (let row = Math.ceil(firstRow / stride) * stride; row <= lastRow; row += stride) {
      if (Math.abs(row) >= CELL_KEY_OFFSET) continue;
      const rowMinZ = row * GRID_SPACING;
      const rowMaxZ = rowMinZ + GRID_SPACING;
      while (nextEdge < edges.length && edges[nextEdge].minZ <= rowMaxZ) active.push(edges[nextEdge++]);
      for (let index = active.length - 1; index >= 0; index -= 1) {
        if (active[index].maxZ < rowMinZ) active.splice(index, 1);
      }
      if (!active.length) continue;

      for (let column = Math.ceil(firstColumn / stride) * stride; column <= lastColumn; column += stride) {
        if (Math.abs(column) >= CELL_KEY_OFFSET) continue;
        work += 1;
        if (work >= WORK_PER_YIELD) {
          work = 0;
          yield;
        }
        const key = (row + CELL_KEY_OFFSET) * CELL_KEY_STRIDE + (column + CELL_KEY_OFFSET);
        if (claimed.has(column, row, key)) continue;
        const x = (column + (1 - JITTER) / 2 + JITTER * cellHash(column, row, 1)) * GRID_SPACING;
        const z = (row + (1 - JITTER) / 2 + JITTER * cellHash(column, row, 2)) * GRID_SPACING;
        if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) continue;
        let distanceSq = 0;
        if (focus) {
          distanceSq = (x - focus.x) ** 2 + (z - focus.z) ** 2;
          if (distanceSq > focus.radius * focus.radius) continue;
        }
        if (!insideEdges(x, z, active)) continue;
        // Claimed whether or not a tree grows here: the cell's ground belongs to the
        // densest kind covering it, and a sparser kind underneath must not get a second
        // roll at it.
        claimed.add(column, row, key);
        const roll = cellHash(column, row, 3);
        if (roll >= accept) continue;

        candidates.push(column, row, focus ? Math.sqrt(distanceSq) / focus.radius : roll, source);
      }
    }
  }

  // The road, building and water grids are built on first use; in a slice of their own,
  // rather than stacked on the first bin's tests.
  yield;
  if (roads.length && focus) isPointOnAnyRoad(focus.x, focus.z, roads, 0);
  if (buildings.length && focus) isInsideAnyBuilding(focus.x, focus.z, buildings);
  if (water.length && focus) inWater(focus.x, focus.z, water);

  const trees: TreePlacement[] = [];
  const bins = candidates.orderedBins();
  for (let bin = bins.next(); !bin.done && trees.length < limit; bin = bins.next()) {
    yield;
    for (const index of bin.value) {
      work += BLOCKER_TEST_COST;
      if (work >= WORK_PER_YIELD) {
        work = 0;
        yield;
      }
      const column = candidates.columns[index];
      const row = candidates.rows[index];
      const { species } = scans[candidates.sources[index]];
      const x = (column + (1 - JITTER) / 2 + JITTER * cellHash(column, row, 1)) * GRID_SPACING;
      const z = (row + (1 - JITTER) / 2 + JITTER * cellHash(column, row, 2)) * GRID_SPACING;
      const kind: TreeKind = cellHash(column, row, 4) < species.needleleafShare * grows.coniferScale ? 'needleleaf' : 'broadleaf';
      const lean = 0.45 * cellHash(column, row, 9) + 0.55 * standNoise(x, z, 10);
      const planted = formFrom(kind === 'needleleaf' ? grows.conifers : grows.broadleaves, lean);
      const form: TreeForm = species.maxHeight <= BUSH_MAX_HEIGHT && WARM_FORMS.has(planted) ? 'broadleaf' : planted;
      const age = 0.5 * cellHash(column, row, 5) + 0.5 * standNoise(x, z, 11);
      const grown = species.minHeight + age * (species.maxHeight - species.minHeight);
      const height = species.minHeight >= UNDERGROWTH_MIN_HEIGHT && cellHash(column, row, 12) < (species.stand ? STAND_UNDERGROWTH_SHARE : UNDERGROWTH_SHARE)
        ? grown * (0.4 + 0.2 * cellHash(column, row, 13))
        : grown;
      const radius = height * CROWN_SPREAD[form] * (0.8 + cellHash(column, row, 6) * 0.4);
      if (water.length && inWater(x, z, water)) continue;
      if (roads.length) {
        const clearance = Math.min(MAX_ROAD_CLEARANCE, Math.max(MIN_ROAD_CLEARANCE, radius * ROAD_CLEARANCE_PER_CROWN));
        if (isPointOnAnyRoad(x, z, roads, clearance)) continue;
      }
      if (buildings.length && nearBuilding(x, z, buildings)) continue;
      trees.push({
        x,
        z,
        y: groundHeight({ x, z }),
        kind,
        form,
        height,
        radius,
        yaw: cellHash(column, row, 7) * Math.PI * 2,
        tint: cellHash(column, row, 8),
        ...(species.stand ? { stand: true } : {}),
      });
      if (trees.length >= limit) break;
    }
  }
  return trees;
}

/** `scatterTrees` run straight through, for callers outside a sliced build. */
export function generateTrees(
  areas: readonly WorldArea[],
  limit = 4_000,
  groundHeight: (point: LocalPoint) => number = () => 0,
  options: Omit<TreeScatterOptions, 'limit' | 'groundHeight'> = {},
): TreePlacement[] {
  const scatter = scatterTrees(areas, { ...options, limit, groundHeight });
  for (;;) {
    const step = scatter.next();
    if (step.done) return step.value;
  }
}

const NEEDLELEAF_GENERA = /pine|spruce|fir|larch|juniper|pinus|picea|abies|larix|juniperus|thuja|cupressus|cypress/;
/** Genera with a form of their own, wherever they stand. Whole words: `palmatum` is a maple. */
const NAMED_FORMS: ReadonlyArray<readonly [RegExp, TreeForm]> = [
  [/\b(palm|arecaceae|phoenix|washingtonia|trachycarpus|cocos|roystonea|syagrus|livistona)\b/, 'palm'],
  [/cupressus|\bcypress\b/, 'cypress'],
  [/pinus pinea|\bacacia\b|delonix|albizia/, 'umbrella'],
  [/pin(e|us)/, 'pine'],
  [/birch|betula/, 'birch'],
];

/**
 * The individually mapped trees (`natural=tree`), which carry far better data than
 * anything procedural: a real position, and often `leaf_type`, `height` or
 * `circumference`. Rendered through the same pipeline as the scattered ones so a street
 * tree and a forest tree are one instanced batch, not two.
 */
export function mappedTrees(
  objects: WorldObject[],
  groundHeight: (point: LocalPoint) => number = () => 0,
): TreePlacement[] {
  const trees: TreePlacement[] = [];
  const grows = REGIONAL_TREES[currentRegion()];
  for (const object of objects) {
    if (object.kind !== 'tree') continue;
    const tags = object.properties;
    const leafType = String(tags.leaf_type ?? '').toLowerCase();
    const taxon = String(tags.genus ?? tags.species ?? tags.taxon ?? '').toLowerCase();
    const kind: TreeKind = leafType === 'needleleaved' ? 'needleleaf'
      : leafType === 'broadleaved' ? 'broadleaf'
        : NEEDLELEAF_GENERA.test(taxon) ? 'needleleaf' : 'broadleaf';

    const named = NAMED_FORMS.find(([names]) => names.test(taxon))?.[1];
    const form: TreeForm = named
      ?? (kind === 'needleleaf' ? formFrom(grows.streetConifers, hashed(object.id, 3, 0))
        : taxon ? 'broadleaf' : formFrom(grows.streetBroadleaves, hashed(object.id, 3, 0)));

    const jitter = hashed(object.id, 0, 0);
    const tagged = Number.parseFloat(String(tags.height));
    // `circumference` is trunk girth in meters at breast height; the rule of thumb that
    // crown radius runs about 4x trunk diameter is close enough for a silhouette.
    const girth = Number.parseFloat(String(tags.circumference));
    const height = Number.isFinite(tagged) && tagged > 1 && tagged < 60
      ? tagged
      : (kind === 'needleleaf' ? 9 : 7) + jitter * 6;
    const crown = Number.isFinite(girth) && girth > 0
      ? Math.max(1, (girth / Math.PI) * 4)
      : height * CROWN_SPREAD[form] * 1.06;

    trees.push({
      x: object.point.x,
      z: object.point.z,
      y: groundHeight(object.point),
      kind,
      form,
      height,
      radius: crown,
      yaw: hashed(object.id, 1, 0) * Math.PI * 2,
      tint: hashed(object.id, 2, 0),
    });
  }
  return trees;
}
