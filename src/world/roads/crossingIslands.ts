/**
 * Refuge islands: a kerbed plateau either side of a zebra crossing (roadCrossings.ts) down
 * the middle of a wide street, with a lamp standing on one of them and the crossing's
 * traffic light on the other (crossingSignals.ts). Somewhere to wait halfway across for the
 * walker, and, for anyone driving, a post standing in the road itself rather than safely
 * back on the verge.
 *
 * - **Where:** at the middle of every crossing, on the street's centreline, wherever
 *   the street is two-way and wide enough that each lane beside the island keeps
 *   ISLAND_MIN_LANE: every two-way primary, secondary and tertiary street at its mapped
 *   width.
 * - **What:** ISLAND_LENGTH along the street and ISLAND_WIDTH across it, each end tapering
 *   to a nose, laid as sidewalk (sidewalks.ts) whose whole rim is kerb, at KERB_HEIGHT over
 *   the road. Between the two halves ISLAND_GAP is left to the road: it is where people walk,
 *   and a plateau right across the stripes was a step up and a step down in the middle of
 *   every crossing. Not a collider, like every kerb in this world: a
 *   walker steps up onto it through the pavement index and a wheel rolls through it.
 * - **Its posts:** on the centreline, ISLAND_POST_OFFSET from the crossing's middle: the
 *   lamp on the forward half, the traffic light on the other.
 */
import type { LampPlacement } from '@/world/props/streetLights';
import type { LocalPoint, WorldRoad } from '@/world/types';
import type { Polygon } from './polygonOps';
import { buildSidewalkPieceJob, KERB_HEIGHT, type SidewalkGround, type SidewalkPiece } from './sidewalks';

/** Along the street, both halves and the gap between them. */
export const ISLAND_LENGTH = 7.2;
/** The level gap between the halves: the 3m crossing and a hand's breadth either side, so
 * no kerb stands on a stripe. */
export const ISLAND_GAP = 3.2;
/** Across the street. Narrow, so a lane beside it is still a lane: a bus driving 1.9m off
 * the centreline passes it with a hand's breadth to spare. */
export const ISLAND_WIDTH = 1;
/** How far each end tapers, and the width of the nose it tapers to. */
const ISLAND_NOSE = 0.8;
const ISLAND_NOSE_WIDTH = 0.4;
/** The carriageway each side of an island has to keep, metres. */
const ISLAND_MIN_LANE = 3.4;
/** From the crossing's middle to the post on each half, along the street: where the half is
 * still its whole width, and short of the nose. */
export const ISLAND_POST_OFFSET = 2.6;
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

/** A crossing's two halves met at an island: the island and where the crossing lies on each
 * street it divides, one for a two-way street and two for a divided road. */
export interface Refuge {
  island: CrossingIsland;
  places: readonly CrossingPlace[];
}

/** What a crossing brings to the search for its island. */
interface IslandCrossing {
  id: string;
  place: CrossingPlace;
  /** The island in its own street, where that is two-way and wide enough for one. */
  island: CrossingIsland | null;
}

/**
 * Every island among `crossings`: each two-way street's own, and one in the median for each
 * pair of crossings over a divided road's two carriageways, nearest first.
 */
export function refugesOf(crossings: readonly IslandCrossing[]): Refuge[] {
  const refuges: Refuge[] = [];
  const open: IslandCrossing[] = [];
  for (const crossing of crossings) {
    if (crossing.island) refuges.push({ island: crossing.island, places: [crossing.place] });
    else if (crossing.place.road.oneway) open.push(crossing);
  }
  const taken = new Set<IslandCrossing>();
  for (const crossing of open) {
    if (taken.has(crossing)) continue;
    let best: { other: IslandCrossing; island: CrossingIsland; apart: number } | null = null;
    for (const other of open) {
      if (other === crossing || taken.has(other) || other.place.road === crossing.place.road) continue;
      const island = medianIslandFor(`island:${crossing.id}+${other.id}`, crossing.place, other.place);
      if (!island) continue;
      const apart = Math.hypot(other.place.x - crossing.place.x, other.place.z - crossing.place.z);
      if (!best || apart < best.apart) best = { other, island, apart };
    }
    if (!best) continue;
    taken.add(crossing);
    taken.add(best.other);
    refuges.push({ island: best.island, places: [crossing.place, best.other.place] });
  }
  return refuges;
}

/** The outlines of the island's two raised halves, square to the walker at the gap and drawn
 * in to a nose at the traffic. */
export function islandOutlines(island: CrossingIsland): Polygon[] {
  const half = island.length / 2;
  const gap = ISLAND_GAP / 2;
  const across = island.width / 2;
  const nose = ISLAND_NOSE_WIDTH / 2;
  const shoulder = half - ISLAND_NOSE;
  const normalX = -island.dirZ;
  const normalZ = island.dirX;
  // (along, across) round each half, both the same way round.
  const forward: Array<[number, number]> = [
    [gap, -across], [shoulder, -across], [half, -nose], [half, nose], [shoulder, across], [gap, across],
  ];
  return [forward, forward.map(([along, side]): [number, number] => [-along, -side])].map((corners) => ({
    outer: corners.map(([along, side]): LocalPoint => ({
      x: island.x + island.dirX * along + normalX * side,
      z: island.z + island.dirZ * along + normalZ * side,
    })),
    holes: [],
  }));
}

/**
 * The island as a piece of sidewalk: laid at a kerb over `roadAt`, the carriageway's
 * height, all across it rather than falling to the ground behind as a pavement does,
 * since an island has no behind. Its own outlines are its carriageway, so every edge of it
 * is a kerb.
 */
export function* islandSidewalkPieceJob(
  island: CrossingIsland,
  roadAt: (x: number, z: number) => number,
): Generator<void, SidewalkPiece, void> {
  const outlines = islandOutlines(island);
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const point of outlines.flatMap((outline) => outline.outer)) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z);
  }
  const ground: SidewalkGround = {
    paving: { heightAt: (x, z) => roadAt(x, z) + KERB_HEIGHT, contoursIn: () => [] },
    roadAt,
  };
  return yield* buildSidewalkPieceJob(outlines, outlines, ground, {
    minX: minX - BOX_MARGIN, minZ: minZ - BOX_MARGIN, maxX: maxX + BOX_MARGIN, maxZ: maxZ + BOX_MARGIN,
  });
}

/** The island's lamp, standing at `y`: the island's top under it. */
export function islandLamp(island: CrossingIsland, y: number): LampPlacement {
  return {
    x: island.x + island.dirX * ISLAND_POST_OFFSET,
    z: island.z + island.dirZ * ISLAND_POST_OFFSET,
    y,
    yaw: Math.atan2(island.dirX, island.dirZ),
    // Across the street: a lantern looks the same from every side, so either way will do.
    facing: Math.atan2(-island.dirZ, island.dirX),
    onDeck: false,
    style: 'post',
  };
}
