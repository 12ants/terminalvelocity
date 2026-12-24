/**
 * What a rail line is drawn as, by its kind: the gauge between its rails, whether it lies
 * on a ballast bed or in a street, and the corridor it takes, which the road profile builder
 * lifts it by (railAsRoad) and nothing else stands in.
 */
import { createSpatialGrid } from '@/world/spatialGrid';
import type { LocalPoint, WorldRailway, WorldRoad } from '@/world/types';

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

/** How near a point a road has to cross a track to be crossing it there, metres: a wide
 * road's half across a double track, and the slant of one that crosses at an angle. */
const CROSSING_REACH = 15;

/**
 * Whether one of `ways` crosses a track near (x, z), rather than running along beside it. For
 * the railing of a bridge that carries both: it stands between a road and the track along it,
 * and not across a road that goes over the track.
 */
export function createTrackCrossingTest(
  rails: readonly WorldRailway[],
): (ways: ReadonlyArray<{ readonly points: readonly LocalPoint[] }>, x: number, z: number) => boolean {
  const segments = rails.flatMap(({ points }) => points.slice(1).map((b, index) => ({ a: points[index], b })));
  if (!segments.length) return () => false;
  const grid = createSpatialGrid(segments, ({ a, b }) => ({
    minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z),
  }), { cellMeters: 32 });
  return (ways, x, z) => {
    const box = { minX: x - CROSSING_REACH, maxX: x + CROSSING_REACH, minZ: z - CROSSING_REACH, maxZ: z + CROSSING_REACH };
    return ways.some(({ points }) => points.some((d, index) => {
      if (index === 0) return false;
      const c = points[index - 1];
      if (Math.max(c.x, d.x) < box.minX || Math.min(c.x, d.x) > box.maxX || Math.max(c.z, d.z) < box.minZ || Math.min(c.z, d.z) > box.maxZ) return false;
      return grid.anyNear(box, ({ a, b }) => {
        const cross = (b.x - a.x) * (d.z - c.z) - (b.z - a.z) * (d.x - c.x);
        if (Math.abs(cross) < 1e-9) return false;
        const t = ((c.x - a.x) * (d.z - c.z) - (c.z - a.z) * (d.x - c.x)) / cross;
        const u = ((c.x - a.x) * (b.z - a.z) - (c.z - a.z) * (b.x - a.x)) / cross;
        return t >= 0 && t <= 1 && u >= 0 && u <= 1
          && Math.hypot(a.x + (b.x - a.x) * t - x, a.z + (b.z - a.z) * t - z) <= CROSSING_REACH;
      });
    }));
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
