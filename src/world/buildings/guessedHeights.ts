/**
 * Heights for the buildings the map has none for. OpenMapTiles gives those `render_height` 5,
 * and a mapped height is ceil(levels * 3.66), which is never 5: a 5 is a building nobody has
 * measured. Round Stockholm that is a shed or a villa, one in seven, and true enough. In Cairo,
 * Istanbul and Mexico City it is nineteen of twenty, and each was a city of one-storey huts.
 *
 * A guess, from three things the map does know: how densely the block is built, how big the
 * footprint is, and how high the measured buildings round it stand. Sweden keeps its fives.
 */
import { pointInRing, ringBounds } from '@/world/geo';
import { minAreaOrientedRect, polygonArea } from '@/world/orientedRect';
import type { Region } from '@/world/region';
import type { WorldBuilding } from '@/world/types';

/** What the tiles say of a building nobody measured. */
const UNMEASURED = 5;
/** A storey, metres, as the tiles reckon them. */
const STOREY = 3.66;

interface Habit {
  /** Storeys of an ordinary block where the ground is built solid. */
  centre: number;
  /** And where houses stand in gardens. */
  edge: number;
}

/** Broad regional habits, like the walls' (facadePalette.ts). Null leaves the fives alone. */
const HABITS: Readonly<Record<Region, Habit | null>> = {
  nordic: null,
  paris: { centre: 6, edge: 2 },
  temperate: { centre: 4, edge: 2 },
  alpine: { centre: 3.5, edge: 2 },
  mediterranean: { centre: 4.5, edge: 2 },
  desert: { centre: 5, edge: 2 },
  tropical: { centre: 3.5, edge: 1.5 },
  eastAsia: { centre: 3.5, edge: 2 },
  northAmerica: { centre: 3, edge: 1.5 },
};

/** Cell the density and the neighbours are counted over, metres: a block. Cut from the world
 * origin, so a building's guess does not depend on what else was loaded. */
const CELL = 128;
/** Share of a block under roofs, from houses in gardens to a solid city. */
const EDGE_COVER = 0.12;
const CENTRE_COVER = 0.42;
/** Smaller than this is a kiosk, a shed or a stairway's roof. */
const HUT_AREA = 45;
/** Under this a house is a storey or two lower than its block; narrower than the span, more. */
const SMALL_AREA = 110;
const NARROW_SPAN = 6;
/** Over this it is a hall, a market or a works, wide rather than high. */
const HALL_AREA = 3_500;
const HALL_STOREYS = 2.6;
/** Measured neighbours it takes to say anything, and how far they may move the guess: what
 * gets measured is the tall and the famous. */
const MIN_MEASURED = 4;
const NEIGHBOUR_RANGE: readonly [number, number] = [0.6, 1.5];
/** Of a building's own height, how high one that another rises out of may stand. */
const PODIUM_SHARE = 0.5;
/** Overlap that makes two footprints one building cut by a tile's edge, metres. */
const SEAM_OVERLAP = 3;

const isUnmeasured = (building: WorldBuilding): boolean =>
  building.height === UNMEASURED && !building.minHeight && !building.place && !building.spire
  && building.properties.height === undefined && Number(building.properties.render_height) === UNMEASURED;

/** Stable 0..1 for a spot on the ground. */
function spotUnit(x: number, z: number): number {
  let hash = Math.imul(Math.round(x), 0x27d4eb2d) ^ Math.imul(Math.round(z), 0x165667b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4_294_967_296;
}

interface Plot {
  index: number;
  x: number;
  z: number;
  area: number;
  bounds: ReturnType<typeof ringBounds>;
}

/** The plots by block, keyed by the flat row * columns + column integer, and those of the nine
 * blocks round a point. */
function blocksOf(plots: readonly Plot[]): { round(x: number, z: number): Plot[] } {
  const columnOf = (x: number) => Math.floor(x / CELL);
  let firstColumn = Infinity;
  let lastColumn = -Infinity;
  for (const { x } of plots) {
    firstColumn = Math.min(firstColumn, columnOf(x));
    lastColumn = Math.max(lastColumn, columnOf(x));
  }
  const columns = lastColumn - firstColumn + 1;
  const cells = new Map<number, Plot[]>();
  const keyOf = (column: number, row: number) => row * columns + column - firstColumn;
  for (const plot of plots) {
    const key = keyOf(columnOf(plot.x), columnOf(plot.z));
    const cell = cells.get(key);
    if (cell) cell.push(plot);
    else cells.set(key, [plot]);
  }
  return {
    round(x, z) {
      const found: Plot[] = [];
      for (let row = columnOf(z) - 1; row <= columnOf(z) + 1; row += 1) {
        for (let column = Math.max(firstColumn, columnOf(x) - 1); column <= Math.min(lastColumn, columnOf(x) + 1); column += 1) {
          found.push(...cells.get(keyOf(column, row)) ?? []);
        }
      }
      return found;
    },
  };
}

/** `buildings` with the unmeasured ones at a guessed height; the same array where none is. */
export function guessHeights(buildings: WorldBuilding[], region: Region): WorldBuilding[] {
  const habit = HABITS[region];
  if (!habit || !buildings.some(isUnmeasured)) return buildings;

  const plots: Plot[] = [];
  buildings.forEach((building, index) => {
    const ring = building.rings[0];
    if (!ring || ring.length < 3) return;
    const bounds = ringBounds(ring);
    plots.push({ index, x: (bounds.minX + bounds.maxX) / 2, z: (bounds.minZ + bounds.maxZ) / 2, area: polygonArea(ring), bounds });
  });
  const blocks = blocksOf(plots);

  const guesses = new Map<number, number>();
  for (const plot of plots) {
    const building = buildings[plot.index];
    if (!isUnmeasured(building) || plot.area < HUT_AREA) continue;
    let covered = 0;
    let tallestInside = 0;
    const measured: number[] = [];
    for (const near of blocks.round(plot.x, plot.z)) {
      covered += near.area;
      const other = buildings[near.index];
      if (near.index === plot.index || isUnmeasured(other)) continue;
      if (near.area >= SMALL_AREA && !other.minHeight) measured.push(other.height);
      const { bounds } = plot;
      if (near.area < plot.area && near.x > bounds.minX && near.x < bounds.maxX && near.z > bounds.minZ && near.z < bounds.maxZ) {
        tallestInside = Math.max(tallestInside, other.height);
      }
    }
    const cover = covered / (9 * CELL * CELL);
    const solid = Math.min(1, Math.max(0, (cover - EDGE_COVER) / (CENTRE_COVER - EDGE_COVER)));
    let storeys = habit.edge + (habit.centre - habit.edge) * solid;
    if (measured.length >= MIN_MEASURED) {
      const median = measured.sort((a, b) => a - b)[measured.length >> 1] / STOREY;
      storeys = Math.min(storeys * NEIGHBOUR_RANGE[1], Math.max(storeys * NEIGHBOUR_RANGE[0], (storeys + median) / 2));
    }
    if (plot.area < SMALL_AREA) storeys *= 0.7;
    if (plot.area > HALL_AREA) storeys = Math.min(storeys, HALL_STOREYS);
    const { halfWidth, halfDepth } = minAreaOrientedRect(building.rings[0]);
    if (2 * Math.min(halfWidth, halfDepth) < NARROW_SPAN) storeys = Math.min(storeys, 2);
    // A storey either way, so a street's eaves are not one line.
    storeys = Math.max(1, Math.round(storeys + (spotUnit(plot.x, plot.z) - 0.5) * Math.min(2.4, storeys * 0.6)));
    let height = Math.ceil(storeys * STOREY);
    // A tower over a podium still has to rise out of it.
    if (tallestInside > 0) height = Math.min(height, tallestInside * PODIUM_SHARE);
    if (height > UNMEASURED) guesses.set(plot.index, height);
  }

  // One building cut by a tile's edge is two footprints here, lapping in the tiles' buffer:
  // each guessed on its own, it got a step in its roof. The lower takes the higher's.
  for (const plot of plots) {
    const own = guesses.get(plot.index);
    if (own === undefined) continue;
    for (const near of blocks.round(plot.x, plot.z)) {
      const other = guesses.get(near.index);
      if (near.index <= plot.index || other === undefined) continue;
      const a = plot.bounds;
      const b = near.bounds;
      const lapX = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
      const lapZ = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
      if (lapX < SEAM_OVERLAP || lapZ < SEAM_OVERLAP) continue;
      const middle = { x: Math.max(a.minX, b.minX) + lapX / 2, z: Math.max(a.minZ, b.minZ) + lapZ / 2 };
      if (!pointInRing(middle, buildings[plot.index].rings[0]) || !pointInRing(middle, buildings[near.index].rings[0])) continue;
      const joined = Math.max(guesses.get(plot.index) ?? own, other);
      guesses.set(plot.index, joined);
      guesses.set(near.index, joined);
    }
  }
  return buildings.map((building, index) => {
    const height = guesses.get(index);
    return height === undefined ? building : { ...building, height };
  });
}
