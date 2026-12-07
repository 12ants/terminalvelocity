/**
 * Refuge islands: a compact kerbed plateau on the street's centreline beside a zebra
 * crossing (roadCrossings.ts), with a lamp standing on it. Kept clear of the stripes
 * themselves so walkers cross at road level without stepping over a kerb in the middle
 * of the zebra.
 *
 * - **Where:** beside every crossing, on the street's centreline, wherever the street is
 *   two-way and wide enough that each lane beside the island keeps ISLAND_MIN_LANE: every
 *   two-way primary, secondary and tertiary street at its mapped width.
 * - **What:** ISLAND_LENGTH along the street and ISLAND_WIDTH across it, each end tapering
 *   to a nose, offset ISLAND_OFFSET along the street from the crossing's middle so its
 *   near tip clears the stripes. Laid as a piece of sidewalk (sidewalks.ts) whose whole
 *   rim is kerb, at KERB_HEIGHT over the road. Not a collider, like every kerb in this
 *   world: a walker steps up onto it through the pavement index and a wheel rolls through
 *   it.
 * - **Its lamp:** one post-top lamp on the centreline at ISLAND_LAMP_OFFSET, centred on
 *   the plateau.
 */
import type { LampPlacement } from '@/world/props/streetLights';
import type { LocalPoint, WorldRoad } from '@/world/types';
import type { Polygon } from './polygonOps';
import { buildSidewalkPieceJob, KERB_HEIGHT, type SidewalkGround, type SidewalkPiece } from './sidewalks';

/** Half of CROSSING_WIDTH (roadCrossings.ts), kept local to avoid a module cycle. */
const CROSSING_HALF_WIDTH = 1.5;
/** Gap between the zebra stripes' edge and the island's near nose, metres. */
const ISLAND_CROSSING_CLEARANCE = 0.25;
/** Along the street: a compact plateau beside the crossing rather than spanning over it. */
export const ISLAND_LENGTH = 2.2;
/** Across the street. Narrow, so a lane beside it is still a lane: a bus driving 1.9m off
 * the centreline passes it with comfortable clearance. */
export const ISLAND_WIDTH = 0.85;
/** How far each end tapers, and the width of the nose it tapers to. */
const ISLAND_NOSE = 0.5;
const ISLAND_NOSE_WIDTH = 0.35;
/** The carriageway each side of an island has to keep, metres. */
const ISLAND_MIN_LANE = 3.4;
/** Distance along the street from the crossing's middle to the island's centre, putting
 * its near nose past the stripes by ISLAND_CROSSING_CLEARANCE. */
export const ISLAND_OFFSET = CROSSING_HALF_WIDTH + ISLAND_CROSSING_CLEARANCE + ISLAND_LENGTH / 2;
/** From the crossing's middle to the island's lamp, centred on the plateau. */
export const ISLAND_LAMP_OFFSET = ISLAND_OFFSET;
/** Past the outline on every side, so no corner of it lies on the box's edge, which the
 * sidewalk builder treats as a seam into the next tile and leaves without a kerb. */
const BOX_MARGIN = 1;

export interface CrossingIsland {
  id: string;
  road: WorldRoad;
  /** The crossing's middle, on the street's centreline. */
  x: number;
  z: number;
  /** Unit, along the street. */
  dirX: number;
  dirZ: number;
  length: number;
  width: number;
}

/** The island for a crossing of `road` at (x, z), or null where the street is too narrow. */
export function crossingIslandFor(id: string, road: WorldRoad, x: number, z: number, dirX: number, dirZ: number): CrossingIsland | null {
  // A one-way way is one carriageway of a divided road, which the map draws as two: the
  // median between them is the halfway point already, and an island down the middle of
  // either stood in its lanes, two of them across one road.
  if (road.oneway) return null;
  if (road.width - ISLAND_WIDTH < 2 * ISLAND_MIN_LANE) return null;
  return { id, road, x, z, dirX, dirZ, length: ISLAND_LENGTH, width: ISLAND_WIDTH };
}

/** How wide a median may be, past the two carriageways' own half-widths, for the two
 * crossings either side of it to be one crossing of one divided road. Wider, and it is two
 * roads that happen to run side by side, a park between them. */
const MEDIAN_MAX = 12;
/** How nearly opposite two carriageways have to run to be one road's two directions. */
const OPPOSED = -0.7;

/** Where a crossing lies on its street, for pairing the two halves of a divided road. */
export interface CrossingPlace {
  road: WorldRoad;
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
}

/**
 * The island for a footway crossing a divided road, which the map draws as two one-way
 * carriageways: one island in the median, halfway between the crossings over each, or null
 * where the two are not one road's two directions side by side.
 */
export function medianIslandFor(id: string, a: CrossingPlace, b: CrossingPlace): CrossingIsland | null {
  if (!a.road.oneway || !b.road.oneway) return null;
  if (a.dirX * b.dirX + a.dirZ * b.dirZ > OPPOSED) return null;
  // However near: the map's default widths often overlap a divided road's two
  // carriageways where their centrelines are seven metres apart, and the median is still
  // the middle of the two.
  const apart = Math.hypot(b.x - a.x, b.z - a.z);
  const halves = (a.road.width + b.road.width) / 2;
  if (apart < 2 * ISLAND_WIDTH || apart > halves + MEDIAN_MAX) return null;
  return {
    id, road: a.road, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, dirX: a.dirX, dirZ: a.dirZ,
    length: ISLAND_LENGTH, width: ISLAND_WIDTH,
  };
}

/** The island's outline, an elongated hexagon pointed at both ends, offset beside the crossing. */
export function islandOutline(island: CrossingIsland): Polygon {
  const half = island.length / 2;
  const across = island.width / 2;
  const nose = ISLAND_NOSE_WIDTH / 2;
  const shoulder = half - ISLAND_NOSE;
  // (along, across) round the outline, shifted by ISLAND_OFFSET so the plateau stands
  // beside the zebra stripes instead of covering them.
  const corners: Array<[number, number]> = [
    [ISLAND_OFFSET - half, -nose],
    [ISLAND_OFFSET - shoulder, -across],
    [ISLAND_OFFSET + shoulder, -across],
    [ISLAND_OFFSET + half, -nose],
    [ISLAND_OFFSET + half, nose],
    [ISLAND_OFFSET + shoulder, across],
    [ISLAND_OFFSET - shoulder, across],
    [ISLAND_OFFSET - half, nose],
  ];
  const normalX = -island.dirZ;
  const normalZ = island.dirX;
  const outer: LocalPoint[] = corners.map(([along, side]) => ({
    x: island.x + island.dirX * along + normalX * side,
    z: island.z + island.dirZ * along + normalZ * side,
  }));
  return { outer, holes: [] };
}

/**
 * The island as a piece of sidewalk: laid at a kerb over `roadAt`, the carriageway's
 * height, all across it rather than falling to the ground behind as a pavement does,
 * since an island has no behind. Its own outline is its carriageway, so every edge of it
 * is a kerb.
 */
export function* islandSidewalkPieceJob(
  island: CrossingIsland,
  roadAt: (x: number, z: number) => number,
): Generator<void, SidewalkPiece, void> {
  const outline = islandOutline(island);
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const point of outline.outer) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z);
  }
  const ground: SidewalkGround = {
    paving: { heightAt: (x, z) => roadAt(x, z) + KERB_HEIGHT, contoursIn: () => [] },
    roadAt,
  };
  return yield* buildSidewalkPieceJob([outline], [outline], ground, {
    minX: minX - BOX_MARGIN, minZ: minZ - BOX_MARGIN, maxX: maxX + BOX_MARGIN, maxZ: maxZ + BOX_MARGIN,
  });
}

/** The island's lamp, standing at `y`: the island's top under it. */
export function islandLamp(island: CrossingIsland, y: number): LampPlacement {
  return {
    x: island.x + island.dirX * ISLAND_LAMP_OFFSET,
    z: island.z + island.dirZ * ISLAND_LAMP_OFFSET,
    y,
    yaw: Math.atan2(island.dirX, island.dirZ),
    // Across the street: a lantern looks the same from every side, so either way will do.
    facing: Math.atan2(-island.dirZ, island.dirX),
    onDeck: false,
    style: 'post',
  };
}
