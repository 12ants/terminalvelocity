/**
 * Lays the ground along the water down to it.
 *
 * The default ground is one node every 64 m, each the mean of its cell, and a shore runs
 * between them: half of what a node there is a mean of is the hill behind the quay. At
 * Nybroviken the quays came out 4.2 m over the sea where the survey has them at 1.5, and
 * 20 m out on the water the ground was still at 3.5. So the nodes round a shore are lowered,
 * the ones out on the water first, until the ground meets the shoreline a quay's height over
 * the water.
 *
 * Only ever downwards, and a node on land only by so much: a cliff stays one.
 */
import { pointInRing, ringBounds } from '@/world/geo';
import { levelUnderRects } from '@/world/landmarks/landmarkGround';
import type { LandmarkRect } from '@/world/landmarks/landmarkPlaces';
import type { WorldArea } from '@/world/types';
import { elevationSamplerFor, type WorldElevation } from './elevation';
import { surveyedLevelsJob } from './waterLevels';

/** A finer grid than this has its shores where the survey has them. */
const LEAST_CELL = 48;
/** How high a shore stands over its water, metres: the survey's median by Nybroviken and
 * Danvik is 1.4. */
const BANK = 1.2;
/** Ground over open water is drawn nowhere, but jetties stand on it: kept this far over the
 * surface, metres. */
const JETTY = 0.6;
/** A node on land keeps this height over the water, and loses no more than the larger of so
 * many metres and this share of what it stands over it. */
const LEAST_LAND = 1;
const LAND_DROP = 1.5;
const LAND_SHARE = 0.25;
/** How much more readily a node out on the water gives way than one on land. */
const WATER_GIVES = 3;
/** Shores are read this many times to a cell. */
const READS_A_CELL = 4;
const PASSES = 24;
/** Smaller than this across, metres, a water lies in the ground as it is. */
const LEAST_ACROSS = 60;
const POINTS_A_SLICE = 2_000;

/** Nodes and their weights in the ground at a point, as ElevationSampler.heightAt has them. */
interface Shore { nodes: [number, number, number]; weights: [number, number, number]; target: number }

/** `elevation` with its shores laid down, and level again under the `landmarks` by the water:
 * a quay's nodes are half of City Hall's. Not graded under the streets again after it: that
 * raised the quays back to 3 m. A quay street may lean a tenth towards the water for it. */
export function* layShoresJob(elevation: WorldElevation, water: readonly WorldArea[], landmarks: readonly LandmarkRect[] = []): Generator<void, WorldElevation, void> {
  const sampler = elevationSamplerFor(elevation, 1);
  if (!sampler || !water.length || elevation.inner || elevation.cellSize < LEAST_CELL) return elevation;
  const levels = yield* surveyedLevelsJob(water, sampler);
  const { minX, minZ, cellSize, columns, rows } = elevation;
  const heights = elevation.heights.slice();
  const shores: Shore[] = [];
  /** The highest water a node has a shore of. */
  const levelBy = new Map<number, number>();
  let read = 0;
  for (const area of water) {
    const box = ringBounds(area.rings[0] ?? []);
    if (!(Math.max(box.maxX - box.minX, box.maxZ - box.minZ) >= LEAST_ACROSS)) continue;
    const level = levels.get(area)!;
    for (const [ringIndex, ring] of area.rings.entries()) {
      const seams = area.seams?.[ringIndex];
      for (let edge = 0; edge < ring.length; edge += 1) {
        if (seams?.[edge]) continue;
        const a = ring[edge];
        const b = ring[(edge + 1) % ring.length];
        const parts = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (cellSize / READS_A_CELL)));
        for (let part = 0; part < parts; part += 1) {
          read += 1;
          if (read % POINTS_A_SLICE === 0) yield;
          const u = (a.x + (b.x - a.x) * (part + 0.5) / parts - minX) / cellSize;
          const v = (a.z + (b.z - a.z) * (part + 0.5) / parts - minZ) / cellSize;
          const column = Math.floor(u);
          const row = Math.floor(v);
          if (column < 0 || row < 0 || column >= columns - 1 || row >= rows - 1) continue;
          const fx = u - column;
          const fz = v - row;
          const at = row * columns + column;
          const shore: Shore = {
            nodes: [at, fx >= fz ? at + 1 : at + columns, at + columns + 1],
            weights: [1 - Math.max(fx, fz), Math.abs(fx - fz), Math.min(fx, fz)],
            target: level + BANK,
          };
          shores.push(shore);
          for (const node of shore.nodes) levelBy.set(node, Math.max(levelBy.get(node) ?? -Infinity, level));
        }
      }
    }
  }
  if (shores.length) {
    const boxes = water.map((area) => ringBounds(area.rings[0] ?? []));
    const gives = new Map<number, number>();
    const floors = new Map<number, number>();
    for (const [node, level] of levelBy) {
      const point = { x: minX + (node % columns) * cellSize, z: minZ + Math.floor(node / columns) * cellSize };
      const wet = water.some((area, index) => {
        const box = boxes[index];
        return point.x >= box.minX && point.x <= box.maxX && point.z >= box.minZ && point.z <= box.maxZ
          && pointInRing(point, area.rings[0]) && !area.rings.slice(1).some((island) => pointInRing(point, island));
      });
      const over = heights[node] - level;
      gives.set(node, wet ? WATER_GIVES : 1);
      floors.set(node, level + (wet ? JETTY : Math.max(LEAST_LAND, over - Math.max(LAND_DROP, over * LAND_SHARE))));
    }
    yield;
    // Every shore point pulls on its three nodes at once, and each node goes by the mean of
    // the pulls on it: the same ground whichever order the map's pieces came in.
    const pulls = new Map<number, { sum: number; weight: number }>([...levelBy.keys()].map((node) => [node, { sum: 0, weight: 0 }]));
    for (let pass = 0; pass < PASSES; pass += 1) {
      for (const pull of pulls.values()) pull.sum = pull.weight = 0;
      for (const { nodes, weights, target } of shores) {
        const over = nodes.reduce((sum, node, corner) => sum + heights[node] * weights[corner], 0) - target;
        const give = nodes.reduce((sum, node, corner) => sum + weights[corner] ** 2 * gives.get(node)!, 0);
        nodes.forEach((node, corner) => {
          const pull = pulls.get(node)!;
          pull.weight += weights[corner];
          if (over > 0) pull.sum += weights[corner] * over * weights[corner] * gives.get(node)! / give;
        });
      }
      for (const [node, { sum, weight }] of pulls) {
        if (sum > 0) heights[node] = Math.min(heights[node], Math.max(floors.get(node)!, heights[node] - sum / weight));
      }
      yield;
    }
  }
  const laid = elevationSamplerFor({ ...elevation, heights: heights.slice() }, 1)!;
  levelUnderRects({ minX, minZ, cellSize, columns, rows, heights }, landmarks, (x, z) => laid.heightAt(x, z));
  return { ...elevation, heights, waterLevels: new Map([...levels].map(([area, level]) => [area.id, level])) };
}
