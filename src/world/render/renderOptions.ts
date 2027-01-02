import {
  DEFAULT_TERRAIN_SETTINGS,
  normalizeTerrainSettings,
  type TerrainSettings,
} from '@/world/terrain/terrain';
import {
  COARSE_ELEVATION_CELL_SIZE,
  COARSE_INNER_ELEVATION_CELL_SIZE,
  ELEVATION_CELL_SIZE,
  ELEVATION_COARSE_INNER_REACH,
  ELEVATION_INNER_REACH,
  ELEVATION_INNER_TILE_ZOOM,
  ELEVATION_TILE_ZOOM,
  ELEVATION_ULTRA_INNER_REACH,
  FINE_ELEVATION_CELL_SIZE,
  LOW_ELEVATION_CELL_SIZE,
  ULTRA_ELEVATION_CELL_SIZE,
} from '@/world/terrain/elevation';
import { DEFAULT_WORLD_GENERATION, normalizeWorldGeneration, type WorldGeneration } from '@/world/worldGeneration';

import type { GrassLook } from '@/world/terrain/grassTufts';
import { clampedOr, DEFAULT_POST_EFFECTS, normalizePostEffects, postEffectsActive, type PostEffects } from './colorGrade';

/** Which world surfaces to render and at what quality; persisted to localStorage between sessions. */
export type RenderQuality = 'performance' | 'balanced' | 'high';
/** When the render budget (renderBudget.ts) may lower what the options ask for: never, once the
 * game is under some twenty frames a second, or whenever it is not smooth. */
export type AutoQuality = 'off' | 'slow' | 'on';
const AUTO_QUALITIES: readonly AutoQuality[] = ['off', 'slow', 'on'];
/** The street lamps' light, baked into a map the ground, roads and walls read (lampLightMap.ts):
 * none, or baked at 4m or 2m a texel. */
export type LampLightBake = 'off' | 'low' | 'high';
/** The sun's shadow map: none; baked, drawn again only when the view recentres, the world
 * changes or something casting moves (the runtime's shadow block); or drawn every frame. */
export type ShadowMode = 'off' | 'baked' | 'live';
/** The shadow map's size and reach: each tier's SHADOW_QUALITY. */
export type ShadowResolution = 'low' | 'medium' | 'high';
/** A distance, as one of the tiers' own: near is Performance's, medium Balanced's, far High's. */
export type ViewDistance = 'near' | 'medium' | 'far';
/** The elevation grid the ground is cut on: one 64m grid, or nested 16/32m, 8/16m or 4/8m
 * (groundGridSpecFor). */
export type GroundDetail = 'low' | 'coarse' | 'fine' | 'ultra';
/** How the ground, the landuse and the pavements are lit: Lambert, or physically based with
 * the ground's patterns (terrain/surfacePattern.ts). */
export type LightingModel = 'simple' | 'full';
/** How often the generated benches and bins stand along a street (streetFurniture.ts). */
export type PropDensity = 'sparse' | 'normal' | 'dense';
/** How finely the sculptures at the map's artworks are modelled (props/artworks.ts): not at
 * all, their masses in a few facets, rounded with a second material, or fully ornamented. */
export type ArtworkComplexity = 'off' | 'simple' | 'detailed' | 'intricate';
/** How the buildings past the full facades are drawn (buildingSkyline.ts): with each one's
 * own window grid, frames and shop, or with one generic grid that costs less to build. */
export type DistantBuildings = 'simple' | 'matched';

/** Whether to use cell-shaded (toon) lighting instead of smooth shading. */
export type CelShaded = boolean;
/** How edges are smoothed (postEffects.ts): not at all, FXAA in the post pass, or 2 or 4
 * samples a pixel in its scene target. */
export type Antialiasing = 'off' | 'fxaa' | 'msaa2' | 'msaa4';

export interface RenderOptions extends GrassLook {
  /** The preset last chosen: it set the options in QualityPreset and still decides what no
   * option names (the facade and tree budgets, the pixel ratio). */
  quality: RenderQuality;
  /** Lets the render budget lower what these options ask for while frames run slow, and raise
   * it back. Not a tier's: pressing one leaves it alone. */
  autoQuality: AutoQuality;
  /** Shows each frame for as many refreshes as the last while they cannot all keep up with
   * the screen (framePacer.ts). Not a tier's either, and idle under automatic quality, which
   * goes by how long frames take. */
  steadyFrames: boolean;
  ground: boolean;
  parks: boolean;
  water: boolean;
  roads: boolean;
  buildings: boolean;
  facades: boolean;
  /** Detailed 3D landmark models streamed from Mapbox on top of the environment. */
  landmarks: boolean;
  /** Street furniture at all, mapped and generated: the Props setting's None. */
  streetFurniture: boolean;
  streetLights: boolean;
  facadeDetails: boolean;
  cinematicMaterials: boolean;
  lampLight: LampLightBake;
  shadows: ShadowMode;
  shadowResolution: ShadowResolution;
  /** How far the city is drawn: the skyline, and the fog that hides its edge. */
  drawDistance: ViewDistance;
  /** The same in metres, as the player set it, over what the option above and the PS2 look
   * say; null leaves it to them. */
  sightMeters: number | null;
  /** The haze against what hides the city's edge at its distance, 1. No tier's. Well under that
   * by default (DEFAULT_HAZE). */
  haze: number;
  /** How far the street detail reaches detail is planned from: the level of detail. */
  detailDistance: ViewDistance;
  /** How far of that the trees, lamps, benches and the rest are drawn, 1 as made. */
  detailScale: number;
  /** How far the buildings are drawn in full (facades, roofs); past it they are the
   * skyline's (FACADE_DISTANCE). */
  facadeDistance: ViewDistance;
  distantBuildings: DistantBuildings;
  groundDetail: GroundDetail;
  lighting: LightingModel;
  propDensity: PropDensity;
  artworks: ArtworkComplexity;
  /** The frame's resolution as a share of the tier's pixel ratio, and of the PS2 look's lines
   * (RESOLUTION_BOUNDS). The player's alone: the render budget lowered it to 35% until
   * 2027-01-02, and leonel would rather have a slower picture than a coarser one. */
  resolution: number;
  /** Changing it rebuilds nothing: the runtime hands it to the post pass alone. */
  antialias: Antialiasing;
  /** Grass blades round the camera in the wind (terrain/grassTufts.ts). On by default since
   * 2026-12-27; none at the performance tier's simple lighting. */
  grass: boolean;
  /** The patches, stripes and plots over the bare ground and the landuse
   * (terrain/surfacePattern.ts). On by default, on every tier: without them a lawn, a field
   * and a forest floor are flat sheets of one colour. Off is the cheap path, where the
   * landuse is merged into a mesh a tile, since each pattern's frame is its polygon's own. */
  groundPatterns: boolean;
/** The PS2 look (retroLook.ts): a 448-line frame upscaled with hard pixels, 16-bit
 * colour, the smallest shadow map, and a shorter, foggier draw distance. On by default,
 * because it is also the cheapest way to draw the world. */
retro: boolean;
/** Whether to use cell-shaded (toon) lighting instead of smooth shading. */
celShaded: boolean;
  /** The colour grade, bloom, grain and aberration (colorGrade.ts, postEffects.ts). The
   * grade and the grain are no tier's; Performance goes without the bloom and the aberration
   * (`tierPostEffects`). Changing any of it rebuilds nothing: the runtime hands it to the post pass alone. */
  postEffects: PostEffects;
  /** Draws every collision frame, contact and suspension ray the physics world is
   * actually solving, over the top of the scene. See physics/debugRenderer.ts. */
  physicsWireframe: boolean;
  /**
   * The explicit debug/editor override for backlog item 9's surface-visibility split:
   * draws every road in range, including tunnels and fully-covered ground roads that
   * `surfaceVisibility` (`./surfaceVisibility.ts`) hides by default. Only ever exposed
   * from the developer panel, itself gated behind `?dev=1` (see devMode.ts) — a normal
   * player never reaches this flag, and it never affects which roads exist in `WorldData`
   * or are routable, only which ones get a drawn surface.
   */
  debugShowHiddenRoads: boolean;
  /** How tall the mapped landuse stands and how its edges slope — the ground both the
   * renderer and the physics world read. See terrain.ts. */
  terrain: TerrainSettings;
  /** How much of the map the world is generated from, and how: buildings, roads, trees.
   * Applied to the map data before the renderer and the colliders see it; see
   * worldGeneration.ts. */
  world: WorldGeneration;
}

/** What pressing a quality tier sets. Anything changed afterwards makes the settings Custom
 * (matchesQualityPreset) until a tier is pressed again. The PS2 look, the street lights and
 * the world's own settings are not the tier's: they are what the player is looking at, not
 * how well it is drawn. */
export type QualityPreset = Pick<RenderOptions,
  | 'cinematicMaterials' | 'facadeDetails' | 'lampLight' | 'shadows' | 'shadowResolution'
  | 'drawDistance' | 'sightMeters' | 'detailDistance' | 'detailScale' | 'facadeDistance' | 'distantBuildings' | 'groundDetail'
  | 'lighting' | 'streetFurniture' | 'propDensity' | 'artworks' | 'resolution' | 'celShaded' | 'antialias'>;

/** Each tier as it drew before the options were its own: Performance, the default since
 * 2026-11-29, has no shadow map, no baked lamp light and no cinematic materials, sees as
 * far as its own tier, and cuts and lights the ground the cheap way. */
export const QUALITY_PRESETS: Readonly<Record<RenderQuality, Readonly<QualityPreset>>> = {
  performance: {
    cinematicMaterials: false, facadeDetails: false, lampLight: 'off', shadows: 'off', shadowResolution: 'low',
    drawDistance: 'near', sightMeters: null, detailDistance: 'near', detailScale: 1, facadeDistance: 'near', distantBuildings: 'simple',
    groundDetail: 'low', lighting: 'simple',
    streetFurniture: true, propDensity: 'normal', artworks: 'simple', resolution: 1, celShaded: false, antialias: 'fxaa',
  },
  balanced: {
    cinematicMaterials: true, facadeDetails: true, lampLight: 'high', shadows: 'baked', shadowResolution: 'medium',
    drawDistance: 'medium', sightMeters: null, detailDistance: 'medium', detailScale: 1, facadeDistance: 'medium', distantBuildings: 'matched',
    groundDetail: 'low', lighting: 'full',
    // FXAA, not MSAA, since 2026-12-14: four samples a pixel were most of the frame at Nacka
    // (0.9 fps against 3.1 under SwiftShader), for edges the PS2 look's hard pixels and
    // dither mostly hide anyway. High keeps them.
    streetFurniture: true, propDensity: 'normal', artworks: 'simple', resolution: 1, celShaded: false, antialias: 'fxaa',
  },
  high: {
    cinematicMaterials: true, facadeDetails: true, lampLight: 'high', shadows: 'baked', shadowResolution: 'high',
    drawDistance: 'far', sightMeters: null, detailDistance: 'far', detailScale: 1, facadeDistance: 'medium', distantBuildings: 'matched',
    groundDetail: 'ultra', lighting: 'full',
    streetFurniture: true, propDensity: 'normal', artworks: 'intricate', resolution: 1, celShaded: false, antialias: 'msaa4',
  },
};

const PRESET_KEYS = Object.keys(QUALITY_PRESETS.performance) as Array<keyof QualityPreset>;

/** The options with `quality` pressed: its preset over everything it sets. */
export function applyQualityPreset(options: RenderOptions, quality: RenderQuality): RenderOptions {
  return { ...options, quality, ...QUALITY_PRESETS[quality], postEffects: tierPostEffects(options, quality) };
}

/**
 * Performance goes without the two effects that are passes of their own, the aberration a whole
 * frame's and the bloom seven small ones; a phone's chip pays for each target it changes to. They
 * are no part of a tier otherwise: both can be switched on again there, and are what they were by
 * default once it is left. The grain is a few sums in a pass that is there anyway.
 */
function tierPostEffects({ quality: before, postEffects }: RenderOptions, quality: RenderQuality): PostEffects {
  if (quality === 'performance') return { ...postEffects, bloom: false, chromaticAberration: false };
  if (before !== 'performance') return postEffects;
  const { bloom, chromaticAberration } = DEFAULT_POST_EFFECTS;
  return { ...postEffects, bloom, chromaticAberration };
}

/** Whether every option the tier sets is still what it set; false is Custom. */
export function matchesQualityPreset(options: RenderOptions): boolean {
  const preset = QUALITY_PRESETS[options.quality];
  return PRESET_KEYS.every((key) => options[key] === preset[key]);
}

/** The surveyed ground (Hills at Real) with no landuse relief over it, off since 2026-11-29:
 * the mounds are made-up heights, and their banks a seam at every polygon edge. The relief is
 * still a choice (Height differences); DEFAULT_TERRAIN_SETTINGS stays the relief's own
 * settings for when it is on. */
const DEFAULT_GROUND: TerrainSettings = { ...DEFAULT_TERRAIN_SETTINGS, enabled: false };

/** Since 2027-01-02, leonel having asked for "way less haze". At the PS2 look's distance a house
 * at the city's edge still loses over half its colour to it, so that what comes up there comes
 * out of the haze; a street's length away nothing is lost to speak of. */
export const DEFAULT_HAZE = 0.35;

/** Balanced, the default since 2026-12-05: full lighting, the baked sun shadow map and the
 * baked lamp light, on the single 64 m ground grid (Balanced's and Performance's own since
 * 2026-12-09: every surface is cut onto the grid's triangles, and on the nested 16/32 m grid
 * that cutting was much of a load, for hills a car hardly tells apart). */
export const DEFAULT_RENDER_OPTIONS: RenderOptions = {
  quality: 'balanced', autoQuality: 'slow', steadyFrames: true, ground: true, parks: true, water: true,
  roads: true, buildings: true, facades: true, landmarks: true, streetLights: true,
  ...QUALITY_PRESETS.balanced,
  grass: true, grassSize: 1, grassArea: 1, grassOrigin: 'player', grassHeight: 1, grassDensity: 1, grassWidth: 1, grassWind: 1, grassWindSpeed: 1, grassContrast: 1,
  haze: DEFAULT_HAZE, groundPatterns: true, retro: true, physicsWireframe: false, celShaded: false,
  debugShowHiddenRoads: false,
  postEffects: { ...DEFAULT_POST_EFFECTS },
  terrain: { ...DEFAULT_GROUND },
  world: { ...DEFAULT_WORLD_GENERATION },
};

/** How the grass is shaped, as against whether there is any. */
const GRASS_LOOK = ['grassSize', 'grassArea', 'grassOrigin', 'grassHeight', 'grassDensity', 'grassWidth', 'grassWind', 'grassWindSpeed', 'grassContrast'] as const;

/** Shared by the normalizer and the sliders, so none can offer what would be clamped away. Far
 * either side of what looks right, as leonel asked (2026-12-27): "let the sliders go very high
 * and low". */
export const SLIDER_BOUNDS = {
  grassSize: { min: 0.2, max: 8, step: 0.05 },
  grassArea: { min: 0.1, max: 3, step: 0.05 },
  grassHeight: { min: 0.1, max: 5, step: 0.05 },
  grassDensity: { min: 0.05, max: 5, step: 0.05 },
  grassWidth: { min: 0.2, max: 6, step: 0.05 },
  // A thousandth at the least: leonel asked for "super low wind" (2026-12-27).
  grassWind: { min: 0, max: 5, step: 0.001 },
  grassWindSpeed: { min: 0, max: 5, step: 0.001 },
  grassContrast: { min: 0, max: 3, step: 0.05 },
  haze: { min: 0, max: 5, step: 0.05 },
  detailScale: { min: 0.3, max: 5, step: 0.05 },
} as const satisfies Partial<Record<keyof RenderOptions, { min: number; max: number; step: number }>>;
export type SliderOption = keyof typeof SLIDER_BOUNDS;
/** Metres. The buildings are loaded no further out (WORLD_DATA_RADIUS). */
export const SIGHT_BOUNDS = { min: 50, max: 1_300, step: 10 } as const;
/** Over 1 the PS2 look has more than its 448 lines; without it the screen's own pixels are the
 * most there is. */
export const RESOLUTION_BOUNDS = { min: 0.1, max: 3, step: 0.05 } as const;

/** The options a change of which rebuilds nothing, so that a slider can be dragged: the runtime
 * hands them to what draws by them (its applyLiveOptions). Any other rebuilds the world. */
const LIVE_OPTIONS: ReadonlySet<keyof RenderOptions> = new Set<keyof RenderOptions>([
  ...Object.keys(SLIDER_BOUNDS) as SliderOption[],
  'grassOrigin', 'sightMeters', 'resolution', 'postEffects', 'antialias', 'autoQuality', 'steadyFrames',
]);

/** Whether `next` is `previous` but for live options. The nested terrain and world settings are
 * the same objects while they are not changed. */
export function onlyLiveOptionsChanged(next: RenderOptions, previous: RenderOptions): boolean {
  return (Object.keys(next) as Array<keyof RenderOptions>).every((key) => LIVE_OPTIONS.has(key) || next[key] === previous[key]);
}

export const RENDER_OPTIONS_STORAGE_KEY = 'terminalvelocity:render-options';
const QUALITIES: readonly RenderQuality[] = ['performance', 'balanced', 'high'];
const SURFACES = ['ground', 'parks', 'water', 'roads', 'buildings', 'facades', 'streetFurniture'] as const;
const FLAGS = ['steadyFrames', 'physicsWireframe', 'grass', 'groundPatterns', 'retro', 'streetLights', 'landmarks', 'debugShowHiddenRoads', 'celShaded'] as const;
/** Flags a tier sets. Before the tiers were presets they were on in a stored payload while
 * the tier ignored them (Performance drew neither), so a payload from then reads them as
 * the tier's and the player's together. */
const PRESET_FLAGS = ['cinematicMaterials', 'facadeDetails'] as const;
const CHOICES = {
  lampLight: ['off', 'low', 'high'],
  shadows: ['off', 'baked', 'live'],
  shadowResolution: ['low', 'medium', 'high'],
  drawDistance: ['near', 'medium', 'far'],
  detailDistance: ['near', 'medium', 'far'],
  facadeDistance: ['near', 'medium', 'far'],
  distantBuildings: ['simple', 'matched'],
  groundDetail: ['low', 'coarse', 'fine', 'ultra'],
  lighting: ['simple', 'full'],
  propDensity: ['sparse', 'normal', 'dense'],
  artworks: ['off', 'simple', 'detailed', 'intricate'],
  antialias: ['off', 'fxaa', 'msaa2', 'msaa4'],
} as const satisfies Partial<Record<keyof QualityPreset, readonly unknown[]>>;

/**
 * A stored or authored payload as options. Whatever a tier sets and the payload does not say
 * comes from its tier's preset, so an old payload, from before the options were there, draws
 * as its tier drew. That one's two shadow and resolution switches are read into the options
 * that took their place: low-quality shadows are the small map. A resolution stored 'dynamic',
 * from when the render budget moved it, is 100%.
 */
export function normalizeRenderOptions(raw: unknown): RenderOptions {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_RENDER_OPTIONS };
  const input = raw as Record<string, unknown>;
  const quality = typeof input.quality === 'string' && (QUALITIES as readonly string[]).includes(input.quality)
    ? input.quality as RenderQuality
    : DEFAULT_RENDER_OPTIONS.quality;
  const options = applyQualityPreset({ ...DEFAULT_RENDER_OPTIONS }, quality);
  for (const surface of SURFACES) {
    if (typeof input[surface] === 'boolean') options[surface] = input[surface];
  }
  for (const flag of FLAGS) {
    if (typeof input[flag] === 'boolean') options[flag] = input[flag];
  }
  // A switch until 2026-12-28, whose off lowered the picture of a slow game all the same.
  if (typeof input.autoQuality === 'boolean') options.autoQuality = input.autoQuality ? 'on' : 'slow';
  else if ((AUTO_QUALITIES as readonly unknown[]).includes(input.autoQuality)) options.autoQuality = input.autoQuality as AutoQuality;
  for (const key of Object.keys(SLIDER_BOUNDS) as SliderOption[]) {
    options[key] = clampedOr(input[key], SLIDER_BOUNDS[key], options[key]);
  }
  if (input.grassOrigin === 'camera' || input.grassOrigin === 'player') options.grassOrigin = input.grassOrigin;
  if (typeof input.sightMeters === 'number') options.sightMeters = clampedOr(input.sightMeters, SIGHT_BOUNDS, SIGHT_BOUNDS.max);
  const fromPresets = typeof input.lighting === 'string';
  for (const flag of PRESET_FLAGS) {
    if (typeof input[flag] !== 'boolean') continue;
    options[flag] = fromPresets ? input[flag] : options[flag] && input[flag];
  }
  if (input.highQualityShadows === false) options.shadowResolution = 'low';
  if (typeof input.resolution === 'number') options.resolution = clampedOr(input.resolution, RESOLUTION_BOUNDS, 1);
  const pick = <K extends keyof typeof CHOICES>(key: K): void => {
    const value = input[key];
    if ((CHOICES[key] as readonly unknown[]).includes(value)) (options as unknown as Record<string, unknown>)[key] = value;
  };
  for (const key of Object.keys(CHOICES) as Array<keyof typeof CHOICES>) pick(key);
  options.postEffects = normalizePostEffects(input.postEffects);
  options.terrain = normalizeTerrainSettings(input.terrain, DEFAULT_GROUND);
  options.world = normalizeWorldGeneration(input.world);
  return options;
}

/**
 * Stamped on what `saveRenderOptions` stores. A browser stores every option whenever any one
 * is changed, so a stored value that was the default of its day says nothing about what the
 * player wanted; the stamp says which defaults a payload was written under.
 *
 * - Before 2: quality defaulted to Balanced (until 2026-11-29), so a Balanced stored before
 *   then is read as Performance, today's default, with everything Performance sets. A
 *   Balanced stored since is a choice.
 * - Before 3: the landuse relief (Height differences) defaulted to Mapped (until
 *   2026-11-29), so a relief stored before then is read as off, today's default.
 * - Before 4: Performance defaulted to Full facades Medium and Distant buildings Matched
 *   (until 2026-12-01), so a Performance payload stored before then moves onto Near and
 *   Simple.
 * - Before 5: quality defaulted to Performance (2026-11-29 to 2026-12-05), so a Performance
 *   payload that still matches its tier is read as Balanced, today's default, with full
 *   lighting and shadows. A Performance changed in any option is the player's own.
 * - Before 6: Performance and Balanced cut the ground on the nested Coarse grid (2026-11-29
 *   to 2026-12-09), so a payload of either that matches its tier but for a Coarse ground is
 *   moved onto Low, the tiers' grid since.
 * - Before 7: Balanced antialiased with MSAA 4x (until 2026-12-14), so a Balanced payload
 *   that matches its tier but for MSAA 4x moves onto FXAA, the tier's since.
 * - Before 9: Hills defaulted to Flat until 2026-11-28 and again for part of 2026-12-23 (8),
 *   so a Flat stored before then is read as Real, today's default. Any other was picked, and
 *   stays.
 * - Before 10: every mapped way was laid (until 2026-12-23), so a stored 'all' is read as
 *   today's default, which leaves the walking paths out.
 * - Before 11: automatic quality was on by default (2026-12-23 to 2026-12-25), so one stored
 *   on is read as today's default, which lowers only a slow game.
 * - Before 12: bloom, film grain and chromatic aberration were off by default (until
 *   2026-12-25), so all three are read as on, today's default. The grade stays as stored.
 * - Before 13: Balanced modelled the artworks Detailed (until 2026-12-27), so a Balanced
 *   payload stored with that is read as Simple, the tier's since.
 * - Before 14: there was no grass to be had (until 2026-12-27), so every payload says off,
 *   and is read as on, today's default.
 * - Before 15: Performance drew bloom and aberration as every tier did (until 2026-12-27), so
 *   both are read as off in a stored Performance, the tier's since.
 * - Before 16: the grass sliders were shares of a small circle of short blades (until
 *   2026-12-28). Of today's field the same shares would be something else altogether, so all
 *   are read as the defaults. Whether there is any grass stays.
 * - Before 17: the haze defaulted to all that hides the city's edge (until 2027-01-02), so a
 *   haze stored at 1 is read as today's default. Any other was dragged there, and stays.
 */
export const RENDER_OPTIONS_REVISION = 17;

export function loadRenderOptions(storage: Pick<Storage, 'getItem'>): RenderOptions {
  try {
    const stored = storage.getItem(RENDER_OPTIONS_STORAGE_KEY);
    if (!stored) return { ...DEFAULT_RENDER_OPTIONS };
    const raw: unknown = JSON.parse(stored);
    let options = normalizeRenderOptions(raw);
    const stamp = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>).revision : undefined;
    const revision = typeof stamp === 'number' && Number.isFinite(stamp) ? stamp : 0;
    // Ahead of the moves that ask whether a payload matches its tier.
    if (revision < 13 && options.quality === 'balanced' && options.artworks === 'detailed') {
      options.artworks = QUALITY_PRESETS.balanced.artworks;
    }
    if (revision < 2 && options.quality === 'balanced') options = applyQualityPreset(options, 'performance');
    if (revision < 3 && options.terrain.enabled) {
      options.terrain = { ...options.terrain, enabled: DEFAULT_GROUND.enabled };
    }
    if (revision < 4 && options.quality === 'performance') {
      if (options.facadeDistance === 'medium') options.facadeDistance = QUALITY_PRESETS.performance.facadeDistance;
      if (options.distantBuildings === 'matched') options.distantBuildings = QUALITY_PRESETS.performance.distantBuildings;
    }
    // Ahead of revision 5's move, which asks whether a payload matches its tier: an untouched
    // tier stored then was on the Coarse ground, its tier's then and not since.
    if (revision < 6 && options.groundDetail === 'coarse'
      && QUALITY_PRESETS[options.quality].groundDetail === 'low'
      && matchesQualityPreset({ ...options, groundDetail: 'low' })) {
      options.groundDetail = 'low';
    }
    if (revision < 5 && options.quality === 'performance' && matchesQualityPreset(options)) {
      options = applyQualityPreset(options, DEFAULT_RENDER_OPTIONS.quality);
    }
    if (revision < 7 && options.quality === 'balanced' && options.antialias === 'msaa4'
      && matchesQualityPreset({ ...options, antialias: QUALITY_PRESETS.balanced.antialias })) {
      options.antialias = QUALITY_PRESETS.balanced.antialias;
    }
    if (revision < 9 && options.terrain.elevation === 0) {
      options.terrain = { ...options.terrain, elevation: DEFAULT_GROUND.elevation };
    }
    if (revision < 10 && options.world.roads === 'all') {
      options.world = { ...options.world, roads: DEFAULT_WORLD_GENERATION.roads };
    }
    if (revision < 11) options.autoQuality = DEFAULT_RENDER_OPTIONS.autoQuality;
    if (revision < 12) options.postEffects = { ...DEFAULT_POST_EFFECTS, grade: options.postEffects.grade };
    if (revision < 14) options.grass = DEFAULT_RENDER_OPTIONS.grass;
    // On for every tier until then, so a stored Performance says nothing of what was wanted.
    if (revision < 15 && options.quality === 'performance') options.postEffects = tierPostEffects(options, 'performance');
    if (revision < 16) options = { ...options, ...Object.fromEntries(GRASS_LOOK.map((key) => [key, DEFAULT_RENDER_OPTIONS[key]])) };
    if (revision < 17 && options.haze === 1) options.haze = DEFAULT_HAZE;
    return options;
  } catch {
    return { ...DEFAULT_RENDER_OPTIONS };
  }
}

export function saveRenderOptions(storage: Pick<Storage, 'setItem'>, options: RenderOptions): void {
  try {
    storage.setItem(RENDER_OPTIONS_STORAGE_KEY, JSON.stringify({ ...options, revision: RENDER_OPTIONS_REVISION }));
  } catch {
    // Persistence is best-effort.
  }
}

/** Lamp caps half as large again as when streets were lit every 30m (STREET_LAMP_SPACING),
 * so the cap still reaches as far down the street as it did.
 *
 * Performance's skyline is short of the others' because the fog is tied to it
 * (fogDensityFor) and the fog is what culls the ground (fogCull.ts): over real elevation the
 * ground, landuse and roads in view are most of a frame's vertices, and each 100 m the fog
 * comes in drops a band of them out of every frame.
 *
 * The trees are spent nearest first, so the count is how far out a wood goes before it stops
 * short. At MIN_TREE_SCALE it fills solid forest as far as trees are planted at the usual haze
 * (840 m, 160 a hectare). Only the ones in view are drawn (farTrees.ts), so the rest cost
 * memory and a moment of planting, not frames. */
export const RENDER_QUALITY = {
  performance: { pixelRatio: 1, facadeInstances: 400, buildingDistance: 350, skylineDistance: 450, streetLightInstances: 160, treeInstances: 60_000 },
  balanced: { pixelRatio: 1.5, facadeInstances: 14_000, buildingDistance: 500, skylineDistance: 1_000, streetLightInstances: 320, treeInstances: 60_000 },
  high: { pixelRatio: 2, facadeInstances: 24_000, buildingDistance: 650, skylineDistance: 1_200, streetLightInstances: 500, treeInstances: 60_000 },
} as const;

/** The tier whose distance each ViewDistance is. */
const VIEW_DISTANCE_TIER: Readonly<Record<ViewDistance, RenderQuality>> = { near: 'performance', medium: 'balanced', far: 'high' };
/** The tier whose shadow map each ShadowResolution is (SHADOW_QUALITY). */
const SHADOW_RESOLUTION_TIER: Readonly<Record<ShadowResolution, RenderQuality>> = { low: 'performance', medium: 'balanced', high: 'high' };
/** Metres a texel of the lamp light map covers, by bake (lampLightMap.ts' LAMP_MAP_TEXEL is the
 * fine one). A pool is 15m across, so 4m still reads as a pool, if a soft one. */
const LAMP_LIGHT_TEXEL: Readonly<Record<Exclude<LampLightBake, 'off'>, number>> = { low: 4, high: 2 };
/** Generated street furniture per metre of street, against the normal spacing. */
const PROP_DENSITY: Readonly<Record<PropDensity, number>> = { sparse: 0.5, normal: 1, dense: 2 };

/** Elevation grid specification for a snapshot: an outer z13 grid covering the full
 * snapshot, and with `innerCellSize` a finer inner grid around the anchor from `innerZoom`
 * tiles. */
export interface GroundGridSpec {
  outerCellSize: number;
  innerCellSize?: number;
  innerZoom?: number;
  innerReach?: number;
  /** Raised from the map's own height tags (terrain/taggedHeights.ts), not from terrain
   * tiles. Its outer grid alone: a smooth hill gains nothing from a finer patch. */
  tagged?: true;
}

/**
 * The elevation grid a snapshot loaded under these options is cut on, or null for the flat
 * world (Hills 0), which ignores any grid.
 */
export function groundGridSpecFor(options: Pick<RenderOptions, 'groundDetail' | 'terrain'>): GroundGridSpec | null {
  if (!(options.terrain.elevation > 0)) return null;
  if (options.terrain.heights === 'osm') {
    const { outerCellSize } = surveyGridSpecFor(options.groundDetail);
    return { outerCellSize: Math.min(outerCellSize, TAGGED_MAX_CELL_SIZE), tagged: true };
  }
  return surveyGridSpecFor(options.groundDetail);
}

/** Low's 64 m cells are wider than a tagged hill's top: grading the streets on them took a
 * third off it, and the tag put back stood up as a step. */
const TAGGED_MAX_CELL_SIZE = COARSE_ELEVATION_CELL_SIZE;

function surveyGridSpecFor(groundDetail: RenderOptions['groundDetail']): GroundGridSpec {
  if (groundDetail === 'low') return { outerCellSize: LOW_ELEVATION_CELL_SIZE };
  if (groundDetail === 'coarse') {
    return {
      outerCellSize: COARSE_ELEVATION_CELL_SIZE,
      innerCellSize: COARSE_INNER_ELEVATION_CELL_SIZE,
      // Shipped z13 tiles (~4.9m/px at Stockholm) resolve the 16m/32m grids while keeping
      // the default first load strictly offline with zero Mapterhorn network calls.
      innerZoom: ELEVATION_TILE_ZOOM,
      innerReach: ELEVATION_COARSE_INNER_REACH,
    };
  }
  if (groundDetail === 'ultra') {
    return {
      outerCellSize: ELEVATION_CELL_SIZE,
      innerCellSize: ULTRA_ELEVATION_CELL_SIZE,
      innerZoom: ELEVATION_INNER_TILE_ZOOM,
      innerReach: ELEVATION_ULTRA_INNER_REACH,
    };
  }
  return {
    outerCellSize: COARSE_INNER_ELEVATION_CELL_SIZE,
    innerCellSize: FINE_ELEVATION_CELL_SIZE,
    innerZoom: ELEVATION_TILE_ZOOM,
    innerReach: ELEVATION_INNER_REACH,
  };
}

/**
 * The outer elevation grid a snapshot loaded under these options is cut on, in metres, or
 * null for the flat world (Hills 0), which ignores any grid. The grid belongs to the
 * snapshot (its sampler, the physics' ground and every draped layer read the same one), so
 * a change of it is a new load of the place, not a rebuild: see the runtime's
 * applyRenderOptions.
 */
export function groundCellSizeFor(options: Pick<RenderOptions, 'groundDetail' | 'terrain'>): number | null {
  return groundGridSpecFor(options)?.outerCellSize ?? null;
}

/** How far the street detail reaches with the PS2 look on, at most, metres: the lamps,
 * furniture and near buildings of the console's short sight line. The skyline beyond it
 * reaches RETRO_SKYLINE_DISTANCE, and this has to stay short of it, or the fog would move with
 * the render budget. */
export const RETRO_BUILDING_DISTANCE = 315;
/** What the PS2 look's shares of the building distance are of (PROP_DISTANCE_SHARE,
 * NEAR_FACADE_SHARE), metres. Not the
 * distance above, which came in from this with the skyline: trees and lamps a hundred metres
 * off are in plain sight, and cheap. */
const RETRO_STREET_BASE = 375;
/** How far buildings are drawn at all with the PS2 look on. Short of the plain look's,
 * under its thicker fog, but far past the street detail: the city reads as far as its
 * roads do rather than stopping a few blocks out while the street lights carry on.
 * 850 and then 600 until 2026-12-24: the fog, and so the ground, roads and landuse behind it,
 * come in with this, which is a tenth of a phone's frame for blocks a pixel or two high.
 * 450 until 2026-12-27: shapes were two thirds of a laptop's frame in the city, and a closer
 * skyline, which is most to be seen from the air, was chosen for the speed. 380 until the
 * same evening: three in ten of the buildings in sight, for haze a block nearer. */
export const RETRO_SKYLINE_DISTANCE = 320;

/** The lowest the render budget pulls the building distance to, as a fraction of the
 * tier's. Below this the near buildings' edge came in to a couple of blocks, which is a
 * pop-in a player sees, while the frame time it saved was small next to the facade cap's;
 * the cap and the resolution still go all the way down. */
const MIN_DISTANCE_SCALE = 0.75;

/** The lowest the budget pulls the tree count to, as a fraction of the tier's. Most of them
 * are the far trees' ten or so triangles (treeMeshes.ts), and a third of the count left a
 * phone's hills bare. */
const MIN_TREE_SCALE = 0.6;

/** How far buildings are drawn in full, by the Full facades option. Near is a share of the
 * building distance, for a slow machine; past it they are the skyline. The others are metres,
 * never past the skyline's own distance: at Medium that is the whole city in sight under the
 * PS2 look, so a building has one level of detail, from the haze to the player's feet. It was
 * 90 m until 2026-12-27, and a driver was often ahead of the last facades built: they changed
 * from the plain ones beside the car. */
const NEAR_FACADE_SHARE = 0.15;
const FACADE_DISTANCE: Readonly<Record<Exclude<ViewDistance, 'near'>, number>> = { medium: RETRO_SKYLINE_DISTANCE, far: Infinity };
/** Share of the building distance out to which the near trees, the doorsteps and the parked
 * cars are drawn, by the same option. */
const PROP_DISTANCE_SHARE: Readonly<Record<ViewDistance, number>> = { near: 0.2, medium: 0.32, far: 0.5 };
/** Of that, how far what stands along the street is drawn: leonel wants no props far out
 * (2026-12-27). The tall and lit (lamps, signals, shelters) go a little farther than
 * the benches, bins and artworks, which are a few pixels high by then. */
const POST_DISTANCE_SHARE = 0.75;
const FURNITURE_DISTANCE_SHARE = 0.5;
/** And how far the ad boards are: two and a half times as far as the trees, 300 m by default,
 * since leonel asked to see them from further away (2027-01-02). Three metres by four and lit,
 * they are what shows down a dark street, and however many are in view they are four draws. */
const BOARD_DISTANCE_SHARE = 2.5;
/** The least of either, metres, where the distance itself is no shorter: the fade takes the
 * last 24 m, and a bench dissolving at arm's length is worse than one drawn. */
const LEAST_FURNITURE_DISTANCE = 50;

/** At and under these budget scales more is given up than the counts and distances:
 * the costliest post effects first, then how closely the sun's shadows follow the player. */
const CHEAP_POST_SCALE = 0.7;
const LAZY_SHADOW_SCALE = 0.55;
/** Metres the shadow frustum may lag the player there. Every recentre draws the whole city
 * into the map again: at 15 m/s and the usual 0.75 m that is every third frame of a 60fps
 * drive, and at this two or three a second. Still a small part of the map's 105 m reach. */
const LAZY_SHADOW_RECENTRE = 6;
/** What the shadow maps' sides are multiplied by there. A map is copied, loaded and stored
 * whole every frame a body moves, whatever is drawn into it: at 2048 a side that is over four
 * million texels, some forty times the PS2 look's frame on a phone, where a texel twice as wide
 * is still well under a pixel. */
const LAZY_SHADOW_MAP_SCALE = 0.5;
/** At and under the same scale, metres out to which tunnels' insides and the lines on the roads
 * are drawn (fogCull.ts). A lane line is a small part of a pixel by there under the PS2 look,
 * and a tunnel's mouth a few pixels across. */
const LAZY_FINE_REACH = 200;

/**
 * What the post pass runs at a budget scale. The aberration stays at every one: it was the first
 * thing given up (until 2026-12-28), and a phone that never holds twenty frames a second sits at
 * the lowest scale, automatic quality on or off, so its slider did nothing there at any strength.
 * MSAA becomes FXAA, never none, and bloom only goes where something else keeps the pass on: a
 * frame drawn without the pass needs other programs (postEffects.ts), so switching it off would
 * stop the game to compile them all.
 */
export function budgetedPostPass(
  options: Pick<RenderOptions, 'postEffects' | 'antialias'>,
  budgetScale: number,
): Pick<RenderOptions, 'postEffects' | 'antialias'> {
  const { postEffects, antialias } = options;
  if (budgetScale > CHEAP_POST_SCALE + 1e-6) return { postEffects, antialias };
  const cheaper = { ...postEffects, bloom: false };
  const passStays = antialias !== 'off' || postEffectsActive(cheaper);
  return {
    postEffects: passStays ? cheaper : postEffects,
    antialias: antialias === 'msaa2' || antialias === 'msaa4' ? 'fxaa' : antialias,
  };
}

export interface EffectiveRenderQuality {
  pixelRatioCap: number;
  /** Share of the PS2 look's lines drawn. Its frame is already under the pixel ratio cap
   * on any screen taller than some 850 CSS pixels, a phone held upright included, so there
   * the cap alone makes no difference. */
  retroLineScale: number;
  /** Metres the shadow frustum may lag before the city is drawn into it again, or null for
   * the game's own (SHADOW.recentreThresholdMeters). */
  shadowRecentre: number | null;
  /** The sides of the sun's and the lamps' shadow maps, against their tier's. */
  shadowMapScale: number;
  /** At night, the lamps' light and the city's shadows are the baked ones alone: no real
   * light in the lamps, and a few lights for all the headlights (fewLights.ts). Under the
   * PS2 look, where the real ones doubled what a night cost for a tenth of the pools' light,
   * and at a low automatic quality. */
  bakedNight: boolean;
  /** And nothing that moves is drawn into the moon's shadow map, at a low quality alone. */
  stillNight: boolean;
  /** Rough surfaces take diffuse light alone (matteShading.ts): under the PS2 look, where a
   * highlight on them is hardly a pixel, and at a low automatic quality. */
  matteShading: boolean;
  /** And nothing painted onto them, at a low automatic quality. */
  plainShading: boolean;
  /** Metres out to which tunnels' insides and the lines on decks are drawn; Infinity until the
   * budget is short. */
  fineReach: number;
  /** The PS2 look (retroLook.ts). */
  retro: boolean;
  shadows: boolean;
  /** The shadow map drawn every frame rather than baked (the runtime's shadow block). */
  liveShadows: boolean;
  shadowTier: RenderQuality;
  facadeInstances: number;
  /** How far the street detail reaches: the lamps, furniture, signals and post boxes round
   * the street layer's anchor, which follows the player (threeWorld's buildStreetInto), and
   * the footpaths, plus a restream's drift, round the snapshot's. */
  buildingDistance: number;
  /** Within this, buildings are drawn in full (threeWorld's near tier): facades, roofs,
   * shadows. Measured to the nearest point of a building cell, see buildingSkyline.ts. */
  nearBuildingDistance: number;
  /** How far from the player trees are drawn in full, and doorsteps and parked cars at all, in
   * metres. */
  propDistance: number;
  /** The same for lamps, signals and shelters. */
  postDistance: number;
  /** And for the ad boards, out to the city's edge at most. */
  boardDistance: number;
  /** And for the small things: benches, bins, post boxes, playgrounds, artworks. */
  furnitureDistance: number;
  /** Out to this, every building is drawn as the merged skyline. Never pulled in by the
   * render budget: a cell is one draw call, and the fog is set by this distance. */
  skylineDistance: number;
  /** The haze's density, before the weather's. */
  fogDensity: number;
  streetLightInstances: number;
  /** Trees scattered through the world's landuse polygons — see vegetation.ts. Instanced
   * per cell, so this bounds geometry and shadow-map cost rather than draw calls. */
  treeInstances: number;
  secondaryDetails: boolean;
  cinematicMaterials: boolean;
  /** Metres a texel of the baked lamp light map covers, or 0 for none: then the street keeps
   * the flat night fill, and the shaders skip the fetch (no map is bound). */
  lampLightTexel: number;
  /** The patches, stripes and plots over the ground and landuse (terrain/surfacePattern.ts). */
  surfacePatterns: boolean;
  /** The grass blades round the player, in the wind (terrain/grassTufts.ts). */
  grassBlades: boolean;
  /** How far out they are drawn, 1 for all of their reach. */
  grassReach: number;
  /** The wind's gusts across a meadow's colour (SurfacePattern.sway). */
  meadowGusts: boolean;
  /** Lambert in place of the physically based shading on the ground, the landuse and the
   * pavements (worldMaterials.ts' groundSurfaceMaterial): the largest surfaces on screen,
   * all but rough and unlit by anything but the sun, the sky and the lamps, where PBR's
   * specular term costs a frame for a sheen nobody sees at the PS2 look's resolution. */
  simpleLighting: boolean;
  /** Generated street furniture against the normal spacing (streetFurniture.ts). */
  propDensity: number;
  /** The skyline with each building's own facade grid (true) or the generic one. */
  matchedSkyline: boolean;
  /** Whether to use cell-shaded (toon) lighting. */
  celShaded: boolean;
}

/** The least of the grass's reach: a step or two round the player at the lowest quality. */
const MIN_GRASS_REACH = 0.6;

export function resolveEffectiveRenderQuality(
  options: RenderOptions,
  budgetScale: number,
): EffectiveRenderQuality {
  const tier = RENDER_QUALITY[options.quality];
  const scale = Math.min(1, Math.max(0.35, budgetScale));
  const distanceScale = Math.max(MIN_DISTANCE_SCALE, scale);
  const detail = RENDER_QUALITY[VIEW_DISTANCE_TIER[options.detailDistance]].buildingDistance;
  const sight = RENDER_QUALITY[VIEW_DISTANCE_TIER[options.drawDistance]].skylineDistance;
  const reach = (cap: number) => Math.max(1, Math.round((options.retro ? Math.min(detail, cap) : detail) * distanceScale));
  const skylineDistance = options.sightMeters ?? (options.retro ? Math.min(sight, RETRO_SKYLINE_DISTANCE) : sight);
  // Set shorter than the street detail reaches, the sight is what holds.
  const buildingDistance = Math.min(reach(RETRO_BUILDING_DISTANCE), options.sightMeters ?? Infinity);
  const full = options.lighting === 'full';
  const propDistance = Math.max(1, Math.round(reach(RETRO_STREET_BASE) * PROP_DISTANCE_SHARE[options.facadeDistance] * options.detailScale));
  const streetReach = (share: number) => Math.min(propDistance, Math.max(LEAST_FURNITURE_DISTANCE, Math.round(propDistance * share)));
  return {
    // Not scaled by the budget: see RenderOptions.resolution.
    pixelRatioCap: tier.pixelRatio * options.resolution,
    retroLineScale: options.resolution,
    shadowRecentre: scale <= LAZY_SHADOW_SCALE + 1e-6 ? LAZY_SHADOW_RECENTRE : null,
    shadowMapScale: scale <= LAZY_SHADOW_SCALE + 1e-6 ? LAZY_SHADOW_MAP_SCALE : 1,
    // Not where there is no baked light to fall back on, nor for shadows asked for live.
    bakedNight: (options.retro || scale <= LAZY_SHADOW_SCALE + 1e-6) && options.lampLight !== 'off' && options.shadows !== 'live',
    stillNight: scale <= LAZY_SHADOW_SCALE + 1e-6 && options.lampLight !== 'off' && options.shadows !== 'live',
    matteShading: options.retro || scale <= LAZY_SHADOW_SCALE + 1e-6,
    plainShading: scale <= LAZY_SHADOW_SCALE + 1e-6,
    fineReach: scale <= LAZY_SHADOW_SCALE + 1e-6 ? LAZY_FINE_REACH : Infinity,
    retro: options.retro,
    shadows: options.shadows !== 'off',
    liveShadows: options.shadows === 'live',
    // The PS2 look keeps its shadows on the smallest map: a 448-line frame cannot show the
    // finer texels of the larger ones, and the shadow pass is the cost the look trims.
    shadowTier: options.retro ? 'performance' : SHADOW_RESOLUTION_TIER[options.shadowResolution],
    // Not scaled by the budget: a wall is one instance, and the city losing its facades and
    // getting them back as the frame rate moves is the change of detail this is without.
    facadeInstances: tier.facadeInstances,
    buildingDistance,
    nearBuildingDistance: options.facadeDistance === 'near'
      ? Math.max(1, Math.round(reach(RETRO_STREET_BASE) * NEAR_FACADE_SHARE))
      : Math.min(FACADE_DISTANCE[options.facadeDistance], Math.max(buildingDistance, skylineDistance)),
    propDistance,
    postDistance: streetReach(POST_DISTANCE_SHARE),
    boardDistance: Math.min(Math.max(buildingDistance, skylineDistance), Math.round(propDistance * BOARD_DISTANCE_SHARE)),
    furnitureDistance: streetReach(FURNITURE_DISTANCE_SHARE),
    skylineDistance: Math.max(buildingDistance, skylineDistance),
    fogDensity: options.haze * (options.sightMeters === null
      ? fogDensityFor(Math.max(buildingDistance, skylineDistance), options.retro)
      : fogHiding(options.sightMeters, options.retro)),
    // Not scaled by the budget: the lamps are baked light, one instanced draw, and a
    // street going dark as the frame rate dips is the wrong thing to give up.
    streetLightInstances: options.streetLights ? tier.streetLightInstances : 0,
    treeInstances: Math.round(tier.treeInstances * Math.max(MIN_TREE_SCALE, scale)),
    secondaryDetails: options.facadeDetails && scale >= 0.6,
    cinematicMaterials: options.cinematicMaterials,
    lampLightTexel: options.lampLight === 'off' ? 0 : LAMP_LIGHT_TEXEL[options.lampLight],
    // Not scaled by the budget: the ground and the landuse are built once a snapshot, and a
    // budget change rebuilds only the buildings. Not tied to the lighting either: the pattern
    // only tints the diffuse colour, which the Lambert ground has as well, and with it off
    // the default tier drew every lawn as one flat colour.
    surfacePatterns: options.groundPatterns,
    grassBlades: options.grass && full,
    // Scaled by the budget: nothing is built again for it, and the blades that go do so by
    // shrinking into the ground.
    grassReach: Math.max(MIN_GRASS_REACH, scale),
    // Built into the ground, so not the budget's.
    meadowGusts: options.grass && full && options.quality === 'high',
    // Not scaled by the budget: a change of material is a rebuild of the whole ground.
    simpleLighting: !full,
    propDensity: PROP_DENSITY[options.propDensity],
    matchedSkyline: options.distantBuildings === 'matched',
    celShaded: options.celShaded,
  };
}

/**
 * How opaque the fog is at the skyline distance, expressed as the `density * distance`
 * product FogExp2 actually reads: `1 - exp(-(d * x)^2)`, so 1.9 is about 97%.
 *
 * Buildings are hard-cut at the skyline distance, and the only thing hiding that cut is
 * fog having already swallowed them. Tying the two together with one number means the
 * cut stays hidden wherever the distance ends up, rather than the fog being tuned for
 * one tier and leaking at the others.
 */
const FOG_OPACITY_AT_DRAW_DISTANCE = 2.35;
/** Floor and ceiling on the resulting density. The floor keeps a long-sighted tier from
 * losing the haze that gives the city its depth; the ceiling stops a degenerate distance
 * from fogging the world in at arm's length. */
const MIN_FOG_DENSITY = 0.0018;
const MAX_FOG_DENSITY = 0.0046;
/** The PS2 look's fog: thicker at its shorter skyline so distant skyline and streamed
 * edges vanish cleanly before the draw cutoff. */
const RETRO_FOG_OPACITY_AT_DRAW_DISTANCE = 2.6;
const RETRO_MAX_FOG_DENSITY = 0.0085;

/**
 * FogExp2 density that reaches the same opacity at whatever skyline distance the tier
 * settles on.
 *
 * It used to follow the near building distance, which the render budget pulls in, so a
 * struggling machine got thicker fog to hide buildings blinking out. The skyline is not
 * pulled in by the budget, so the fog no longer needs to close in either: a slower
 * machine loses facade detail and resolution, not sight of the city.
 */
export function fogDensityFor(skylineDistance: number, retro = false): number {
  const max = retro ? RETRO_MAX_FOG_DENSITY : MAX_FOG_DENSITY;
  if (!(skylineDistance > 0)) return max;
  return Math.min(max, Math.max(MIN_FOG_DENSITY, fogHiding(skylineDistance, retro)));
}

/** The density that hides whatever stops at `distance`, with no floor or ceiling: for one the
 * player set, where a short sight is what they asked for. */
function fogHiding(distance: number, retro: boolean): number {
  return (retro ? RETRO_FOG_OPACITY_AT_DRAW_DISTANCE : FOG_OPACITY_AT_DRAW_DISTANCE) / distance;
}

/**
 * `radius` is in shadow-map texels: under PCFShadowMap (see SHADOW_CONFIG in
 * terminalVelocityRuntime) it scales a 5-tap Vogel disk whose rotation is dithered per pixel, so
 * it buys penumbra width without the banding a fixed-kernel blur produces. Kept at a
 * roughly constant *world* penumbra across tiers. Texel size is `extent * 2 / mapSize`,
 * which is not monotonic in tier — `high` widens the frustum over the same 4096 map
 * that `balanced` uses, so its texels are the *coarser* of the two — and the radii
 * follow from that rather than from the tier order. All three land near a 31cm soft
 * edge, so changing quality doesn't visibly change how soft shadows look.
 */
const SHADOW_QUALITY = {
  performance: { mapSize: 2048, radius: 3, normalBias: 0.05, extent: 105 },
  balanced: { mapSize: 4096, radius: 5, normalBias: 0.04, extent: 130 },
  high: { mapSize: 4096, radius: 4.5, normalBias: 0.032, extent: 150 },
} as const;

/**
 * Resolves the shadow settings for a quality tier. `highQualityShadows` is the HUD's
 * own opt-out: turning it off drops to the `performance` settings (smaller map, tighter
 * frustum, less blur) at any tier, which is the cheapest meaningful lever a player has
 * over frame cost short of changing tier outright.
 *
 * `mapScale` is the frame budget's (shadowMapScale): the same reach on a smaller map, with
 * the penumbra kept as wide in the world and the bias grown with the texel.
 */
export function shadowQualityFor(quality: RenderQuality, highQualityShadows = true, mapScale = 1) {
  const { mapSize, radius, normalBias, extent } = SHADOW_QUALITY[highQualityShadows ? quality : 'performance'];
  return { mapSize: mapSize * mapScale, radius: radius * mapScale, normalBias: normalBias / mapScale, extent };
}
