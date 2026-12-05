/**
 * Where a shop's awnings hang, solved once per facade record.
 *
 * The renderer used to work this out itself on every buildings rebuild, up to four a
 * second, solving each shopfront's bays again to find them. Nothing about an awning
 * depends on the camera, so it belongs in the record, which is cached per snapshot. In
 * the record it can also ask the street: an awning reaching out over a carriageway is
 * cut shallower, or left off, where the bus would drive through it.
 */
import type { LocalPoint } from '@/world/types';
import { doorZone, ornamentUnit, shopfrontLevels, SIGN_PALETTE, solveShopfrontBays } from './facadeOrnament';
import type { TerminalVelocityFacadeWall } from './facadeRecords';

export interface AwningRecord {
  /** Centre along the wall from its start. */
  centerX: number;
  width: number;
  /** Height of its top edge above the wall's base. */
  y: number;
  /** How far its valance hangs below `y`. */
  drop: number;
  /** How far it stands out from the wall. */
  depth: number;
  swatch: number;
}

const AWNING_DROP = 0.75;
export const AWNING_DEPTH = 1.1;
/** How far an awning is cut back to where a full one would reach over the carriageway.
 * Under this it no longer shades the window, and is left off instead. */
export const AWNING_SHALLOW_DEPTH = 0.6;
/** The valance's lowest edge, over the pavement. A fixed 0.75m drop hung it at 1.6m in
 * a 3m shop storey, across the shop door's head, and under 2.2m in any storey under
 * about 3.65m. */
const AWNING_HEADROOM = 2.25;
/** Shallowest an awning is cut down to before it stops reading as one. */
const AWNING_MIN_DROP = 0.3;

const awningDrop = (y: number) => Math.max(AWNING_MIN_DROP, Math.min(AWNING_DROP, y - AWNING_HEADROOM));

/** Whether a strip `width` wide and `depth` deep, standing out of the wall centred
 * `centerX` along it, is clear of the street. */
export type FrontageClear = (centerX: number, width: number, depth: number) => boolean;

/**
 * A wall's awnings: over every display bay of a shopfront that has them, and over a
 * shop's door — at the top of the display glass on a shopfront, over the door itself on
 * a store without one. Each takes the deepest of the full and the shallow depth that
 * `clear` allows, and none where neither is clear.
 */
export function resolveAwnings(buildingId: string, wall: TerminalVelocityFacadeWall, clear?: FrontageClear): AwningRecord[] {
  const shopfront = wall.ornament?.shopfront;
  const hasDoorAwning = wall.door !== undefined && wall.family === 'store';
  if (!shopfront?.awnings && !hasDoorAwning) return [];
  const glassTop = shopfront ? shopfrontLevels(wall.ornament!.groundTop).glassTop : 0;
  const swatch = shopfront?.signSwatch
    ?? Math.floor(ornamentUnit(`${buildingId}:awning`) * SIGN_PALETTE.length);
  const awnings: AwningRecord[] = [];
  const hang = (centerX: number, width: number, y: number) => {
    const depth = [AWNING_DEPTH, AWNING_SHALLOW_DEPTH].find((candidate) => !clear || clear(centerX, width, candidate));
    if (depth !== undefined) awnings.push({ centerX, width, y, drop: awningDrop(y), depth, swatch });
  };
  if (shopfront?.awnings) {
    const door = wall.door
      ? { centerX: wall.door.centerX, zoneHalf: doorZone(wall.door, wall.doorOrnament?.bits ?? 0, wall.ornament ?? { groundTop: 0 }).half }
      : undefined;
    for (const bay of solveShopfrontBays({ layout: wall.layout, profile: wall.profile, door })) {
      hang(bay.centerX, bay.width + 0.16, glassTop + 0.06);
    }
  }
  if (hasDoorAwning) {
    const door = wall.door!;
    hang(
      door.centerX,
      Math.min(door.width + 0.6, wall.width - 0.2),
      shopfront ? glassTop + 0.06 : door.bottom + door.height + 0.2,
    );
  }
  return awnings;
}

/** The plan of a strip standing out of `wall`, for asking whether it is clear of
 * something on the ground. */
export function frontageStrip(
  wall: Pick<TerminalVelocityFacadeWall, 'centerX' | 'centerZ' | 'width' | 'yaw' | 'outwardX' | 'outwardZ'>,
  centerX: number,
  width: number,
  depth: number,
): LocalPoint[] {
  const alongX = Math.cos(wall.yaw);
  const alongZ = Math.sin(wall.yaw);
  const from = centerX - wall.width / 2 - width / 2;
  const to = centerX - wall.width / 2 + width / 2;
  const at = (along: number, out: number) => ({
    x: wall.centerX + alongX * along + wall.outwardX * out,
    z: wall.centerZ + alongZ * along + wall.outwardZ * out,
  });
  return [at(from, 0), at(to, 0), at(to, depth), at(from, depth)];
}
