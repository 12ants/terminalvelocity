/**
 * Footway repaving: which mapped paths are drawn as city paving rather than gravel.
 * Extracted from threeWorld.ts unchanged (see docs/plans/2026-12-05-decompose-threeworld.md).
 */
import type { WorldRoad } from '@/world/types';
import { PAVEMENT_MIN_DENSITY } from '@/world/roads/pavements';
import { PAVED_FOOTWAY_KIND } from '@/world/roads/roadStyle';
import { densityAt, type DensityGrid } from '@/world/terrain/groundTone';

/** The built-up density (groundTone.ts) over which a footway is paved rather than gravel:
 * the raised pavements' own, so where the streets have pavements the footways off them are
 * paved, as the suburbs' asphalt footways and cycle paths are. At twice it, every footway
 * in Nacka stayed gravel. Woods and fields are under it and keep their gravel. */
export const PAVED_PATH_MIN_DENSITY = PAVEMENT_MIN_DENSITY;
/** Classes a footway can be paved from. A track or a bridleway is dirt wherever it runs,
 * and steps are drawn as steps. */
const PAVEABLE_PATH_KINDS = new Set(['path', 'footway', 'pedestrian', 'cycleway', 'corridor']);
/** A pedestrian street's paving, paved: Västerlånggatan is five to seven metres between its
 * facades, Drottninggatan twelve and more. Drawn at the map's two metres it was a footpath
 * down a strip of bare ground between the shopfronts. What lies past a facade is under its
 * wall, and the pavement runs on to one standing a few metres further (doorPaving.ts). */
export const PEDESTRIAN_STREET_WIDTH = 7;

/**
 * `roads` with each footway that runs mostly through built-up ground (at least half its
 * vertices over PAVED_PATH_MIN_DENSITY) given PAVED_FOOTWAY_KIND: drawn as concrete paving,
 * as a city footway is, rather than the park path's gravel. It kept the gravel right up to
 * the raised pavement it ran into, a beige stripe ending at a grey kerb in the middle of
 * the city. The same objects for everything else, and per road rather than per stretch:
 * a ribbon is one style from end to end.
 */
export function repavePaths(roads: readonly WorldRoad[], density: DensityGrid | null): WorldRoad[] {
  if (!density) return roads.slice();
  return roads.map((road) => {
    if (!PAVEABLE_PATH_KINDS.has(road.kind) || road.points.length < 2) return road;
    let dense = 0;
    for (const point of road.points) if (densityAt(density, point.x, point.z) >= PAVED_PATH_MIN_DENSITY) dense += 1;
    if (dense * 2 < road.points.length) return road;
    // Only on the ground: on a bridge or in a tunnel a pedestrian way is its structure's width.
    const street = road.pedestrian && (road.structure ?? 'ground') === 'ground' && (road.layer ?? 0) === 0;
    return { ...road, kind: PAVED_FOOTWAY_KIND, ...(street ? { width: Math.max(road.width, PEDESTRIAN_STREET_WIDTH) } : {}) };
  });
}