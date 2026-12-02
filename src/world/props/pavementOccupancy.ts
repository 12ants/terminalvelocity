/**
 * What already stands beside the road, so street furniture placed after it keeps out of it.
 *
 * Every kind of furniture used to be placed against the roads, the buildings and the water,
 * plus at most one list of some other kind: post boxes kept out of shelters, benches out of
 * shelters and mapped objects, and lamps out of nothing at all. So a lamp stood in a
 * shelter's glass, a post box against a lamp post, a lamp or a shelter in the trunk of a
 * street tree, a shelter in the lower branches of a spruce, and three or four lamps on one
 * corner, where every way that starts at a junction put its first post.
 *
 * One index per world build, filled in the order the build places things, least freedom
 * first: surveyed trees and mapped objects (a surveyed bench is where it is), traffic
 * signals (a junction's heads stand where the junction is), shelters, lamps, then the
 * benches, bins and post boxes. Each stage asks it before keeping a spot and adds what it
 * kept.
 *
 * The scattered trees come last, the other way round (`treeStandsClear`): they are fill,
 * and a wood planted to the kerb gives way to what was placed in it. Dodging the wood had
 * a forest road's lamps standing inside the spruces, every spot along the kerb as deep in
 * a skirt as the next. The price is that a scattered tree's fate depends on the furniture
 * this build placed, which stops at the building distance where the trees run on for the
 * drift allowance past it: the restream that brings a lamp into range takes away the
 * tree it would have stood in, in the same frame the lamp appears. A surveyed tree's crown is a hard limit for everything but the
 * lamps, which only prefer a spot with column and head out of its leaves
 * (streetLights.ts): under an avenue of limes there may be none in reach, and a dark
 * street was the worse of the two.
 *
 * A stage adds to a `layer()` rather than to the index itself, and `commit`s only what
 * survived its cap. Each stage keeps the placements nearest the player, and one that it
 * dropped is not on the pavement: left in the index, it would have pushed later furniture
 * away from something that is not there.
 *
 * Road surface that no road's own strip covers is `pave`d first: a junction's curved
 * corners and a turning circle (roadJunctions.ts). The placements keep off a road by its
 * centreline and width, and at about one junction corner in twenty-five on the cached map a
 * lamp stood on the curve of the kerb, in the road.
 *
 * Cells key on a flat integer like the junction search's (trafficLights.ts), not a string:
 * every lamp candidate asks several questions, tens of thousands of times a build.
 */
import type { WorldObject } from '@/world/types';
import { TREE_CROWN_SHAPES, type TreeKind, type TreePlacement } from '@/world/terrain/vegetation';

type OccupantKind = 'tree' | 'signal' | 'shelter' | 'lamp' | 'deck-lamp' | 'post_box' | 'billboard' | 'object' | 'parked-car' | 'door';

/** A tree's crown as drawn, in metres above the ground the tree stands on. */
interface Crown {
  kind: TreeKind;
  bottom: number;
  /** A broadleaf's ellipsoid centre, where it is widest. A cone is widest at its bottom. */
  centre: number;
  top: number;
  radius: number;
}

interface Occupant {
  x: number;
  z: number;
  /** How much of the pavement it covers: for a tree, its trunk at the foot. */
  radius: number;
  kind: OccupantKind;
  /** False for a presence that takes no pavement: a deck post counts among the lamps,
   * but stands up on its deck, out of the way of anything placed on the ground. */
  solid: boolean;
  /** The placement it stands for, so a layer can commit the ones its stage kept. */
  owner: object | null;
  /** Whatever the stage that added it wants to ask about later: a lamp's road. */
  tag: object | null;
  /** How tall it stands over its own ground, for a scattered tree's crown to clear
   * (`treeStandsClear`). Zero for nothing a crown could reach. */
  top: number;
  crown: Crown | null;
}

/** What `occupy` and `mark` may say about an occupant beyond where it stands. */
interface OccupantDetails {
  owner?: object | null;
  tag?: object | null;
  top?: number;
}

/**
 * Kept between two footprints, beyond both radii: enough for a lamp and a bin to read as two
 * things standing apart rather than one bolted to the other.
 */
export const FOOTPRINT_GAP = 0.4;

/** Cell side, metres: about the widest footprint plus its gap, so a footprint query visits
 * a handful of cells and the lamps' separation query a few dozen. */
const CELL_METERS = 8;
/**
 * Cell coordinates are offset by this before forming a key, which therefore cannot collide
 * while `|cell| < CELL_KEY_OFFSET`: 131km either side of the origin, far past anything a
 * build reaches. Small enough that every key stays under 2^30, a small integer to V8,
 * rather than the junction search's keys past 2^40, each a heap number to hash: measured a
 * tenth or so faster to fill and to ask.
 */
const CELL_KEY_OFFSET = 1 << 14;
const CELL_KEY_STRIDE = CELL_KEY_OFFSET * 2;

const cellOf = (value: number) => Math.floor(value / CELL_METERS);
/** Clamped into the keyable range before it becomes a key, so a coordinate past it files
 * and finds things in the edge cell rather than wrapping onto a row on the far side of the
 * world. The distance tests still decide what is actually near. */
const clampCell = (cell: number) => Math.max(-CELL_KEY_OFFSET, Math.min(CELL_KEY_OFFSET - 1, cell));
const keyOf = (cellX: number, cellZ: number) => (cellZ + CELL_KEY_OFFSET) * CELL_KEY_STRIDE + (cellX + CELL_KEY_OFFSET);

/**
 * How far a crown reaches out over a column standing `height` above the ground, at the
 * widest anywhere up that column. Zero for a column that stays under the crown.
 */
function crownReachBelow(crown: Crown, height: number): number {
  if (height <= crown.bottom) return 0;
  if (crown.kind === 'needleleaf' || height >= crown.centre) return crown.radius;
  const below = (crown.centre - height) / (crown.centre - crown.bottom);
  return crown.radius * Math.sqrt(1 - below * below);
}

/** How far a crown reaches out at exactly `height`, or zero outside its vertical extent. */
function crownReachAt(crown: Crown, height: number): number {
  if (height <= crown.bottom || height >= crown.top) return 0;
  if (crown.kind === 'needleleaf') return crown.radius * ((crown.top - height) / (crown.top - crown.bottom));
  const off = (height - crown.centre) / (crown.centre - crown.bottom);
  return crown.radius * Math.sqrt(Math.max(0, 1 - off * off));
}

/** A tree's crown as `createTreeInstances` draws it, from the one table both read. */
function crownOf(tree: TreePlacement): Crown {
  const shape = TREE_CROWN_SHAPES[tree.kind];
  return tree.kind === 'needleleaf'
    ? {
      kind: 'needleleaf',
      bottom: tree.height * shape.base,
      centre: tree.height * shape.base,
      top: tree.height * (shape.base + shape.extent),
      radius: tree.radius,
    }
    : {
      kind: 'broadleaf',
      bottom: tree.height * (shape.base - shape.extent),
      centre: tree.height * shape.base,
      top: tree.height * (shape.base + shape.extent),
      radius: tree.radius,
    };
}

/** The trunk as `createTreeInstances` draws it: its radius, flared by a quarter at the
 * foot. */
export const treeTrunkRadius = (tree: Pick<TreePlacement, 'radius'>) => Math.max(0.06, tree.radius * 0.09) * 1.25;

export class PavementOccupancy {
  private readonly cells = new Map<number, Occupant[]>();
  private readonly occupants: Occupant[] = [];
  private surface: ((x: number, z: number) => boolean) | null = null;

  constructor(private readonly parent: PavementOccupancy | null = null) {}

  /** A layer over this index: it answers for both, and holds what is added to it until
   * `commit`. */
  layer(): PavementOccupancy {
    return new PavementOccupancy(this);
  }

  /** Copies into the parent everything added on behalf of one of `kept`. */
  commit(kept: readonly object[]): void {
    if (!this.parent) return;
    const keep = new Set(kept);
    for (const occupant of this.occupants) {
      if (occupant.owner && keep.has(occupant.owner)) this.parent.add(occupant);
    }
  }

  occupy(x: number, z: number, radius: number, kind: OccupantKind, details: OccupantDetails = {}): void {
    this.add({
      x, z, radius, kind, solid: true,
      owner: details.owner ?? null, tag: details.tag ?? null, top: details.top ?? 0, crown: null,
    });
  }

  /** Something that counts for `hasKindWithin` but takes no pavement, for `isClear` or
   * for a tree. */
  mark(x: number, z: number, kind: OccupantKind, details: Omit<OccupantDetails, 'top'> = {}): void {
    this.add({ x, z, radius: 0, kind, solid: false, owner: details.owner ?? null, tag: details.tag ?? null, top: 0, crown: null });
  }

  /**
   * The road surface (roadSurface.ts's carriageway): nothing stands on it, and a scattered
   * tree inside it would be growing out of the tarmac. Asked through a test rather than
   * copied in: the surface is already filed by tile.
   */
  paveSurface(onSurface: (x: number, z: number) => boolean): void {
    this.surface = onSurface;
  }

  /** A tree, by its trunk and by its crown as drawn (TREE_CROWN_SHAPES). */
  occupyTree(tree: TreePlacement): void {
    this.add({
      x: tree.x, z: tree.z, radius: treeTrunkRadius(tree), kind: 'tree', solid: true,
      owner: null, tag: null, top: 0, crown: crownOf(tree),
    });
  }

  /**
   * Whether a tree could stand where it is without standing in anything here: its trunk
   * FOOTPRINT_GAP clear of every footprint, and its crown out of every column that rises
   * into it. Trees are not asked about trees: the scatter spaced them itself.
   *
   * The question the other way round from `isClear`, for the scattered trees, which are
   * fill: a wood planted to the kerb gives way to the furniture beside it, where a surveyed
   * tree is where it is and the furniture gives way to it.
   */
  treeStandsClear(tree: TreePlacement): boolean {
    const trunk = treeTrunkRadius(tree);
    const crown = crownOf(tree);
    const reach = Math.max(trunk + FOOTPRINT_GAP, crown.radius);
    // Its trunk off the road; its crown may hang over it, as a street tree's does.
    if (this.onPaving(tree.x, tree.z, trunk + FOOTPRINT_GAP)) return false;
    return !this.any(tree.x - reach, tree.x + reach, tree.z - reach, tree.z + reach, (occupant) => {
      if (occupant.crown || !occupant.solid) return false;
      const distanceSq = (occupant.x - tree.x) ** 2 + (occupant.z - tree.z) ** 2;
      if (distanceSq < (trunk + occupant.radius + FOOTPRINT_GAP) ** 2) return true;
      const over = crownReachBelow(crown, occupant.top);
      return over > 0 && distanceSq < (over + occupant.radius) ** 2;
    });
  }

  /**
   * Whether a column `radius` wide and `height` tall can stand at (x, z): FOOTPRINT_GAP
   * clear of every footprint, and out of every crown that comes down below its top. A
   * height of zero asks about the footprints alone, trunks included.
   */
  isClear(x: number, z: number, radius: number, height = 0): boolean {
    const reach = radius + FOOTPRINT_GAP;
    if (this.onPaving(x, z, reach)) return false;
    return !this.any(x - reach, x + reach, z - reach, z + reach, (occupant) => {
      if (!occupant.solid) return false;
      const distanceSq = (occupant.x - x) ** 2 + (occupant.z - z) ** 2;
      if (distanceSq < (occupant.radius + reach) ** 2) return true;
      // No gap under a crown: leaves brushing a lamp's head are a street tree, not a
      // collision.
      const crown = occupant.crown && crownReachBelow(occupant.crown, height);
      return Boolean(crown) && distanceSq < (crown! + radius) ** 2;
    });
  }

  /** Whether anything of `kind` stands within `distance` of (x, z), centre to centre, and,
   * given `accept`, is one it accepts by its tag and where it stands. */
  hasKindWithin(
    x: number, z: number, kind: OccupantKind, distance: number,
    accept?: (tag: object | null, x: number, z: number) => boolean,
  ): boolean {
    const distanceSq = distance * distance;
    return this.any(x - distance, x + distance, z - distance, z + distance, (occupant) =>
      occupant.kind === kind && (occupant.x - x) ** 2 + (occupant.z - z) ** 2 < distanceSq
      && (!accept || accept(occupant.tag, occupant.x, occupant.z)));
  }

  /** Whether the point `height` above the ground at (x, z) is inside a crown. */
  inCrown(x: number, z: number, height: number): boolean {
    return this.any(x, x, z, z, (occupant) => {
      if (!occupant.crown) return false;
      const reach = crownReachAt(occupant.crown, height);
      return reach > 0 && (occupant.x - x) ** 2 + (occupant.z - z) ** 2 < reach * reach;
    });
  }

  /** Whether (x, z) is on road surface `pave`d into this index or its parents: a
   * junction's corner, a turning circle, a fill between two ways. The raised pavements
   * keep off it (pavements.ts). */
  paved(x: number, z: number): boolean {
    return this.onPaving(x, z, 0);
  }

  /** Whether (x, z) is on paved surface here or within `reach` of it. */
  private onPaving(x: number, z: number, reach: number): boolean {
    // The point itself, whatever the reach: how far a post stands back from a way's own
    // kerb is each generator's to say against the ways themselves, and a lamp set 60cm
    // behind the kerb is within any gap of the carriageway it lights. What this adds is
    // the surface no way's strip covers, a junction's rounded corner or a filled seam.
    if (this.surface?.(x, z)) return true;
    return this.parent ? this.parent.onPaving(x, z, reach) : false;
  }

  private add(occupant: Occupant): void {
    this.occupants.push(occupant);
    // Filed under every cell its widest part reaches, so a query need only look in the
    // cells its own box touches to meet it.
    const reach = Math.max(occupant.radius, occupant.crown?.radius ?? 0);
    const loX = clampCell(cellOf(occupant.x - reach));
    const hiX = clampCell(cellOf(occupant.x + reach));
    const loZ = clampCell(cellOf(occupant.z - reach));
    const hiZ = clampCell(cellOf(occupant.z + reach));
    for (let cellZ = loZ; cellZ <= hiZ; cellZ += 1) {
      for (let cellX = loX; cellX <= hiX; cellX += 1) {
        const key = keyOf(cellX, cellZ);
        const bucket = this.cells.get(key);
        if (bucket) bucket.push(occupant);
        else this.cells.set(key, [occupant]);
      }
    }
  }

  private any(minX: number, maxX: number, minZ: number, maxZ: number, hit: (occupant: Occupant) => boolean): boolean {
    if (this.occupants.length) {
      const loX = clampCell(cellOf(minX));
      const hiX = clampCell(cellOf(maxX));
      const loZ = clampCell(cellOf(minZ));
      const hiZ = clampCell(cellOf(maxZ));
      for (let cellZ = loZ; cellZ <= hiZ; cellZ += 1) {
        for (let cellX = loX; cellX <= hiX; cellX += 1) {
          const bucket = this.cells.get(keyOf(cellX, cellZ));
          if (!bucket) continue;
          for (const occupant of bucket) if (hit(occupant)) return true;
        }
      }
    }
    return this.parent ? this.parent.any(minX, maxX, minZ, maxZ, hit) : false;
  }
}

/**
 * The pavement each kind of mapped object takes, from the sizes createObjectInstances draws
 * it at. Post boxes and trees are absent: the build adds those through their own placements,
 * which carry what the mailbox and tree batches actually drew. Anything else mapped
 * (an entrance, a shop) is a point on the map, not a thing on the pavement.
 */
const MAPPED_FOOTPRINTS: Readonly<Record<string, { radius: number; kind: OccupantKind; top: number }>> = {
  fountain: { radius: 1.25, kind: 'object', top: 1.5 },
  drinking_water: { radius: 1.25, kind: 'object', top: 1.5 },
  bench: { radius: 0.9, kind: 'object', top: 1.1 },
  // Not a 'lamp': createObjectInstances draws a surveyed one as a bare pole, with no head
  // and no pool in the light map, so a lit post kept away from it left that stretch dark.
  street_lamp: { radius: 0.15, kind: 'object', top: 4.2 },
  artwork: { radius: 0.5, kind: 'object', top: 1.8 },
  statue: { radius: 0.5, kind: 'object', top: 1.8 },
  sculpture: { radius: 0.5, kind: 'object', top: 1.8 },
  waste_basket: { radius: 0.27, kind: 'object', top: 0.9 },
  bicycle_parking: { radius: 0.4, kind: 'object', top: 0.7 },
  bicycle_rental: { radius: 0.4, kind: 'object', top: 0.7 },
  bollard: { radius: 0.14, kind: 'object', top: 0.9 },
  cycle_barrier: { radius: 0.85, kind: 'object', top: 0.95 },
  gate: { radius: 0.85, kind: 'object', top: 0.95 },
  lift_gate: { radius: 0.85, kind: 'object', top: 0.95 },
  recycling: { radius: 1.25, kind: 'object', top: 1.5 },
  information: { radius: 0.7, kind: 'object', top: 2.0 },
  picnic_site: { radius: 1.15, kind: 'object', top: 0.85 },
  bbq: { radius: 1.15, kind: 'object', top: 0.85 },
  monument: { radius: 0.95, kind: 'object', top: 3.4 },
  playground: { radius: 1.8, kind: 'object', top: 1.9 },
  charging_station: { radius: 0.35, kind: 'object', top: 1.5 },
  shelter: { radius: 1.8, kind: 'object', top: 2.5 },
  flagpole: { radius: 0.1, kind: 'object', top: 8 },
  mast: { radius: 0.1, kind: 'object', top: 8 },
};

/** Adds every mapped object that stands on the pavement as something. */
export function occupyMappedObjects(occupancy: PavementOccupancy, objects: readonly WorldObject[]): void {
  for (const object of objects) {
    const footprint = MAPPED_FOOTPRINTS[object.kind];
    if (footprint) occupancy.occupy(object.point.x, object.point.z, footprint.radius, footprint.kind, { top: footprint.top });
  }
}
