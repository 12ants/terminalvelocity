/**
 * What a rail line is drawn as, by its kind: the gauge between its rails, whether it lies
 * on a ballast bed or in a street, and the corridor it takes, which the road profile builder
 * lifts it by (railAsRoad) and nothing else stands in.
 */
import { createSpatialGrid } from '@/world/spatialGrid';
import type { WorldRailway, WorldRoad } from '@/world/types';

/** Standard gauge: the mainline, the tunnelbana, the light rail and the trams. */
const STANDARD_GAUGE = 1.435;
/** Roslagsbanan's 891 mm, the one narrow gauge in the city. */
const NARROW_GAUGE = 0.891;
/** Sleeper ends past each rail, and the shoulder of stones past the sleeper ends. */
const SLEEPER_OVERHANG = 0.6;
const BED_SHOULDER = 0.5;
/** A tram's corridor: its rails and the strip of road either side a car keeps off. */
const TRAM_MARGIN = 0.3;

export function railGauge(kind: string): number {
  return kind === 'narrow_gauge' ? NARROW_GAUGE : STANDARD_GAUGE;
}

/** A tram runs in the street, its rails set into the road; every other line on stones. */
export function hasBallastBed(kind: string): boolean {
  return kind !== 'tram';
}

/** Sleeper length: the gauge and an overhang past each rail. */
export function sleeperLength(kind: string): number {
  return railGauge(kind) + SLEEPER_OVERHANG * 2;
}

export function railCorridorWidth(kind: string): number {
  return hasBallastBed(kind) ? sleeperLength(kind) + BED_SHOULDER * 2 : railGauge(kind) + TRAM_MARGIN * 2;
}

/**
 * The line as a road the profile builder can lift over a street, dig into a tunnel and
 * resolve against the roads it crosses, with its own id so its profile is found by it. Only
 * ever handed to that builder and the tunnel planner: no road consumer sees it.
 */
export function railAsRoad(rail: WorldRailway): WorldRoad {
  return {
    id: rail.id,
    kind: rail.kind,
    width: railCorridorWidth(rail.kind),
    points: rail.points,
    structure: rail.structure ?? 'ground',
    layer: rail.layer ?? 0,
  };
}

/**
 * Whether (x, z) is on a line's corridor: where no lamp, post or tree stands. A grid over
 * the lines' segments, each at its own half-width, rather than one outline joined by the
 * clipper: it is asked a few thousand times a build, and joining every line in range into
 * an outline cost more than all the asking.
 */
export function createRailCorridorTest(rails: readonly WorldRailway[]): (x: number, z: number) => boolean {
  const segments: Array<{ ax: number; az: number; bx: number; bz: number; half: number }> = [];
  for (const rail of rails) {
    const half = railCorridorWidth(rail.kind) / 2;
    for (let index = 1; index < rail.points.length; index += 1) {
      const a = rail.points[index - 1];
      const b = rail.points[index];
      segments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, half });
    }
  }
  if (!segments.length) return () => false;
  const grid = createSpatialGrid(segments, (segment) => ({
    minX: Math.min(segment.ax, segment.bx) - segment.half,
    maxX: Math.max(segment.ax, segment.bx) + segment.half,
    minZ: Math.min(segment.az, segment.bz) - segment.half,
    maxZ: Math.max(segment.az, segment.bz) + segment.half,
  }), { cellMeters: 16 });
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  return (x, z) => {
    box.minX = box.maxX = x;
    box.minZ = box.maxZ = z;
    return grid.anyNear(box, (segment) => {
      const dx = segment.bx - segment.ax;
      const dz = segment.bz - segment.az;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 1e-12 ? Math.min(1, Math.max(0, ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSq)) : 0;
      return Math.hypot(segment.ax + dx * t - x, segment.az + dz * t - z) <= segment.half;
    });
  };
}
