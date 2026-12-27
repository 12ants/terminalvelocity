/**
 * The ground: how tall each mapped landuse polygon stands, how its edge slopes down to
 * the ground around it, and what height a given point of the world is at.
 *
 * Two layers. Under everything is the real ground, a terrain model from Mapterhorn
 * (elevation.ts), carried on the TerrainIndex. Over it is the *relief*: the vector tiles
 * carry no `ele` on an area, so the landuse mounds are derived from what the map does say
 * — a wood stands higher than a meadow, which stands higher than a lawn, which stands
 * higher than the tarmac of a retail park. That part is not real topography and does not
 * pretend to be; it is a legible, consistent texture of the land use laid over the real
 * hills. The flat world this game was built on is the same thing with the elevation
 * setting at 0.
 *
 * Two things changed here once the world got a physics engine:
 *
 * - **The height of a polygon is a setting, not a constant.** `TerrainSettings` carries a
 *   toggle and a scale, so the relief can be flattened to a decal or exaggerated into
 *   proper hills without touching code, and both the drawn mesh and the physics ground
 *   read the same number.
 * - **Polygon edges ramp instead of stepping.** A flat-topped prism has vertical sides,
 *   and a vertical side is a wall: a car meeting the edge of a wood at 50km/h hit a metre
 *   of sheer cliff, because the boundary of a *data* polygon was being solved as though
 *   it were a retaining wall. Every polygon is now a frustum — full height in the middle,
 *   sloping down to nothing at its own outline — and `terrainHeightAt` reproduces exactly
 *   that slope, so what is drawn and what is driven on are the same surface.
 */
import { pointInRing, pointSegmentDistanceSquared, ringBounds } from '@/world/geo';
import type { LocalPoint, WorldArea } from '@/world/types';
import { elevationSamplerFor, waterLevelAt, type ElevationSampler, type WorldElevation } from './elevation';
import { hypot2 } from '@/world/hypot';

/**
 * How many bands a landuse bank is cut into in the mesh terrainGeometry.ts draws. It lives
 * here rather than there because the road drape (roadElevationProfile.ts) has to clear the
 * chord that mesh draws, and that module cannot pull three.js in to read the number.
 */
export const TERRAIN_BANK_BANDS = 4;

export interface TerrainSettings {
  /** Off flattens the world to a decal: polygons keep a few centimetres of separation so
   * overlapping landuse cannot z-fight, and nothing else. */
  enabled: boolean;
  /** Multiplier on every polygon's mapped height. 1 is the surveyed-looking relief the
   * kind table describes; higher turns the same map into hills. */
  scale: number;
  /** Metres of inward ramp per metre of height — the run of the slope at a polygon's
   * edge. 0 restores hard vertical sides; 6 is roughly a 1-in-6 bank, which a car climbs
   * without noticing and a bus climbs slowly. */
  slope: number;
  /** Which ground rises at all; the rest lies flat (FLAT_BAND). See TERRAIN_REACHES. */
  reach: TerrainReach;
  /** Multiplier on the real ground elevation (elevation.ts) under the whole world. 0 is the
   * flat world this game was built on; 1 is the surveyed ground. Independent of `enabled`,
   * which is only the landuse relief laid over it. The surveyed ground is the default since
   * 2026-11-28, but for part of 2026-12-23; the flat world is still a choice. */
  elevation: number;
  /** Where the ground's heights come from while `elevation` is over 0. */
  heights: HeightSource;
}

/** The surveyed terrain model (elevation.ts), or only the heights mapped in OpenStreetMap,
 * over a flat world (taggedHeights.ts). */
export type HeightSource = 'survey' | 'osm';
const HEIGHT_SOURCES: readonly HeightSource[] = ['survey', 'osm'];

/**
 * Which kinds of ground stand up from the plane: only the wild ground (woods, rock, heath,
 * shore, fields), that and the town's green spaces too, or every landuse polygon including
 * the built blankets under the street grid. Flattening the town's parks keeps the city's
 * streets level while the woods round it still roll; flattening nothing at all is the
 * relief the kind table was written for.
 */
export type TerrainReach = 'nature' | 'green' | 'all';
const TERRAIN_REACHES: readonly TerrainReach[] = ['nature', 'green', 'all'];

export const DEFAULT_TERRAIN_SETTINGS: TerrainSettings = { enabled: true, scale: 1, slope: 6, reach: 'all', elevation: 1, heights: 'survey' };

/** Bounds the sliders enforce, and the same bounds a stored value is clamped into.
 * `scale` never reaches 0: a polygon collapsed to exactly the ground plane z-fights with
 * every other polygon over it, which is what the jitter band exists to prevent. */
export const TERRAIN_SCALE_RANGE = { min: 0.2, max: 8, step: 0.1 } as const;
export const TERRAIN_SLOPE_RANGE = { min: 0, max: 24, step: 0.5 } as const;
/** Past 2 the steepest streets in the data (Söder's, at about 1 in 6) pass what the bus
 * can climb. */
const TERRAIN_ELEVATION_RANGE = { min: 0, max: 2, step: 0.25 } as const;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** `fallback` is what a missing or bad field reads as: these settings' own defaults, or a
 * caller's (the player's default ground, renderOptions.ts, has the relief off). */
export function normalizeTerrainSettings(raw: unknown, fallback: TerrainSettings = DEFAULT_TERRAIN_SETTINGS): TerrainSettings {
  if (typeof raw !== 'object' || raw === null) return { ...fallback };
  const input = raw as Record<string, unknown>;
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : fallback.enabled,
    scale: typeof input.scale === 'number' && Number.isFinite(input.scale)
      ? clamp(input.scale, TERRAIN_SCALE_RANGE.min, TERRAIN_SCALE_RANGE.max)
      : fallback.scale,
    slope: typeof input.slope === 'number' && Number.isFinite(input.slope)
      ? clamp(input.slope, TERRAIN_SLOPE_RANGE.min, TERRAIN_SLOPE_RANGE.max)
      : fallback.slope,
    reach: typeof input.reach === 'string' && (TERRAIN_REACHES as readonly string[]).includes(input.reach)
      ? input.reach as TerrainReach
      : fallback.reach,
    elevation: typeof input.elevation === 'number' && Number.isFinite(input.elevation)
      ? clamp(input.elevation, TERRAIN_ELEVATION_RANGE.min, TERRAIN_ELEVATION_RANGE.max)
      : fallback.elevation,
    heights: typeof input.heights === 'string' && (HEIGHT_SOURCES as readonly string[]).includes(input.heights)
      ? input.heights as HeightSource
      : fallback.heights,
  };
}

/**
 * Height band per mapped kind, in metres: `[lowest, highest]`. A polygon takes a fixed
 * point inside its own band, chosen from a hash of its id, so two polygons of the same
 * kind are never exactly coplanar and the world does not z-fight where landuse overlaps.
 *
 * The bands are ordered the way the ground is: canopy and rock highest, rough vegetation
 * below it, managed grass below that, and paved/built landuse barely off the plane. The
 * keys are the raw `leisure` / `landuse` / `natural` values the provider keeps (see
 * maplibreProvider.ts), so adding a kind here is the whole job of giving it its own relief.
 */
/** The town's managed green, which `reach: 'nature'` lays flat with the built ground. */
const TOWN_GREEN_KINDS: ReadonlySet<string> = new Set([
  'park', 'garden', 'grass', 'village_green', 'cemetery', 'recreation_ground', 'golf_course',
  'pitch', 'playground',
]);

/** Whether a polygon of this kind rises under `reach`. Built landuse is whatever the kind
 * table does not name. */
function kindRises(kind: string, reach: TerrainReach): boolean {
  if (reach === 'all') return true;
  if (!Object.hasOwn(HEIGHT_BANDS, kind)) return false;
  return reach === 'green' || !TOWN_GREEN_KINDS.has(kind);
}

const HEIGHT_BANDS: Record<string, readonly [number, number]> = {
  // Canopy and bare upland.
  forest: [0.6, 1.1], wood: [0.6, 1.1],
  bare_rock: [0.8, 1.4], scree: [0.55, 1], cliff: [1, 1.6], fell: [0.7, 1.2],
  // Rough vegetation.
  scrub: [0.4, 0.75], heath: [0.3, 0.55], moor: [0.45, 0.85],
  // Cultivated and open land.
  orchard: [0.35, 0.6], vineyard: [0.3, 0.5], grassland: [0.2, 0.4], meadow: [0.2, 0.4],
  farmland: [0.14, 0.28], farmyard: [0.1, 0.2], allotments: [0.12, 0.24],
  // Shorelines and soft ground, which sit *below* the vegetation around them.
  sand: [0.08, 0.18], beach: [0.06, 0.14], mud: [0.03, 0.08], wetland: [0.02, 0.07],
  // Managed green space in town: real, but nobody has to climb it.
  park: [0.1, 0.2], garden: [0.1, 0.2], grass: [0.08, 0.18], village_green: [0.08, 0.18],
  cemetery: [0.12, 0.22], recreation_ground: [0.09, 0.18], golf_course: [0.16, 0.32],
  pitch: [0.05, 0.1], playground: [0.06, 0.13],
};

/** Everything the table does not name: built or paved landuse (residential, commercial,
 * industrial, retail, railway, construction, brownfield...). These blanket entire street
 * grids, so any real height here is a kerb around every block in the city. */
const DEFAULT_BAND: readonly [number, number] = [0.06, 0.16];
/** What every kind falls back to with terrain switched off: flush with the ground. It was
 * 2-5 cm per polygon to keep overlapping polygons apart, which read as every landuse
 * polygon standing on the ground rather than being it; the landuse materials' depth pull
 * (withLanduseDepthOrder, by each polygon's level in landuseLevels.ts) now keeps them over
 * the ground mesh, and over each other, instead. */
const FLAT_BAND: readonly [number, number] = [0, 0];

/** FNV-1a over the polygon id, mapped to 0..1. Stable across rebuilds, which is what
 * stops a polygon's height (and therefore the ground under a parked car) from changing
 * every time the world streams. */
export function stableNumber(value: string): number {
  let hash = 2_166_136_261;
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 16_777_619);
  return (hash >>> 0) / 4_294_967_296;
}

/** How tall this polygon's mound stands, in metres. The single answer, used by the mesh
 * that is drawn, the profile the physics solves and the trees planted on top. */
export function areaTerrainHeight(
  area: WorldArea,
  settings: TerrainSettings = DEFAULT_TERRAIN_SETTINGS,
): number {
  const rises = settings.enabled && kindRises(area.kind, settings.reach ?? DEFAULT_TERRAIN_SETTINGS.reach);
  const band = rises ? HEIGHT_BANDS[area.kind] ?? DEFAULT_BAND : FLAT_BAND;
  const height = band[0] + stableNumber(area.id) * (band[1] - band[0]);
  return rises ? height * settings.scale : height;
}

function ringMetrics(ring: LocalPoint[]): { area: number; perimeter: number } {
  let twiceArea = 0;
  let perimeter = 0;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[previous];
    const b = ring[index];
    twiceArea += a.x * b.z - b.x * a.z;
    perimeter += hypot2(b.x - a.x, b.z - a.z);
  }
  return { area: Math.abs(twiceArea) / 2, perimeter };
}

/**
 * How far in from its own outline a polygon's slope reaches.
 *
 * The requested run (`height * slope`) is capped by `area / perimeter` — half the
 * inradius of a square, and an underestimate of the largest safe inset for anything less
 * convex. A ramp wider than the polygon can hold would fold the top face through itself;
 * capping it instead turns a small polygon into a low mound with no flat top, which is
 * what a small mound looks like anyway.
 */
export function terrainRampWidth(ring: LocalPoint[], height: number, settings: TerrainSettings): number {
  if (settings.slope <= 0 || height <= 0 || ring.length < 3) return 0;
  const { area, perimeter } = ringMetrics(ring);
  if (!(perimeter > 0)) return 0;
  return Math.min(height * settings.slope, area / perimeter);
}

/**
 * A polygon's contribution to the ground: the bounding box for a cheap reject, the ring
 * itself for the exact containment test, and the height and ramp width that describe its
 * mound.
 */
export interface TerrainClearance {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  /** Metres of inward slope at the edge; 0 is a vertical side. */
  ramp: number;
  /** The polygon's own outer ring, for the exact containment test terrainHeightAt runs
   * once a point clears the bounding box. */
  ring: LocalPoint[];
}

/**
 * Height profile of every landuse/park polygon in range. Feeds terrainHeightAt, which is
 * what roads, trees and the physics ground all use to find the surface.
 *
 * Parks are solid volumes rising from y=0 (see buildParkGeometry). Without this, any road
 * whose footprint falls inside one — extremely common, since paths run through parks and
 * residential/commercial landuse routinely blankets entire street grids — renders buried
 * inside the terrain and never appears.
 */
export function computeTerrainClearance(
  parks: WorldArea[],
  settings: TerrainSettings = DEFAULT_TERRAIN_SETTINGS,
): TerrainClearance[] {
  const job = computeTerrainClearanceJob(parks, settings);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Areas measured between two yields. */
const AREAS_PER_YIELD = 200;

function* computeTerrainClearanceJob(parks: WorldArea[], settings: TerrainSettings): Generator<void, TerrainClearance[], void> {
  const bounds: TerrainClearance[] = [];
  let measured = 0;
  for (const park of parks) {
    if ((measured += 1) % AREAS_PER_YIELD === 0) yield;
    const ring = park.rings[0];
    if (!ring || ring.length < 3) continue;
    const { minX, maxX, minZ, maxZ } = ringBounds(ring);
    if (!Number.isFinite(minX) || !Number.isFinite(minZ)) continue;
    const height = areaTerrainHeight(park, settings);
    bounds.push({ minX, maxX, minZ, maxZ, height, ramp: terrainRampWidth(ring, height, settings), ring });
  }
  return bounds;
}

/**
 * The `parks` toggle gate around `computeTerrainClearance`, pulled out so every caller
 * building a ground profile — the physics collider terrain in terminalVelocityRuntime.tsx, roads and
 * trees in threeWorld.ts, building placement in threeWorld.ts — shares the exact same
 * "landuse off means no ground" rule instead of three independent copies of the ternary
 * drifting apart. A ground the player cannot see is worse than no ground at all: with
 * landuse switched off nothing should still be climbing invisible hills.
 */
export function terrainClearanceFor(
  parksEnabled: boolean,
  parks: WorldArea[],
  settings: TerrainSettings = DEFAULT_TERRAIN_SETTINGS,
): TerrainClearance[] {
  return parksEnabled ? computeTerrainClearance(parks, settings) : [];
}

/**
 * Distance from an interior point to the nearest edge of the ring, given up as soon as it
 * is known to exceed `limit` — which is the ramp width, and is far smaller than a typical
 * polygon. That bound is what makes this affordable at the rate the physics asks for it:
 * a segment whose bounding box is already further away than the best distance so far is
 * rejected in four comparisons, so the deep interior of a 400-vertex wood costs four
 * comparisons per segment. The whole loop runs on squared distances and takes its one
 * square root at the end.
 */
function distanceToRing(ring: readonly LocalPoint[], x: number, z: number, limit: number): number {
  let best = limit;
  let bestSquared = limit * limit;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[previous];
    const b = ring[index];
    if (Math.min(a.x, b.x) - x >= best || x - Math.max(a.x, b.x) >= best) continue;
    if (Math.min(a.z, b.z) - z >= best || z - Math.max(a.z, b.z) >= best) continue;
    const squared = pointSegmentDistanceSquared(x, z, a, b);
    if (squared < bestSquared) {
      bestSquared = squared;
      best = Math.sqrt(squared);
    }
  }
  return best;
}

/** Outline edges per run in a polygon's run boxes (see clearanceRuns). */
const RING_RUN = 8;

const clearanceRunBounds = new WeakMap<TerrainClearance, Float64Array>();

/**
 * The box around each run of RING_RUN consecutive outline edges of a polygon — minX, maxX,
 * minZ, maxZ per run — or null for a ring small enough to walk outright. Edge `i` runs from
 * vertex `i - 1` (the last one, for edge 0) to vertex `i`, the order every ring loop in
 * this file walks it in, so skipping a run whose box rules it out skips exactly the edges
 * the per-edge test would have, and every answer is unchanged.
 *
 * The district-sized landuse blankets a street lies deep inside carry hundreds of vertices,
 * and the road drape asks a dozen ground questions per vertex it lays down, each of which
 * walked every edge of every one of them twice — once for containment, once for the
 * distance to the bank. Kept per clearance record, which already freezes the ring's bounds.
 */
function clearanceRuns(bounds: TerrainClearance): Float64Array | null {
  const ring = bounds.ring;
  if (ring.length <= RING_RUN * 2) return null;
  let runs = clearanceRunBounds.get(bounds);
  if (runs) return runs;
  const count = Math.ceil(ring.length / RING_RUN);
  runs = new Float64Array(count * 4);
  for (let run = 0; run < count; run += 1) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const end = Math.min(ring.length, (run + 1) * RING_RUN);
    for (let index = run * RING_RUN - 1; index < end; index += 1) {
      const point = ring[index < 0 ? ring.length - 1 : index];
      if (point.x < minX) minX = point.x;
      if (point.x > maxX) maxX = point.x;
      if (point.z < minZ) minZ = point.z;
      if (point.z > maxZ) maxZ = point.z;
    }
    runs[run * 4] = minX;
    runs[run * 4 + 1] = maxX;
    runs[run * 4 + 2] = minZ;
    runs[run * 4 + 3] = maxZ;
  }
  clearanceRunBounds.set(bounds, runs);
  return runs;
}

/** `pointInRing` against a clearance record's ring, skipping every run of edges that lies
 * wholly above or below the point: a crossing needs one end on each side of it. */
function insideClearance(bounds: TerrainClearance, x: number, z: number): boolean {
  const ring = bounds.ring;
  const runs = clearanceRuns(bounds);
  if (runs === null) {
    _probe.x = x;
    _probe.z = z;
    return pointInRing(_probe, ring);
  }
  let inside = false;
  for (let start = 0, run = 0; start < ring.length; start += RING_RUN, run += 4) {
    if (runs[run + 2] > z || runs[run + 3] <= z) continue;
    const end = Math.min(ring.length, start + RING_RUN);
    for (let index = start; index < end; index += 1) {
      // Same expression as pointInRing, so a point on an edge lands on the same side.
      const a = ring[index];
      const b = ring[index === 0 ? ring.length - 1 : index - 1];
      if (((a.z > z) !== (b.z > z))
        && x < ((b.x - a.x) * (z - a.z)) / ((b.z - a.z) || Number.EPSILON) + a.x) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/** `distanceToRing` against a clearance record's ring, skipping every run of edges whose
 * box is already further away than the best distance so far. */
function distanceToClearanceRing(bounds: TerrainClearance, x: number, z: number, limit: number): number {
  const ring = bounds.ring;
  const runs = clearanceRuns(bounds);
  if (runs === null) return distanceToRing(ring, x, z, limit);
  let best = limit;
  let bestSquared = limit * limit;
  for (let start = 0, run = 0; start < ring.length; start += RING_RUN, run += 4) {
    if (runs[run] - x >= best || x - runs[run + 1] >= best) continue;
    if (runs[run + 2] - z >= best || z - runs[run + 3] >= best) continue;
    const end = Math.min(ring.length, start + RING_RUN);
    for (let index = start; index < end; index += 1) {
      const a = ring[index === 0 ? ring.length - 1 : index - 1];
      const b = ring[index];
      if (Math.min(a.x, b.x) - x >= best || x - Math.max(a.x, b.x) >= best) continue;
      if (Math.min(a.z, b.z) - z >= best || z - Math.max(a.z, b.z) >= best) continue;
      const squared = pointSegmentDistanceSquared(x, z, a, b);
      if (squared < bestSquared) {
        bestSquared = squared;
        best = Math.sqrt(squared);
      }
    }
  }
  return best;
}

/** Whether a run of edges, grown by `ramp`, could reach the box — see clearanceRuns. */
function runMissesBox(
  runs: Float64Array | null, run: number, ramp: number,
  minX: number, maxX: number, minZ: number, maxZ: number,
): boolean {
  if (runs === null) return false;
  const at = run * 4;
  return runs[at] - ramp > maxX || runs[at + 1] + ramp < minX || runs[at + 2] - ramp > maxZ || runs[at + 3] + ramp < minZ;
}

/**
 * The shape of the bank in profile, over 0..1 of the ramp. Smoothstep rather than a
 * straight line: it leaves the ground plane and meets the flat top with zero gradient, so
 * a car crossing either end of the slope is not hit with an instantaneous change in the
 * surface it is standing on. A linear ramp puts a crease at both ends, and a crease is
 * exactly the kind of discontinuity a suspension damper amplifies into a bang.
 */
export function terrainRampProfile(t: number): number {
  const x = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

/**
 * The higher of the two banks a landuse edge actually has: the smoothstep the physics
 * solves and the chord the mesh draws through it at every TERRAIN_BANK_BANDS contour.
 *
 * They are not one surface. Four bands leave the drawn chord up to 3.5% of the mound's
 * height above the smoothstep over the lower half of the bank and the same amount below it
 * over the upper half — 4cm on a tall wood, 30cm with the height slider at maximum.
 * Anything that must stay clear of the ground everywhere (a road ribbon) has to clear
 * whichever is taller at each point: the drawn bank alone and the wheels sink into the
 * road on the upper half, the solved one alone and the bank shows through it on the lower.
 */
export function terrainBankEnvelope(t: number): number {
  const x = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const scaled = x * TERRAIN_BANK_BANDS;
  const band = Math.min(TERRAIN_BANK_BANDS - 1, Math.floor(scaled));
  const low = terrainRampProfile(band / TERRAIN_BANK_BANDS);
  const high = terrainRampProfile((band + 1) / TERRAIN_BANK_BANDS);
  return Math.max(terrainRampProfile(x), low + (high - low) * (scaled - band));
}

/**
 * Height of the terrain under a point, or 0 where it stands on the base ground plane. The
 * single answer to "what is the ground level here" — roads sit above it, trees stand on
 * it, wheels roll on it.
 *
 * The bounding box is a cheap reject; the ring test is what stops a road from climbing
 * because it clipped the *corner* of a large, irregular wood it never actually enters.
 * That over-approximation was the loudest source of unexplained metre-scale steps in the
 * world: a single L-shaped forest polygon could lift every street inside its bounding
 * box, none of which were in the wood at all.
 */
/** Shared scan body for both the plain-array and indexed lookups: walks whatever
 * iterable of candidate bounds it is given and returns the tallest one that actually
 * contains (x, z). Kept as one function so the ramp/containment logic — and its ordering,
 * which matters for the early-out below — never drifts between the two call paths. */
function tallestClearanceAt(
  x: number,
  z: number,
  candidates: Iterable<TerrainClearance>,
  // A height this point already has from another candidate list (its cell's bucket before
  // the unfiled polygons), so the early-out below prunes against it too.
  floor = 0,
  profile: (t: number) => number = terrainRampProfile,
): number {
  let height = floor;
  for (const bounds of candidates) {
    if (x < bounds.minX || x > bounds.maxX) continue;
    if (z < bounds.minZ || z > bounds.maxZ) continue;
    // A ramped polygon can never exceed its own full height, so a taller answer already
    // in hand makes the whole polygon — ring test included — skippable.
    if (bounds.height <= height) continue;
    if (!insideClearance(bounds, x, z)) continue;
    const candidate = bounds.ramp > 0
      ? bounds.height * profile(distanceToClearanceRing(bounds, x, z, bounds.ramp) / bounds.ramp)
      : bounds.height;
    if (candidate > height) height = candidate;
  }
  return height;
}

function terrainHeightAtXZ(x: number, z: number, terrain: TerrainClearance[]): number {
  return tallestClearanceAt(x, z, terrain);
}

/** Point-shaped convenience over terrainHeightAtXZ, for the callers that already hold a
 * LocalPoint. The physics ground calls the coordinate form directly — it asks a couple of
 * hundred times a tick, and a literal per query is a literal per query. */
export function terrainHeightAt(point: LocalPoint, terrain: TerrainClearance[]): number {
  return terrainHeightAtXZ(point.x, point.z, terrain);
}

const _probe: LocalPoint = { x: 0, z: 0 };

/**
 * Uniform grid over `terrain`'s polygons, built once per snapshot and queried many times
 * (backlog item 3: "spatial indexes for terrain"). `terrainHeightAtXZ` is a full linear
 * scan of every polygon in range regardless of where (x, z) actually is, and it is called
 * per road point, per tree/object placement during a world build, and per physics tick at
 * runtime — hundreds to tens of thousands of calls against an array that can hold roughly
 * a thousand park/landuse polygons. A polygon is filed into every cell its bounding box
 * overlaps, so a query only rescans the polygons whose box could plausibly contain the
 * point, not the whole set. `cellSize` of 40m keeps most park/landuse polygons (rarely
 * larger than a city block) inside one or a small handful of cells.
 */
export interface TerrainIndex {
  cellSize: number;
  /**
   * Buckets keyed by a flat integer cell id rather than a `"cx,cz"` string. The physics
   * ground asks a couple of hundred of these per tick and a world build tens of
   * thousands, and a string key means allocating (and hashing) a fresh string on every
   * one of them — garbage produced at frame rate, for a number that was already a
   * number. spatialGrid.ts made the same call for the same reason; this is that key
   * scheme, not a second one.
   */
  cells: Map<number, TerrainClearance[]>;
  /** Cell coordinates of the index's own extent, and the row stride keys are built from.
   * A query outside this range cannot hit any polygon, and — because a flat key wraps
   * rows into each other — must not be allowed to build a key at all: `(cx: -1, cz: 1)`
   * and `(cx: columns - 1, cz: 0)` would otherwise share one bucket and report a polygon
   * a kilometre away as underfoot. Range-checking first is both the correctness guard
   * and the fastest possible answer for the many queries that land off the data. */
  minCellX: number;
  minCellZ: number;
  columns: number;
  rows: number;
  /** Polygons whose bounding box spans more cells than `MAX_CELLS_PER_POLYGON`, checked
   * against every query instead of being copied into thousands of buckets. A single
   * district-sized landuse polygon (they exist: residential blankets whole street grids)
   * would otherwise cost more to file than the linear scan this index replaces. */
  everywhere: TerrainClearance[];
  /**
   * The real ground under the relief, or null for the flat world. Every query that answers
   * "how high is the ground here" (terrainHeightAtXZIndexed and its envelope) adds it, so
   * whatever stands on the ground — trees, props, buildings, a wheel — stands on the hill
   * without knowing there is one. The `Relief` queries leave it out, for the road profile
   * builder, whose slope limiter and grade separation are about height over the ground
   * rather than height above the sea (see roadElevationProfile.ts).
   */
  elevation: ElevationSampler | null;
}

const TERRAIN_INDEX_DEFAULT_CELL_SIZE = 40;

/** See `TerrainIndex.everywhere`. 48 cells is ~a 280m square at the default cell size —
 * larger than any park or landuse polygon that benefits from being filed at all. */
const MAX_CELLS_PER_POLYGON = 48;

/** A polygon with a non-finite bound cannot be filed: `Math.floor(Infinity)` is
 * `Infinity`, and the fill loop below would never terminate. `computeTerrainClearance`
 * already drops these, so this is a guard against a hand-built profile rather than a
 * case the world produces. */
function hasFiniteBounds(bounds: TerrainClearance): boolean {
  return Number.isFinite(bounds.minX) && Number.isFinite(bounds.maxX)
    && Number.isFinite(bounds.minZ) && Number.isFinite(bounds.maxZ);
}

export function buildTerrainIndex(
  terrain: readonly TerrainClearance[],
  cellSize = TERRAIN_INDEX_DEFAULT_CELL_SIZE,
  elevation: ElevationSampler | null = null,
): TerrainIndex {
  const cells = new Map<number, TerrainClearance[]>();
  const everywhere: TerrainClearance[] = [];

  // First pass fixes the extent, so the second can key every cell off one origin.
  let minCellX = 0;
  let minCellZ = 0;
  let maxCellX = -1;
  let maxCellZ = -1;
  let first = true;
  for (const bounds of terrain) {
    if (!hasFiniteBounds(bounds)) continue;
    const loX = Math.floor(bounds.minX / cellSize);
    const hiX = Math.floor(bounds.maxX / cellSize);
    const loZ = Math.floor(bounds.minZ / cellSize);
    const hiZ = Math.floor(bounds.maxZ / cellSize);
    if (first) {
      minCellX = loX; maxCellX = hiX; minCellZ = loZ; maxCellZ = hiZ;
      first = false;
      continue;
    }
    if (loX < minCellX) minCellX = loX;
    if (hiX > maxCellX) maxCellX = hiX;
    if (loZ < minCellZ) minCellZ = loZ;
    if (hiZ > maxCellZ) maxCellZ = hiZ;
  }

  const columns = Math.max(0, maxCellX - minCellX + 1);
  const rows = Math.max(0, maxCellZ - minCellZ + 1);
  const keyAt = (cx: number, cz: number) => (cz - minCellZ) * columns + (cx - minCellX);

  for (const bounds of terrain) {
    if (!hasFiniteBounds(bounds)) continue;
    const loX = Math.floor(bounds.minX / cellSize);
    const hiX = Math.floor(bounds.maxX / cellSize);
    const loZ = Math.floor(bounds.minZ / cellSize);
    const hiZ = Math.floor(bounds.maxZ / cellSize);
    if ((hiX - loX + 1) * (hiZ - loZ + 1) > MAX_CELLS_PER_POLYGON) {
      everywhere.push(bounds);
      continue;
    }
    for (let cz = loZ; cz <= hiZ; cz += 1) {
      for (let cx = loX; cx <= hiX; cx += 1) {
        const key = keyAt(cx, cz);
        const bucket = cells.get(key);
        if (bucket) bucket.push(bounds);
        else cells.set(key, [bounds]);
      }
    }
  }

  return { cellSize, cells, minCellX, minCellZ, columns, rows, everywhere, elevation };
}

/**
 * The ground both the renderer and the physics stand on, built from one snapshot under one
 * set of settings: the landuse relief behind the `parks` gate, over the snapshot's real
 * elevation at the settings' scale. The one constructor for it, so the two cannot be handed
 * grounds that differ by whether someone remembered the elevation.
 */
export function buildGroundIndex(
  parksEnabled: boolean,
  data: { parks: WorldArea[]; elevation?: WorldElevation },
  settings: TerrainSettings = DEFAULT_TERRAIN_SETTINGS,
): TerrainIndex {
  const job = buildGroundIndexJob(parksEnabled, data, settings);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** The last ground built of a snapshot's landuse. The physics and the renderer each ask for
 * theirs as a snapshot comes in, under the same settings: the second was the same work over
 * again, in a frame that had the first one's to do as well. */
const lastGrounds = new WeakMap<readonly WorldArea[], { key: string; elevation: WorldElevation | undefined; index: TerrainIndex }>();

/** `buildGroundIndex` in slices. */
export function* buildGroundIndexJob(
  parksEnabled: boolean,
  data: { parks: WorldArea[]; elevation?: WorldElevation },
  settings: TerrainSettings = DEFAULT_TERRAIN_SETTINGS,
): Generator<void, TerrainIndex, void> {
  const key = `${parksEnabled}:${JSON.stringify(settings)}`;
  const last = lastGrounds.get(data.parks);
  if (last && last.key === key && last.elevation === data.elevation) return last.index;
  const terrain = parksEnabled ? yield* computeTerrainClearanceJob(data.parks, settings) : [];
  yield;
  const index = buildTerrainIndex(
    terrain,
    TERRAIN_INDEX_DEFAULT_CELL_SIZE,
    elevationSamplerFor(data.elevation, settings.elevation ?? DEFAULT_TERRAIN_SETTINGS.elevation),
  );
  lastGrounds.set(data.parks, { key, elevation: data.elevation, index });
  return index;
}

/** The real ground under (x, z), without the relief over it: 0 in the flat world. */
export function elevationAtXZ(x: number, z: number, index: TerrainIndex): number {
  return index.elevation ? index.elevation.heightAt(x, z) : 0;
}

/**
 * Candidate polygons whose bounding box could cover `(x, z)`: the query cell's own
 * bucket plus the oversized polygons that were never filed. Exported so a caller (and
 * the index's own regression test) can measure how much of the set a query actually
 * rescans without depending on how a cell key is built.
 */
export function terrainIndexCandidatesAt(
  x: number,
  z: number,
  index: TerrainIndex,
): readonly TerrainClearance[] {
  const cx = Math.floor(x / index.cellSize) - index.minCellX;
  const cz = Math.floor(z / index.cellSize) - index.minCellZ;
  if (cx < 0 || cx >= index.columns || cz < 0 || cz >= index.rows) return index.everywhere;
  const bucket = index.cells.get(cz * index.columns + cx);
  if (!bucket) return index.everywhere;
  if (index.everywhere.length === 0) return bucket;
  return [...bucket, ...index.everywhere];
}

/** The ground under (x, z): the relief over the real elevation. Indexed equivalent of
 * `terrainHeightAtXZ` plus `elevationAtXZ`. */
export function terrainHeightAtXZIndexed(x: number, z: number, index: TerrainIndex): number {
  const relief = terrainReliefAtXZIndexed(x, z, index);
  return index.elevation ? relief + index.elevation.heightAt(x, z) : relief;
}

/** Indexed equivalent of `terrainHeightAtXZ`, the relief alone: 0 (bare ground) for a query
 * cell that holds no polygon at all, without touching the rest of the set. */
export function terrainReliefAtXZIndexed(x: number, z: number, index: TerrainIndex): number {
  const cx = Math.floor(x / index.cellSize) - index.minCellX;
  const cz = Math.floor(z / index.cellSize) - index.minCellZ;
  // Off the index entirely: only an unfileable polygon can still be underfoot. Skipping
  // the map lookup here is what makes a query outside the built world nearly free.
  if (cx < 0 || cx >= index.columns || cz < 0 || cz >= index.rows) {
    return index.everywhere.length === 0 ? 0 : tallestClearanceAt(x, z, everywhereAt(x, z, index));
  }
  const bucket = index.cells.get(cz * index.columns + cx);
  const height = bucket ? tallestClearanceAt(x, z, bucket) : 0;
  if (index.everywhere.length === 0) return height;
  return Math.max(height, tallestClearanceAt(x, z, everywhereAt(x, z, index)));
}

/** Point-shaped convenience over `terrainHeightAtXZIndexed`, mirroring `terrainHeightAt`. */
export function terrainHeightAtIndexed(point: LocalPoint, index: TerrainIndex): number {
  return terrainHeightAtXZIndexed(point.x, point.z, index);
}

/** Point-shaped convenience over `terrainReliefAtXZIndexed`. */
export function terrainReliefAtIndexed(point: LocalPoint, index: TerrainIndex): number {
  return terrainReliefAtXZIndexed(point.x, point.z, index);
}

/** The ground under (x, z) from either form of the profile: a bare clearance list (the flat
 * world's relief alone, as fixtures and older callers hold it) or an index, which carries
 * the elevation too. */
function groundAtXZ(x: number, z: number, terrain: readonly TerrainClearance[] | TerrainIndex): number {
  return isTerrainIndex(terrain) ? terrainHeightAtXZIndexed(x, z, terrain) : tallestClearanceAt(x, z, terrain);
}

function isTerrainIndex(terrain: readonly TerrainClearance[] | TerrainIndex): terrain is TerrainIndex {
  return !Array.isArray(terrain);
}

/**
 * Where a footprint stands: `base`, the ground at its centroid, which every piece of the
 * building is placed on; and `low`, the lowest ground under any corner of it. On a slope the
 * two differ, and the building's walls are carried down to `low` as a plinth, so its
 * downhill side stands on the ground rather than over it.
 */
export function footprintGround(
  ring: readonly LocalPoint[],
  centroid: LocalPoint,
  terrain: readonly TerrainClearance[] | TerrainIndex,
): { base: number; low: number } {
  const base = groundAtXZ(centroid.x, centroid.z, terrain);
  let low = base;
  for (const point of ring) {
    const ground = groundAtXZ(point.x, point.z, terrain);
    if (ground < low) low = ground;
  }
  return { base, low };
}

/**
 * The ground something lying on the terrain has to clear at `(x, z)`: the drawn bank or the
 * solved one, whichever stands higher (see terrainBankEnvelope). The indexed counterpart of
 * `terrainHeightAtXZIndexed`, and never below it.
 */
export function terrainEnvelopeHeightAtXZIndexed(x: number, z: number, index: TerrainIndex): number {
  const relief = terrainReliefEnvelopeAtXZIndexed(x, z, index);
  return index.elevation ? relief + index.elevation.heightAt(x, z) : relief;
}

/** `terrainEnvelopeHeightAtXZIndexed` without the real elevation under it. */
export function terrainReliefEnvelopeAtXZIndexed(x: number, z: number, index: TerrainIndex): number {
  const cx = Math.floor(x / index.cellSize) - index.minCellX;
  const cz = Math.floor(z / index.cellSize) - index.minCellZ;
  let height = 0;
  if (cx >= 0 && cx < index.columns && cz >= 0 && cz < index.rows) {
    const bucket = index.cells.get(cz * index.columns + cx);
    if (bucket) height = tallestClearanceAt(x, z, bucket, height, terrainBankEnvelope);
  }
  if (index.everywhere.length === 0) return height;
  return tallestClearanceAt(x, z, everywhereAt(x, z, index), height, terrainBankEnvelope);
}

/**
 * Depths into a mound, as fractions of its ramp, at which a road crossing the bank gets a
 * vertex. Up to the half-way contour these are exactly the mesh's own band contours,
 * because there the drawn chord is the taller surface (terrainBankEnvelope) and it is
 * linear between them, so a road vertex on each one follows it exactly. Past half way the
 * smoothstep is the taller one and it is concave, so the chord between two road vertices
 * falls below it; these are spaced so that shortfall stays under 0.35% of the mound's
 * height — 4mm on the tallest wood.
 */
export const DRAPE_RAMP_LEVELS: readonly number[] = [0, 0.25, 0.5, 0.62, 0.72, 0.8, 0.87, 0.93, 1];

/** The mesh's band contours alone, for a mound low enough that the smoothstep's bulge over
 * them (3.5% of its height) is already inside the drape's tolerance — most built landuse. */
const DRAPE_BAND_LEVELS: readonly number[] = Array.from(
  { length: TERRAIN_BANK_BANDS + 1 },
  (_, band) => band / TERRAIN_BANK_BANDS,
);

/** Foot and top only, for a mound so low (the lowest wetland and mud, anything with terrain
 * switched off or the height slider well below 1) that even a single straight ramp misses
 * its bank by less than the tolerance. */
const DRAPE_EDGE_LEVELS: readonly number[] = [0, 1];

/** How far below the bank, in metres, a road may dip between two of its vertices before
 * the level sets above are refined. Every level is a vertex on every line of every road
 * that crosses the bank, so this is what keeps a city of residential blankets — every one
 * of them a few centimetres high — from paying for woods' worth of vertices. */
const DRAPE_LEVEL_TOLERANCE = 0.004;

/** The level set a mound of this height needs, by the worst gap each one leaves between
 * its own chord and the bank (9.6% of the height for one straight ramp, 3.5% for the band
 * contours). */
function drapeLevelsFor(height: number): readonly number[] {
  if (height * 0.096 <= DRAPE_LEVEL_TOLERANCE) return DRAPE_EDGE_LEVELS;
  if (height * 0.035 <= DRAPE_LEVEL_TOLERANCE) return DRAPE_BAND_LEVELS;
  return DRAPE_RAMP_LEVELS;
}

/**
 * The depth into a bank, as a fraction of its ramp, at which terrainBankEnvelope reaches
 * `y` (a fraction of the mound's height). Over the lower half of the bank the drawn chord
 * is the taller surface and it is linear per band; over the upper half the smoothstep is,
 * and it has a closed-form inverse.
 */
export function terrainBankEnvelopeDepth(y: number): number {
  if (!(y > 0)) return 0;
  if (y >= 1) return 1;
  if (y <= terrainRampProfile(0.5)) {
    for (let band = 0; band < TERRAIN_BANK_BANDS; band += 1) {
      const low = terrainRampProfile(band / TERRAIN_BANK_BANDS);
      const high = terrainRampProfile((band + 1) / TERRAIN_BANK_BANDS);
      if (y <= high) return (band + (y - low) / (high - low)) / TERRAIN_BANK_BANDS;
    }
  }
  return 0.5 - Math.sin(Math.asin(1 - 2 * y) / 3);
}

/**
 * How far in from a mound's own outline, in metres, the two lines lie that a surface over
 * it creases along: where the bank comes up under a surface standing at `floor` over the
 * plane, and where it reaches the mound's flat top. Each is the outline moved in by that
 * much. Between the two the bank is a smooth curve, which whatever is cut along them still
 * has to follow by its own means (roads/roadSurfaceMesh.ts splits its triangles there); the
 * drape's own nine levels to a bank, as lines to cut a whole surface along, were most of
 * what cutting it cost.
 */
export function terrainContourDepths(bounds: TerrainClearance, floor: number): number[] {
  if (!(bounds.height > 0) || bounds.height <= floor) return [];
  if (!(bounds.ramp > 0)) return [0];
  const foot = floor > 0 ? terrainBankEnvelopeDepth(floor / bounds.height) * bounds.ramp : 0;
  return bounds.ramp - foot < 0.02 ? [foot] : [foot, bounds.ramp];
}

/** Scratch for a polygon's level set with the floor contour added (see terrainBreaksAmong),
 * refilled per polygon so the search allocates nothing. */
const floorLevels: number[] = [];

/** The levels a mound of this height needs, plus the one at which its bank reaches `floor`
 * when it does. */
function drapeLevelsAbove(height: number, floor: number): readonly number[] {
  const levels = drapeLevelsFor(height);
  if (!(floor > 0) || floor >= height) return levels;
  floorLevels.length = 0;
  for (const level of levels) floorLevels.push(level);
  floorLevels.push(terrainBankEnvelopeDepth(floor / height));
  return floorLevels;
}

/** A vertical-sided mound (ramp 0, the slope slider at its minimum) steps rather than
 * slopes, so the break is a pair of vertices this far either side of the outline. */
const STEP_BREAK_OFFSET = 0.06;

const ringWindings = new WeakMap<TerrainClearance, 1 | -1>();

/** `ringWinding`, once per polygon for the life of its clearance record — the break search
 * needs it per polygon per road segment, and it is a full pass over the ring. */
function clearanceWinding(bounds: TerrainClearance): 1 | -1 {
  let winding = ringWindings.get(bounds);
  if (winding === undefined) {
    winding = ringWinding(bounds.ring);
    ringWindings.set(bounds, winding);
  }
  return winding;
}

/** Scratch for the box query below. A polygon is filed in every cell its box overlaps, so
 * a segment spanning several cells meets it several times; the set is what stops it being
 * scanned once per cell. Module-level and cleared per call, so the query allocates nothing. */
const boxCandidates: TerrainClearance[] = [];
const boxCandidatesSeen = new Set<TerrainClearance>();

/**
 * Polygons whose bounding box overlaps the box, each once — the box counterpart of
 * `terrainIndexCandidatesAt`. The array is reused by the next call, so a caller that keeps
 * it has to copy it.
 *
 * Filtered on the boxes rather than handed back cell by cell, which is the point of asking
 * once for a whole road segment: the unfiled polygons are hundreds of district-sized
 * blankets on a real snapshot, and a drape that let every one of its ground queries rescan
 * them spent most of the road build doing it.
 */
export function terrainIndexCandidatesInBox(
  minX: number, maxX: number, minZ: number, maxZ: number,
  index: TerrainIndex,
): readonly TerrainClearance[] {
  boxCandidates.length = 0;
  // Clamped to the index's own extent before any key is built: a flat key outside it wraps
  // onto another row's bucket, which the overlap test below would only reject after
  // scanning it, and a box hanging far off the data would walk cells that do not exist.
  const loX = Math.max(0, Math.floor(minX / index.cellSize) - index.minCellX);
  const hiX = Math.min(index.columns - 1, Math.floor(maxX / index.cellSize) - index.minCellX);
  const loZ = Math.max(0, Math.floor(minZ / index.cellSize) - index.minCellZ);
  const hiZ = Math.min(index.rows - 1, Math.floor(maxZ / index.cellSize) - index.minCellZ);
  if (loX === hiX && loZ === hiZ) {
    // One cell, which most road segments fit in, cannot hand back a polygon twice.
    const bucket = index.cells.get(loZ * index.columns + loX);
    if (bucket) {
      for (const bounds of bucket) {
        if (boxesOverlap(bounds, minX, maxX, minZ, maxZ)) boxCandidates.push(bounds);
      }
    }
  } else {
    boxCandidatesSeen.clear();
    for (let cz = loZ; cz <= hiZ; cz += 1) {
      for (let cx = loX; cx <= hiX; cx += 1) {
        const bucket = index.cells.get(cz * index.columns + cx);
        if (!bucket) continue;
        for (const bounds of bucket) {
          if (!boxesOverlap(bounds, minX, maxX, minZ, maxZ) || boxCandidatesSeen.has(bounds)) continue;
          boxCandidatesSeen.add(bounds);
          boxCandidates.push(bounds);
        }
      }
    }
  }
  if (index.everywhere.length > 0) pushEverywhereInBox(minX, maxX, minZ, maxZ, everywhereGrid(index));
  return boxCandidates;
}

/**
 * A number that differs when the relief over the box does: every polygon whose bounding
 * box overlaps it, by its box, height, ramp and ring size, summed so the order the index
 * happens to hand them back in does not matter. For whatever is cut on the relief once and
 * kept while the relief under it stays as it was (roadSurfaceMesh.ts): two snapshots of
 * one place file the same polygons under a tile that neither's edge crosses.
 */
export function terrainSignatureInBox(minX: number, maxX: number, minZ: number, maxZ: number, index: TerrainIndex): number {
  let sum = 0;
  for (const bounds of terrainIndexCandidatesInBox(minX, maxX, minZ, maxZ, index)) {
    let hash = 2_166_136_261;
    for (const value of [bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ, bounds.height, bounds.ramp, bounds.ring.length]) {
      hash = Math.imul(hash ^ (Math.round(value * 1000) | 0), 16_777_619) >>> 0;
    }
    sum = (sum + hash) >>> 0;
  }
  return sum;
}

/** Width of an `everywhereGrid` cell, in the index's own cells. */
const EVERYWHERE_CELL_SPAN = 8;

interface EverywhereGrid {
  cellSize: number;
  minCellX: number;
  minCellZ: number;
  columns: number;
  rows: number;
  cells: (TerrainClearance[] | undefined)[];
}

const everywhereGrids = new WeakMap<TerrainIndex, EverywhereGrid>();

/**
 * A coarse grid over the index's unfiled polygons, built the first time a box query needs
 * it. A real snapshot has hundreds of them — district-sized blankets too big for the fine
 * grid — and a road drape asks for the polygons under every one of its segments, so testing
 * each of them against each segment's box was most of what the query cost.
 */
function everywhereGrid(index: TerrainIndex): EverywhereGrid {
  let grid = everywhereGrids.get(index);
  if (grid) return grid;
  const cellSize = index.cellSize * EVERYWHERE_CELL_SPAN;
  let minCellX = Infinity;
  let minCellZ = Infinity;
  let maxCellX = -Infinity;
  let maxCellZ = -Infinity;
  for (const bounds of index.everywhere) {
    minCellX = Math.min(minCellX, Math.floor(bounds.minX / cellSize));
    minCellZ = Math.min(minCellZ, Math.floor(bounds.minZ / cellSize));
    maxCellX = Math.max(maxCellX, Math.floor(bounds.maxX / cellSize));
    maxCellZ = Math.max(maxCellZ, Math.floor(bounds.maxZ / cellSize));
  }
  const columns = Number.isFinite(minCellX) ? maxCellX - minCellX + 1 : 0;
  const rows = Number.isFinite(minCellZ) ? maxCellZ - minCellZ + 1 : 0;
  const cells: (TerrainClearance[] | undefined)[] = new Array(columns * rows);
  for (const bounds of index.everywhere) {
    const hiX = Math.floor(bounds.maxX / cellSize) - minCellX;
    const hiZ = Math.floor(bounds.maxZ / cellSize) - minCellZ;
    for (let cz = Math.floor(bounds.minZ / cellSize) - minCellZ; cz <= hiZ; cz += 1) {
      for (let cx = Math.floor(bounds.minX / cellSize) - minCellX; cx <= hiX; cx += 1) {
        const key = cz * columns + cx;
        (cells[key] ??= []).push(bounds);
      }
    }
  }
  grid = { cellSize, minCellX, minCellZ, columns, rows, cells };
  everywhereGrids.set(index, grid);
  return grid;
}

const NOTHING_UNFILED: readonly TerrainClearance[] = [];

/** The unfiled polygons whose box could hold (x, z): its coarse cell's share of them. A
 * ground query used to test every one, hundreds on a real snapshot, which made sampling
 * the shore of one big lake for its water level cost tens of milliseconds. */
function everywhereAt(x: number, z: number, index: TerrainIndex): readonly TerrainClearance[] {
  const grid = everywhereGrid(index);
  const cx = Math.floor(x / grid.cellSize) - grid.minCellX;
  const cz = Math.floor(z / grid.cellSize) - grid.minCellZ;
  // Range-checked before the key is built, like every other flat key here.
  if (cx < 0 || cx >= grid.columns || cz < 0 || cz >= grid.rows) return NOTHING_UNFILED;
  return grid.cells[cz * grid.columns + cx] ?? NOTHING_UNFILED;
}

/** Appends the unfiled polygons whose box overlaps the query box to `boxCandidates`, each
 * once: a polygon spanning several of the cells the box covers is reported only from the
 * first of them, which needs no set to remember it by. */
function pushEverywhereInBox(minX: number, maxX: number, minZ: number, maxZ: number, grid: EverywhereGrid): void {
  const { cellSize, minCellX, minCellZ, columns, rows, cells } = grid;
  // Clamped to the grid's own extent before any key is built, for the same reason as the
  // fine grid's: a flat key outside it wraps onto another row.
  const loX = Math.max(0, Math.floor(minX / cellSize) - minCellX);
  const hiX = Math.min(columns - 1, Math.floor(maxX / cellSize) - minCellX);
  const loZ = Math.max(0, Math.floor(minZ / cellSize) - minCellZ);
  const hiZ = Math.min(rows - 1, Math.floor(maxZ / cellSize) - minCellZ);
  for (let cz = loZ; cz <= hiZ; cz += 1) {
    for (let cx = loX; cx <= hiX; cx += 1) {
      const bucket = cells[cz * columns + cx];
      if (!bucket) continue;
      for (const bounds of bucket) {
        if (!boxesOverlap(bounds, minX, maxX, minZ, maxZ)) continue;
        const firstX = Math.max(loX, Math.floor(bounds.minX / cellSize) - minCellX);
        const firstZ = Math.max(loZ, Math.floor(bounds.minZ / cellSize) - minCellZ);
        if (cx === firstX && cz === firstZ) boxCandidates.push(bounds);
      }
    }
  }
}

function boxesOverlap(bounds: TerrainClearance, minX: number, maxX: number, minZ: number, maxZ: number): boolean {
  return bounds.maxX >= minX && bounds.minX <= maxX && bounds.maxZ >= minZ && bounds.minZ <= maxZ;
}

/**
 * Splits the polygons a box could touch (`terrainIndexCandidatesInBox`) into the ones whose
 * bank reaches into the box, appended to `near`, and the ones that are flat across all of
 * it. Returns the tallest of the flat ones the box lies inside — the ground everywhere in
 * the box stands at least that high.
 *
 * A polygon none of whose edges comes within its ramp of the box is either all plateau or
 * all absent there, which one point-in-ring test settles for the whole box instead of one
 * per question. That is most of them: a street is nearly always somewhere deep inside a
 * residential blanket, and its bank is somewhere else. Only `near` can put a contour under
 * the box, so it is also all the break search has to look at.
 */
export function settleTerrainInBox(
  minX: number, maxX: number, minZ: number, maxZ: number,
  candidates: readonly TerrainClearance[],
  near: TerrainClearance[],
): number {
  let flat = 0;
  for (const bounds of candidates) {
    if (!(bounds.height > 0)) continue;
    const ring = bounds.ring;
    const ramp = bounds.ramp;
    const runs = clearanceRuns(bounds);
    let reaches = false;
    for (let start = 0, run = 0; start < ring.length && !reaches; start += RING_RUN, run += 1) {
      if (runMissesBox(runs, run, ramp, minX, maxX, minZ, maxZ)) continue;
      const end = Math.min(ring.length, start + RING_RUN);
      for (let vertex = start; vertex < end; vertex += 1) {
        const p = ring[vertex === 0 ? ring.length - 1 : vertex - 1];
        const q = ring[vertex];
        if (Math.min(p.x, q.x) - ramp > maxX || Math.max(p.x, q.x) + ramp < minX) continue;
        if (Math.min(p.z, q.z) - ramp > maxZ || Math.max(p.z, q.z) + ramp < minZ) continue;
        reaches = true;
        break;
      }
    }
    if (reaches) {
      near.push(bounds);
      continue;
    }
    if (bounds.height <= flat) continue;
    // No edge crosses the box, so every point of it is on the same side of the ring.
    if (insideClearance(bounds, (minX + maxX) / 2, (minZ + maxZ) / 2)) flat = bounds.height;
  }
  return flat;
}

/**
 * `terrainEnvelopeHeightAtXZIndexed` over polygons the caller has already narrowed to a
 * box around `(x, z)` (see settleTerrainInBox), never below `floor`. A road drape asks a
 * dozen times per vertex within a few metres of one segment, and finding the polygons once
 * per segment instead of once per question is most of what keeps it inside the road
 * build's slice.
 */
export function terrainEnvelopeHeightAmong(
  x: number, z: number,
  candidates: readonly TerrainClearance[],
  floor = 0,
): number {
  return tallestClearanceAt(x, z, candidates, floor, terrainBankEnvelope);
}

/**
 * Where along the segment `a→b` the ground under a road of this half-width changes slope,
 * as parameters in (0, 1) appended to `out` — unsorted, and with near-duplicates for the
 * caller to merge.
 *
 * A road sampled only at its own vertices interpolates straight through whatever lies
 * between them: a two-point street across a wood ran through the bank, and the slope
 * limiter that used to paper over single-vertex spikes lifted a ribbon three quarters of a
 * metre over the ground the wheels were on. The ground under a straight line is piecewise
 * smooth, and the pieces meet where the line crosses one of a mound's contours, so those
 * crossings are the vertices it needs.
 *
 * Each nearby ring edge is treated as a straight bank: depth into the polygon grows
 * linearly along the line, so the line meets the contour at `level * ramp` at one solvable
 * parameter, which counts if its foot lands on the edge itself. That covers a line
 * crossing the outline, a line running up a bank without ever crossing it, and both kerbs
 * as well as the centreline (`halfWidth` either side), since the ribbon has to clear all
 * three. A reflex corner is the one place depth is measured to a point instead of an edge,
 * so its contours are arcs; those crossings are solved as circles. Without them a road
 * climbing out of the wedge behind such a corner had no vertex between the bank and a
 * plateau-top vertex twenty metres on, and cut a chord through the top of the slope.
 *
 * `floor` adds the contour at which the bank reaches that height. A road stands on its own
 * class base until the bank it climbs rises past it, and the corner where the two meet is
 * a bend of the road's surface that no contour of the mound's own is on: the chord across
 * it stood a road five centimetres over the foot of every bank it climbed.
 */
export function terrainBreaksAlongSegment(
  ax: number, az: number, bx: number, bz: number,
  halfWidth: number,
  index: TerrainIndex,
  out: number[],
  floor = 0,
): void {
  const length = hypot2(bx - ax, bz - az);
  if (!(length > 1e-6)) return;
  const spreadX = Math.abs((bz - az) / length) * Math.abs(halfWidth);
  const spreadZ = Math.abs((bx - ax) / length) * Math.abs(halfWidth);
  const candidates = terrainIndexCandidatesInBox(
    Math.min(ax, bx) - spreadX, Math.max(ax, bx) + spreadX,
    Math.min(az, bz) - spreadZ, Math.max(az, bz) + spreadZ,
    index,
  );
  terrainBreaksAmong(ax, az, bx, bz, halfWidth, candidates, out, floor);
}

/** `terrainBreaksAlongSegment` over a candidate list the caller already holds, which may
 * be wider than this segment needs (see terrainEnvelopeHeightAmong). */
export function terrainBreaksAmong(
  ax: number, az: number, bx: number, bz: number,
  halfWidth: number,
  candidates: readonly TerrainClearance[],
  out: number[],
  floor = 0,
): void {
  const dx = bx - ax;
  const dz = bz - az;
  const length = hypot2(dx, dz);
  if (!(length > 1e-6)) return;
  const nx = -dz / length;
  const nz = dx / length;
  const reach = Math.abs(halfWidth);
  const spreadX = Math.abs(nx) * reach;
  const spreadZ = Math.abs(nz) * reach;
  const minX = Math.min(ax, bx) - spreadX;
  const maxX = Math.max(ax, bx) + spreadX;
  const minZ = Math.min(az, bz) - spreadZ;
  const maxZ = Math.max(az, bz) + spreadZ;
  const lines = reach > 0 ? 3 : 1;

  for (const bounds of candidates) {
    if (!(bounds.height > 0)) continue;
    if (bounds.maxX < minX || bounds.minX > maxX || bounds.maxZ < minZ || bounds.minZ > maxZ) continue;
    const ring = bounds.ring;
    const ramp = bounds.ramp;
    const winding = clearanceWinding(bounds);
    const levels = drapeLevelsAbove(bounds.height, floor);
    const runs = clearanceRuns(bounds);
    for (let start = 0, run = 0; start < ring.length; start += RING_RUN, run += 1) {
      if (runMissesBox(runs, run, ramp, minX, maxX, minZ, maxZ)) continue;
      const runEnd = Math.min(ring.length, start + RING_RUN);
      for (let vertex = start; vertex < runEnd; vertex += 1) {
        const p = ring[vertex === 0 ? ring.length - 1 : vertex - 1];
        const q = ring[vertex];
        // Every contour of this edge lies within `ramp` of it, so an edge whose box grown by
        // that misses the road's swept box cannot put one under the road.
        if (Math.min(p.x, q.x) - ramp > maxX || Math.max(p.x, q.x) + ramp < minX) continue;
        if (Math.min(p.z, q.z) - ramp > maxZ || Math.max(p.z, q.z) + ramp < minZ) continue;
        const ex = q.x - p.x;
        const ez = q.z - p.z;
        const edgeLength = hypot2(ex, ez);
        if (!(edgeLength > 1e-9)) continue;
        const ux = ex / edgeLength;
        const uz = ez / edgeLength;
        if (ramp > 0) {
          // The next vertex that is not `q` again: rings often repeat their first point as
          // their last, and the zero-length edge that leaves would hide the corner there.
          let after = (vertex + 1) % ring.length;
          for (let guard = 0; guard < ring.length && ring[after].x === q.x && ring[after].z === q.z; guard += 1) {
            after = (after + 1) % ring.length;
          }
          const r = ring[after];
          // The ring turning away from its own inside at `q` is a reflex corner; toward it, a
          // convex one.
          const turn = winding * (ex * (r.z - q.z) - ez * (r.x - q.x));
          for (let line = 0; line < lines; line += 1) {
            const offset = line === 0 ? 0 : line === 1 ? reach : -reach;
            if (turn < 0) pushCornerBreaks(ax + nx * offset, az + nz * offset, dx, dz, q, ux, uz, r, ramp, levels, out);
            else if (turn > 0) pushRidgeBreak(ax + nx * offset, az + nz * offset, dx, dz, q, ux, uz, r, winding, ramp, out);
          }
        }
        // Depth gained over the whole segment. A line parallel to the edge never changes
        // depth against it, so this edge has no contour to cross.
        const gain = winding * (ux * dz - uz * dx);
        if (Math.abs(gain) < 1e-9) continue;
        for (let line = 0; line < lines; line += 1) {
          const offset = line === 0 ? 0 : line === 1 ? reach : -reach;
          const sx = ax + nx * offset;
          const sz = az + nz * offset;
          const startDepth = winding * (ux * (sz - p.z) - uz * (sx - p.x));
          const endDepth = startDepth + gain;
          if (Math.max(startDepth, endDepth) < 0) continue;
          if (Math.min(startDepth, endDepth) > ramp) continue;
          if (ramp > 0) {
            for (const level of levels) {
              pushBreak((level * ramp - startDepth) / gain, sx, sz, dx, dz, p, ux, uz, edgeLength, 0, out);
            }
          } else {
            const t = -startDepth / gain;
            const spread = STEP_BREAK_OFFSET / length;
            pushBreak(t, sx, sz, dx, dz, p, ux, uz, edgeLength, -spread, out);
            pushBreak(t, sx, sz, dx, dz, p, ux, uz, edgeLength, spread, out);
          }
        }
      }
    }
  }
}

/**
 * Crossings of the line `s + t·d` with the arcs a reflex corner `q` draws its contours as,
 * kept where the crossing lies in the wedge `q` is the nearest part of the ring for — past
 * the end of the edge arriving along `(ux, uz)` and before the start of the one leaving
 * for `r`. Outside that wedge an edge is nearer, and its own straight contours apply.
 */
function pushCornerBreaks(
  sx: number, sz: number, dx: number, dz: number,
  q: LocalPoint, ux: number, uz: number, r: LocalPoint,
  ramp: number,
  levels: readonly number[],
  out: number[],
): void {
  const fx = sx - q.x;
  const fz = sz - q.z;
  const a = dx * dx + dz * dz;
  const b = 2 * (fx * dx + fz * dz);
  const c0 = fx * fx + fz * fz;
  // Nearest approach to the corner along the whole segment beyond the ramp: no arc reached.
  const nearestT = Math.max(0, Math.min(1, -b / (2 * a)));
  const nearestX = fx + dx * nearestT;
  const nearestZ = fz + dz * nearestT;
  if (nearestX * nearestX + nearestZ * nearestZ > ramp * ramp) return;
  const leaveX = r.x - q.x;
  const leaveZ = r.z - q.z;
  for (const level of levels) {
    if (level === 0) continue;
    const radius = level * ramp;
    const discriminant = b * b - 4 * a * (c0 - radius * radius);
    if (discriminant < 0) continue;
    const root = Math.sqrt(discriminant);
    for (const t of [(-b - root) / (2 * a), (-b + root) / (2 * a)]) {
      if (!(t > 0 && t < 1)) continue;
      const px = fx + dx * t;
      const pz = fz + dz * t;
      if (px * ux + pz * uz < 0 || px * leaveX + pz * leaveZ > 0) continue;
      out.push(t);
    }
  }
}

/**
 * Where the line `s + t·d` crosses the ridge running in from a convex corner `q` along its
 * bisector — the line where the two edges' banks meet. A road cutting across the corner of
 * a wood rises up one bank and down the other, and the top of that tent lies between two
 * level crossings at the same height; with no vertex on it the road's chord passes under
 * it. Only the stretch of bisector within the ramp counts: past it both banks are plateau.
 */
function pushRidgeBreak(
  sx: number, sz: number, dx: number, dz: number,
  q: LocalPoint, ux: number, uz: number, r: LocalPoint,
  winding: 1 | -1, ramp: number,
  out: number[],
): void {
  const leaveX = r.x - q.x;
  const leaveZ = r.z - q.z;
  const leaveLength = hypot2(leaveX, leaveZ);
  if (!(leaveLength > 1e-9)) return;
  // Inward normals of the two edges, in insetRing's convention; their sum bisects the corner.
  let bx = (-uz + -leaveZ / leaveLength) * winding;
  let bz = (ux + leaveX / leaveLength) * winding;
  const bisectorLength = hypot2(bx, bz);
  if (!(bisectorLength > 1e-9)) return;
  bx /= bisectorLength;
  bz /= bisectorLength;
  // Depth gained per metre along the bisector, so `ramp / climb` is where it leaves the bank.
  const climb = (-uz * bx + ux * bz) * winding;
  if (!(climb > 1e-6)) return;
  const denominator = dx * bz - dz * bx;
  if (Math.abs(denominator) < 1e-12) return;
  const fx = q.x - sx;
  const fz = q.z - sz;
  const t = (fx * bz - fz * bx) / denominator;
  if (!(t > 0 && t < 1)) return;
  const along = (fx * dz - fz * dx) / denominator;
  if (along < 0 || along * climb > ramp) return;
  out.push(t);
}

/** Appends `t + shift` if `t` lies inside the segment and its point's foot lies on the edge
 * — past either end of the edge the depth is measured from somewhere else, and a contour
 * solved against this edge's line there is not a contour at all. */
function pushBreak(
  t: number,
  sx: number, sz: number, dx: number, dz: number,
  p: LocalPoint, ux: number, uz: number, edgeLength: number,
  shift: number,
  out: number[],
): void {
  if (!(t > 0 && t < 1)) return;
  const along = (sx + dx * t - p.x) * ux + (sz + dz * t - p.z) * uz;
  if (along < -1e-6 || along > edgeLength + 1e-6) return;
  const shifted = t + shift;
  if (shifted > 0 && shifted < 1) out.push(shifted);
}

/** How far above the shared ground datum a water surface sits: level with its shore, and
 * clear of what is drawn flush on the ground there. Half a metre under it for a day
 * (2026-12-23), and put back. The ground is open over the water (waterOpening.ts). */
export const WATER_SURFACE_EPSILON = 0.02;

/**
 * Water height, tied to the same shared surface datum as everything else that needs "the
 * ground here" (roads, trees, the physics floor) instead of a fixed absolute constant.
 *
 * Two parts. The level the water was surveyed at, which over real elevation is the
 * commonest ground height inside the polygon (elevation.ts's waterLevelAt), or `surveyed`
 * where the caller has levelled it with its neighbours (waterLevels.ts), and 0 on the
 * flat world. Over that, the tallest *relief* under any of the ring's own vertices, so the
 * surface goes up with a landuse mound it borders or sits inside rather than lying at the
 * bottom of a pit in it. A pure function of `index`, so the same world data always yields the same
 * water height.
 */
export function waterSurfaceHeightAtIndexed(ring: readonly LocalPoint[], index: TerrainIndex, surveyed?: number): number {
  let relief = 0;
  for (const point of ring) {
    const height = terrainReliefAtXZIndexed(point.x, point.z, index);
    if (height > relief) relief = height;
  }
  // The real ground under the shore is no use here: it is half land wherever the shore is
  // steep, and the tallest of it put a lake at the top of its cliffs. The level the water
  // itself was surveyed at is (elevation.ts's waterLevelAt).
  const level = surveyed ?? (index.elevation ? waterLevelAt(ring, index.elevation) : 0);
  return level + relief + WATER_SURFACE_EPSILON;
}

/**
 * +1 if the ring's vertices run one way round in the xz plane, -1 if the other. OSM rings
 * arrive both ways, and everything that has to know which side of an edge is "in" — the
 * inward offset here, the triangle winding of the mound built on it — needs the same
 * answer, so there is one function that gives it.
 */
export function ringWinding(ring: readonly LocalPoint[]): 1 | -1 {
  let twiceArea = 0;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    twiceArea += ring[previous].x * ring[index].z - ring[index].x * ring[previous].z;
  }
  return twiceArea >= 0 ? 1 : -1;
}

/**
 * Inward offset of a ring by `distance`, as the top face of a mound sitting on it; a
 * negative distance offsets outward instead, as the shore band round an island does.
 *
 * Per-vertex miter: each corner moves along the bisector of its two edge normals, far
 * enough that both offset edges stay parallel to the originals. The miter is clamped at
 * four times the offset so a needle-sharp corner produces a blunted top rather than a
 * spike thrown halfway across the polygon — the standard failure of naive offsetting, and
 * the only one that shows up on real OSM rings.
 *
 * Except at a sharp corner turning toward the offset whose exact miter fits between its own
 * two sides, where it is the true offset and nothing is thrown anywhere. Clamped there, a
 * mound's bank topped out four offsets up its point rather than where the ground physics
 * and the road drape read reaches full height: up a grass gore's 7-degree point under a
 * motorway lane, a quarter of the way, and the drawn grass stood through the asphalt.
 */
export function insetRing(ring: LocalPoint[], distance: number): LocalPoint[] {
  if (!(Math.abs(distance) > 0) || ring.length < 3) return ring;
  // Outward is inward with the normals flipped; the miter clamp is symmetric.
  const winding = distance > 0 ? ringWinding(ring) : -ringWinding(ring);
  const depth = Math.abs(distance);
  const inNormal = (a: LocalPoint, b: LocalPoint): LocalPoint => {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = hypot2(dx, dz) || 1;
    return { x: (-dz / length) * winding, z: (dx / length) * winding };
  };
  // Rings from the tiles repeat their first point as their last. As a neighbour, that
  // zero-length edge has no normal, so the corner's bisector would be the other edge's
  // normal alone and the miter clamp would throw the vertex four offsets out along it: a
  // 28m wedge of shallows off every island, a full-height fin up every mound's bank. Each
  // vertex still gets its own output, since the mound and the shore bands pair the two
  // rings index for index.
  const distinct = (index: number, step: 1 | -1): LocalPoint => {
    const current = ring[index];
    for (let offset = 1; offset < ring.length; offset += 1) {
      const candidate = ring[(index + step * offset + ring.length) % ring.length];
      if (candidate.x !== current.x || candidate.z !== current.z) return candidate;
    }
    return current;
  };
  const inset: LocalPoint[] = [];
  for (let index = 0; index < ring.length; index += 1) {
    const previous = distinct(index, -1);
    const current = ring[index];
    const next = distinct(index, 1);
    const first = inNormal(previous, current);
    const second = inNormal(current, next);
    let bisectorX = first.x + second.x;
    let bisectorZ = first.z + second.z;
    const length = hypot2(bisectorX, bisectorZ);
    if (length < 1e-6) {
      inset.push({ x: current.x + first.x * depth, z: current.z + first.z * depth });
      continue;
    }
    bisectorX /= length;
    bisectorZ /= length;
    const projection = bisectorX * first.x + bisectorZ * first.z;
    let miter = Math.min(depth / Math.max(projection, 0.25), depth * 4);
    const turn = (current.x - previous.x) * (next.z - current.z) - (current.z - previous.z) * (next.x - current.x);
    if (turn * winding > 0 && projection > 0) {
      // The exact miter lands this far along each side from the corner.
      const exact = depth / projection;
      const along = exact * Math.sqrt(Math.max(0, 1 - projection * projection));
      const sides = Math.min(hypot2(current.x - previous.x, current.z - previous.z), hypot2(next.x - current.x, next.z - current.z));
      if (along <= sides) miter = exact;
    }
    inset.push({ x: current.x + bisectorX * miter, z: current.z + bisectorZ * miter });
  }
  return inset;
}
