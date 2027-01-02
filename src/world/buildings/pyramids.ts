/**
 * Pyramids. The tiles say of one only how tall it stands on its square, so all but the few that
 * have a landmark model were blocks of flats, the queens' beside Khufu's with rows of windows.
 * The name is on a point of the map inside a large one, and the small ones round it, which have
 * none, are told by their shape: nothing else there is square and two thirds as tall as it is wide.
 *
 * One is drawn as a spire is (roofShape.ts): a roof of stone from the lowest course up.
 */
import type { LocalPoint, WorldBuilding } from '@/world/types';
import { minAreaOrientedRect } from '@/world/orientedRect';

/** Height over the side of the base: Djoser's satellite to Khafre's, with what a mapper rounds. */
const RISE = [0.42, 0.85] as const;
/** A base this square, and this much of its rectangle filled. */
const MOST_ASPECT = 1.18;
const LEAST_FILL = 0.9;
/** A pyramid nobody named stands this near one somebody did, metres, and is no less than this
 * across: under it are tombs and the guards' huts. */
const FIELD_REACH = 900;
const LEAST_SIDE = 24;

/** The wall left under the slope, metres. */
export const PYRAMID_FOOT = 3;
const STONE = '#c4ab80';

function isPyramidal({ rings, height, minHeight, place }: WorldBuilding): boolean {
  const ring = rings[0];
  if (rings.length !== 1 || !ring || ring.length < 4 || minHeight || place) return false;
  const { halfWidth, halfDepth } = minAreaOrientedRect(ring);
  const narrow = 2 * Math.min(halfWidth, halfDepth);
  const wide = 2 * Math.max(halfWidth, halfDepth);
  if (!(narrow >= LEAST_SIDE) || wide > narrow * MOST_ASPECT) return false;
  if (height < wide * RISE[0] || height > narrow * RISE[1]) return false;
  let twice = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) twice += ring[j].x * ring[i].z - ring[i].x * ring[j].z;
  return Math.abs(twice) / 2 >= LEAST_FILL * narrow * wide;
}

/** `buildings` with the pyramids among them given their slopes. `named` is where the map has a
 * sight with pyramid in its name; with none there are none. */
export function shapePyramids(buildings: WorldBuilding[], named: readonly LocalPoint[]): WorldBuilding[] {
  if (!named.length) return buildings;
  return buildings.map((building) => {
    const at = building.rings[0]?.[0];
    if (!at || !named.some((point) => Math.hypot(point.x - at.x, point.z - at.z) < FIELD_REACH) || !isPyramidal(building)) return building;
    return {
      ...building,
      height: PYRAMID_FOOT,
      spire: building.height - PYRAMID_FOOT,
      appearance: { ...building.appearance, wallColor: building.appearance?.wallColor ?? STONE, roofColor: building.appearance?.roofColor ?? STONE },
    };
  });
}

/** Whether a point of interest is a pyramid and not a hotel by one. */
export function isPyramidPoi(props: Record<string, unknown>): boolean {
  if (!/^(attraction|monument|castle|archaeological_site)$/.test(String(props.class ?? props.subclass ?? ''))) return false;
  return /pyramid/i.test(String(props['name:en'] ?? props['name:latin'] ?? props.name ?? ''));
}
