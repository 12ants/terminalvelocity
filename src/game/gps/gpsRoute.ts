/**
 * Where the player is along the way the GPS shows, and when that way has to be found again.
 * Pure: the finding is busCorridor.ts's, asked for by useGpsRoute.
 */
import type { LocalPoint } from '@/world/types';

/** Nearer than this there is no road left to follow, only the place itself. */
export const GPS_ARRIVED = 60;
/** Farther than this the streets between are more than a phone should be made to read; the
 * GPS points straight at the place until the player is nearer. */
export const GPS_ROUTE_REACH = 8000;
/** How far off the way the player can stray before another is found. */
const STRAY = 60;

export interface AlongRoute {
  /** The leg the player is on: from `index` to the point after it. */
  index: number;
  /** The nearest point on the way. */
  x: number;
  z: number;
  /** Metres off it, and metres of it left. */
  off: number;
  remaining: number;
}

export function alongRoute(path: readonly LocalPoint[], x: number, z: number): AlongRoute | null {
  if (path.length < 2) return null;
  let best: AlongRoute | null = null;
  let length = 0;
  for (let index = 0; index + 1 < path.length; index += 1) {
    const from = path[index];
    const dx = path[index + 1].x - from.x;
    const dz = path[index + 1].z - from.z;
    const leg = Math.hypot(dx, dz);
    const t = leg > 0 ? Math.max(0, Math.min(1, ((x - from.x) * dx + (z - from.z) * dz) / (leg * leg))) : 0;
    const px = from.x + dx * t;
    const pz = from.z + dz * t;
    const off = Math.hypot(x - px, z - pz);
    // `remaining` holds how far along it is until the whole length is known.
    if (!best || off < best.off) best = { index, x: px, z: pz, off, remaining: length + leg * t };
    length += leg;
  }
  return best && { ...best, remaining: length - best.remaining };
}

/** Whether the player has left the way. `offAtStart` is how far from it they were when it was
 * found: standing in a field, the nearest street is a way off however often it is asked for. */
export function hasStrayed(path: readonly LocalPoint[], x: number, z: number, offAtStart: number): boolean {
  const at = alongRoute(path, x, z);
  return !at || at.off > STRAY + offAtStart;
}
