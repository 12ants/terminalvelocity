/**
 * Pitched roofs as something a camera's sightline can be tested against.
 *
 * A building's collider stops at its eaves (buildingColliders.ts), deliberately: a pill
 * that climbs onto a house stands on the eave box, and teaching physics the drawn roof is
 * its own piece of work (roofShape.ts). But the camera's walls are that collider, so a
 * sightline passing over the eave box and through the drawn ridge read as clear: a
 * cinematic set-up filmed the roof with the bus behind it, and a boom crossing a row of
 * villas swung through their gables. Each pitched roof gets a volume here instead, which
 * the camera asks alongside the walls and nothing else ever sees.
 *
 * The same volume is what a pill or a blob stands on once it has climbed a house: the
 * collider stops at the eaves, and standing on its top left the pill waist-deep in its own
 * roof. See roofSurfaceHeight and the building layer's roofSurfaceAt.
 *
 * The volume is the gabled prism over the roof's rectangle, from the wall top to the ridge.
 * A hipped roof is tested as gabled, which over-counts its sloped ends; the overhang is
 * left out. Both are a few centimetres to a metre at the roof's edge, where a ray grazing
 * it hides a sliver of the subject at most.
 */
import { pitchedRoofRise, planRoof, PITCHED_EAVE_LIFT } from './roofShape';
import { ringBounds } from '@/world/geo';
import type { WorldBuilding } from '@/world/types';
import { blockRoofHeight, type BlockRoof } from './blockRoofs';

interface Vec3Like { x: number; y: number; z: number }

export interface RoofVolume {
  centerX: number;
  centerZ: number;
  /** Unit vector along the ridge. */
  alongX: number;
  alongZ: number;
  halfLong: number;
  halfSpan: number;
  /** Where the solid starts: the wall top, the collider's own top. */
  baseY: number;
  /** From `baseY` to the ridge. */
  height: number;
  /** A block's roof, which is no prism: the rest is then the box it stands in. */
  block?: BlockRoof;
}

/** The roof volume over `building` standing on ground `groundY`, or null when its roof is
 * flat (the collider's top already is the roof). */
export function roofVolumeFor(building: WorldBuilding, groundY: number): RoofVolume | null {
  const plan = planRoof(building);
  if (plan.block) {
    const bounds = ringBounds(plan.block.walls[0].ring);
    return {
      centerX: (bounds.minX + bounds.maxX) / 2,
      centerZ: (bounds.minZ + bounds.maxZ) / 2,
      alongX: 1,
      alongZ: 0,
      halfLong: (bounds.maxX - bounds.minX) / 2,
      halfSpan: (bounds.maxZ - bounds.minZ) / 2,
      baseY: groundY + Math.max(building.height, 0.5),
      height: PITCHED_EAVE_LIFT + plan.block.rise,
      block: plan.block,
    };
  }
  if (plan.shape === 'flat' || plan.shape === 'block' || !plan.rect) return null;
  const { rect } = plan;
  // The ridge runs along the rectangle's long side, as buildPitchedRoofData draws it.
  const widthIsLong = rect.halfWidth >= rect.halfDepth;
  const cos = Math.cos(rect.angle);
  const sin = Math.sin(rect.angle);
  const halfSpan = widthIsLong ? rect.halfDepth : rect.halfWidth;
  return {
    centerX: rect.center.x,
    centerZ: rect.center.z,
    alongX: widthIsLong ? cos : -sin,
    alongZ: widthIsLong ? sin : cos,
    halfLong: widthIsLong ? rect.halfWidth : rect.halfDepth,
    halfSpan,
    baseY: groundY + Math.max(building.height, 0.5),
    height: PITCHED_EAVE_LIFT + (plan.rise ?? pitchedRoofRise(halfSpan, plan.shape, plan.spire === true)),
  };
}

/** Metres between two looks along a ray through a block's roof. */
const BLOCK_RAY_STEP = 0.4;

/**
 * Distance along a ray to where it enters `volume`, or null when it does not within
 * `maxDistance`. `direction` must be unit length; an origin inside answers 0.
 *
 * The prism is the intersection of five half-spaces (both ends, the floor, both slopes),
 * so the ray is clipped against each in turn, in the roof's own frame.
 */
export function raycastRoofVolume(
  volume: RoofVolume,
  origin: Vec3Like,
  direction: Vec3Like,
  maxDistance: number,
): number | null {
  const ox = origin.x - volume.centerX;
  const oz = origin.z - volume.centerZ;
  // Along the ridge, across the span, and up from the base.
  const ou = ox * volume.alongX + oz * volume.alongZ;
  const ov = -ox * volume.alongZ + oz * volume.alongX;
  const oy = origin.y - volume.baseY;
  const du = direction.x * volume.alongX + direction.z * volume.alongZ;
  const dv = -direction.x * volume.alongZ + direction.z * volume.alongX;
  const dy = direction.y;
  const slope = volume.height / volume.halfSpan;
  let enter = 0;
  let exit = maxDistance;
  // Each half-space is n.p <= d; `toward` is n.direction, `room` is d - n.origin.
  const clip = (toward: number, room: number): boolean => {
    if (Math.abs(toward) < 1e-12) return room >= 0;
    const t = room / toward;
    if (toward < 0) enter = Math.max(enter, t);
    else exit = Math.min(exit, t);
    return enter <= exit;
  };
  if (!clip(du, volume.halfLong - ou)) return null;
  if (!clip(-du, volume.halfLong + ou)) return null;
  if (!clip(-dy, oy)) return null;
  if (volume.block) {
    if (!clip(dy, volume.height - oy) || !clip(dv, volume.halfSpan - ov) || !clip(-dv, volume.halfSpan + ov)) return null;
    // Walked in steps: an outline of a dozen slopes has no short answer, and the box above
    // leaves a few metres of ray over the one or two blocks a sightline crosses.
    for (let t = enter; t <= exit; t += BLOCK_RAY_STEP) {
      const surface = blockRoofHeight(volume.block, origin.x + direction.x * t, origin.z + direction.z * t);
      if (surface !== null && oy + dy * t <= PITCHED_EAVE_LIFT + surface) return t;
    }
    return null;
  }
  // y + slope * v <= height, and y - slope * v <= height: the two pitches.
  if (!clip(dy + slope * dv, volume.height - oy - slope * ov)) return null;
  if (!clip(dy - slope * dv, volume.height - oy + slope * ov)) return null;
  return enter;
}

/**
 * Height of the roof's surface over `(x, z)`, or null outside its footprint: the wall top at
 * the eaves, rising to the ridge along the middle. What something standing on the roof
 * stands on.
 */
export function roofSurfaceHeight(volume: RoofVolume, x: number, z: number): number | null {
  if (volume.block) {
    const over = blockRoofHeight(volume.block, x, z);
    // The lift is left out at the eaves, as it is under a pitched roof's.
    return over === null ? null : volume.baseY + over * (volume.height / volume.block.rise);
  }
  const dx = x - volume.centerX;
  const dz = z - volume.centerZ;
  const u = dx * volume.alongX + dz * volume.alongZ;
  const v = -dx * volume.alongZ + dz * volume.alongX;
  if (Math.abs(u) > volume.halfLong || Math.abs(v) > volume.halfSpan) return null;
  return volume.baseY + volume.height * (1 - Math.abs(v) / volume.halfSpan);
}

