/**
 * The pavement grown out to the buildings and their doors, and a footpath to every door
 * the pavement does not reach.
 *
 * A street's pavement is a fixed width per class (pavements.ts), and the city's facades do
 * not stand at that width behind the kerb: in Gamla stan two doors in three opened onto a
 * strip of lawn a metre or three wide between the pavement's back edge and the wall, and
 * further out a door set back behind its forecourt opened onto grass. Measured on the
 * shipped tiles, one door in five stood on anything to walk on.
 *
 * Three kinds of way are added to the surface plan's ways (roadSurface.ts) before it is
 * planned, so they are laid, rounded into what they meet and stood on like the map's own:
 *
 * - **Frontage**: a wall whose whole length stands within reach behind a pavement
 *   gets the pavement run on to it, closing the strip between them. The pavement reads as
 *   running to the building line, as a city street's does.
 * - **A door's own walk**: a door further back, up to DOOR_PAVING_REACH, gets a paved walk
 *   out to the pavement, straight out of the door or, where the pavement lies past the
 *   wall's end, out and turned toward it. The band's closing rounds it into the pavement.
 * - **A door's footpath** (stage two of docs/todo/door-paths.md): a door neither reaches
 *   gets a path, up to DOOR_PATH_REACH, to whatever there is to walk on: a pavement further
 *   off, a street with a verge, a gravel path, or the path a neighbour's door was given,
 *   which is how a row of houses ends up on one path with a spur to each door. Paved where
 *   the city's footways are, gravel elsewhere (repavePaths' density).
 *
 * None of them crosses a building or water, and the walks and frontages stop at the first
 * carriageway rather than cross it to the pavement opposite. Mapped driveways are not
 * brought back for this: the shipped tiles carry 132 over 90 tiles, and a generated path
 * reaches the same doors.
 */
import type { LocalPoint } from '@/world/types';
import type { SurfaceWay } from './roadSurface';
import { buildCapsuleGridJob, DOOR_SPREAD, rayCapsule, type Capsule, type CapsuleGrid, type CapsuleHit } from './walkableIndex';

/** What a straight line out of a wall can run into: paving to grow to, a carriageway with
 * a verge, which a walk does not cross, or a path, which a walk passes over and a door's
 * footpath may end on. */
type PavingTag = 'paving' | 'street' | 'path';

/** The widest strip between a pavement and a facade that is paved over: a front garden
 * deeper than this is a garden, and a door in it gets its own walk instead. */
const FRONTAGE_GAP = 4;
/** The same in the city, where what lies between is the pavement itself: with a street's own
 * 3.5 m, out to a wall 11 m from the kerb. */
const CITY_FRONTAGE_GAP = 7.5;
/** Furthest a door's own walk runs to the pavement: a forecourt, not a front lawn. Past
 * this, a door is the footpaths' (stage two). */
export const DOOR_PAVING_REACH = 12;
/** How far into the pavement a new strip runs, so the two overlap rather than meet on a
 * line the clipper might leave a sliver along. */
const OVERLAP = 0.5;
/** Half the width of a door's walk: a stoop is up to 1.8m wide, and a walk narrower than
 * it reads as a path that stops short. */
const DOOR_WALK_HALF_WIDTH = 1;
/** A wall shorter than this is a jog in the footprint, and its neighbours' strips cover it. */
const MIN_FRONTAGE_WALL = 1.5;
/** Points along a wall the gap is measured at, as fractions of its length. */
const FRONTAGE_SAMPLES = [0.1, 0.5, 0.9];
/** How far a door's walk goes straight out before it turns toward a pavement past the end
 * of its wall: out of the stoop's way first. */
const WALK_KNEE = 1.2;
/** Furthest a door's footpath runs: a detached house's set-back behind its garden, the
 * same reach the door's wall was chosen by (DOOR_ACCESS_REACH). */
export const DOOR_PATH_REACH = 40;
/** How far a footpath goes straight out of the door before it may turn. */
const PATH_KNEE = 1.5;
/** The turns a footpath may take after its knee, either side of straight out: as far as
 * running along the house to a street past its end. */
const PATH_TURNS = [20, 40, 60, 80].flatMap((degrees) => [degrees, -degrees]).map((degrees) => (degrees * Math.PI) / 180);
/** What a turn costs in metres of path, so a straight path wins a near tie. */
const TURN_COST = 1;
/** How far a footpath runs into what it ends on: its round tip under the street or the
 * pavement, not on the grass short of it (pathLinks.ts' STREET_OVERLAP). */
const PATH_OVERLAP = 0.6;
/** Walls and doors checked between two yields, each door counted as three walls for its three
 * directions. A dense block's buildings are small enough that this budget, tuned for a
 * suburb, let a run of them add up to a 30-40 ms slice before it ever tripped. */
const WALLS_PER_YIELD = 60;

/**
 * What a strip or a path can be grown to, from the surface plan's ways: a carriageway with
 * a pavement reaches out to its pavement's back edge, a paved footway and a gravel path to
 * their own edges, a carriageway with a verge to its kerb. A cut is none of them.
 */
export function* buildPavingGridJob(ways: readonly SurfaceWay[]): Generator<void, CapsuleGrid<PavingTag>, void> {
  const capsules: Array<Capsule<PavingTag>> = [];
  for (const way of ways) {
    // A taper lies over the first metres of a way that is here itself.
    if (way.layer === 'cut' || way.layer === 'ramp' || way.layer === 'mouth' || way.endHalfWidth !== undefined) continue;
    const tag: PavingTag = way.layer === 'gravel' ? 'path' : way.layer === 'paved' || way.pavement > 0 ? 'paving' : 'street';
    const reach = way.halfWidth + (way.layer === 'carriageway' ? way.pavement : 0);
    for (let index = 1; index < way.points.length; index += 1) {
      const a = way.points[index - 1];
      const b = way.points[index];
      capsules.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, reach, tag });
    }
  }
  yield;
  return yield* buildCapsuleGridJob(capsules);
}

export interface DoorPavingContext {
  paving: CapsuleGrid<PavingTag>;
  /** Whether the line between two points crosses no building's wall and no water, the
   * building holding `inside` (just inside the wall the line leaves) aside. */
  clear(ax: number, az: number, bx: number, bz: number, inside: LocalPoint): boolean;
  /** False where the player has the walking paths left out: a door nothing paved reaches
   * then has none. */
  footpaths?: boolean;
  /** Whether a door's footpath at (x, z) is paved, as a city footway is, or gravel.
   * Without it, gravel. */
  pavedAt?(x: number, z: number): boolean;
}

/** A door as the paving needs it: where it opens and which way (resolveBuildingDoors). */
export interface PavedDoor {
  x: number;
  z: number;
  outwardX: number;
  outwardZ: number;
  wallStart: LocalPoint;
  wallEnd: LocalPoint;
}

const scratch: Array<CapsuleHit<PavingTag>> = [];

/** Distance out along the line to the paving it first meets, or null: nothing in reach,
 * or a carriageway first. A path on the way is walked over. */
function pavingAhead(paving: CapsuleGrid<PavingTag>, x: number, z: number, dirX: number, dirZ: number, reach: number): number | null {
  scratch.length = 0;
  paving.hitsAlong(x, z, dirX, dirZ, reach, scratch);
  let best: CapsuleHit<PavingTag> | null = null;
  for (const hit of scratch) {
    if (hit.capsule.tag === 'path') continue;
    if (!best || hit.t < best.t || (hit.t === best.t && hit.capsule.tag === 'street')) best = hit;
  }
  return best && best.capsule.tag === 'paving' ? best.t : null;
}

/** Distance out along the line to the first thing of any kind to walk on, in the plan's
 * ways or the ones this job has laid, or null. */
function walkableAhead(
  grids: ReadonlyArray<CapsuleGrid<PavingTag>>,
  x: number,
  z: number,
  dirX: number,
  dirZ: number,
  reach: number,
): number | null {
  scratch.length = 0;
  for (const grid of grids) grid.hitsAlong(x, z, dirX, dirZ, reach, scratch);
  let best = Infinity;
  for (const hit of scratch) best = Math.min(best, hit.t);
  return best <= reach ? best : null;
}

/** Side of a cell of the ways a job has laid so far. */
const LAID_CELL = 32;
/** Cells either side of the origin a laid way may be filed in: half a megametre, far past
 * any snapshot, so a key never wraps. */
const LAID_SPAN = 16_384;

/**
 * The ways a paving job has laid so far, filed as it lays them, for a later door's footpath
 * to end on. Keyed by a flat integer, not a string: asked eight or nine times a door.
 */
class LaidWays implements CapsuleGrid<PavingTag> {
  private readonly cells = new Map<number, Array<{ capsule: Capsule<PavingTag>; stamp: number }>>();
  private stamp = 0;

  private static key(cellX: number, cellZ: number): number | null {
    if (Math.abs(cellX) >= LAID_SPAN || Math.abs(cellZ) >= LAID_SPAN) return null;
    return (cellX + LAID_SPAN) * (LAID_SPAN * 2) + (cellZ + LAID_SPAN);
  }

  add(way: SurfaceWay, tag: PavingTag): void {
    for (let index = 1; index < way.points.length; index += 1) {
      const a = way.points[index - 1];
      const b = way.points[index];
      const entry = { capsule: { ax: a.x, az: a.z, bx: b.x, bz: b.z, reach: way.halfWidth, tag }, stamp: 0 };
      const reach = way.halfWidth;
      for (let cellZ = Math.floor((Math.min(a.z, b.z) - reach) / LAID_CELL); cellZ <= Math.floor((Math.max(a.z, b.z) + reach) / LAID_CELL); cellZ += 1) {
        for (let cellX = Math.floor((Math.min(a.x, b.x) - reach) / LAID_CELL); cellX <= Math.floor((Math.max(a.x, b.x) + reach) / LAID_CELL); cellX += 1) {
          const key = LaidWays.key(cellX, cellZ);
          if (key === null) continue;
          const bucket = this.cells.get(key);
          if (bucket) bucket.push(entry);
          else this.cells.set(key, [entry]);
        }
      }
    }
  }

  hitsAlong(x: number, z: number, dirX: number, dirZ: number, maxDistance: number, out: Array<CapsuleHit<PavingTag>>): void {
    if (!this.cells.size) return;
    this.stamp += 1;
    const endX = x + dirX * maxDistance;
    const endZ = z + dirZ * maxDistance;
    for (let cellZ = Math.floor(Math.min(z, endZ) / LAID_CELL); cellZ <= Math.floor(Math.max(z, endZ) / LAID_CELL); cellZ += 1) {
      for (let cellX = Math.floor(Math.min(x, endX) / LAID_CELL); cellX <= Math.floor(Math.max(x, endX) / LAID_CELL); cellX += 1) {
        const key = LaidWays.key(cellX, cellZ);
        const bucket = key === null ? undefined : this.cells.get(key);
        if (!bucket) continue;
        for (const entry of bucket) {
          if (entry.stamp === this.stamp) continue;
          entry.stamp = this.stamp;
          const t = rayCapsule(x, z, dirX, dirZ, entry.capsule);
          if (t <= maxDistance) out.push({ t, capsule: entry.capsule });
        }
      }
    }
  }
}

/** A wall's outward normal, for a ring of the given winding (positive: counter-clockwise
 * in x/z, the interior on the left of each edge). */
function outwardOf(a: LocalPoint, b: LocalPoint, winding: number): { x: number; z: number; length: number } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = Math.hypot(dx, dz);
  return winding > 0
    ? { x: dz / length, z: -dx / length, length }
    : { x: -dz / length, z: dx / length, length };
}

function signedArea(ring: readonly LocalPoint[]): number {
  let twice = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    twice += a.x * b.z - b.x * a.z;
  }
  return twice / 2;
}

/** Whether the segment from `a` to `b` is the wall from `start` to `end`, walked either
 * way: the facade walks a footprint in one rotational direction whatever the ring's. */
const sameWall = (a: LocalPoint, b: LocalPoint, start: LocalPoint, end: LocalPoint) =>
  Math.hypot(a.x - start.x, a.z - start.z) + Math.hypot(b.x - end.x, b.z - end.z) < 0.01
  || Math.hypot(a.x - end.x, a.z - end.z) + Math.hypot(b.x - start.x, b.z - start.z) < 0.01;

/**
 * The frontage strips of one footprint: a `paved` way along each wall that stands within
 * FRONTAGE_GAP of a pavement along its whole length, and the walls that got one, or stood
 * on the pavement already, as [start, end] pairs.
 */
export function frontagePaving(
  ring: readonly LocalPoint[],
  context: DoorPavingContext,
): { ways: SurfaceWay[]; fronted: Array<[LocalPoint, LocalPoint]> } {
  const ways: SurfaceWay[] = [];
  const fronted: Array<[LocalPoint, LocalPoint]> = [];
  const points = ring.length > 1 && ring[0].x === ring[ring.length - 1].x && ring[0].z === ring[ring.length - 1].z
    ? ring.slice(0, -1)
    : ring;
  if (points.length < 3) return { ways, fronted };
  const winding = Math.sign(signedArea(points));
  if (!winding) return { ways, fronted };
  const reach = context.pavedAt?.(points[0].x, points[0].z) ? CITY_FRONTAGE_GAP : FRONTAGE_GAP;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    const out = outwardOf(a, b, winding);
    if (!(out.length >= MIN_FRONTAGE_WALL)) continue;
    let widest = 0;
    let reached = true;
    for (const fraction of FRONTAGE_SAMPLES) {
      const x = a.x + (b.x - a.x) * fraction + out.x * 0.05;
      const z = a.z + (b.z - a.z) * fraction + out.z * 0.05;
      const inside = { x: x - out.x * 0.1, z: z - out.z * 0.1 };
      const gap = pavingAhead(context.paving, x, z, out.x, out.z, reach);
      if (gap === null || (gap > 0 && !context.clear(x, z, x + out.x * gap, z + out.z * gap, inside))) {
        reached = false;
        break;
      }
      widest = Math.max(widest, gap);
    }
    if (!reached) continue;
    fronted.push([a, b]);
    // Standing on the pavement already, or as near as makes no difference.
    if (widest <= 0.05) continue;
    const width = widest + OVERLAP;
    // From just inside the wall's line, so no seam of grass is left along its foot.
    const offset = width / 2 - 0.1;
    ways.push({
      points: [
        { x: a.x + out.x * offset, z: a.z + out.z * offset },
        { x: b.x + out.x * offset, z: b.z + out.z * offset },
      ],
      halfWidth: width / 2,
      layer: 'paved',
      pavement: 0,
    });
  }
  return { ways, fronted };
}

/**
 * A door's own walk out to the pavement, or null: it stands on paving already, its wall
 * has a frontage, or there is no pavement within DOOR_PAVING_REACH it can get to.
 */
export function doorWalk(
  door: PavedDoor,
  context: DoorPavingContext,
  fronted: ReadonlyArray<readonly [LocalPoint, LocalPoint]> = [],
): SurfaceWay | null {
  const walk = walkOrConnected(door, context, fronted);
  return walk === 'connected' ? null : walk;
}

/** `doorWalk`, telling a door that needs nothing ('connected') from one it found no
 * pavement for (null). */
function walkOrConnected(
  door: PavedDoor,
  context: DoorPavingContext,
  fronted: ReadonlyArray<readonly [LocalPoint, LocalPoint]>,
): SurfaceWay | 'connected' | null {
  if (fronted.some(([start, end]) => sameWall(start, end, door.wallStart, door.wallEnd))) return 'connected';
  const x = door.x + door.outwardX * 0.05;
  const z = door.z + door.outwardZ * 0.05;
  let best: { t: number; dirX: number; dirZ: number; straight: boolean } | null = null;
  for (const angle of DOOR_SPREAD) {
    const dirX = door.outwardX * Math.cos(angle) - door.outwardZ * Math.sin(angle);
    const dirZ = door.outwardX * Math.sin(angle) + door.outwardZ * Math.cos(angle);
    const t = pavingAhead(context.paving, x, z, dirX, dirZ, DOOR_PAVING_REACH);
    if (t === null) continue;
    if (t <= 0.05) return 'connected';
    // Straight out wins unless turning saves more than a stride.
    const straight = angle === 0;
    const cost = straight ? t : t + 1;
    if (!best || cost < (best.straight ? best.t : best.t + 1)) best = { t, dirX, dirZ, straight };
  }
  if (!best) return null;
  const inside = { x: door.x - door.outwardX * 0.05, z: door.z - door.outwardZ * 0.05 };
  const end = { x: x + best.dirX * (best.t + OVERLAP), z: z + best.dirZ * (best.t + OVERLAP) };
  const points: LocalPoint[] = [{ x: door.x, z: door.z }];
  if (!best.straight) {
    const knee = Math.min(WALK_KNEE, best.t * 0.4);
    const kneePoint = { x: door.x + door.outwardX * knee, z: door.z + door.outwardZ * knee };
    if (!context.clear(x, z, kneePoint.x, kneePoint.z, inside) || !context.clear(kneePoint.x, kneePoint.z, end.x, end.z, inside)) return null;
    points.push(kneePoint);
  } else if (!context.clear(x, z, x + best.dirX * best.t, z + best.dirZ * best.t, inside)) {
    return null;
  }
  points.push(end);
  return { points, halfWidth: DOOR_WALK_HALF_WIDTH, layer: 'paved', pavement: 0 };
}

/**
 * A footpath from a door to the nearest thing to walk on within DOOR_PATH_REACH, in the
 * plan's ways or `laid` (what this job laid before it), or null: the door stands on
 * something already, or nothing can be got to without crossing a building or water.
 * Straight out, or out PATH_KNEE and turned by up to 80 degrees, whichever is shorter
 * once a turn has cost TURN_COST.
 */
export function doorFootpath(
  door: PavedDoor,
  context: DoorPavingContext,
  laid?: CapsuleGrid<PavingTag>,
): SurfaceWay | null {
  const grids = laid ? [context.paving, laid] : [context.paving];
  const x = door.x + door.outwardX * 0.05;
  const z = door.z + door.outwardZ * 0.05;
  const inside = { x: door.x - door.outwardX * 0.05, z: door.z - door.outwardZ * 0.05 };
  let best: { cost: number; points: LocalPoint[] } | null = null;
  const straight = walkableAhead(grids, x, z, door.outwardX, door.outwardZ, DOOR_PATH_REACH);
  if (straight !== null && straight <= 0.05) return null;
  if (straight !== null && context.clear(x, z, x + door.outwardX * straight, z + door.outwardZ * straight, inside)) {
    const reach = straight + PATH_OVERLAP;
    best = { cost: straight, points: [{ x: door.x, z: door.z }, { x: x + door.outwardX * reach, z: z + door.outwardZ * reach }] };
  }
  const knee = { x: door.x + door.outwardX * PATH_KNEE, z: door.z + door.outwardZ * PATH_KNEE };
  // A path that meets something before its knee went straight, if it could.
  if ((straight === null || straight > PATH_KNEE) && context.clear(x, z, knee.x, knee.z, inside)) {
    for (const angle of PATH_TURNS) {
      const dirX = door.outwardX * Math.cos(angle) - door.outwardZ * Math.sin(angle);
      const dirZ = door.outwardX * Math.sin(angle) + door.outwardZ * Math.cos(angle);
      const t = walkableAhead(grids, knee.x, knee.z, dirX, dirZ, DOOR_PATH_REACH - PATH_KNEE);
      if (t === null) continue;
      const cost = PATH_KNEE + t + TURN_COST;
      if (best && cost >= best.cost) continue;
      if (!context.clear(knee.x, knee.z, knee.x + dirX * t, knee.z + dirZ * t, inside)) continue;
      const reach = t + PATH_OVERLAP;
      best = { cost, points: [{ x: door.x, z: door.z }, knee, { x: knee.x + dirX * reach, z: knee.z + dirZ * reach }] };
    }
  }
  if (!best) return null;
  return {
    points: best.points,
    halfWidth: DOOR_WALK_HALF_WIDTH,
    layer: context.pavedAt?.(door.x, door.z) ? 'paved' : 'gravel',
    pavement: 0,
  };
}

/** A building as the paving sees it: its outline and the doors drawn in it. */
export interface PavedBuilding {
  ring: readonly LocalPoint[];
  doors: readonly PavedDoor[];
}

/**
 * The frontages, door walks and door footpaths of `buildings`, in slices: the ways to add
 * to the surface plan's before it is planned. Each is filed as it is laid, so a later
 * door's footpath can end on an earlier one's.
 */
export function* doorPavingJob(
  buildings: Iterable<PavedBuilding>,
  context: DoorPavingContext,
): Generator<void, SurfaceWay[], void> {
  const ways: SurfaceWay[] = [];
  const laid = new LaidWays();
  const lay = (way: SurfaceWay) => {
    ways.push(way);
    laid.add(way, way.layer === 'gravel' ? 'path' : 'paving');
  };
  let walls = 0;
  for (const building of buildings) {
    const frontage = frontagePaving(building.ring, context);
    for (const way of frontage.ways) lay(way);
    for (const door of building.doors) {
      const walk = walkOrConnected(door, context, frontage.fronted);
      if (walk === 'connected') continue;
      if (walk) {
        lay(walk);
        continue;
      }
      if (context.footpaths === false) continue;
      const path = doorFootpath(door, context, laid);
      if (path) lay(path);
      walls += PATH_TURNS.length;
      // Between doors too: a block-long building's dozens of doors were a 27ms slice.
      if (walls >= WALLS_PER_YIELD) {
        walls = 0;
        yield;
      }
    }
    walls += building.ring.length + building.doors.length * 3;
    if (walls >= WALLS_PER_YIELD) {
      walls = 0;
      yield;
    }
  }
  return ways;
}
