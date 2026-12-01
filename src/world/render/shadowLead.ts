/**
 * Leads the sun's shadow frustum ahead of the camera.
 *
 * The frustum is a square only a couple of hundred metres across, and it used to be
 * centred on the player. Every rig looks forward past the player, so half of
 * the shadow map covered ground behind the viewer while shadows ran out at a hard line
 * barely a hundred metres ahead — near enough, through light fog, to watch every building
 * in front of the car drop its shadow at once as it crossed.
 *
 * The lead follows the camera's heading, but in whole sectors rather than continuously: the
 * shadow map is baked, not re-rendered every frame, and a frustum that swung with every
 * degree of a turning camera would re-bake on every frame of the orbit. A sector change
 * moves the frustum once, by a whole-texel amount after snapShadowTarget, so it costs
 * exactly one extra bake.
 */
import * as THREE from 'three';

import type { CameraMode } from '@/game/camera/cameraModes';

/** How far ahead of the focus the frustum is centred, as a fraction of its half-width.
 * Short of 0.5 so the player's own shadow, and what the chase camera sees beside and
 * just behind the car, stay well inside the map. */
export const SHADOW_LEAD_FRACTION = 0.45;
/** Headings the lead snaps to. */
export const SHADOW_LEAD_SECTORS = 16;
/** "No lead": the frustum stays centred on the focus. */
export const NO_SHADOW_LEAD = -1;

const SECTOR_WIDTH = (Math.PI * 2) / SHADOW_LEAD_SECTORS;
/**
 * How far past its own edge, as a fraction of a sector, the heading has to swing before
 * the lead moves on. Without it a heading that sits on a boundary — a chase camera on a
 * long straight road at exactly that bearing — flips the frustum between two sectors on
 * alternate frames and re-bakes the shadow map every time.
 */
const SECTOR_HYSTERESIS = 0.2;
/**
 * Below this much horizontal heading the camera is looking down rather than ahead, and
 * what it sees is centred under it: a freecam pointed at its own feet should not have its
 * shadows pushed off to one side. Two thresholds rather than one, for the same reason
 * sectors have hysteresis: a freecam pitched right at a single cutoff wobbled across it
 * with the mouse and jumped the frustum by half its width every other frame.
 */
const START_LEADING_HEADING = 0.35;
const STOP_LEADING_HEADING = 0.25;

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/**
 * Which heading sector the frustum should lead along, given the camera's world forward
 * direction and the sector it led along last frame. Pure: the caller keeps the sector.
 */
export function shadowLeadSector(forward: THREE.Vector3, previous: number): number {
  const leading = previous >= 0 && previous < SHADOW_LEAD_SECTORS;
  if (Math.hypot(forward.x, forward.z) < (leading ? STOP_LEADING_HEADING : START_LEADING_HEADING)) return NO_SHADOW_LEAD;
  const heading = Math.atan2(forward.x, forward.z);
  if (leading) {
    const fromCentre = Math.abs(wrapAngle(heading - previous * SECTOR_WIDTH));
    if (fromCentre <= SECTOR_WIDTH * (0.5 + SECTOR_HYSTERESIS)) return previous;
  }
  const sector = Math.round(heading / SECTOR_WIDTH);
  return ((sector % SHADOW_LEAD_SECTORS) + SHADOW_LEAD_SECTORS) % SHADOW_LEAD_SECTORS;
}

/**
 * The horizontal offset from the focus to the frustum's centre for a sector, for a
 * frustum of half-width `extent`. Zero for NO_SHADOW_LEAD or a degenerate extent.
 */
export function shadowLeadOffset(sector: number, extent: number, out = new THREE.Vector3()): THREE.Vector3 {
  if (sector < 0 || !(extent > 0)) return out.set(0, 0, 0);
  const heading = sector * SECTOR_WIDTH;
  const distance = extent * SHADOW_LEAD_FRACTION;
  return out.set(Math.sin(heading) * distance, 0, Math.cos(heading) * distance);
}

/**
 * Where the shadow map is centred, written to `out`, and whether it may lead from there.
 *
 * The lead assumes a camera near its subject looking past it. Freecam has no subject, so
 * the map follows the camera itself. A planted shot (the cinematic pass-by) stands up to
 * ninety metres off its subject looking back at it, so leading along that view pushed the
 * map off the far side of the subject and left the ground in front of the lens unshadowed:
 * centred between the two, unled, it covers both.
 */
export function resolveShadowFocus(
  mode: CameraMode,
  subject: THREE.Vector3,
  freecam: THREE.Vector3,
  plant: THREE.Vector3 | null,
  out: THREE.Vector3,
): boolean {
  if (mode === 'freecam') {
    out.copy(freecam);
    return true;
  }
  if (plant) {
    out.copy(plant).add(subject).multiplyScalar(0.5);
    return false;
  }
  out.copy(subject);
  return true;
}
