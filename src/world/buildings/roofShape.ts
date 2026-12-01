/**
 * Pitched roofs for small houses: which buildings get one, and the triangles that draw it.
 *
 * The live tiles carry no `roof:shape` at all, so every building used to be capped flat
 * and Nacka's villa districts rendered as rows of 4-5m flat boxes. Here a small, simple
 * footprint is roofed the way a Swedish house is — gabled mostly, hipped some of the
 * time — over its minimum-area oriented rectangle, the same box its collider is
 * (buildingColliders.ts), with the ridge along the long side.
 *
 * Pure geometry: no THREE, no WebGL. threeWorld wraps the arrays in a BufferGeometry.
 *
 * The collider is still the flat-topped box at eave height, so vehicles and the physics
 * world see a flat roof. What stands on a pitched roof, and what the camera's sightlines
 * stop at, is the roof's own volume (roofVolumes.ts), built from the same rectangle and
 * rise as the roof drawn here: a pill that climbs a building edge (buildingColliders.ts
 * marks them climbable) walks up the slope from the eaves rather than standing in the attic.
 */
import { minAreaOrientedRect, polygonArea, type OrientedRect } from '@/world/orientedRect';
import { stableNumber } from '@/world/terrain/terrain';
import type { LocalPoint, WorldBuilding } from '@/world/types';

export type RoofShape = 'flat' | 'gabled' | 'hipped';

interface RoofPlan {
  shape: RoofShape;
  /** The rectangle a pitched roof is built over; null for a flat one. */
  rect: OrientedRect | null;
}

/** Linear-space colour, as THREE.Color stores it. */
export interface LinearColor {
  r: number;
  g: number;
  b: number;
}

export interface PitchedRoofData {
  /** Non-indexed triangles, three floats per vertex, in the building's local frame
   * (world x/z, y from the building's own base). */
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  /** Ridge height over the eaves. */
  rise: number;
}

/** Taller than this is a block, not a house: two storeys and a bit (OMT rounds levels up). */
const PITCHED_MAX_HEIGHT = 9;
/** Footprints a house actually has. Below is a shed or garage, above a block or a hall. */
const PITCHED_MIN_AREA = 40;
const PITCHED_MAX_AREA = 350;
/** How much of its oriented rectangle the footprint fills. A roof is built over the
 * rectangle, so a footprint that fills less would have it overhang an L's open corner. */
const PITCHED_MIN_FILL = 0.88;
/** Narrowest span that gets a ridge. The rise has a floor (PITCHED_MIN_RISE), so a
 * narrower building would get a roof steeper than any house has. */
const PITCHED_MIN_SPAN = 4;
const GABLED_SHARE = 0.7;

/** About 35 degrees: rise per metre of span, before clamping. */
const RISE_PER_SPAN = 0.36;
const PITCHED_MIN_RISE = 1.6;
/** Tallest ridge drawn over the eaves, for anything that bounds a building's volume. */
export const PITCHED_MAX_RISE = 4;

/** Eaves overhang the long walls; a hipped roof overhangs all four. */
const EAVE_OVERHANG = 0.35;
/** How far a gabled roof runs past its gable ends. */
const VERGE_OVERHANG = 0.25;
/** Farthest any pitched roof reaches past its footprint's rectangle. */
export const PITCHED_MAX_OVERHANG = Math.max(EAVE_OVERHANG, VERGE_OVERHANG);

/**
 * Height of the roof surface over the wall line, above the wall top. The facade quad is
 * drawn WALL_TOP_OVERLAP (0.08m) past the wall top, and past each corner by
 * WALL_CORNER_OVERLAP (0.06m) (facadeRenderer.ts), which puts its top corners outside
 * the wall line, where the eave has already started to drop. The roof has to clear them,
 * or every house shows a sliver of wall poking up through each corner of its eaves; at
 * the steepest pitch built here (0.8, see PITCHED_MIN_SPAN) the plane drops 0.048m over
 * that overlap, so the eave needs 0.128m and 0.15 leaves a margin.
 */
export const PITCHED_EAVE_LIFT = 0.15;

const EXPLICIT_SHAPES: Readonly<Record<string, RoofShape>> = {
  flat: 'flat',
  gabled: 'gabled', saltbox: 'gabled', gambrel: 'gabled',
  hipped: 'hipped', 'half-hipped': 'hipped', side_hipped: 'hipped', mansard: 'hipped', pyramidal: 'hipped',
};

/** Uses that are flat-roofed even when small: sheds, garages, canopies, plant. */
const FLAT_ROOFED_USE = /industrial|warehouse|factory|hangar|storage|garage|carport|parking|roof|transformer|greenhouse/;

function explicitRoofShape(building: WorldBuilding): RoofShape | 'other' | null {
  const tag = String(building.appearance?.roofShape ?? building.properties['roof:shape'] ?? '').trim().toLowerCase();
  if (!tag) return null;
  return Object.hasOwn(EXPLICIT_SHAPES, tag) ? EXPLICIT_SHAPES[tag] : 'other';
}

function flatRoofedUse(building: WorldBuilding): boolean {
  const use = [
    building.appearance?.buildingKind,
    building.appearance?.buildingUse,
    building.properties.building,
    building.properties['building:use'],
    building.properties.type,
    building.properties.class,
  ].filter(Boolean).join(' ').toLowerCase();
  return FLAT_ROOFED_USE.test(use);
}

/**
 * Upper bound on how far a building's roof can reach above its height, from cheap tests
 * alone: anything that could be pitched gets the tallest ridge there is. Bounding
 * volumes are built for a whole snapshot at once, where fitting every footprint's
 * rectangle would be one long unsliced block, and a loose bound costs nothing there.
 */
export function roofRiseBound(building: WorldBuilding): number {
  const explicit = explicitRoofShape(building);
  const couldPitch = explicit === 'gabled' || explicit === 'hipped'
    || (explicit === null && building.height <= PITCHED_MAX_HEIGHT);
  return couldPitch ? PITCHED_EAVE_LIFT + PITCHED_MAX_RISE : 0;
}

/**
 * The roof a building gets. A mapped `roof:shape` is honoured where the footprint can
 * carry it (anything unrecognised stays flat); otherwise a single-ring house-sized
 * footprint of PITCHED_MAX_HEIGHT or less that fills its rectangle is pitched — gabled
 * or hipped by a stable roll — and everything else is flat.
 */
export function planRoof(building: WorldBuilding): RoofPlan {
  const flat: RoofPlan = { shape: 'flat', rect: null };
  const ring = building.rings[0];
  if (building.rings.length !== 1 || !ring || ring.length < 3) return flat;
  const explicit = explicitRoofShape(building);
  if (explicit === 'flat' || explicit === 'other') return flat;
  if (explicit === null && (building.height > PITCHED_MAX_HEIGHT || flatRoofedUse(building))) return flat;

  const area = polygonArea(ring);
  if (explicit === null && (area < PITCHED_MIN_AREA || area > PITCHED_MAX_AREA)) return flat;
  const rect = minAreaOrientedRect(ring);
  const rectArea = 4 * rect.halfWidth * rect.halfDepth;
  if (!(rectArea > 0) || area / rectArea < PITCHED_MIN_FILL) return flat;
  if (2 * Math.min(rect.halfWidth, rect.halfDepth) < PITCHED_MIN_SPAN) return flat;

  const shape = explicit ?? (stableNumber(`${building.id}:roof-shape`) < GABLED_SHARE ? 'gabled' : 'hipped');
  return { shape, rect };
}

/** Ridge height over the eaves for a roof spanning `2 * halfSpan`. The one formula the drawn
 * roof and the camera's roof volume (roofVolumes.ts) both use. */
export function pitchedRoofRise(halfSpan: number): number {
  return Math.min(PITCHED_MAX_RISE, Math.max(PITCHED_MIN_RISE, RISE_PER_SPAN * 2 * halfSpan));
}

export function inferRoofShape(building: WorldBuilding): RoofShape {
  return planRoof(building).shape;
}

/**
 * Gable ends and the strip under the eaves read as painted timber cladding, a shade
 * darker than the wall and leaning toward the roof. They are lit as an ordinary surface,
 * not by the facade shader, so they could never exactly match the wall below at night;
 * a distinct material makes that read as intended rather than as a seam.
 */
export function gableTone(wall: LinearColor, roof: LinearColor): LinearColor {
  const mix = (a: number, b: number) => (a * 0.75 + b * 0.25) * 0.8;
  return { r: mix(wall.r, roof.r), g: mix(wall.g, roof.g), b: mix(wall.b, roof.b) };
}

/**
 * Triangles for a pitched roof over `rect`, plus the vertical cladding that closes the
 * gap between every footprint edge and the roof above it — on a rectangle that is the
 * gable ends, on a near-rectangle also the strips over its notched walls. Together with
 * the roof surface those close the attic completely, so no flat cap is needed under it.
 *
 * The cladding stands on the footprint edge itself, from `wallTop` up: flush with the
 * box fallback's walls, and behind the facade quad (which stands off the footprint) for
 * the few centimetres they overlap, so the two never z-fight.
 */
export function buildPitchedRoofData(input: {
  ring: readonly LocalPoint[];
  rect: OrientedRect;
  shape: 'gabled' | 'hipped';
  wallTop: number;
  roofColor: LinearColor;
  gableColor: LinearColor;
}): PitchedRoofData {
  const { rect, shape, wallTop } = input;
  // Local frame: `along` runs with the ridge (the rectangle's long side), `across` with
  // the span; u and v are distances from the centre on each.
  const widthIsLong = rect.halfWidth >= rect.halfDepth;
  const halfLong = widthIsLong ? rect.halfWidth : rect.halfDepth;
  const halfSpan = widthIsLong ? rect.halfDepth : rect.halfWidth;
  const cos = Math.cos(rect.angle);
  const sin = Math.sin(rect.angle);
  const along = widthIsLong ? { x: cos, z: sin } : { x: -sin, z: cos };
  const across = { x: -along.z, z: along.x };
  const rise = pitchedRoofRise(halfSpan);
  const slope = rise / halfSpan;
  const eaveY = wallTop + PITCHED_EAVE_LIFT;
  const ridgeY = eaveY + rise;

  const toUV = (point: LocalPoint) => {
    const dx = point.x - rect.center.x;
    const dz = point.z - rect.center.z;
    return { u: dx * along.x + dz * along.z, v: dx * across.x + dz * across.z };
  };
  const fromUV = (u: number, v: number, y: number): Vec3 => [
    rect.center.x + along.x * u + across.x * v,
    y,
    rect.center.z + along.z * u + across.z * v,
  ];
  /** Roof surface height over a point inside the rectangle: the distance to the nearest
   * eave (and, for a hip, the nearest end) times the pitch. */
  const roofHeightAt = (u: number, v: number) => {
    const toEave = Math.max(0, halfSpan - Math.abs(v));
    const toEnd = shape === 'hipped' ? Math.max(0, halfLong - Math.abs(u)) : Infinity;
    return eaveY + slope * Math.min(toEave, toEnd);
  };

  const builder = createTriangleBuilder();

  // Roof surface. The eave edge sits EAVE_OVERHANG outside the wall line, dropped by the
  // same pitch, so the overhang continues the plane rather than kinking.
  const eaveV = halfSpan + EAVE_OVERHANG;
  const eaveEdgeY = eaveY - slope * EAVE_OVERHANG;
  const up: Vec3 = [0, 1, 0];
  if (shape === 'gabled') {
    const endU = halfLong + VERGE_OVERHANG;
    for (const side of [1, -1]) {
      builder.quad(
        fromUV(-endU, 0, ridgeY), fromUV(endU, 0, ridgeY),
        fromUV(endU, side * eaveV, eaveEdgeY), fromUV(-endU, side * eaveV, eaveEdgeY),
        up, input.roofColor,
      );
    }
  } else {
    const ridgeU = Math.max(0, halfLong - halfSpan);
    const endU = halfLong + EAVE_OVERHANG;
    for (const side of [1, -1]) {
      // Long faces: a trapezoid from the ridge down to the eave (a triangle once the
      // ridge has shrunk to a point on a square footprint).
      builder.quad(
        fromUV(-ridgeU, 0, ridgeY), fromUV(ridgeU, 0, ridgeY),
        fromUV(endU, side * eaveV, eaveEdgeY), fromUV(-endU, side * eaveV, eaveEdgeY),
        up, input.roofColor,
      );
      // Hip ends.
      builder.triangle(
        fromUV(side * ridgeU, 0, ridgeY),
        fromUV(side * endU, eaveV, eaveEdgeY),
        fromUV(side * endU, -eaveV, eaveEdgeY),
        up, input.roofColor,
      );
    }
  }

  // Cladding from each footprint edge's wall top up to the roof surface above it. The
  // height along an edge is piecewise linear, with a kink wherever the edge crosses the
  // ridge line or a hip line; splitting at exactly those points makes each strip's top
  // follow the roof surface with no gap and no overlap. The candidate lines are solved
  // for every quadrant at once, so most candidates fall where the surface is straight
  // (a hip line from the far quadrant, the ridge line past a hip's ridge end); those are
  // dropped again, or every eave of a hipped house would be cut into three strips.
  const ring = openRing(input.ring);
  const outwardSign = signedArea(ring) > 0 ? 1 : -1;
  const cuts: number[] = [];
  const tops: number[] = [];
  for (let index = 0; index < ring.length; index += 1) {
    const start = ring[index];
    const end = ring[(index + 1) % ring.length];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const length = Math.hypot(dx, dz);
    if (!(length > 1e-6)) continue;
    const outward: Vec3 = [(outwardSign * dz) / length, 0, (-outwardSign * dx) / length];
    const a = toUV(start);
    const b = toUV(end);
    const du = b.u - a.u;
    const dv = b.v - a.v;
    cuts.length = 0;
    cuts.push(0, 1);
    const addCut = (numerator: number, denominator: number) => {
      if (Math.abs(denominator) < 1e-12) return;
      const t = numerator / denominator;
      if (t > 1e-6 && t < 1 - 1e-6) cuts.push(t);
    };
    addCut(-a.v, dv);
    if (shape === 'hipped') {
      // |v| - |u| = halfSpan - halfLong, for each quadrant's signs.
      for (const su of [1, -1]) {
        for (const sv of [1, -1]) {
          addCut(halfSpan - halfLong - (sv * a.v - su * a.u), sv * dv - su * du);
        }
      }
    }
    cuts.sort((left, right) => left - right);
    tops.length = 0;
    for (const t of cuts) tops.push(roofHeightAt(a.u + du * t, a.v + dv * t));

    let from = 0;
    for (let cut = 1; cut < cuts.length; cut += 1) {
      const t0 = cuts[from];
      const t1 = cuts[cut];
      if (t1 - t0 < 1e-9) continue;
      const next = cut + 1;
      if (next < cuts.length) {
        const straight = tops[from] + ((tops[next] - tops[from]) * (t1 - t0)) / (cuts[next] - t0);
        if (Math.abs(straight - tops[cut]) < 1e-6) continue;
      }
      const p0 = { x: start.x + dx * t0, z: start.z + dz * t0 };
      const p1 = { x: start.x + dx * t1, z: start.z + dz * t1 };
      builder.quad(
        [p0.x, wallTop, p0.z], [p1.x, wallTop, p1.z],
        [p1.x, tops[cut], p1.z], [p0.x, tops[from], p0.z],
        outward, input.gableColor,
      );
      from = cut;
    }
  }

  return { ...builder.finish(), rise };
}

type Vec3 = [number, number, number];

function openRing(ring: readonly LocalPoint[]): LocalPoint[] {
  const points = [...ring];
  const first = points[0];
  const last = points.at(-1);
  if (points.length > 1 && first.x === last?.x && first.z === last.z) points.pop();
  return points;
}

function signedArea(ring: readonly LocalPoint[]): number {
  let sum = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum;
}

/**
 * Scratch the triangle builder writes into before copying out exact-sized arrays. Grown,
 * never shrunk: roofs are built one at a time, and filling plain arrays and converting
 * them made every roof three growing arrays plus three conversions, on a path that runs
 * for each house the first time it comes into view.
 */
let scratchPositions = new Float32Array(9 * 64);
let scratchNormals = new Float32Array(9 * 64);
let scratchColors = new Float32Array(9 * 64);

/** Grows the scratch mid-roof, so it has to carry the `used` floats already written: a
 * fresh array dropped them, and the first roof past the old capacity lost its whole roof
 * surface (written first) and rendered as an open-topped house. */
function reserveScratch(floats: number, used: number): void {
  if (scratchPositions.length >= floats) return;
  const size = Math.max(floats, scratchPositions.length * 2);
  const grow = (from: Float32Array) => {
    const next = new Float32Array(size);
    next.set(from.subarray(0, used));
    return next;
  };
  scratchPositions = grow(scratchPositions);
  scratchNormals = grow(scratchNormals);
  scratchColors = grow(scratchColors);
}

/**
 * Flat-shaded triangle soup. Each triangle is wound so its geometric normal agrees with
 * the direction it should face (up for roof, outward for cladding) — the material draws
 * both sides so the eave soffits show from below, but lighting and shadow-side culling
 * still read the front face, and a footprint can arrive in either winding.
 */
function createTriangleBuilder() {
  let used = 0;
  const write = (vertex: Vec3, nx: number, ny: number, nz: number, color: LinearColor) => {
    scratchPositions[used] = vertex[0]; scratchPositions[used + 1] = vertex[1]; scratchPositions[used + 2] = vertex[2];
    scratchNormals[used] = nx; scratchNormals[used + 1] = ny; scratchNormals[used + 2] = nz;
    scratchColors[used] = color.r; scratchColors[used + 1] = color.g; scratchColors[used + 2] = color.b;
    used += 3;
  };
  const triangle = (a: Vec3, b: Vec3, c: Vec3, facing: Vec3, color: LinearColor) => {
    const e1x = b[0] - a[0]; const e1y = b[1] - a[1]; const e1z = b[2] - a[2];
    const e2x = c[0] - a[0]; const e2y = c[1] - a[1]; const e2z = c[2] - a[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
    // A degenerate triangle (a hip roof's ridge collapsed to a point) has no normal.
    if (!(length > 1e-9)) return;
    nx /= length; ny /= length; nz /= length;
    reserveScratch(used + 9, used);
    write(a, 0, 0, 0, color);
    if (nx * facing[0] + ny * facing[1] + nz * facing[2] < 0) {
      nx = -nx; ny = -ny; nz = -nz;
      write(c, nx, ny, nz, color);
      write(b, nx, ny, nz, color);
    } else {
      write(b, nx, ny, nz, color);
      write(c, nx, ny, nz, color);
    }
    scratchNormals[used - 9] = nx; scratchNormals[used - 8] = ny; scratchNormals[used - 7] = nz;
  };
  return {
    triangle,
    quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, facing: Vec3, color: LinearColor) {
      triangle(a, b, c, facing, color);
      triangle(a, c, d, facing, color);
    },
    finish() {
      // One allocation for all three: views into a shared buffer cost nothing to make,
      // where a typed array of its own is the most expensive thing a roof does here.
      const all = new Float32Array(used * 3);
      all.set(scratchPositions.subarray(0, used), 0);
      all.set(scratchNormals.subarray(0, used), used);
      all.set(scratchColors.subarray(0, used), used * 2);
      return {
        positions: all.subarray(0, used),
        normals: all.subarray(used, used * 2),
        colors: all.subarray(used * 2),
      };
    },
  };
}
