/**
 * Road "family" resolution: classify an OSM `highway` tag into a small visual
 * vocabulary (path / minor / major) and resolve the shared ShaderMaterial that
 * paints it — pale gravel for paths, plain asphalt for minor streets,
 * lane markings for major roads and highways. One material per family, cached
 * by caller, so a whole city of roads costs three shader programs, not one per road.
 */
import * as THREE from 'three';

import { GROUND_MUTING, muteColor } from '@/world/mutedPalette';
import { DEPTH_BIAS, pullGroundSurface, withLogDepthBias } from '@/world/render/depthBias';

import { createSceneLightingUniforms, LAMP_POOL_GROUND_RESPONSE, SCENE_LIGHTING_PARS_GLSL } from '@/world/render/shaderLighting';
import { CLOUD_SHADOW_GLSL, CLOUD_SHADOW_UNIFORMS } from '@/world/render/cloudShadow';
import { WET_GLOSS, WET_PARS_GLSL, WET_UNIFORMS } from '@/world/render/wetness';
import type { GroundBlendUniforms } from '@/world/terrain/groundBlend';
import { groundColors } from '@/world/terrain/regionalGround';
import { GROUND_LOOK_GLSL, groundLookUniforms } from '@/world/terrain/surfacePattern';
import { NOISE_LATTICE_GLSL, noiseLatticeUniform } from '@/world/render/noiseLattice';
import { GROUND_WEAR_GLSL } from '@/world/render/groundWear';
import { ASPHALT_TEXEL, ASPHALT_TILE, asphaltUniform, CRAZE_RANGE, groundWearUniform } from '@/world/render/wearTextures';

type RoadFamily = 'path' | 'minor' | 'major';

/** A footway in the built-up city, paved rather than gravel (threeWorld's repaving): not
 * a class the map uses, but the kind a build gives a path it judges paved. */
export const PAVED_FOOTWAY_KIND = 'footway_paved';

const PATH_KINDS = new Set([
  'path', 'footway', 'pedestrian', 'cycleway', 'track', 'steps', 'bridleway', 'corridor', PAVED_FOOTWAY_KIND,
]);
const MAJOR_KINDS = new Set(['motorway', 'trunk', 'primary', 'secondary']);

/**
 * The streets people live and walk along — where a bench, a bin or a post box belongs.
 *
 * `minor` is the word that matters. OpenMapTiles folds residential, unclassified and
 * living_street ways into that one class, and the live provider takes a road's kind
 * straight from it, so a set that named only the OSM tags matched nothing but tertiary
 * roads in the real world: every residential street went without furniture. `street` is
 * the provider's own fallback for a way with no class at all. The OSM names stay for the
 * sample world and for fixtures, which still speak raw `highway` tags.
 */
export const PEDESTRIAN_STREET_KINDS: ReadonlySet<string> = new Set([
  'minor', 'street', 'residential', 'living_street', 'unclassified', 'tertiary',
]);

/**
 * Motorways and trunk roads paint as their own style tier — see RoadStyleKey — but stay
 * in the 'major' RoadFamily everywhere else in the codebase: trafficLights.ts counts
 * `family === 'major'` junction complexity by it, and busStops.ts's own comment on why
 * its shelter-eligible set deliberately excludes motorway/trunk depends on 'major' still
 * meaning what it always has. Splitting the *paint*, not the *family*, gets highways a
 * distinct look without moving either of those.
 */
const HIGHWAY_KINDS = new Set(['motorway', 'trunk']);

/**
 * OpenMapTiles' `transportation` layer (and, less often, raw `highway` tags) carries
 * "ways" that aren't a physical paved/walked surface at all — a ferry route, a rail
 * line, a cable car. Rendering these as a road ribbon draws a dark strip of "pavement"
 * straight across open water or parkland, which reads as broken terrain rather than
 * a route. These are filtered out of the roads where WorldData is built, before any road
 * ever reaches geometry — not just re-skinned to a different family. Rail lines are not
 * lost: the provider keeps them as WorldData.railways (rails/railStyle.ts), track of
 * their own.
 */
const NON_PHYSICAL_KINDS = new Set(['ferry', 'rail', 'transit', 'aerialway', 'light_rail', 'subway']);

export function isPhysicalRoadKind(kind: string): boolean {
  return !NON_PHYSICAL_KINDS.has(kind);
}

/**
 * Bus-only carriageways. Painted as ordinary asphalt they put a road where general
 * traffic cannot go, and OSM often maps one alongside the street it runs beside, which
 * renders as a second ribbon overlapping the first.
 */
const UNDRAWN_KINDS = new Set(['bus', 'bus_guideway']);

/**
 * Service roads worth drawing and the ones that are only clutter.
 *
 * `service` is one class covering two very different things. Driveways, parking aisles
 * and alley stubs are short spurs that add a spray of tarmac fragments across every yard
 * and car park without leading anywhere — those go. Plain service roads are the park
 * drives and back streets that make up most of the drivable network in a place like
 * Djurgården: dropping the class wholesale left the spawn point with no road under it at
 * all, since the two ways within 120m of it are both `service`.
 */
const SERVICE_CLUTTER = new Set(['driveway', 'parking_aisle', 'alley', 'yard', 'drive-through']);

function isServiceClutter(properties: Record<string, unknown>): boolean {
  const subclass = String(properties.service ?? properties.subclass ?? '').toLowerCase();
  return SERVICE_CLUTTER.has(subclass);
}

/** Ways carried by the source data that this world does not draw at all. Service clutter
 * is excluded separately, by tag rather than by kind — see isRenderedWay. */
export function isRenderedRoadKind(kind: string): boolean {
  return isPhysicalRoadKind(kind) && !UNDRAWN_KINDS.has(kind);
}

/**
 * Whether a source way belongs in the world at all, given its kind and its own tags.
 *
 * This used to also drop tunnels and negative-layer ways, on the reasoning that this
 * renderer draws the ground as a solid surface and a tunnel painted on top of it reads as
 * a road crossing over whatever it actually passes beneath. That conflated two different
 * questions: whether a way is real road the world (and routing) should know about, and
 * whether its surface should be *drawn*. A bus or a route search still needs a tunnel
 * edge to exist even when nothing paints it — see backlog item 9. Surface drawing is now
 * decided separately, per road, by `surfaceVisibility` (`../world/surfaceVisibility.ts`),
 * off the normalized `structure`/`layer` fields the provider boundary attaches to each
 * `WorldRoad`. This function only ever answers "does this way exist in `WorldData`."
 */
export function isRenderedWay(kind: string, properties: Record<string, unknown>): boolean {
  if (!isRenderedRoadKind(kind)) return false;
  if (kind === 'service' && isServiceClutter(properties)) return false;
  if (isIndoorWay(properties)) return false;
  return true;
}

/**
 * A corridor or stair inside a building or a station (OSM `indoor=yes`, the tiles' `indoor`):
 * no road the world has, which has no insides. Kept, it was drawn as a path across a
 * station's square and through shops; and off layer 0 without a tunnel tag, a station's
 * concourse was plain ground the streets over it rose to clear, Odengatan nearly 10 m over
 * Odenplan. A covered footbridge between two buildings is kept: it spans the street
 * outside and is seen there.
 */
function isIndoorWay(properties: Record<string, unknown>): boolean {
  return Number(properties.indoor) === 1 && properties.brunnel !== 'bridge';
}

/**
 * Roads the bus is willing to route over: paved carriageways only.
 *
 * The bus used to plan across the whole road graph, which includes footways, cycle paths
 * and park tracks — so a route could send an 11-metre vehicle down a gravel walking path
 * between two lawns. Paths are excluded by family. Service is *not* excluded here,
 * because the driveways and parking aisles were already dropped from the world by
 * isRenderedWay — what reaches the graph under that class is real road.
 */
export function isBusDrivableKind(kind: string): boolean {
  return isPhysicalRoadKind(kind) && getRoadFamily(kind) !== 'path' && !isUnderConstruction(kind);
}

/**
 * OpenMapTiles names a way under construction after the class it will be:
 * `path_construction`, `minor_construction`. Read as a kind of its own it was in no set
 * here, so every one was a 'minor' street: a footpath being laid across a park was drawn
 * as six metres of asphalt, and the bus could route down it.
 */
const CONSTRUCTION_SUFFIX = '_construction';

function isUnderConstruction(kind: string): boolean {
  return kind.endsWith(CONSTRUCTION_SUFFIX);
}

/** The class a way is, or will be once it is built: drawn, sized and styled as that. */
export function baseRoadKind(kind: string): string {
  return isUnderConstruction(kind) ? kind.slice(0, -CONSTRUCTION_SUFFIX.length) : kind;
}

/**
 * A slip road is one lane and its shoulders, whatever class it links. Drawn at its class's
 * width, every ramp of an interchange was a 14m motorway carriageway: they overlapped each
 * other and the main line for tens of metres where they part and meet, lanes and edge
 * lines crossing. Both providers narrow a ramp by this (`kind` is the class it links).
 */
export function rampWidth(kind: string, width: number): number {
  return Math.min(width, kind === 'motorway' || kind === 'trunk' ? 6.5 : 6);
}

export function getRoadFamily(kind: string): RoadFamily {
  const base = baseRoadKind(kind);
  if (PATH_KINDS.has(base)) return 'path';
  if (MAJOR_KINDS.has(base)) return 'major';
  return 'minor';
}

/** Paint tier — like RoadFamily, but splits motorway/trunk out of 'major' into their own
 * 'highway' look and adds cobblestone, pier, paved footway, and paint tiers. */
export type RoadStyleKey = RoadFamily | 'highway' | 'pier' | 'paved' | 'cobble' | 'paint';

/** OpenMapTiles' class for a pier, jetty or boardwalk — a timber deck over the water, not
 * a street. Painted as dark asphalt it read as a road laid on the lake. */
export const PIER_KIND = 'pier';

/** Street or square paved in granite setts / cobblestones (`surface=cobblestone|sett`). */
export const COBBLE_KIND = 'cobble';

/** Not a way at all: the kind road paint's strips are drawn as (roadMarkings.ts). */
export const ROAD_PAINT_KIND = 'road_paint';

const COBBLE_SURFACES = new Set(['cobblestone', 'sett', 'unhewn_cobblestone', 'paving_stones']);
const WOOD_SURFACES = new Set(['wood', 'timber', 'woodchips']);
const UNPAVED_SURFACES = new Set([
  'gravel', 'fine_gravel', 'compacted', 'dirt', 'earth', 'ground', 'sand', 'unpaved',
  'pebblestone', 'grass', 'mud',
]);

/** Classifies an OSM `surface` tag into a visual material override, or null for default. */
export function roadSurfaceOverride(surface: string | undefined): 'cobble' | 'wood' | 'unpaved' | null {
  if (!surface) return null;
  const tag = surface.trim().toLowerCase();
  if (COBBLE_SURFACES.has(tag)) return 'cobble';
  if (WOOD_SURFACES.has(tag)) return 'wood';
  if (UNPAVED_SURFACES.has(tag)) return 'unpaved';
  return null;
}

/** Resolves the visual kind used to style a road after accounting for its OSM `surface` tag. */
export function effectiveRoadKind(road: { kind: string; surface?: string }): string {
  const override = roadSurfaceOverride(road.surface);
  if (!override) return road.kind;
  const family = getRoadFamily(road.kind);
  if (override === 'wood' && family === 'path') return PIER_KIND;
  if (override === 'unpaved' && family !== 'major') return 'path';
  if (override === 'cobble' && family !== 'major') return COBBLE_KIND;
  return road.kind;
}

export function getRoadStyleKey(kind: string): RoadStyleKey {
  if (kind === ROAD_PAINT_KIND) return 'paint';
  if (kind === COBBLE_KIND) return 'cobble';
  if (HIGHWAY_KINDS.has(baseRoadKind(kind))) return 'highway';
  if (kind === PIER_KIND) return 'pier';
  if (kind === PAVED_FOOTWAY_KIND) return 'paved';
  return getRoadFamily(kind);
}

/**
 * Draw order for the merged per-style-key road mesh (see the road block in threeWorld.ts's
 * buildSurfacesInto) — one mesh per RoadStyleKey rather than one per road, so
 * `roadRenderOrder`'s per-road hash can no longer place every road in a single global
 * order. Within a merged mesh, same-class overlaps are instead resolved by triangle
 * *append* order (roads sorted by `roadRenderOrder` before merging, so a higher-class
 * road's triangles land later in the buffer and paint over a lower-class one — see the
 * merge loop). Across meshes, this table keeps the coarse class hierarchy roads already
 * had (path under minor under major under highway); the one behavior change is at the
 * rare path/minor tie at the shared layer-2 band (unmapped path kinds like cycleway
 * default there), which used to be an arbitrary hash tie-break and is now always
 * decided in minor's favor — still deterministic, just no longer hash-dependent.
 * Offset well clear of the other `renderOrder` values this scene sets (the water's three
 * sheets use 2-4) so merged road meshes never interleave with them by accident. Lives
 * here rather than beside that merge so the transparent things that must draw after
 * every road can be ordered from LAST_ROAD_RENDER_ORDER without importing the world.
 */
const ROAD_STYLE_RENDER_ORDER: Record<RoadStyleKey, number> = {
  // A pier between the two: over a footpath that runs onto it, under the quay street it
  // leaves from, without renumbering the classes.
  // A paved footway over the gravel path it meets, under everything else.
  path: 40, paved: 40.25, pier: 40.5, minor: 41, cobble: 41.5, major: 42, highway: 43,
  // Over every asphalt it is painted on, under the crossings' plates.
  paint: 43.25,
};

/**
 * Added to a deck mesh's own class render order, so every elevated road draws after every
 * ground one regardless of class. A footbridge over a motorway is still above it, and the
 * class hierarchy is preserved within each half. Wide enough to clear the four class
 * slots above without landing on anything else this scene orders.
 */
const ELEVATED_ROAD_RENDER_ORDER_OFFSET = 8;

/**
 * A compound junction (roadJunctions.ts's joinCompoundJunctions) draws after every ground
 * road of every class and before the decks: it is drawn in the style of its own links, and
 * has to cover the ribbons of every road ending in it, a motorway ramp's included, whatever
 * class's slot they draw in.
 */
const JUNCTION_RENDER_ORDER = Math.max(...Object.values(ROAD_STYLE_RENDER_ORDER)) + 0.5;

/** A zebra crossing (roadCrossings.ts) draws after the compound junctions too: its plate is
 * the street's own asphalt, and anything on the ground drawn after it would paint over the
 * stripes. */
const CROSSING_RENDER_ORDER = JUNCTION_RENDER_ORDER + 0.25;

/** The render order of one merged road mesh: its class's slot, in the deck band when it
 * stands off the ground, or the compound junctions' after every ground road, and the
 * crossings' after those. */
export function roadMeshRenderOrder(styleKey: RoadStyleKey, elevated: boolean, junction = false, crossing = false): number {
  if (crossing) return CROSSING_RENDER_ORDER;
  if (junction) return JUNCTION_RENDER_ORDER;
  return ROAD_STYLE_RENDER_ORDER[styleKey] + (elevated ? ELEVATED_ROAD_RENDER_ORDER_OFFSET : 0);
}

/**
 * The highest render order any road mesh takes: the top class's deck. Every road blends,
 * at full alpha in its body, so whatever else in the transparent pass has to show
 * over a road is ordered from this, not from a number of its own that a new class or a
 * wider deck band could quietly overtake. See LAMP_HALO_RENDER_ORDER (lampHalos.ts).
 */
export const LAST_ROAD_RENDER_ORDER = Math.max(...Object.values(ROAD_STYLE_RENDER_ORDER))
  + ELEVATED_ROAD_RENDER_ORDER_OFFSET;

/** Rails set into a street (railGeometry.ts): over every road and all its paint, a deck's
 * included, and under what falls on them (tracks, shade, light). */
export const EMBEDDED_RAIL_RENDER_ORDER = LAST_ROAD_RENDER_ORDER + 0.1;

/**
 * Where a family's paint goes, in metres. The shader reads the road's own half-width per
 * vertex (aRoadSide.y), so a line is the same width on every road it is painted on.
 *
 * Markings used to be a fraction of the road's width: the "centre line" was 0.54m wide on a
 * secondary and 1.08m down the middle of a motorway, against the 10-15cm real lines are.
 * And a motorway or trunk way in OSM is one carriageway of a divided road, so a line down
 * its middle marked a centre that isn't there; what one has is lane dividers and edges.
 */
interface RoadMarkingLayout {
  /** Half-width of the line down the middle; 0 paints none. */
  centreHalfWidth: number;
  /** Dash and gap of the centre line; a dash of 0 paints it solid. */
  centreDash: number;
  centreGap: number;
  /** Nominal lane width the dividers are spaced from — as many whole lanes as fit, shared
   * out evenly; 0 paints no dividers. */
  laneWidth: number;
  /** Lanes counted across the whole width from one kerb (a one-way carriageway), rather
   * than out from the centre line on each side (a two-way road). */
  lanesAcross: boolean;
  laneHalfWidth: number;
  laneDash: number;
  laneGap: number;
  /** Distance in from each kerb to the middle of a solid edge line; 0 paints none. Only
   * a highway has them: on an ordinary street two lines in from the kerbs read as motorway
   * hatching and fought the kerb dirt for the same pixels. */
  edgeInset: number;
  edgeHalfWidth: number;
}

const NO_MARKINGS: RoadMarkingLayout = {
  centreHalfWidth: 0, centreDash: 0, centreGap: 0,
  laneWidth: 0, lanesAcross: false, laneHalfWidth: 0, laneDash: 0, laneGap: 0,
  edgeInset: 0, edgeHalfWidth: 0,
};

interface RoadStyle {
  color: string;
  /** Antialias the edges over a pixel: a 2m path is only a few pixels wide at any
   * distance, and a hard edge crawled along it. */
  edgeFade: boolean;
  lineColor: string;
  markings: RoadMarkingLayout;
  /** Overall alpha multiplier (0-1) applied on top of edge fade. Every style is 1: a path
   * drawn at 0.22 compounded wherever two crossed or one way met the next, and every
   * crossing and join came out a paler blob than the paths either side of it. */
  opacity: number;
  /**
   * 0-1 weight on everything that makes a surface read as *paved*: aggregate grain,
   * polished wheel tracks, grime toward the kerb, and the wet-looking grazing sheen
   * asphalt picks up from the sky. Paths sit at 0: gravel takes no wheel tracks, and
   * graining a ribbon two metres wide just made it noisy.
   */
  wear: number;
  /** Boards laid across the deck (PIER_PLANK_PITCH apart) instead of a continuous surface. */
  planks: boolean;
  /** Square concrete slabs (PAVING_SLAB) with their joints, the raised pavements' own. */
  slabs: boolean;
  /** Granite cobblestone / sett masonry joints in world XZ. */
  cobble: boolean;
}

/** The raised pavements' concrete slabs, square, metres (pavements.ts lays them too): a
 * paved footway leaving a pavement carries its joints on, and without them the two read
 * as two materials where one carries on from the other. */
export const PAVING_SLAB = 0.6;

/** Timber decking: a board and its gap every this many metres along a pier, and the gap's
 * own width — wide enough to read as a dark line at walking distance and no wider. */
export const PIER_PLANK_PITCH = 0.22;
const PIER_PLANK_GAP = 0.02;

/** Worn asphalt, some years old: new and wet it is nearly black, and laid that dark over a
 * whole city it read as a hole in the ground between two pavements. It reflects a tenth of
 * the light, as a few winters' does; at #474a4b, two thirds of that, the frame's own grade
 * took it to black in any shade and its wear, tracks and patches with it. */
const ASPHALT: RoadStyle = {
  color: '#5a5c5c', edgeFade: false,
  lineColor: '#ffffff', markings: NO_MARKINGS, opacity: 1, wear: 1, planks: false, slabs: false, cobble: false,
};

const ROAD_STYLES: Record<RoadStyleKey, RoadStyle> = {
  path: {
    // Opaque, so a crossing is the same colour as the paths into it. Warm gravel rather
    // than the old neutral grey, which at full opacity was the residential landuse's own
    // colour and a path through a housing block vanished into it.
    color: '#978d79', edgeFade: true,
    lineColor: '#ffffff', markings: NO_MARKINGS, opacity: 1, wear: 0, planks: false, slabs: false, cobble: false,
  },
  // A footway in the built-up city: matches the sidewalks' concrete tone and world-space
  // slabs so footways, plazas and sidewalks read as one coherent surface.
  paved: {
    color: '#7a7872', edgeFade: true,
    lineColor: '#ffffff', markings: NO_MARKINGS, opacity: 1, wear: 0, planks: false, slabs: true, cobble: false,
  },
  // Granite cobblestones / setts (`surface=cobblestone|sett|paving_stones`).
  cobble: {
    color: '#6e6b64', edgeFade: false,
    lineColor: '#ffffff', markings: NO_MARKINGS, opacity: 1, wear: 0, planks: false, slabs: false, cobble: true,
  },
  // One asphalt for everything driven on. The three keys stay, since the classes are still
  // told apart by them elsewhere, but they are one surface now (roadSurface.ts) and a slip
  // road joining a street must not change grey where it does. A style's `markings` say
  // where its lines go; they are laid as strips of their own (roadMarkings.ts), where no
  // other carriageway covers them, rather than painted across each way's own width by the
  // shader, which ran one way's edge line across the lane it merged into.
  minor: { ...ASPHALT },
  // A two-way road: a dashed centre line, and dashed dividers wherever a side is wide
  // enough for two 3.5m lanes. 3m dashes on a 12m period, the Swedish rural spacing.
  major: {
    ...ASPHALT,
    markings: {
      ...NO_MARKINGS,
      centreHalfWidth: 0.06, centreDash: 3, centreGap: 9,
      laneWidth: 3.5, laneHalfWidth: 0.05, laneDash: 3, laneGap: 9,
    },
  },
  // One carriageway of a divided road: dashed lane dividers across its width and a solid
  // line in from each edge, no centre line.
  highway: {
    ...ASPHALT,
    markings: {
      ...NO_MARKINGS,
      // 3.75m, a Swedish motorway lane; it was 4.5 when a motorway way was 13.6m wide.
      laneWidth: 3.75, lanesAcross: true, laneHalfWidth: 0.06, laneDash: 3, laneGap: 9,
      edgeInset: 0.35, edgeHalfWidth: 0.08,
    },
  },
  // Road paint: the lines themselves, strips of their own over the surface
  // (roadMarkings.ts), with none of asphalt's grain. Its edges are the shader's (uPaintLine).
  paint: {
    color: '#ece7d8', edgeFade: false,
    lineColor: '#ffffff', markings: NO_MARKINGS, opacity: 1, wear: 0, planks: false, slabs: false, cobble: false,
  },
  // Weathered timber boards: opaque, unpainted, and with none of asphalt's grain, wheel
  // tracks or crown, which on a deck a few metres wide read as a street.
  pier: {
    color: '#8b7b66', edgeFade: false,
    lineColor: '#ffffff', markings: NO_MARKINGS, opacity: 1, wear: 0, planks: true, slabs: false, cobble: false,
  },
};

export function roadMarkingLayout(styleKey: RoadStyleKey): RoadMarkingLayout {
  return ROAD_STYLES[styleKey].markings;
}

/** A through street of the third rank: one lane each way and the line between them. Its
 * surface is a street's, so it has no style of its own to hang this on. */
const THROUGH_STREET_MARKINGS: RoadMarkingLayout = {
  ...ROAD_STYLES.major.markings, laneWidth: 0, laneHalfWidth: 0, laneDash: 0, laneGap: 0,
};

/** The lines a way of this kind is painted with: its style's, and a tertiary's own. */
export function roadMarkingsOf(kind: string): RoadMarkingLayout {
  return baseRoadKind(kind) === 'tertiary' ? THROUGH_STREET_MARKINGS : ROAD_STYLES[getRoadStyleKey(kind)].markings;
}

const ROAD_RANKS = ['service', 'minor', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];

/** How a carriageway ranks against those it meets, which is what says who gives way: a
 * service road 0, a motorway 6. A kind not named here is a street. */
export function roadRank(kind: string): number {
  const rank = ROAD_RANKS.indexOf(baseRoadKind(kind));
  return rank < 0 ? 1 : rank;
}

/**
 * Which of its style's lines a way paints: `roadMarkingLines`' layout, and the second
 * component of `aRoadPaint`, the first being how much of the kerb grime a
 * surface carries, the third its shade.
 *
 * - `style`: the style's own layout, a two-way road.
 * - `oneWay`: one carriageway of a road the map splits into one per direction, or a
 *   one-way street. A line down its middle marks a centre that is not there, so it has
 *   none, and its lanes are counted across its whole width like a motorway's. Two of these
 *   side by side, each with a two-way centre line, read as two roads where there is one.
 * - `crossing`: a zebra crossing's plate (roadCrossings.ts), striped across the street
 *   and nothing else. Its along coordinate runs from kerb to kerb. The one layout the
 *   shader still paints; every other line is a strip of its own (roadMarkings.ts).
 *
 * 2 was the median between two carriageways, gone with the fills that drew it.
 */
export const ROAD_LANES = { style: 0, oneWay: 1, crossing: 3 } as const;
export type RoadLanes = typeof ROAD_LANES[keyof typeof ROAD_LANES];

/** `aRoadPaint` for `count` vertices: each one's paint weight, lane layout and shade (1: the
 * style's own colour). */
export function roadPaint(count: number, weight: number, lanes: RoadLanes): Float32Array {
  const values = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    values[index * 3] = weight;
    values[index * 3 + 1] = lanes;
    values[index * 3 + 2] = 1;
  }
  return values;
}

/** How much darker an unpainted surface (the road surface, a crossing) is drawn than its
 * style's colour:
 * what a ribbon's kerb grime (a tenth darker over the outer 13%, in patches) takes off it, averaged
 * across its width and over the stretches that have none. The wheel tracks are strips over
 * either (roadMarkings.ts). */
export const UNPAINTED_WEAR = 0.005;

/** A zebra crossing's stripes and the gaps between them, metres across the street: the
 * Swedish övergångsställe's half-metre bands. */
export const ZEBRA_STRIPE = 0.5;
export const ZEBRA_GAP = 0.5;

interface RoadMarkingLine {
  /** Metres from the centreline toward the road's `+offset` kerb. */
  offset: number;
  halfWidth: number;
  dashed: boolean;
}

/** Every line a layout paints across a road of this width, as strips (roadMarkings.ts). */
export function roadMarkingLines(layout: RoadMarkingLayout, width: number, lanesLayout: RoadLanes = ROAD_LANES.style): RoadMarkingLine[] {
  const half = width / 2;
  const lines: RoadMarkingLine[] = [];
  // Its whole width, dashed along it in ZEBRA_STRIPE bands: the stripes.
  if (lanesLayout === ROAD_LANES.crossing) return [{ offset: 0, halfWidth: half, dashed: true }];
  const oneWay = lanesLayout === ROAD_LANES.oneWay;
  if (layout.centreHalfWidth > 0 && !oneWay) {
    lines.push({ offset: 0, halfWidth: layout.centreHalfWidth, dashed: layout.centreDash > 0 });
  }
  if (layout.laneWidth > 0) {
    const lanesAcross = layout.lanesAcross || oneWay;
    const span = lanesAcross ? width : half;
    const lanes = Math.max(1, Math.floor(span / layout.laneWidth));
    const lane = span / lanes;
    for (let divider = 1; divider < lanes; divider += 1) {
      const dashed = layout.laneDash > 0;
      if (lanesAcross) {
        lines.push({ offset: -half + divider * lane, halfWidth: layout.laneHalfWidth, dashed });
      } else {
        lines.push({ offset: -divider * lane, halfWidth: layout.laneHalfWidth, dashed });
        lines.push({ offset: divider * lane, halfWidth: layout.laneHalfWidth, dashed });
      }
    }
  }
  if (layout.edgeInset > 0) {
    lines.push({ offset: -(half - layout.edgeInset), halfWidth: layout.edgeHalfWidth, dashed: false });
    lines.push({ offset: half - layout.edgeInset, halfWidth: layout.edgeHalfWidth, dashed: false });
  }
  return lines.sort((a, b) => a.offset - b.offset);
}

/** From the middle of a lane to where a car's wheels run on either side, metres. */
export const WHEEL_TRACK_OFFSET = 0.75;
/** A two-way street narrower than this is driven down its middle, whichever way. */
const TWO_LANES_WIDTH = 5.5;
/** A street of this width a lane, where no paint says how many it has. */
const UNMARKED_LANE_WIDTH = 4.5;

/** The middle of each lane of a way, metres from its centreline: where it is worn by wheels
 * (roadMarkings.ts lays the tracks). As its lines divide it, and by its width where it has
 * none. Empty for a surface with no tracks to show, setts or gravel. */
export function roadLaneCentres(road: { kind: string; surface?: string; width: number; oneway?: number }): number[] {
  const { kind, width } = road;
  if (getRoadStyle(effectiveRoadKind(road)).wear === 0) return [];
  const oneWay = !!road.oneway;
  const layout = roadMarkingsOf(kind);
  const whole = layout.lanesAcross || oneWay;
  const span = whole ? width : width / 2;
  if (!whole && layout.centreHalfWidth === 0 && width < TWO_LANES_WIDTH) return [0];
  const lanes = Math.max(1, Math.floor(span / (layout.laneWidth || (whole ? UNMARKED_LANE_WIDTH : span))));
  const centres = Array.from({ length: lanes }, (_, lane) => ((lane + 0.5) * span) / lanes);
  return whole ? centres.map((at) => at - width / 2) : [...centres.map((at) => -at).reverse(), ...centres];
}

export function getRoadStyle(kind: string): RoadStyle {
  return ROAD_STYLES[getRoadStyleKey(kind)];
}

/**
 * How far the surface normal is tilted toward the centreline at the kerb, as a fraction
 * of the up vector — roughly a 3% cross-fall, which is what a real carriageway is built
 * with so water runs off it.
 *
 * The geometry stays flat: a ribbon two vertices wide has no room for a crown, and
 * building one would triple the vertex count of every road in the world. Tilting the
 * *shading* normal instead gets what the crown is actually for visually — the two halves
 * of the carriageway catch the sky and the sun at slightly different angles, so a wide
 * road reads as a surface with a shape rather than as a flat grey cutout, and the
 * grazing sheen forms a bright band along the crown exactly as it does on a wet street.
 */
const ROAD_CAMBER = 0.06;

export const ROAD_VERTEX_SHADER = `
  attribute vec3 aRoadUV;
  attribute vec3 aRoadSide;
  attribute vec3 aRoadPaint;
  varying vec3 vRoadUV;
  varying vec3 vRoadPaint;
  varying vec3 vRoadSide;
  varying float vHalfWidth;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;
  varying vec3 vViewPosition;
  varying float vFogDepth;

  #include <common>
  #include <logdepthbuf_pars_vertex>
  #include <shadowmap_pars_vertex>

  void main() {
    vRoadUV = aRoadUV;
    vRoadPaint = aRoadPaint;
    // x/z are the unit across-direction; y carries the road's half-width in metres, which
    // the markings are laid out in, and is no part of the direction.
    vRoadSide = (modelMatrix * vec4(aRoadSide.x, 0.0, aRoadSide.z, 0.0)).xyz;
    vHalfWidth = aRoadSide.y;
    // Computed explicitly rather than reusing the worldPosition that
    // <worldpos_vertex> only declares under a specific set of feature defines.
    vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;

    #include <beginnormal_vertex>
    #include <defaultnormal_vertex>
    vWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, viewMatrix);

    vec3 transformed = vec3(position);
    #include <project_vertex>
    // Camera-space position — the space Three uploads dynamic light positions in, see
    // dynamicLightsContribution in shaderLighting.ts.
    vViewPosition = mvPosition.xyz;
    vFogDepth = -mvPosition.z;
    #include <worldpos_vertex>
    #include <shadowmap_vertex>
    #include <logdepthbuf_vertex>
  }
`;

/** A deck's walls and underside: weathered concrete, as a Stockholm overpass's are. */
export const DECK_CONCRETE_COLOR = 0x9d988c;
/** How much of the sun the ground round a bridge throws back up at its underside: an
 * albedo, of grass and paving in the sun. */
const DECK_GROUND_BOUNCE = 0.22;
/** How much of a lamp's pool a deck's walls take, of what asphalt there would. */
const DECK_POOL_RESPONSE = 0.12;

/** How much of the night's street light asphalt takes. The lamps and the fill were graded
 * when it was a darker #303336; at the grey it is by day, whole, a lit street was as pale as
 * the pavement beside it. Goes down as the grey goes up: the two together are the night's. */
const NIGHT_ASPHALT = 0.34;
/** Share of the flat night fill (not of the lamps' pools) a gravel path or a pier takes. */
const NIGHT_PATH = 0.15;

/** Whether a road with no pavement is blended into the ground beside it: grass and loose gravel
 * over an asphalt road's edge (the verge strip), and a gravel road thinned out toward its own
 * (gravelEdges.ts). Off: leonel's call, 2026-12-27. Each then ends in its own clean line. */
export const ROADS_BLEND_INTO_GROUND: boolean = false;
/**
 * The strips along a carriageway's edge (roadEdges.ts), drawn in the paint's material: how far
 * either side of its own middle one reaches, how far out of the road that middle lies, and
 * the paint weight the shader tells it by.
 */
export const ROAD_EDGE_STRIPS = {
  /** The grass coming in over the asphalt, and loose gravel out into the grass. */
  verge: { half: 1.1, middle: 0, weight: -1 },
  /** Grit and dirt against a kerb: the road's side of it only. */
  gutter: { half: 0.35, middle: -0.33, weight: -2 },
} as const;
/** A gravel road's ruts and the grass between them (roadMarkings.ts): the strip's half-width,
 * metres, and its paint weight. */
export const RUT_HALF_WIDTH = 1.35;
export const RUT_WEIGHT = -3;
/** The most of the gravel the grass between the ruts covers, and the ruts darken. */
const RUT_GRASS_STRENGTH = 0.62;
const RUT_STRENGTH = 0.2;
/** Damp earth, where the wheels have pressed the gravel into it. */
const RUT_COLOR = muteColor(new THREE.Color('#5d5444'), GROUND_MUTING);
/** The paint weight of a deck's sloping side where it lies on open ground (bridgeDecks.ts's
 * paintSlopes): earth. */
export const SLOPE_WEIGHT = -1;
/** The same where it lies on a road: asphalt to the shader, and still told from the deck's
 * top by scripts/road-survey.mjs, which looks for decks that tilt. */
export const SLOPE_ON_ROAD_WEIGHT = -0.0005;
/** Metres from the camera over which the edges fade out: gone before the tiles they are in
 * are left out (fogCull.ts's EDGE_REACH), and a pixel or two wide by then. */
export const ROAD_EDGE_FADE = [90, 155] as const;
/** The most any of it covers what is under it, where it lies thickest. leonel asked for all
 * three to be very subtle (2026-12-24): at 0.9, 0.5 and 0.2 they outlined every street. */
const VERGE_STRENGTH = 0.34;
const GUTTER_STRENGTH = 0.18;
/** The shade in the corner at a kerb's foot, all along it: how dark, and metres out into the
 * road it reaches. Small, by leonel's word (2026-12-26), as the shades of footShade.ts are. */
const KERB_SHADE = 0.34;
const KERB_SHADE_REACH = 0.38;
/** Metres in from an asphalt road's edge the ground's own colour comes, on average. At 0.72 it
 * was too much of a blur for leonel (2026-12-26). */
const CREEP_REACH = 0.36;
const TRACK_STRENGTH = 0.09;
/** What wear there is where, each as much of the dark it is drawn in. All of it by leonel's word
 * (2026-12-26) subtle: seen when looked for. Oil dripped down a lane's middle where cars wait,
 * the net of cracks in the wheel paths and along an edge with no kerb to hold it, and the one
 * crack that opens beside a kerb. */
const OIL_STRENGTH = 0.3;
const CRAZE_STRENGTH = 0.34;
const KERB_CRACK_STRENGTH = 0.3;
const VERGE_COLOR = muteColor(new THREE.Color('#85827a'), GROUND_MUTING);
/** A low deck's sloping side: worn earth, between the asphalt and the grass it joins. In the
 * verge's pale gravel it was a bright speckled band beside every ramp. As muted as the ground
 * beside it, or it stands out from it (mutedPalette.ts). */
const BANK_COLOR = muteColor(new THREE.Color('#6c7459'), GROUND_MUTING);
const GUTTER_COLOR = new THREE.Color('#2f2c27');

/** What the wheels polish asphalt to: its own grey, half as pale. */
const trackColor = new THREE.Color(ASPHALT.color).multiplyScalar(0.5);

export const ROAD_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform vec3 uLineColor;
  uniform float uEdgeFade;
  uniform float uOpacity;
  uniform float uWear;
  uniform float uCamber;
  uniform float uAlphaClip;
  uniform float uPlanks;
  uniform float uSlabs;
  uniform float uCobble;
  uniform float uPaintLine;
  uniform float uGravel;
  uniform vec3 uGrassColor;
  uniform float uUnlit;
  uniform float uInTunnel;
  uniform vec3 uTunnelLight;
  uniform float uCelShaded;
  uniform vec3 uStructureColor;
  uniform float uWetGloss;
  // Declared directly (not via the <fog_pars_fragment> chunk) — the chunk's
  // conditionally-declared uniforms were being dropped from this program's
  // active-uniform list, which crashes WebGLRenderer's per-frame fog refresh.
  uniform vec3 fogColor;
  uniform float fogDensity;

  varying vec3 vRoadUV;
  varying vec3 vRoadPaint;
  varying vec3 vRoadSide;
  varying float vHalfWidth;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPosition;
  varying vec3 vViewPosition;
  varying float vFogDepth;

  #include <common>
  #include <packing>
  #include <lights_pars_begin>
  #include <shadowmap_pars_fragment>
  #include <shadowmask_pars_fragment>
  #include <logdepthbuf_pars_fragment>
${SCENE_LIGHTING_PARS_GLSL}${CLOUD_SHADOW_GLSL}${GROUND_LOOK_GLSL}${WET_PARS_GLSL}${GROUND_WEAR_GLSL}
${NOISE_LATTICE_GLSL}
  /** How much of a pixel 'pixel' metres across, centred 'distance' from the middle of a
   * line 'halfLine' either side, the line covers. Box-filtered rather than a smoothstep, so
   * a 12cm line far off fades to the fraction of a pixel it is instead of painting a
   * half-bright band a pixel wide either side. */
  float paintedLine(float distance, float halfLine, float pixel) {
    float footprint = max(pixel, 1e-4);
    return (clamp(distance + footprint, -halfLine, halfLine) - clamp(distance - footprint, -halfLine, halfLine))
      / (2.0 * footprint);
  }

  /** 1 on a dash and 0 in the gap after it, antialiased along the road; solid for a dash of 0. */
  float dashed(vec2 dash, float alongPixel) {
    if (dash.x <= 0.0) return 1.0;
    float phase = mod(vRoadUV.x, dash.x + dash.y);
    return smoothstep(-alongPixel, alongPixel, dash.x - phase);
  }

  /** How much is left of the paint here: tyres and snowploughs take it off in flecks. Far off,
   * where a fleck is under a pixel, their mean. */
  float paintLeft() {
    float worn = latticeNoise(vWorldPosition.xz * 1.1) * 0.45 + latticeNoise(vWorldPosition.xz * 14.0) * 0.55;
    return mix(1.0 - 0.6 * smoothstep(0.5, 0.75, worn), 0.86, smoothstep(25.0, 70.0, vFogDepth));
  }

  uniform sampler2D uAsphalt;
  /** Asphalt close to (asphaltData), one read of a tile. 'at' is roadWarp's. Sharper than a
   * pixel's long side asks for: a road is seen along itself, and by that side alone its grain
   * had gone to grey a few metres off. */
  vec4 asphaltAt(vec2 at, float pixel) {
    return textureLod(uAsphalt, at * ${(1 / ASPHALT_TILE).toFixed(4)}, clamp(log2(pixel * ${(0.35 / ASPHALT_TEXEL).toFixed(4)}), 0.0, 8.0));
  }
  /** Where to read a tile at a place: pulled about by the broad noise, or one could see the same
   * crack again a tile further up the street. */
  vec2 roadWarp(vec2 at, float spread) {
    return at + spread * vec2(1.7, -1.3);
  }
  /** How much of a pixel the net of cracks covers. */
  float crazed(vec4 close, float pixel) {
    float blur = max(pixel, 0.012);
    return (1.0 - smoothstep(0.004, 0.004 + blur, close.g * ${CRAZE_RANGE.toFixed(3)})) * min(1.0, 0.016 / blur);
  }

  /** 0-1: how much of what traffic leaves (gravel, dirt, wheel tracks) lies here. None on
   * most of a street and a little on the rest, in stretches of no set length: the same all
   * along, it read as lines drawn beside the road rather than as wear. */
  float leftHere(float spread, float patches) {
    return smoothstep(-0.5, 1.9, spread * 0.6 + patches * 0.8);
  }

  void main() {
    // vRoadUV: x = distance along the road (meters, for dash phase), y = -1..1 across
    // width, z = 0 at the extended tip rising to 1 at the road's own mapped end.
    float side = abs(vRoadUV.y);
    // Constant across a triangle: every one belongs to a single ribbon, crossing or piece
    // of surface (ROAD_LANES). A crossing is painted, but no carriageway: worn by neither
    // tracks nor kerb grime.
    bool plate = vRoadPaint.y > 2.5;
    float paintWeight = vRoadPaint.x;
    // Whether this is the gravel along a road, which takes the night's light as asphalt does.
    float verge = max(step(paintWeight, -0.5) * step(-1.5, paintWeight), step(paintWeight, -2.5)) * uPaintLine;
    // And whether it is the sloping side of a low deck, in earth.
    float slope = clamp(-paintWeight, 0.0, 1.0) * (1.0 - uPaintLine);
    // And how much of that is the ground beside the road rather than gravel on it: lit, and
    // wet, as the ground is.
    float grown = 0.0;
    if (uPaintLine < 0.5) paintWeight = max(paintWeight, 0.0);
    vec3 color = uColor * vRoadPaint.z;
    // A ribbon that stopped at full opacity ended in a hard rectangular lip standing
    // proud of the surface it met. Fading the tip instead lets the last half-width
    // dissolve: a dead end trails off, and at a junction the crossing road's own body
    // shows through the overlap rather than seaming against it.
    float alpha = smoothstep(0.0, 1.0, clamp(vRoadUV.z, 0.0, 1.0));

    // The face's own way of looking, not the cambered one the light is reckoned with: up on
    // the road itself, across on a deck's walls and down on its underside.
    vec3 geometryNormal = normalize(vWorldNormal);

    // A pixel and a half of softening, no more: the old fade over the outer three fifths
    // of each side compounded wherever two paths' fringes overlapped. The top's edge only: a
    // deck's wall is at the edge (side 1) all over, so its footprint is rounding noise, and
    // a footbridge's sides came out as a scatter of holes with the ground showing through.
    float acrossPixel = fwidth(vRoadUV.y);
    if (uGravel > 0.5) {
      // Gravel thins out into whatever it lies on (gravelEdges.ts), raggedly, and is thin in
      // places further in too: the ground itself shows, so the two are one colour at the edge
      // on any ground and at any hour. Far off, the ragged part is its mean.
      float near = 1.0 - smoothstep(35.0, 110.0, vFogDepth);
      float broad = latticeNoise(vWorldPosition.xz * 0.23 + 9.0) - 0.5;
      // Two layings of the noise at an angle to each other: one alone, this fine, showed its
      // grid as a weave.
      vec2 turned = mat2(0.8, 0.6, -0.6, 0.8) * vWorldPosition.xz;
      float pebbles = latticeNoise(vWorldPosition.xz * 5.3) * 0.5 + latticeNoise(turned * 8.7) * 0.5;
      float ragged = broad * 0.7 + (latticeNoise(vWorldPosition.xz * 1.3) - 0.5) * 0.6 + (pebbles - 0.5) * 0.4 * near;
${ROADS_BLEND_INTO_GROUND ? `      // Nothing at the very outline, however thick the patch: the last of it showed as a line.
      alpha *= smoothstep(0.02, 0.85, 1.0 - side + ragged * 0.75) * smoothstep(0.0, 0.3, 1.0 - side);
` : ''}      // Pebbles, and stretches that are paler or more worn into the earth.
      color *= 1.0 + broad * 0.16 + (latticeNoise(vWorldPosition.xz * 0.9 + 3.0) - 0.5) * 0.12
        + (latticeNoise(turned * 13.0) * 0.5 + pebbles * 0.5 - 0.5) * 0.14 * near;
    } else if (uEdgeFade > 0.5 && geometryNormal.y > 0.45) {
      alpha *= 1.0 - smoothstep(1.0 - acrossPixel * 1.5, 1.0, side);
    }

    // Surface detail is meter-scale, so it aliases into noise once a fragment covers
    // more than a few centimeters. Fading it out with distance is cheaper and steadier
    // than any amount of filtering, and the far end of a road is fog-bound anyway.
    float tearPixel = length(fwidth(vWorldPosition.xz));
    float tear = uWetPlain > 0.5 || geometryNormal.y < 0.6 ? 0.0 : tearNear(vFogDepth);
    float puddle = 0.0;
    if (uWetness > 0.0) {
      // Standing water hides what is under it: cracks drawn across a puddle lay on its shine.
      puddle = wetPuddle(vWorldPosition.xz);
      tear *= 1.0 - puddle;
    }
    float detailFade = uWear * (1.0 - smoothstep(40.0, 110.0, vFogDepth));
    if (detailFade > 0.001) {
      // Laid and relaid at different times: stretches a few dozen metres long, their borders
      // broken by patches of a few, each a little paler or darker. Without them a wide road was
      // one even sheet from kerb to kerb, and with patches of one size it was the same few
      // metres over and over. The ground's own noise at two scales and angles, which together do
      // not repeat within sight.
      float spread = surfaceBroad(vWorldPosition.xz);
      float patches = surfacePatches(vWorldPosition.xz);
      float patched = 0.5 + spread * 0.11 + patches * 0.09;
      float age = smoothstep(0.25, 0.75, patched);
      color *= 1.0 + ((age - 0.5) * 0.3 + clamp(spread, -2.0, 2.0) * 0.05) * detailFade;
      // The older is bleached a little warmer, and its chippings stand out of the worn tar.
      color *= mix(vec3(1.0), mix(vec3(0.985, 1.0, 1.02), vec3(1.015, 1.0, 0.975), age), detailFade);
      vec2 at = roadWarp(vWorldPosition.xz, spread);
      color *= 1.0 + (asphaltAt(at, tearPixel).r - 0.5) * mix(0.2, 0.3, age) * detailFade;
      // Cracked where it is the older laying.
      float old = smoothstep(0.44, 0.68, patched);
      if (tear * old > 0.01) color = tornAsphalt(color, at, old, tearPixel, tear * detailFade);
      // Grit and road dirt collect against the kerb, so the outer fifth is dirtier and
      // slightly warmer than the running surface, in the patches that are the older ones.
      // Not a crossing, laid across a street.
      color = mix(color, color * vec3(0.9, 0.895, 0.875), smoothstep(0.74, 1.0, side) * smoothstep(0.42, 0.78, patched) * detailFade * paintWeight * (plate ? 0.0 : 1.0));
      // The road surface has no across coordinate to put the grime at, and laid flat it was
      // lighter than the ribbons it meets (a deck, a ramp). What the grime takes off a ribbon
      // on average, it takes off evenly, and so does a crossing.
      color *= 1.0 - ${UNPAINTED_WEAR.toFixed(3)} * (plate ? 1.0 : 1.0 - paintWeight) * detailFade;
    }

    // A deck's walls and underside, the only faces of a road that do not look up: concrete
    // (DECK_CONCRETE_COLOR), not the asphalt laid on top. A shade of the asphalt read as the
    // road folded over the deck's edge, and from the street under it as a black lid.
    float structure = uPlanks > 0.5 ? 0.0 : 1.0 - smoothstep(0.3, 0.6, geometryNormal.y);
    if (structure > 0.0) color = mix(color, uStructureColor * (0.94 + 0.12 * latticeNoise(vWorldPosition.xz * 0.45 + vWorldPosition.y * 0.3)), structure);

    if (slope > 0.001) color = mix(color, vec3(${BANK_COLOR.r.toFixed(4)}, ${BANK_COLOR.g.toFixed(4)}, ${BANK_COLOR.b.toFixed(4)}) * (0.88 + 0.16 * latticeNoise(vWorldPosition.xz * 1.3) + 0.08 * latticeNoise(vWorldPosition.xz * 11.0)), slope * (1.0 - structure));

    // Paint, planks and slab joints antialias against their own screen-space footprint: a
    // dash edge or a painted line is a few centimeters wide on a surface that recedes to
    // the horizon, so a fixed-width smoothstep shimmers badly at any real driving
    // distance. Both footprints are taken here, outside any branch, where the derivatives
    // are defined.
    float halfWidth = vHalfWidth;
    // From the signed coordinate, not from abs(): abs() folds a derivative quad that
    // straddles the centreline onto itself, so the footprint collapsed to nothing exactly
    // where a paint strip's line runs, and it was point-sampled into shimmer.
    float sidePixel = fwidth(vRoadUV.y) * halfWidth;
    float alongPixel = fwidth(vRoadUV.x);
    vec2 worldPixel = fwidth(vWorldPosition.xz);

    if (uPlanks > 0.5) {
      // Boards across the deck, each its own shade of weathered timber, with a dark gap
      // between — see PIER_PLANK_PITCH.
      float board = floor(vRoadUV.x / ${PIER_PLANK_PITCH.toFixed(3)});
      float intoBoard = vRoadUV.x - board * ${PIER_PLANK_PITCH.toFixed(3)};
      float toGap = min(intoBoard, ${PIER_PLANK_PITCH.toFixed(3)} - intoBoard);
      // The per-board shade fades to its mean once a pixel spans boards, where it would
      // only shimmer.
      color *= 0.97 + (latticeCell(vec2(board, 7.0)) - 0.5) * 0.3 * (1.0 - smoothstep(0.04, 0.15, alongPixel));
      color *= 1.0 - 0.6 * paintedLine(toGap, ${(PIER_PLANK_GAP / 2).toFixed(3)}, alongPixel);
    }

    if (uSlabs > 0.5) {
      // World-space concrete slabs matching pavements.ts so footways, plazas and sidewalks
      // connect seamlessly without UV warping.
      vec2 slabAt = vWorldPosition.xz;
      float slabBlur = max(worldPixel.x, worldPixel.y);
      float slabFade = 1.0 - smoothstep(0.02, 0.09, slabBlur);
      vec2 slab = floor(slabAt / ${PAVING_SLAB.toFixed(2)});
      color *= 0.97 + latticeCell(slab) * 0.05;
      color *= 0.96 + latticeNoise(slabAt / 23.0) * 0.08;
      vec2 toJoint = abs(fract(slabAt / ${PAVING_SLAB.toFixed(2)} + 0.5) - 0.5) * ${PAVING_SLAB.toFixed(2)};
      float joint = max(paintedLine(toJoint.x, 0.005, worldPixel.x), paintedLine(toJoint.y, 0.005, worldPixel.y));
      color *= 1.0 - 0.10 * joint * slabFade;
      if (tear > 0.0) color = tornSlabs(color, slabAt, ${PAVING_SLAB.toFixed(2)}, tearSlab(slab), tearPixel, tear);
    }

    if (uCobble > 0.5) {
      // Staggered granite setts in world XZ, fading cleanly with distance so cobbles never shimmer.
      float cobbleFade = 1.0 - smoothstep(18.0, 58.0, vFogDepth);
      if (cobbleFade > 0.001) {
        vec2 settSize = vec2(0.22, 0.14);
        float row = floor(vWorldPosition.z / settSize.y);
        float stagger = mod(row, 2.0) * 0.5 * settSize.x;
        vec2 gridPos = vec2(vWorldPosition.x + stagger, vWorldPosition.z);
        vec2 cell = floor(gridPos / settSize);
        float tone = (latticeCell(cell + 13.0) - 0.5) * 0.22;
        vec2 toEdge = abs(fract(gridPos / settSize + 0.5) - 0.5) * settSize;
        float joint = max(
          paintedLine(toEdge.x, 0.011, worldPixel.x),
          paintedLine(toEdge.y, 0.011, worldPixel.y)
        );
        color *= 1.0 + tone * cobbleFade;
        color *= 1.0 - 0.36 * joint * cobbleFade;
      }
    }

    if (plate) {
      // A zebra crossing's stripes, across the street.
      color = mix(color, uLineColor, dashed(vec2(${ZEBRA_STRIPE.toFixed(3)}, ${ZEBRA_GAP.toFixed(3)}), alongPixel) * paintWeight * paintLeft());
    }

    if (uPaintLine > 0.5) {
      // A strip of road paint (roadMarkings.ts): the strip is drawn wider than the line it
      // carries, which is as much of each pixel as the line covers. Drawn at its own
      // width, a line 12cm wide was under a pixel from any distance worth driving at and
      // came out as a row of dots. vRoadUV.x is the line's own half-width in metres.
      if (paintWeight > 0.5) {
        alpha *= paintedLine(vRoadUV.y * halfWidth, vRoadUV.x, sidePixel) * paintLeft();
      } else if (paintWeight > -0.5) {
        // Or a lane's wheel tracks: two bands of polished asphalt, soft enough to need no
        // filtering, gone before they are a pixel wide. They wander a little, as drivers do.
        float spread = surfaceBroad(vWorldPosition.xz);
        float patches = surfacePatches(vWorldPosition.xz);
        // Tyres scrub and engines drip where cars wait before a junction (roadMarkings.ts).
        float waits = vRoadUV.x;
        float across = vRoadUV.y * halfWidth + clamp(spread, -2.0, 2.0) * 0.07;
        float fromTrack = (abs(across) - ${WHEEL_TRACK_OFFSET.toFixed(3)}) / 0.26;
        float wheels = exp(-fromTrack * fromTrack);
        float left = leftHere(spread, patches);
        color = vec3(${trackColor.r.toFixed(4)}, ${trackColor.g.toFixed(4)}, ${trackColor.b.toFixed(4)});
        float worn = wheels * ${TRACK_STRENGTH.toFixed(3)} * (left + 0.6 * waits);
        // The load breaks the wheel paths up into a net of cracks, in places, and sooner there.
        float tired = smoothstep(0.7, 1.7, patches + spread * 0.5 + waits * 0.5) * tear * wheels;
        float drips = exp(-across * across * 9.0) * waits;
        if (max(tired, drips) > 0.02) {
          vec4 close = asphaltAt(roadWarp(vWorldPosition.xz, spread), tearPixel);
          worn += drips * (0.35 + 0.65 * smoothstep(0.45, 0.7, close.b)) * ${OIL_STRENGTH.toFixed(3)};
          worn += crazed(close, tearPixel) * tired * ${CRAZE_STRENGTH.toFixed(3)};
        }
        alpha *= min(worn, 1.0) * (1.0 - smoothstep(60.0, 140.0, vFogDepth));
      } else if (paintWeight < -2.5) {
        // Or a gravel road's middle: two ruts, and what grows between them where no wheel goes.
        float away = 1.0 - smoothstep(${ROAD_EDGE_FADE[0].toFixed(1)}, ${ROAD_EDGE_FADE[1].toFixed(1)}, length(vViewPosition));
        float wander = (latticeNoise(vWorldPosition.xz * 0.11) - 0.5) * 0.5;
        float across = abs(vRoadUV.y * halfWidth + wander);
        float ragged = latticeNoise(vWorldPosition.xz * 1.1 + 7.0) * 0.5 + latticeNoise(vWorldPosition.xz * 5.3) * 0.5 - 0.5;
        float overgrown = smoothstep(0.3, 0.62, latticeNoise(vWorldPosition.xz * 0.05 + 19.0) * 0.65 + latticeNoise(vWorldPosition.xz * 0.31) * 0.35);
        float grass = (1.0 - smoothstep(0.08, 0.5, across + ragged * 0.45)) * overgrown * ${RUT_GRASS_STRENGTH.toFixed(3)};
        float fromRut = (across - ${WHEEL_TRACK_OFFSET.toFixed(3)}) / 0.27;
        float rut = exp(-fromRut * fromRut) * (0.55 + 0.45 * overgrown) * ${RUT_STRENGTH.toFixed(3)};
        color = mix(vec3(${RUT_COLOR.r.toFixed(4)}, ${RUT_COLOR.g.toFixed(4)}, ${RUT_COLOR.b.toFixed(4)}), groundLook(vWorldPosition.xz, uGrassColor) * (0.8 + 0.2 * latticeNoise(vWorldPosition.xz * 9.0)), grass / max(grass + rut, 1e-4));
        grown = grass / max(grass + rut, 1e-4);
        alpha *= min(grass + rut, 1.0) * away;
      } else {
        // What lies along the road's edge (roadEdges.ts), its outline broken by noise so it is
        // no second clean line: gravel out over the grass, or dirt against a kerb.
        float spread = surfaceBroad(vWorldPosition.xz);
        float patches = surfacePatches(vWorldPosition.xz);
        float lies = leftHere(spread, patches);
        vec4 close = asphaltAt(roadWarp(vWorldPosition.xz, spread), tearPixel);
        alpha *= 1.0 - smoothstep(${ROAD_EDGE_FADE[0].toFixed(1)}, ${ROAD_EDGE_FADE[1].toFixed(1)}, length(vViewPosition));
        float ragged = close.a - 0.5;
        if (paintWeight > -1.5) {
          float edge = vRoadUV.y * halfWidth + ${ROAD_EDGE_STRIPS.verge.middle.toFixed(3)};
          float out_ = edge + ragged * 0.55;
          color = vec3(${VERGE_COLOR.r.toFixed(4)}, ${VERGE_COLOR.g.toFixed(4)}, ${VERGE_COLOR.b.toFixed(4)}) * (0.8 + 0.4 * latticeNoise(vWorldPosition.xz * 11.0));
          float gravel = smoothstep(-0.25, 0.1, out_) * (1.0 - smoothstep(0.25, 1.0, out_)) * lies * ${VERGE_STRENGTH.toFixed(3)};
          // The ground comes in over the asphalt's edge all along, further in some places than
          // others, thickening to all there is at the edge itself: the asphalt's own outline is
          // one clean line, and shows wherever it is not wholly covered. In the ground's very
          // colour, so that what covers it has no outline of its own on the other side.
          float reach = ${CREEP_REACH.toFixed(3)} * (1.0 + clamp(patches, -2.0, 2.0) * 0.2);
          float inward = clamp(1.0 + edge / reach, 0.0, 1.0);
          float tufts = latticeNoise(vWorldPosition.xz * 1.7 + 13.0) * 0.45 + latticeNoise(vWorldPosition.xz * 6.1) * 0.55;
          float creep = smoothstep(0.0, 1.0, clamp(inward * 1.55 - tufts * 0.75 * (1.0 - inward), 0.0, 1.0))
            * (1.0 - smoothstep(0.1, 0.5, edge));
          float cover = gravel + creep * (1.0 - gravel);
          grown = creep * (1.0 - gravel) / max(cover, 1e-4);
          color = mix(color, groundLook(vWorldPosition.xz, uGrassColor), grown);
          // With no kerb to hold it, asphalt breaks up from its edge in.
          float broken = smoothstep(-0.95, -0.3, edge) * smoothstep(0.2, 1.4, patches - spread * 0.5) * tear;
          if (broken > 0.01) {
            float crack = crazed(close, tearPixel) * broken * ${(CRAZE_STRENGTH).toFixed(3)} * (1.0 - cover);
            color = mix(color, vec3(${GUTTER_COLOR.r.toFixed(4)}, ${GUTTER_COLOR.g.toFixed(4)}, ${GUTTER_COLOR.b.toFixed(4)}), crack / max(cover + crack, 1e-4));
            grown *= cover / max(cover + crack, 1e-4);
            cover += crack;
          }
          alpha *= cover;
        } else {
          float out_ = vRoadUV.y * halfWidth - ${(-ROAD_EDGE_STRIPS.gutter.middle).toFixed(3)} + ragged * 0.3;
          color = vec3(${GUTTER_COLOR.r.toFixed(4)}, ${GUTTER_COLOR.g.toFixed(4)}, ${GUTTER_COLOR.b.toFixed(4)});
          float dirt = lies * smoothstep(-0.6, -0.05, out_) * ${GUTTER_STRENGTH.toFixed(3)};
          float foot = clamp(1.0 + (out_ - ragged * 0.18) / ${KERB_SHADE_REACH.toFixed(3)}, 0.0, 1.0);
          float dark = dirt + foot * foot * ${KERB_SHADE.toFixed(3)} * (1.0 - dirt);
          // The road settles away from its kerb, and a crack opens a hand or two out, in stretches.
          float opened = smoothstep(0.3, 1.2, patches + spread * 0.4) * tear;
          dark += tearLine(abs(vRoadUV.y * halfWidth + 0.02 + ragged * 0.5), 0.016, tearPixel) * opened * ${KERB_CRACK_STRENGTH.toFixed(3)} * (1.0 - dark);
          alpha *= dark;
        }
      }
      // Most of a wheel track's strip, and the far side of an edge's, shows nothing: under one
      // step of the screen's colour. Lit all the same, they shaded much of each lane twice.
      if (alpha < 0.004) discard;
    }

    // Cross-fall: tilt the normal toward the crown, away from whichever kerb this
    // fragment is nearer. See ROAD_CAMBER.
    vec3 cambered = normalize(vWorldNormal - vRoadSide * (vRoadUV.y * uCamber));
    // Rain darkens a road and leaves water in its hollows. Not in a tube, nor on a deck's
    // walls and underside.
    float wetness = 0.0;
    if (uWetness > 0.0) {
      wetness = (1.0 - structure) * (1.0 - uInTunnel);
      puddle *= wetness * min(uWetGloss, 1.0) * (1.0 - grown);
      color *= mix(1.0, wetTint(puddle), wetness);
    }
    float shadowMask = 1.0;
    if (uInTunnel < 0.5) shadowMask = getShadowMask() * cloudSunlight(vWorldPosition);
    vec3 litColor = uInTunnel > 0.5
      ? color * uTunnelLight
      : (uCelShaded > 0.5
          ? shadeSurfaceCel(color, cambered, shadowMask, vViewPosition)
          : shadeSurface(color, cambered, shadowMask, vViewPosition));
    // What lights a soffit by day is the sunlit ground round the bridge, which the
    // hemisphere's fixed ground colour stands for far too darkly: a concrete underside came
    // out black at noon. A share of the sun the ground throws back up, to the faces turned
    // away from the sky, by how far they are turned.
    vec3 sunDirection = normalize(uSunDirection);
    float bounce = structure * (1.0 - uInTunnel) * clamp(0.5 - geometryNormal.y * 0.5, 0.0, 1.0);
    // Greyed: the ground throws back its own colours, not the low sun's orange.
    vec3 bounceColor = mix(uSunColor, vec3(dot(uSunColor, vec3(0.3333))), 0.7);
    litColor += uStructureColor * bounceColor * uSunIntensity * max(sunDirection.y, 0.0)
      * ${DECK_GROUND_BOUNCE.toFixed(3)} * bounce * RECIPROCAL_PI;
    // The night fill and the lamp pools are both graded for asphalt, so a street reads at
    // night: on concrete ten times as pale they lit a deck's soffit and walls cream at
    // midnight, the brightest things in the street. The fill comes off them whole, and the
    // pools down to DECK_POOL_RESPONSE: the lamps stand on the deck, inside its outer walls.
    // The night sky's ambient stays.
    if (uInTunnel < 0.5) {
      vec3 night = nightStreetLight(vViewPosition, cambered);
      vec3 pools = lampPoolLight(vWorldPosition, cambered);
      vec3 street = night - pools * ${DECK_POOL_RESPONSE.toFixed(3)};
      litColor = litColor - color * street * structure * RECIPROCAL_PI;
      // The road itself takes NIGHT_ASPHALT of it, and so does its gravel: whole, the verges
      // were the brightest thing on the ground.
      litColor -= color * night * ${(1 - NIGHT_ASPHALT).toFixed(3)} * max(uWear, verge * (1.0 - grown)) * (1.0 - structure) * RECIPROCAL_PI;
      // What is ground takes what the ground does: none of the fill, and its share of a pool.
      // Lit as the road is, it drew a pale line along every road by night.
      litColor -= color * (night - pools * ${LAMP_POOL_GROUND_RESPONSE.toFixed(3)}) * grown * RECIPROCAL_PI;
      // And a path through a park little of the fill: no street's lamps are near it, and pale
      // gravel lit as if they were glowed across the dark grass. A lamp that is there counts.
      litColor -= color * (night - pools) * uUnlit * (1.0 - structure) * RECIPROCAL_PI;
      litColor = max(litColor, vec3(0.0));
    }
    color = litColor;

    // Asphalt is a rough dielectric: nearly matte head-on, but it picks the sky up at a
    // grazing angle, which is why a road ahead of you always looks paler and slightly wet
    // while the same road under your wheels looks black. A Fresnel-weighted sky term is
    // the cheap version of that, and it is the single strongest realism cue on a surface
    // this large and this flat.
    vec3 viewDirection = normalize(cameraPosition - vWorldPosition);
    float grazing = pow(1.0 - clamp(dot(viewDirection, cambered), 0.0, 1.0), 5.0);
    color += uSkyColor * uAmbientIntensity * grazing * 0.025 * uWear * (1.0 - uInTunnel) * (1.0 - wetness * uWetness);
    if (wetness > 0.0) color += wetness * wetShine(vWorldPosition, cambered, viewDirection, mix(uWetGloss, ${WET_GLOSS.soil.toFixed(2)}, grown), puddle, shadowMask);

    // A deck writes depth (see getOrCreateRoadMaterial's 'elevated' variant), and a depth
    // write happens whatever the fragment's alpha is — so the see-through fringe the tip
    // fade and the edge fade leave behind was punching a hole through everything drawn
    // after it, most visibly the water and the road under a bridge's own end. Ground
    // roads do not write depth and so keep the soft fade; on a deck the near-invisible
    // fringe is discarded outright instead of written as an invisible occluder.
    if (alpha * uOpacity < uAlphaClip) discard;

    gl_FragColor = vec4(color, alpha * uOpacity);

    #include <logdepthbuf_fragment>
    #include <tonemapping_fragment>
    // THREE.Color stores values in linear space (ColorManagement); built-in
    // materials convert back to the renderer's sRGB output via this chunk, but
    // a custom ShaderMaterial has to opt in explicitly or everything renders
    // far too dark.
    #include <colorspace_fragment>
    // Last, as three's own: the colour comes graded (skyFog.ts).
    float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
  }
`;

/**
 * A pavement on a bridge is mapped as a deck of its own, and where the carriageway's deck
 * is drawn wider than the map's kerbs the two overlap. Decks write depth, and level with
 * each other, as decks side by side are made to stand (sideBySideDecks), the two flickered
 * for every pixel of the overlap, beige through asphalt. The carriageway wins there, as it
 * does on the ground, where it is drawn over the path: won by the pavement, the pavement
 * widened in a square step where its deck began.
 */
export const PAVEMENT_DECK_DEPTH_BIAS = DEPTH_BIAS.surface * 0.5;

/**
 * `elevated` selects the deck variant of a family's material: same paint, but it writes
 * depth.
 *
 * At ground level roads deliberately do not write depth (see the `depthWrite` note
 * below), because two coplanar ribbons crossing at a junction cannot be separated by a
 * depth test and flicker if you try. A deck several meters up is not coplanar with
 * anything — it is the one road surface with a world underneath it — and not writing
 * depth there means whatever is drawn afterwards paints straight through it: the road the
 * bridge crosses over shows up on top of the bridge, which is the single most obvious way
 * a grade separation reads as broken. Only geometry actually standing off the ground gets
 * this variant, so the junction flicker the ground variant avoids is left exactly as it
 * was.
 */
/** How bright a tube's lamps make the road under them, in linear light: about what the sun
 * and sky give an open road at noon (shadeSurface, some 0.85 of its colour), a little warm.
 * As the sRGB colour 0xc9c1ad it was about half that, and under tone mapping the road came
 * out black beside the tube's pale, unlit walls. */
const TUNNEL_ROAD_LIGHT: readonly [number, number, number] = [0.9, 0.86, 0.74];

/** The region's own gravel: what the ground there is made of, with the grass worn off. */
const gravelColor = (): THREE.Color => muteColor(new THREE.Color(ROAD_STYLES.path.color), GROUND_MUTING).lerp(groundColors().open, 0.22);
/** What grows in the middle of a gravel road and over asphalt's edges until the build has its
 * map of the ground's colour (groundLook): the region's open ground. */
const grassColor = (): THREE.Color => groundColors().open.clone();

export function getOrCreateRoadMaterial(
  kind: string,
  materialsMap: Map<string, THREE.ShaderMaterial>,
  elevated = false,
  tunnel = false,
  celShaded = false,
  /** The build's map of the ground, for the ground to come in over a road's edge. */
  ground?: GroundBlendUniforms,
): THREE.ShaderMaterial {
  const styleKey = getRoadStyleKey(kind);
  // Both flags in the key: one taking the other's place handed a tube's paint (elevated and
  // in a tube) the deck paint's sunlit material, or the deck paint the tube's.
  // The three classes of asphalt look the same (ROAD_STYLES), and drawn one after another
  // with a material each they were half of the roads' changes of material.
  const look = ROAD_STYLES[styleKey].color === ASPHALT.color ? 'asphalt' : styleKey;
  const cacheKey = `${look}${elevated ? ':deck' : ''}${tunnel ? ':tunnel' : ''}`;
  const fullCacheKey = `${cacheKey}:${celShaded ? 'cel' : 'smooth'}`;
  const cached = materialsMap.get(fullCacheKey);
  if (cached) return cached;

  const style = ROAD_STYLES[styleKey];
  const laidOnGround = !elevated && styleKey !== 'pier';
  // Paint is pulled clear of what it marks wherever that is. A deck writes its depth, and seen
  // along the bridge the two differ by far more than any share of the distance (SLOPE_PULL_PIXELS):
  // pulled by DEPTH_BIAS.decal, up to a third of a deck's lines went under it from eye height.
  const pulled = laidOnGround || styleKey === 'paint';
  const material = new THREE.ShaderMaterial({
    // On the ground: pulled clear of the terrain it lies on, like every surface laid there
    // (GROUND_SURFACE_PULL). A pier is a deck over the water whichever variant draws it.
    ...(pulled ? pullGroundSurface({ vertexShader: ROAD_VERTEX_SHADER, fragmentShader: ROAD_FRAGMENT_SHADER }) : {
      vertexShader: withLogDepthBias(ROAD_VERTEX_SHADER, styleKey === 'path' || styleKey === 'paved' ? PAVEMENT_DECK_DEPTH_BIAS : DEPTH_BIAS.surface),
      fragmentShader: ROAD_FRAGMENT_SHADER,
    }),
    // THREE.UniformsLib.fog supplies fogColor/fogDensity — for built-in material
    // types WebGLPrograms auto-merges that in, but for a plain ShaderMaterial the
    // renderer's per-frame uniform cache is just `material.uniforms` verbatim, so
    // without merging it in ourselves `material.fog = true` crashes the renderer
    // the first time it tries to refresh a fog uniform that was never declared here.
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, THREE.UniformsLib.lights, {
      ...createSceneLightingUniforms(),
      uColor: { value: styleKey === 'path' ? gravelColor() : new THREE.Color(style.color) },
      uGravel: { value: styleKey === 'path' && laidOnGround ? 1 : 0 },
      uGrassColor: { value: grassColor() },
      uLineColor: { value: new THREE.Color(style.lineColor) },
      uEdgeFade: { value: style.edgeFade ? 1 : 0 },
      uOpacity: { value: style.opacity },
      uWear: { value: style.wear },
      // Paths are a worn line through grass, not a built carriageway — nothing crowned
      // them, so they stay flat. `wear` already means "is this a paved surface".
      uCamber: { value: ROAD_CAMBER * style.wear },
      // Asphalt shines most; a gravel path drinks the rain, and paint lies on wet asphalt.
      uWetGloss: { value: styleKey === 'paint' || style.wear > 0 || style.cobble ? WET_GLOSS.road : style.slabs || style.planks ? WET_GLOSS.paved : WET_GLOSS.soil },
      // Only the depth-writing deck variant clips; a ground ribbon keeps its full soft
      // fade because nothing it writes can occlude anything. See the fragment shader.
      // Paint on a deck is laid over it like paint on the ground: it writes no depth, so
      // it has nothing to clip, and clipped, a line thinner than a pixel was gone.
      uAlphaClip: { value: elevated && styleKey !== 'paint' ? 0.35 : 0 },
      uPlanks: { value: style.planks ? 1 : 0 },
      uSlabs: { value: style.slabs ? 1 : 0 },
      uCobble: { value: style.cobble ? 1 : 0 },
      uPaintLine: { value: styleKey === 'paint' ? 1 : 0 },
      uUnlit: { value: styleKey === 'path' || styleKey === 'pier' ? 1 - NIGHT_PATH : 0 },
      // A road in a tube is lit by the tube's lamps, the same at noon and midnight, like
      // the walls beside it (tunnelGeometry.ts) rather than by a sky it cannot see.
      uInTunnel: { value: tunnel ? 1 : 0 },
      uTunnelLight: { value: new THREE.Color().setRGB(...TUNNEL_ROAD_LIGHT) },
      uCelShaded: { value: celShaded ? 1 : 0 },
      uStructureColor: { value: new THREE.Color(DECK_CONCRETE_COLOR) },
    }]),
    /**
     * Every family blends now, and none of them writes depth — except the deck variant,
     * which does; see `elevated` above.
     *
     * Two roads of the same class are exactly coplanar where they cross, so the depth
     * test cannot separate them — whichever fragment won that pixel flickered as the
     * camera moved, and no amount of millimetre elevation stepping fixed it because the
     * gaps sit below the depth buffer's resolution at the distances roads are seen from.
     * With depth writes off, roads simply paint over each other in `roadRenderOrder`,
     * which is deterministic per road, so a junction resolves the same way every frame
     * from every angle. Nothing is lost by not writing: roads lie flat on the ground and
     * never occlude anything above them, and they still depth-*test* against terrain and
     * buildings.
     *
     * Blending is also what makes the tip fade in the shader read as a fade rather than
     * as a hard alpha cutoff against the ground.
     */
    transparent: true,
    depthWrite: elevated && styleKey !== 'paint',
    fog: true,
    lights: true,
    // No polygonOffset: the pull above holds a road off the terrain, and an offset on top
    // of it has no cap, so a road seen along the ground came up in front of walls half as
    // far off. See depthBias.ts.
  });
  // Put in after the merge above, which copies: these are the one shared set.
  Object.assign(material.uniforms, groundLookUniforms(ground), WET_UNIFORMS, CLOUD_SHADOW_UNIFORMS, { uGroundWear: groundWearUniform(), uAsphalt: asphaltUniform(), uNoiseLattice: noiseLatticeUniform() });
  materialsMap.set(fullCacheKey, material);
  return material;
}
