/**
 * Procedurally places bus shelters along the road network, the same way streetLights
 * places lamp posts: OSM's `highway=bus_stop` nodes are sparse and inconsistently
 * mapped, so waiting for them leaves whole districts with no transit furniture at all
 * while the bus drives through them.
 *
 * Pure geometry in, placements out; threeWorld turns placements into instanced meshes.
 */
import { PavementOccupancy } from '@/world/props/pavementOccupancy';
import { isInAnyWater, isInsideAnyBuilding, isPavementClear } from './roadClearance';
import type { WorldArea, WorldBuilding, WorldRoad } from '@/world/types';

/** Shelter dimensions, in meters: local +X runs along the kerb, local +Z is the open
 * side facing the road. Shared by the mesh (threeWorld), the collision frame
 * (propProfiles) and the footprint test below — the first two were written with
 * different numbers and never matched, which put invisible walls through the bench and
 * left the drawn glass ends drive-through. */
export const SHELTER_WIDTH = 4;
export const SHELTER_DEPTH = 1.7;
/** Top of the glass, and the springing line of the arched roof. */
export const SHELTER_WALL_TOP = 2.35;
/** The bench inside, set against the back wall so it faces out through the open side. */
export const SHELTER_BENCH_LENGTH = SHELTER_WIDTH * 0.72;
export const SHELTER_BENCH_DEPTH = 0.4;
export const SHELTER_BENCH_Z = -SHELTER_DEPTH / 2 + 0.42;
export const SHELTER_SEAT_HEIGHT = 0.46;

export interface BusStopPlacement {
  x: number;
  z: number;
  /** Height of the surface the shelter stands on. Optional because generation is about
   * *where on the map* a shelter goes, not how high the ground is there — `standOnGround`
   * (threeWorld.ts) fills it in from the shared surface datum afterwards. Absent means the
   * ground plane, which is what a fixture or a preview grid wants. */
  y?: number;
  /** Yaw (radians) of the road segment, so the shelter's open side faces the kerb. */
  yaw: number;
}

/** Road kinds a bus route is served on. Deliberately *not* `getRoadFamily(kind) ===
 * 'major'`: that set includes motorway and trunk, and a glass shelter standing on a
 * motorway shoulder is the kind of detail that reads as a bug. Tertiary is in, even
 * though the style layer calls it minor, because that is where half of a suburb's bus
 * network actually runs. */
const BUS_ROUTE_KINDS = new Set(['primary', 'secondary', 'tertiary']);

/** Meters between shelters along one road. Far sparser than LAMP_SPACING: a shelter is
 * a landmark, and one every block reads as a tram museum rather than a bus route. */
export const BUS_STOP_SPACING = 480;
/** Clearance beyond the paved edge before the *center* of a shelter — it is
 * SHELTER_DEPTH deep, so this has to clear half of that plus a pavement's worth of
 * standing room. */
const BUS_STOP_SETBACK = 3.2;
/** Shorter roads than this never get a stop: a 40m residential stub with a shelter on
 * it looks like scenery dropped at random rather than a served route. */
const MIN_ROAD_LENGTH = 120;
/** Top of the arched roof, which springs from the wall tops with a radius of half the
 * depth: what a tree's lower branches must clear. */
const SHELTER_TOP = SHELTER_WALL_TOP + SHELTER_DEPTH / 2;
/** A shelter is a box on the pavement, and the occupancy index (pavementOccupancy.ts)
 * holds discs: three of them, each as wide as the shelter is deep, along its length. */
const SHELTER_DISC_RADIUS = SHELTER_DEPTH / 2;
const SHELTER_DISC_OFFSETS = [-(SHELTER_WIDTH / 2 - SHELTER_DISC_RADIUS), 0, SHELTER_WIDTH / 2 - SHELTER_DISC_RADIUS];
/** How far along the kerb, and in what steps, a shelter may move from its spacing to find
 * room: past a tree, a junction's signal heads or a building's corner. A stop that cannot
 * stand there would otherwise leave 640m of route with none. */
const SHELTER_SHIFT = 6;
const SHELTER_SHIFT_STEP = 2;

function roadLength(road: WorldRoad): number {
  let total = 0;
  for (let index = 0; index < road.points.length - 1; index += 1) {
    const a = road.points[index];
    const b = road.points[index + 1];
    total += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return total;
}

/**
 * Whether all four corners of a shelter are out of every building and out of the water.
 * `along` and `across` are half the shelter's width and half its depth, as world-space
 * vectors from its centre.
 *
 * The centre alone is not enough for something four metres long: a shelter whose middle
 * stood on the shore could still dip an end into the lake, or push its back wall into a
 * building that reaches the pavement at an angle.
 */
function footprintClear(
  x: number,
  z: number,
  alongX: number,
  alongZ: number,
  acrossX: number,
  acrossZ: number,
  buildings: WorldBuilding[],
  water: readonly WorldArea[],
): boolean {
  for (let corner = 0; corner < 4; corner += 1) {
    const along = corner & 1 ? 1 : -1;
    const across = corner & 2 ? 1 : -1;
    const cornerX = x + alongX * along + acrossX * across;
    const cornerZ = z + alongZ * along + acrossZ * across;
    if (buildings.length && isInsideAnyBuilding(cornerX, cornerZ, buildings)) return false;
    if (isInAnyWater(cornerX, cornerZ, water)) return false;
  }
  return true;
}

/**
 * Walks each qualifying road and drops a shelter every BUS_STOP_SPACING meters,
 * alternating sides so both directions of travel are served. Only BUS_ROUTE_KINDS are
 * considered — buses run on through-routes, not on footways or residential loops — and
 * the first stop is offset half a spacing in so shelters don't cluster at junctions
 * where every way in a corridor starts.
 *
 * Bridges and tunnels carry no stops. A tunnel has no pavement, and beside a bridge is
 * the water or the cutting it spans: a shelter there was grounded on the terrain under
 * the deck, which is the river bed. Nor does any stretch `isLifted` says stands off the
 * ground: the ramps up to a bridge are not tagged as one, and a shelter beside one stood at
 * street level metres below the road it served.
 *
 * A shelter keeps out of whatever `occupancy` already holds, trees by trunk and by crown,
 * and adds itself to it. One that cannot stand at its spacing moves up to SHELTER_SHIFT
 * along the kerb to the nearest spot it can, or is left out.
 */
export function generateBusStops(
  roads: WorldRoad[],
  buildings: WorldBuilding[] = [],
  water: readonly WorldArea[] = [],
  isLifted: (road: WorldRoad, distanceAlong: number) => boolean = () => false,
  occupancy: PavementOccupancy = new PavementOccupancy(),
): BusStopPlacement[] {
  const stops: BusStopPlacement[] = [];
  const halfWidth = SHELTER_WIDTH / 2;
  const halfDepth = SHELTER_DEPTH / 2;
  for (const road of roads) {
    if (!BUS_ROUTE_KINDS.has(road.kind)) continue;
    if (road.structure === 'bridge' || road.structure === 'tunnel') continue;
    if (road.points.length < 2) continue;
    if (roadLength(road) < MIN_ROAD_LENGTH) continue;
    const offset = road.width / 2 + BUS_STOP_SETBACK;
    let sinceLast = BUS_STOP_SPACING / 2;
    let side = 1;
    let alongRoad = 0;
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const a = road.points[index];
      const b = road.points[index + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const segmentLength = Math.hypot(dx, dz);
      if (segmentLength < 1e-6) continue;
      const dirX = dx / segmentLength;
      const dirZ = dz / segmentLength;
      const normalX = -dirZ;
      const normalZ = dirX;
      let traveled = 0;
      while (sinceLast + (segmentLength - traveled) >= BUS_STOP_SPACING) {
        traveled += BUS_STOP_SPACING - sinceLast;
        const fits = (at: number) => {
          const x = a.x + dirX * at + normalX * offset * side;
          const z = a.z + dirZ * at + normalZ * offset * side;
          // A shelter is a solid box, not a 10cm post: a bend or a road running close
          // alongside can put this point back on pavement, a building's own footprint can
          // too, and a bus driving through its own stop is far more obvious than a lamp
          // post in the gutter. The extra margin clears the shelter's own depth rather
          // than just its centre.
          return !isLifted(road, alongRoad + at)
            && isPavementClear(x, z, roads, BUS_STOP_SETBACK * 0.5, buildings)
            && !isInAnyWater(x, z, water)
            && footprintClear(
              x, z,
              dirX * halfWidth, dirZ * halfWidth,
              normalX * halfDepth, normalZ * halfDepth,
              buildings, water,
            )
            && SHELTER_DISC_OFFSETS.every((along) =>
              occupancy.isClear(x + dirX * along, z + dirZ * along, SHELTER_DISC_RADIUS, SHELTER_TOP));
        };
        let at: number | null = null;
        const attempts = 2 * Math.floor(SHELTER_SHIFT / SHELTER_SHIFT_STEP);
        for (let attempt = 0; at === null && attempt <= attempts; attempt += 1) {
          // Where it was due, then a step either side of it, nearest first.
          const shift = attempt === 0 ? 0 : (attempt & 1 ? 1 : -1) * ((attempt + 1) >> 1) * SHELTER_SHIFT_STEP;
          if (traveled + shift >= 0 && traveled + shift <= segmentLength && fits(traveled + shift)) at = traveled + shift;
        }
        if (at !== null) {
          const x = a.x + dirX * at + normalX * offset * side;
          const z = a.z + dirZ * at + normalZ * offset * side;
          // Yaw is the direction the shelter's open side (local +Z) faces: back to the
          // pavement, opening onto the kerb, which is the inward normal for whichever
          // side of the centreline it stands on.
          const stop: BusStopPlacement = { x, z, yaw: Math.atan2(dirZ * side, -dirX * side) };
          stops.push(stop);
          for (const along of SHELTER_DISC_OFFSETS) {
            occupancy.occupy(x + dirX * along, z + dirZ * along, SHELTER_DISC_RADIUS, 'shelter', { owner: stop, top: SHELTER_TOP });
          }
        }
        side = -side;
        sinceLast = 0;
      }
      sinceLast += segmentLength - traveled;
      alongRoad += segmentLength;
    }
  }
  return stops;
}
