/**
 * The map's water as holes in the ground (groundCuts.ts): the water lies level with
 * its shore, and a ground that ran on under it came up through it: by the depth buffer's
 * error far out, and by the survey's own near a quay.
 *
 * Cut into square cells first. A bay is one outline of thousands of points, and clipping
 * each ground triangle along its shore against all of it took seconds; against the cell it
 * is in, it is a few dozen. A cell with no shore in it is known to be all water, and what
 * lies wholly in such cells goes without the clipper.
 */
import { ringBounds } from '@/world/geo';
import { polygonArea } from '@/world/orientedRect';
import { pathArea } from '@/world/roads/clipperNative';
import { CLIP_UNITS_PER_METER, cutPathsToBox, polygonPaths, toPolygons, type ClipPaths, type Polygon } from '@/world/roads/polygonOps';
import type { Bounds } from '@/world/spatialGrid';
import type { WorldArea } from '@/world/types';
import { groundCutsOf, type GroundCuts } from './groundCuts';

/** Metres a side: a few ground cells, and short enough a stretch of shore. */
const OPENING_CELL = 128;
/** Cells joined between yields. */
const CELLS_PER_SLICE = 24;
/** A cell this near full (m2) is full: the clipper rounds to the centimetre. */
const FULL_SLACK = 1;

const openings = new WeakMap<readonly WorldArea[], GroundCuts | null>();

/** The opening over `water`, kept for as long as the snapshot whose water it is: every
 * build of the ground asks again. */
export function* waterOpeningFor(water: readonly WorldArea[]): Generator<void, GroundCuts | null, void> {
  const known = openings.get(water);
  if (known !== undefined) return known;
  const opening = yield* waterOpeningJob(water);
  openings.set(water, opening);
  return opening;
}

/** Whether one of a cell's paths covers all of it, and none is a hole wound against it. */
function filledByOne(paths: ClipPaths): boolean {
  const areas = paths.map(pathArea);
  const full = (OPENING_CELL * OPENING_CELL - FULL_SLACK) * CLIP_UNITS_PER_METER ** 2;
  return areas.some((area) => Math.abs(area) >= full) && areas.every((area) => area * areas[0] > 0);
}

export function* waterOpeningJob(water: readonly WorldArea[]): Generator<void, GroundCuts | null, void> {
  const cells = new Map<string, { box: Bounds; paths: Array<ClipPaths[number]> }>();
  for (const area of water) {
    const [outer, ...holes] = area.rings;
    if (!outer || outer.length < 3) continue;
    const bounds = ringBounds(outer);
    const whole = polygonPaths(outer, holes.filter((hole) => hole.length >= 3));
    for (let column = Math.floor(bounds.minX / OPENING_CELL); column * OPENING_CELL < bounds.maxX; column += 1) {
      const minX = column * OPENING_CELL;
      const maxX = minX + OPENING_CELL;
      const strip = cutPathsToBox(whole, { minX, maxX, minZ: bounds.minZ, maxZ: bounds.maxZ });
      for (let row = Math.floor(bounds.minZ / OPENING_CELL); row * OPENING_CELL < bounds.maxZ; row += 1) {
        const box = { minX, maxX, minZ: row * OPENING_CELL, maxZ: (row + 1) * OPENING_CELL };
        const paths = cutPathsToBox(strip, box);
        if (paths.length === 0) continue;
        const key = `${column},${row}`;
        const cell = cells.get(key);
        if (cell) cell.paths.push(...paths);
        else cells.set(key, { box, paths: [...paths] });
      }
    }
    yield;
  }
  const polygons: Polygon[] = [];
  const full = new Set<string>();
  let done = 0;
  for (const [key, { box, paths }] of cells) {
    // Joined: the copies two tiles carry of one lake overlap or touch. Not asked where one of
    // them fills the cell alone, as out on open water, which most cells are.
    const filled = filledByOne(paths);
    const joined = filled ? [] : toPolygons(paths);
    const area = joined.reduce((sum, { outer, holes }) => sum + polygonArea(outer) - holes.reduce((taken, hole) => taken + polygonArea(hole), 0), 0);
    if (filled || area >= OPENING_CELL * OPENING_CELL - FULL_SLACK) {
      full.add(key);
      polygons.push({
        outer: [{ x: box.minX, z: box.minZ }, { x: box.maxX, z: box.minZ }, { x: box.maxX, z: box.maxZ }, { x: box.minX, z: box.maxZ }],
        holes: [],
      });
    } else {
      polygons.push(...joined);
    }
    done += 1;
    if (done % CELLS_PER_SLICE === 0) yield;
  }
  const cuts = groundCutsOf(polygons);
  if (!cuts) return null;
  return {
    ...cuts,
    covers(box) {
      if (box.minX < cuts.bounds.minX || box.maxX > cuts.bounds.maxX || box.minZ < cuts.bounds.minZ || box.maxZ > cuts.bounds.maxZ) return false;
      for (let column = Math.floor(box.minX / OPENING_CELL); column * OPENING_CELL <= box.maxX; column += 1) {
        for (let row = Math.floor(box.minZ / OPENING_CELL); row * OPENING_CELL <= box.maxZ; row += 1) {
          if (!full.has(`${column},${row}`)) return false;
        }
      }
      return true;
    },
  };
}
