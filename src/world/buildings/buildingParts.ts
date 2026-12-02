/**
 * What to make of a building mapped in parts, before the overlap pass (buildingDuplicates.ts)
 * sorts out what is left.
 *
 * A tall building is often mapped as an outline round the whole of it plus parts, each with
 * its own height and, for a part that starts above the ground, the height it starts at
 * (`min_height` / `render_min_height`, carried on `WorldBuilding.minHeight`).
 *
 * - An outline (`hide_3d`) whose parts cover it is dropped so the parts draw the stepped
 *   massing rather than one monolithic block.
 * - Elevated parts (skybridges, overhangs, cantilevered canopies, upper tower sections)
 *   are kept with their `minHeight` intact, because the renderer and physics colliders now
 *   start elevated parts at `baseY + minHeight` with a solid underside cap. Only degenerate
 *   floating slivers thinner than `MIN_ELEVATED_THICKNESS` are discarded.
 */
import { pointInFootprint, ringBounds } from '@/world/geo';
import type { WorldBuilding } from '@/world/types';

/** Share of an outline its parts must cover for the parts to draw it. Mappers often map only
 * the parts that differ (the tower, not the podium), and dropping such an outline would
 * leave its podium a hole in the block: at Sergels torg the parts inside an outline cover a
 * median of a fifth of it. */
export const OUTLINE_PARTS_COVER = 0.8;
/** How far off the ground a part must start to be treated as floating. */
export const FLOAT_CLEARANCE = 3;
/** Minimum vertical thickness for a floating part to be kept; thinner slivers are data noise. */
export const MIN_ELEVATED_THICKNESS = 1;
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
  if (typeof building.minHeight === 'number' && Number.isFinite(building.minHeight) && building.minHeight > 0) {
    return building.minHeight;
  }
  const value = Number(building.properties?.min_height ?? building.properties?.render_min_height);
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

/** The buildings without the outlines their parts draw and degenerate floating slivers, in
 * their original order. Valid elevated parts retain their `minHeight`. */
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
  const elevated = new Map<WorldBuilding, number>();
  let tests = 0;
  for (const part of asked) {
    if (part.outline) {
      const inside = near(part, (other) => !other.outline);
      if (inside.length && coveredShare(part, inside) >= OUTLINE_PARTS_COVER) dropped.add(part.building);
    } else {
      const thickness = part.building.height - part.floor;
      if (thickness < MIN_ELEVATED_THICKNESS) {
        dropped.add(part.building);
      } else if (part.building.minHeight === undefined) {
        elevated.set(part.building, part.floor);
      }
    }
    if (++tests % COVERAGE_TESTS_PER_YIELD === 0) yield;
  }
  if (!dropped.size && !elevated.size) return [...buildings];
  const result: WorldBuilding[] = [];
  for (const building of buildings) {
    if (dropped.has(building)) continue;
    const minHeight = elevated.get(building);
    result.push(minHeight !== undefined ? { ...building, minHeight } : building);
  }
  return result;
}
