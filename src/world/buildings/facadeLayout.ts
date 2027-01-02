/** Pure geometry: fits a whole-number grid of window modules onto a wall, given a facade profile's spacing. */
import type { FacadeProfile } from './buildingFacade';

export interface FacadeLayout {
  columns: number;
  rows: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

/**
 * Slack added before flooring a module count. A wall that is an exact whole number of
 * modules (five storeys of 3.66m is 18.3m) lands a hair under that integer in floating
 * point, and a bare floor would silently drop the top row.
 */
const MODULE_FIT_EPSILON = 1e-6;

/**
 * Fit complete window modules inside a wall and split all unused space evenly.
 * Coordinates are measured from the wall's lower-left corner.
 */
export function solveFacadeLayout(
  wallWidth: number,
  wallHeight: number,
  profile: FacadeProfile,
): FacadeLayout | null {
  const values = [
    wallWidth,
    wallHeight,
    profile.firstFloorHeight,
    profile.roofPadding,
    profile.sidePadding,
    profile.windowWidth,
    profile.windowHeight,
    profile.windowSpacingX,
    profile.windowSpacingY,
    profile.litRatio,
  ];
  if (values.some(value => !Number.isFinite(value)) || values.some(value => value < 0)) {
    return null;
  }
  if (
    wallWidth <= 0 ||
    wallHeight <= 0 ||
    profile.windowWidth <= 0 ||
    profile.windowHeight <= 0 ||
    profile.windowSpacingX < profile.windowWidth ||
    profile.windowSpacingY < profile.windowHeight ||
    profile.litRatio > 1
  ) {
    return null;
  }

  const availableWidth = wallWidth - profile.sidePadding * 2;
  const availableHeight = wallHeight - profile.firstFloorHeight - profile.roofPadding;
  // Same slack the row and column counts get: the storey grid sizes its padding so a
  // one-storey wall fits its window exactly, and floating point lands that a hair short
  // often enough to leave whole houses windowless.
  if (availableWidth + MODULE_FIT_EPSILON < profile.windowWidth
    || availableHeight + MODULE_FIT_EPSILON < profile.windowHeight) return null;

  const columns = Math.floor((availableWidth - profile.windowWidth) / profile.windowSpacingX + MODULE_FIT_EPSILON) + 1;
  const rows = Math.floor((availableHeight - profile.windowHeight) / profile.windowSpacingY + MODULE_FIT_EPSILON) + 1;
  if (columns < 1 || rows < 1) return null;

  const occupiedWidth = (columns - 1) * profile.windowSpacingX + profile.windowWidth;
  const occupiedHeight = (rows - 1) * profile.windowSpacingY + profile.windowHeight;
  // The epsilon above can admit a module that overshoots by a few micrometres; that
  // overshoot must not pull the grid's start below its own padding.
  const startX = profile.sidePadding + Math.max(0, (availableWidth - occupiedWidth) / 2);
  const startY = profile.firstFloorHeight + Math.max(0, (availableHeight - occupiedHeight) / 2);

  return {
    columns,
    rows,
    startX,
    startY,
    endX: startX + occupiedWidth,
    endY: startY + occupiedHeight,
  };
}

/**
 * Floor-to-floor height OpenMapTiles assumes when a building carries only a storey
 * count: its `render_height` is `ceil(levels * 3.66)`, so live heights cluster at
 * 4/8/11/15/19/22m and dividing by the same figure recovers the count.
 */
export const STOREY_HEIGHT = 3.66;

/**
 * Plausible floor-to-floor heights. Outside this band the height and the storey count
 * disagree — OMT's flat 5m default for an untagged footprint, or an explicit height
 * that includes a tall roof or a mast — and a grid forced to that pitch would draw
 * windows a person could not stand behind, so the caller keeps its profile instead.
 */
const MIN_FLOOR_HEIGHT = 2.6;
const MAX_FLOOR_HEIGHT = 4.8;

/** Sill of a window above its own floor — what puts row 0 on the ground floor rather
 * than above a blank band. */
export const WINDOW_SILL_HEIGHT = 0.85;

/** Least wall a window may leave between its head and the next floor's sill. Without
 * it a tall module on a low floor would fit one row fewer than there are storeys. */
const MIN_WINDOW_HEAD_CLEARANCE = 0.2;

interface StoreyGrid {
  levels: number;
  floorHeight: number;
}

/**
 * How many storeys a building of `height` has, and how tall each is. An explicit
 * `levels` (OSM `building:levels`) wins
 * over the OMT estimate. Null when the two cannot describe a real building.
 */
export function resolveStoreys(height: number, levels?: number): StoreyGrid | null {
  if (!Number.isFinite(height) || height <= 0) return null;
  const explicit = levels !== undefined && Number.isFinite(levels) && levels >= 1 ? Math.round(levels) : null;
  const count = explicit ?? Math.max(1, Math.round(height / STOREY_HEIGHT));
  const floorHeight = height / count;
  if (floorHeight < MIN_FLOOR_HEIGHT || floorHeight > MAX_FLOOR_HEIGHT) return null;
  return { levels: count, floorHeight };
}

export type WindowArchetype = 'villa' | 'classic' | 'slab' | 'tower';

interface WindowModule {
  windowWidth: number;
  windowHeight: number;
  windowSpacingX: number;
}

/**
 * The window a residential building of a given kind is actually built with. One module
 * used to cover the whole city — every live building is residential — and that single
 * 0.9 x 1.5m window on a 1.8m pitch was the main thing that made every street look
 * like the last one. Per instance (aWindowMetrics), so none of these cost a batch.
 */
export const WINDOW_ARCHETYPES: Record<WindowArchetype, WindowModule> = {
  /** Villas and terraced houses: squarer windows, spread wide. */
  villa: { windowWidth: 1.2, windowHeight: 1.25, windowSpacingX: 3 },
  /** Stone-city and 1930s-40s blocks: tall, narrow, close together. */
  classic: { windowWidth: 0.95, windowHeight: 1.6, windowSpacingX: 2 },
  /** Post-war slab blocks: wide, low ribbon-like windows. */
  slab: { windowWidth: 1.7, windowHeight: 1.35, windowSpacingX: 2.6 },
  /** Point blocks and towers: tall glazing on a tight pitch. */
  tower: { windowWidth: 1.3, windowHeight: 1.75, windowSpacingX: 2.2 },
};

/** What else each kind is built with. A street of one kind was one window repeated. */
const OTHER_MODULES: Record<WindowArchetype, readonly WindowModule[]> = {
  villa: [
    { windowWidth: 1, windowHeight: 1.35, windowSpacingX: 2.5 },
    { windowWidth: 1.6, windowHeight: 1.2, windowSpacingX: 3.3 },
  ],
  classic: [
    { windowWidth: 1.1, windowHeight: 1.75, windowSpacingX: 2.35 },
    { windowWidth: 1.3, windowHeight: 1.5, windowSpacingX: 2.6 },
  ],
  slab: [
    { windowWidth: 1.35, windowHeight: 1.35, windowSpacingX: 2.4 },
    { windowWidth: 2.1, windowHeight: 1.3, windowSpacingX: 3 },
  ],
  tower: [
    { windowWidth: 1.7, windowHeight: 1.6, windowSpacingX: 2.5 },
    { windowWidth: 0.95, windowHeight: 1.85, windowSpacingX: 1.8 },
  ],
};

/** Every module a kind of building may have, the commonest first. */
export const windowModulesOf = (archetype: WindowArchetype): readonly WindowModule[] =>
  [WINDOW_ARCHETYPES[archetype], ...OTHER_MODULES[archetype]];

/** One building's module by a stable 0..1 `roll`: half take the commonest. */
export function pickWindowModule(archetype: WindowArchetype, roll: number): WindowModule {
  if (roll < 0.5) return WINDOW_ARCHETYPES[archetype];
  return OTHER_MODULES[archetype][roll < 0.75 ? 0 : 1];
}

/** A wall longer than this belongs to a slab block (lamellhus), whatever its height. */
const SLAB_MIN_WALL_LENGTH = 40;
/** Above this a compact block is a tower. */
const TOWER_MIN_HEIGHT = 40;

/**
 * Picks the window archetype for a residential building from its storey count,
 * height and longest wall. `roll` (a stable 0..1 per building) mixes the bands that
 * genuinely are mixed in Stockholm — some mid-rise blocks are post-war slabs, and a
 * compact seven-plus-storey block is as often a point block as a slab.
 */
export function selectWindowArchetype(input: {
  levels: number;
  height: number;
  longestWall: number;
  roll: number;
}): WindowArchetype {
  if (input.levels <= 2) return 'villa';
  if (input.longestWall > SLAB_MIN_WALL_LENGTH) return 'slab';
  if (input.height > TOWER_MIN_HEIGHT) return 'tower';
  if (input.levels >= 7) return input.roll < 0.5 ? 'tower' : 'slab';
  return input.roll < 0.3 ? 'slab' : 'classic';
}

/**
 * Re-pitches a profile so solveFacadeLayout returns exactly one window row per storey,
 * the first on the ground floor: the row pitch is the floor height, the grid starts at
 * the sill, and the roof reserve is whatever is left of the top floor above its window.
 * The available height then comes to `(levels - 1) * floorHeight + windowHeight`, which
 * is exactly `levels` modules with no slack to centre.
 */
export function storeyGridProfile(profile: FacadeProfile, storeys: StoreyGrid): FacadeProfile {
  // Wall kept bare under the ground row and over the top one. Without it the first sill
  // sat 0.85m off the pavement and the top head a few centimetres under the eaves, and a
  // block read as a window grid cut to the building's outline rather than a wall with
  // windows in it. Taken out of the storey pitch rather than added to it, so there is
  // still one row per storey; a low building gives up the reserve before its windows.
  const total = storeys.levels * storeys.floorHeight;
  const wanted = STOREY_GROUND_RESERVE + STOREY_ROOF_RESERVE;
  const reserve = Math.max(0, Math.min(wanted, storeys.levels * (storeys.floorHeight - MIN_RESERVED_PITCH)));
  const ground = reserve * (STOREY_GROUND_RESERVE / wanted);
  const roof = reserve - ground;
  const pitch = (total - reserve) / storeys.levels;
  const windowHeight = Math.min(
    profile.windowHeight,
    pitch - WINDOW_SILL_HEIGHT - MIN_WINDOW_HEAD_CLEARANCE,
  );
  return {
    ...profile,
    firstFloorHeight: ground + WINDOW_SILL_HEIGHT,
    windowHeight,
    windowSpacingY: pitch,
    roofPadding: roof + pitch - WINDOW_SILL_HEIGHT - windowHeight,
  };
}

/** Bare wall a storey grid keeps under its ground-floor sills and over its top heads. */
export const STOREY_GROUND_RESERVE = 0.5;
export const STOREY_ROOF_RESERVE = 0.75;
/** The storey pitch the reserves never squeeze below: a floor this low already has no
 * wall to spare between one window and the next. */
const MIN_RESERVED_PITCH = 2.5;

/** Where the ground storey's own floor line is on a storey grid: the reserve under it. */
export function storeyGroundLine(layout: FacadeLayout): number {
  return Math.max(0, layout.startY - WINDOW_SILL_HEIGHT);
}

/** A wall with no openings at all: a party wall, or one too narrow for a window. */
export function blankFacadeLayout(wallWidth: number): FacadeLayout {
  return { columns: 0, rows: 0, startX: wallWidth / 2, startY: 0, endX: wallWidth / 2, endY: 0 };
}

/**
 * The columns a wall's window module would take, with no regard for whether a row fits
 * under the roof. A one-storey shop too low for a window row still lays its display bays
 * out under where the columns would be (see solveShopfrontBays), so the wall needs them.
 */
export function solveFacadeColumns(wallWidth: number, profile: FacadeProfile): FacadeLayout {
  const empty = blankFacadeLayout(wallWidth);
  const available = wallWidth - profile.sidePadding * 2;
  if (!Number.isFinite(available) || profile.windowSpacingX < profile.windowWidth || profile.windowWidth <= 0
    || available + MODULE_FIT_EPSILON < profile.windowWidth) return empty;
  const columns = Math.floor((available - profile.windowWidth) / profile.windowSpacingX + MODULE_FIT_EPSILON) + 1;
  const occupied = (columns - 1) * profile.windowSpacingX + profile.windowWidth;
  const startX = profile.sidePadding + Math.max(0, (available - occupied) / 2);
  return { columns, rows: 0, startX, startY: 0, endX: startX + occupied, endY: 0 };
}
