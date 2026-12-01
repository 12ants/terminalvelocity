/**
 * The oriented rectangles a place is laid out on (PlaceRect), and the tests the planner
 * puts them through against the map. Local x is (cos, sin) of the angle in world x/z and
 * local z is (-sin, cos), as orientedRect.ts's rectangles are: a THREE object turned by
 * `rotation.y = -angle` at the centre has the same axes.
 */
import { pointInRing } from '@/world/geo';
import type { LocalPoint, PlaceRect } from '@/world/types';

/** World x/z of a point given in the rectangle's own frame. */
export function rectToWorld(rect: PlaceRect, x: number, z: number): LocalPoint {
  const cos = Math.cos(rect.angle);
  const sin = Math.sin(rect.angle);
  return { x: rect.center.x + x * cos - z * sin, z: rect.center.z + x * sin + z * cos };
}

/** A world point in the rectangle's own frame. */
export function rectToLocal(rect: PlaceRect, x: number, z: number): LocalPoint {
  const cos = Math.cos(rect.angle);
  const sin = Math.sin(rect.angle);
  const dx = x - rect.center.x;
  const dz = z - rect.center.z;
  return { x: dx * cos + dz * sin, z: -dx * sin + dz * cos };
}

/** The rectangle's outward direction on its +z side, the front. */
export function rectFront(rect: PlaceRect): LocalPoint {
  return { x: -Math.sin(rect.angle), z: Math.cos(rect.angle) };
}

/** The four corners, counter-clockwise from the back left, grown by `margin` on each side. */
export function rectCorners(rect: PlaceRect, margin = 0): LocalPoint[] {
  const w = rect.halfWidth + margin;
  const d = rect.halfDepth + margin;
  return [rectToWorld(rect, -w, -d), rectToWorld(rect, w, -d), rectToWorld(rect, w, d), rectToWorld(rect, -w, d)];
}

/** Whether (x, z) is inside the rectangle grown by `margin`. */
export function rectContains(rect: PlaceRect, x: number, z: number, margin = 0): boolean {
  const local = rectToLocal(rect, x, z);
  return Math.abs(local.x) <= rect.halfWidth + margin && Math.abs(local.z) <= rect.halfDepth + margin;
}

/**
 * The same rectangle turned a quarter `turns` times about its centre: its front moves to
 * another side, and its width and depth swap on an odd number of turns.
 */
export function turnRect(rect: PlaceRect, turns: number): PlaceRect {
  const quarter = ((turns % 4) + 4) % 4;
  const odd = quarter % 2 === 1;
  return {
    center: { x: rect.center.x, z: rect.center.z },
    angle: rect.angle + quarter * (Math.PI / 2),
    halfWidth: odd ? rect.halfDepth : rect.halfWidth,
    halfDepth: odd ? rect.halfWidth : rect.halfDepth,
  };
}

/** The rectangle's frame, worked out once for the many segments tested against it. */
interface RectFrame {
  cos: number;
  sin: number;
  x: number;
  z: number;
  w: number;
  d: number;
}

function frameOf(rect: PlaceRect, margin: number): RectFrame {
  return {
    cos: Math.cos(rect.angle), sin: Math.sin(rect.angle), x: rect.center.x, z: rect.center.z,
    w: rect.halfWidth + margin, d: rect.halfDepth + margin,
  };
}

/** Liang-Barsky in the frame: whether a-b passes through it. */
function segmentHitsFrame(a: LocalPoint, b: LocalPoint, frame: RectFrame): boolean {
  const ax = a.x - frame.x;
  const az = a.z - frame.z;
  const bx = b.x - frame.x;
  const bz = b.z - frame.z;
  const px = ax * frame.cos + az * frame.sin;
  const pz = -ax * frame.sin + az * frame.cos;
  const dx = bx * frame.cos + bz * frame.sin - px;
  const dz = -bx * frame.sin + bz * frame.cos - pz;
  let from = 0;
  let to = 1;
  const clip = (step: number, room: number): boolean => {
    if (step === 0) return room >= 0;
    const t = room / step;
    if (step < 0) from = Math.max(from, t);
    else to = Math.min(to, t);
    return from <= to;
  };
  return clip(-dx, px + frame.w) && clip(dx, frame.w - px) && clip(-dz, pz + frame.d) && clip(dz, frame.d - pz);
}

/** Whether the segment a-b passes through the rectangle grown by `margin`. */
export function segmentHitsRect(a: LocalPoint, b: LocalPoint, rect: PlaceRect, margin = 0): boolean {
  return segmentHitsFrame(a, b, frameOf(rect, margin));
}

/** Whether a polyline passes through the rectangle grown by `margin`. */
export function polylineHitsRect(points: readonly LocalPoint[], rect: PlaceRect, margin = 0): boolean {
  const frame = frameOf(rect, margin);
  for (let index = 1; index < points.length; index += 1) {
    if (segmentHitsFrame(points[index - 1], points[index], frame)) return true;
  }
  return false;
}

/** Whether a closed ring and the rectangle grown by `margin` share any ground: an edge of
 * one crosses the other, or one holds the other whole. */
export function rectHitsRing(rect: PlaceRect, ring: readonly LocalPoint[], margin = 0): boolean {
  if (ring.length < 3) return false;
  const frame = frameOf(rect, margin);
  for (let index = 0; index < ring.length; index += 1) {
    if (segmentHitsFrame(ring[index], ring[(index + 1) % ring.length], frame)) return true;
  }
  // No edge of the ring reaches the rectangle: it is either wholly outside or wholly round it.
  return pointInRing(rect.center, ring as LocalPoint[]);
}

/** Whether two rectangles overlap once each is grown by `margin` (separating axes). */
export function rectsOverlap(a: PlaceRect, b: PlaceRect, margin = 0): boolean {
  const cornersA = rectCorners(a, margin);
  const cornersB = rectCorners(b, margin);
  for (const rect of [a, b]) {
    for (const axis of [{ x: Math.cos(rect.angle), z: Math.sin(rect.angle) }, { x: -Math.sin(rect.angle), z: Math.cos(rect.angle) }]) {
      let minA = Infinity;
      let maxA = -Infinity;
      let minB = Infinity;
      let maxB = -Infinity;
      for (const corner of cornersA) {
        const value = corner.x * axis.x + corner.z * axis.z;
        minA = Math.min(minA, value);
        maxA = Math.max(maxA, value);
      }
      for (const corner of cornersB) {
        const value = corner.x * axis.x + corner.z * axis.z;
        minB = Math.min(minB, value);
        maxB = Math.max(maxB, value);
      }
      if (maxA < minB || maxB < minA) return false;
    }
  }
  return true;
}
