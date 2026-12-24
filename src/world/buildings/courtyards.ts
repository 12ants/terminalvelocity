/**
 * The yards inside a building: the holes in its footprint that are drawn open.
 *
 * Colliders, pavements and spawns have always known a block's yard for open ground, but it
 * was drawn as solid: a lid over the whole outline and no walls round the yard, so anyone
 * inside one stood in the dark under a roof, looking out through the back of the facades.
 */
import { polygonArea } from '@/world/orientedRect';
import type { LocalPoint, WorldBuilding } from '@/world/types';

/** A smaller hole is a light well or a tracing slip: its walls would cost more than it shows. */
const MIN_YARD_AREA = 9;

export function courtyardsOf(building: Pick<WorldBuilding, 'rings'>): LocalPoint[][] {
  if (building.rings.length < 2) return [];
  return building.rings.slice(1).filter((ring) => ring.length >= 3 && polygonArea(ring) >= MIN_YARD_AREA);
}
