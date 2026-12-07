/**
 * The faces of a drawn road that a body stands on: its top, without the walls and the
 * underside a deck's slab is also drawn with. What physics is given of a road it was drawn
 * with (roadElevationProfile.ts's setDrawnRoadSurfaces), so what is seen is what is driven on.
 */
import type * as THREE from 'three';

/** A face tipped further than this from level is a wall, not a deck (about 70 degrees):
 * the steepest ramp is a few degrees, and a slab's side is upright. */
const MIN_UP = 0.35;

/** The geometry's faces that face up, nine numbers each (x, y, z per corner), in the
 * geometry's own space. Front faces wind counter-clockwise seen from their front, as the
 * road materials draw them, so a top's normal points up and an underside's down. */
export function upwardTriangles(geometry: THREE.BufferGeometry): number[] {
  const position = geometry.getAttribute('position');
  if (!position) return [];
  const index = geometry.index;
  const count = index ? index.count : position.count;
  const out: number[] = [];
  for (let at = 0; at + 2 < count; at += 3) {
    const a = index ? index.getX(at) : at;
    const b = index ? index.getX(at + 1) : at + 1;
    const c = index ? index.getX(at + 2) : at + 2;
    const ax = position.getX(a), ay = position.getY(a), az = position.getZ(a);
    const bx = position.getX(b), by = position.getY(b), bz = position.getZ(b);
    const cx = position.getX(c), cy = position.getY(c), cz = position.getZ(c);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (!(length > 1e-9) || ny / length < MIN_UP) continue;
    out.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  }
  return out;
}
