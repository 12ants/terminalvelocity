/**
 * What to make of a building mapped in parts, before the overlap pass (buildingDuplicates.ts)
 * sorts out what is left.
 *
 * A tall building is often mapped as an outline round the whole of it plus parts, each with
 * its own height and, for a part that starts above the ground, the height it starts at.
 * OpenMapTiles says which is which: `hide_3d` on an outline that has parts, and
 * `render_min_height` on a part that starts up in the air. Nothing here read either, and the
 * world has no way to start a building above the ground. Two things went wrong with that,
 * mostly away from home:
 *
 * - An outline as tall as its tallest part (a church to the top of its spire, a podium to
 *   the top of its tower) swallowed the lower parts inside it in the overlap pass and stood
 *   as one block to the top: some 15 to 18 an inner-city tile at Sergels torg, Midtown and
 *   Central alike.
 * - A part that floats over open ground (a covered footbridge, a skybridge, an overhang)
 *   was drawn from the ground up, a solid wall across the street under it: 57 in a tile of
 *   Midtown, 62 in Central's, where the walkways between towers are mapped that way.
 *
 * So an outline its parts cover is left to them, and a part floating over open ground that
 * is too thin to pass for a tower on stilts is left out. A part floating over another
 * building is drawn from the ground as before: the building under it hides the difference.
 */
import { pointInFootprint, ringBounds } from '@/world/geo';
import type { WorldBuilding } from '@/world/types';

/** Share of an outline its parts must cover for the parts to draw it. Mappers often map only
 * the parts that differ (the tower, not the podium), and dropping such an outline would
 * leave its podium a hole in the block: at Sergels torg the parts inside an outline cover a
 * median of a fifth of it. */
export const OUTLINE_PARTS_COVER = 0.8;
/** How far off the ground a part must start to float: below it, it stands on the street
 * like any other building as far as anyone walking or driving can tell. */
export const FLOAT_CLEARANCE = 3;
/** Share of a floating part over a building drawn from the ground below which it floats
 * over open ground. */
const OVER_BUILDING = 0.2;
/** A floating part at least this many times as tall as the gap under it is kept, drawn from
 * the ground: a tower over a lobby of columns reads as a tower, and leaving it out would
 * take a skyscraper off the skyline (Dubai's parts from 10 or 15 m up to 80 and 90). */
const TOWER_TO_GAP = 2;
const SAMPLES = 8;
const CELL = 64;
/** Coverage samplings between yields, as in the overlap pass. */
const COVERAGE_TESTS_PER_YIELD = 48;

interface Part {
  building: WorldBuilding;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  outline: boolean;
  floor: number;
}

function isOutline(building: WorldBuilding): boolean {
  const flag = building.properties?.hide_3d;
  return flag === true || flag === 1 || flag === 'true';
}

/** How high a part starts over the ground, metres. */
export function partFloor(building: WorldBuilding): number {
  const value = Number(building.properties?.render_min_height);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Share of `part`'s footprint inside any of `others`, sampled on a grid over its box. */
function coveredShare(part: Part, others: readonly Part[]): number {
  let within = 0;
  let covered = 0;
  const point = { x: 0, z: 0 };
  for (let sx = 0; sx < SAMPLES; sx += 1) {
    for (let sz = 0; sz < SAMPLES; sz += 1) {
      point.x = part.minX + ((sx + 0.5) / SAMPLES) * (part.maxX - part.minX);
      point.z = part.minZ + ((sz + 0.5) / SAMPLES) * (part.maxZ - part.minZ);
      if (!pointInFootprint(point, part.building.rings)) continue;
      within += 1;
      if (others.some((other) => point.x >= other.minX && point.x <= other.maxX && point.z >= other.minZ
        && point.z <= other.maxZ && pointInFootprint(point, other.building.rings))) covered += 1;
    }
  }
  return within ? covered / within : 0;
}

/** The buildings without the outlines their parts draw and the floating parts that would
 * stand as walls, in their original order. */
export function settleBuildingParts(buildings: readonly WorldBuilding[]): WorldBuilding[] {
  const job = settleBuildingPartsJob(buildings);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

export function* settleBuildingPartsJob(buildings: readonly WorldBuilding[]): Generator<void, WorldBuilding[], void> {
  const parts: Part[] = buildings.map((building) => ({
    building,
    ...ringBounds(building.rings[0] ?? []),
    outline: isOutline(building),
    floor: partFloor(building),
  }));
  const asked = parts.filter((part) => Number.isFinite(part.minX) && (part.outline || part.floor >= FLOAT_CLEARANCE));
  if (!asked.length) return [...buildings];

  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const part of parts) {
    if (!Number.isFinite(part.minX)) continue;
    minX = Math.min(minX, part.minX);
    minZ = Math.min(minZ, part.minZ);
    maxX = Math.max(maxX, part.maxX);
    maxZ = Math.max(maxZ, part.maxZ);
  }
  // Keyed by the flat row * columns + column integer, and every box lies inside the extent
  // the grid is cut from, so no key wraps onto another row.
  const columns = Math.floor((maxX - minX) / CELL) + 1;
  const rows = Math.floor((maxZ - minZ) / CELL) + 1;
  const column = (x: number) => Math.min(columns - 1, Math.max(0, Math.floor((x - minX) / CELL)));
  const row = (z: number) => Math.min(rows - 1, Math.max(0, Math.floor((z - minZ) / CELL)));
  const cells = new Map<number, Part[]>();
  for (const part of parts) {
    if (!Number.isFinite(part.minX)) continue;
    for (let r = row(part.minZ); r <= row(part.maxZ); r += 1) {
      for (let c = column(part.minX); c <= column(part.maxX); c += 1) {
        const key = r * columns + c;
        const cell = cells.get(key);
        if (cell) cell.push(part);
        else cells.set(key, [part]);
      }
    }
  }
  const near = (part: Part, keep: (other: Part) => boolean): Part[] => {
    const found = new Set<Part>();
    for (let r = row(part.minZ); r <= row(part.maxZ); r += 1) {
      for (let c = column(part.minX); c <= column(part.maxX); c += 1) {
        for (const other of cells.get(r * columns + c) ?? []) {
          if (other === part || found.has(other)) continue;
          if (other.minX >= part.maxX || other.maxX <= part.minX || other.minZ >= part.maxZ || other.maxZ <= part.minZ) continue;
          if (keep(other)) found.add(other);
        }
      }
    }
    return [...found];
  };

  const dropped = new Set<WorldBuilding>();
  let tests = 0;
  for (const part of asked) {
    if (part.outline) {
      const inside = near(part, (other) => !other.outline);
      if (inside.length && coveredShare(part, inside) >= OUTLINE_PARTS_COVER) dropped.add(part.building);
    } else {
      const gap = part.floor;
      const tall = part.building.height - gap >= TOWER_TO_GAP * gap;
      if (tall) continue;
      // Over open ground unless a building drawn from the ground (an outline included) is
      // under most of it.
      const under = near(part, (other) => other.floor < FLOAT_CLEARANCE);
      if (!under.length || coveredShare(part, under) < OVER_BUILDING) dropped.add(part.building);
    }
    if (++tests % COVERAGE_TESTS_PER_YIELD === 0) yield;
  }
  return dropped.size ? buildings.filter((building) => !dropped.has(building)) : [...buildings];
}
