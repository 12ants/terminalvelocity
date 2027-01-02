/**
 * What a housefront is made of and painted in, beyond its one wall colour: brick, boards or
 * panels; a ground storey or a stripe in a second colour; painted window
 * joinery. Everything is painted by the facade shader on the quad
 * the wall already is, so none of it adds a triangle, a texture or a draw call.
 *
 * Resolved once per building and packed into one float (aFacadeParams.w), because the
 * ornament's bitfield is full and no vertex attribute slot is left.
 */
import * as THREE from 'three';

import { WINDOW_SILL_HEIGHT } from './facadeLayout';
import type { OrnamentStyle } from './facadeOrnament';
import type { Region } from '@/world/region';

/** Codes the shader compares against; the order is the packed value. */
export const SURFACES = ['plain', 'brick', 'boards', 'panels', 'tile', 'scored'] as const;
export type FacadeSurface = (typeof SURFACES)[number];
/** Where the second colour goes: the ground storey, that and the top one, upright strips
 * through the window columns, or a stripe along each row of windows. */
export const PAINT_ZONES = ['none', 'ground', 'groundAndTop', 'columns', 'rows'] as const;
export type PaintZone = (typeof PAINT_ZONES)[number];
/** Glazing bars: the ornament's own, three lights, small panes, or one narrow side light. */
export const GLAZINGS = ['ornament', 'triple', 'small', 'offset'] as const;
export type Glazing = (typeof GLAZINGS)[number];

/** Second wall colours, each one a pigment that sits with the walls of facadePalette.ts. */
export const PAINT_COLORS: readonly string[] = [
  '#E4DCC8', '#CFC6B4', '#8E877C', '#625E59', // cream, stone, warm grey, dark stone
  '#A0604A', '#C48D6C', '#D2BC8C', '#A08A66', // brick, terracotta, pale and dark ochre
  '#94A48E', '#617567', '#93A5B0', '#586C7C', // sage, deep green, dusty blue, slate
  '#C69C92', '#7C4C44', '#B9B6AE', '#D5C2A2', // old rose, oxblood, pale grey, sand
];
/** Window frames, in the paints joiners use. */
export const JOINERY_COLORS: readonly string[] = [
  '#DAD6CA', '#6B2F29', '#2F4A3C', '#4A3426', // white, oxblood, bottle green, brown
  '#4F6674', '#7A5A30', '#2C2E30', '#76897A', // blue-grey, oiled oak, charcoal, sage
];

export interface FacadeFinish {
  surface: FacadeSurface;
  zone: PaintZone;
  /** Index into PAINT_COLORS of the zone's colour. */
  paint: number;
  /** Index into JOINERY_COLORS, or null to leave the frames as the ornament has them. */
  joinery: number | null;
  glazing: Glazing;
}

const SURFACE_SHIFT = 2;
const ZONE_SHIFT = 5;
const PAINT_SHIFT = 8;
const JOINERY_SHIFT = 12;
const GLAZING_SHIFT = 16;

/** One whole number under 2^18, which a float32 carries exactly. `frameStep` (0..3) is how
 * many steps wider than the slimmest this wall's window frames are. */
export function packFinish(finish: FacadeFinish | undefined, frameStep: number): number {
  const frame = Math.min(3, Math.max(0, Math.floor(frameStep)));
  if (!finish) return frame;
  return frame
    | (SURFACES.indexOf(finish.surface) << SURFACE_SHIFT)
    | (PAINT_ZONES.indexOf(finish.zone) << ZONE_SHIFT)
    | (finish.paint << PAINT_SHIFT)
    | ((finish.joinery === null ? 0 : finish.joinery + 1) << JOINERY_SHIFT)
    | (GLAZINGS.indexOf(finish.glazing) << GLAZING_SHIFT);
}

type Chances<T extends string> = Readonly<Partial<Record<T, number>>>;

/** `unit` against the chances in turn; what they leave over is `rest`. */
function pick<T extends string>(chances: Chances<T>, unit: number, rest: T): T {
  let remaining = unit;
  for (const key in chances) {
    remaining -= chances[key] ?? 0;
    if (remaining < 0) return key;
  }
  return rest;
}

/** Chances per period. Plaster is the rest, and most of any old street. */
const SURFACE_CHANCES: Readonly<Record<OrnamentStyle, Chances<FacadeSurface>>> = {
  classic: { scored: 0.3 },
  jugend: { scored: 0.12 },
  functionalist: { scored: 0.1, tile: 0.08 },
  modern: { panels: 0.55, tile: 0.18 },
  villa: {},
  industrial: { panels: 0.45 },
  office: { panels: 0.5, tile: 0.2 },
};
const ZONE_CHANCES: Readonly<Record<OrnamentStyle, Chances<PaintZone>>> = {
  classic: { ground: 0.32, groundAndTop: 0.06 },
  jugend: { ground: 0.26, groundAndTop: 0.08 },
  functionalist: { ground: 0.24, columns: 0.06, rows: 0.04 },
  modern: { ground: 0.14, columns: 0.12, rows: 0.08 },
  villa: { ground: 0.08 },
  industrial: { rows: 0.08 },
  office: { ground: 0.12, columns: 0.12, rows: 0.1 },
};
const GLAZING_CHANCES: Readonly<Record<OrnamentStyle, Chances<Glazing>>> = {
  classic: { small: 0.18 },
  jugend: { small: 0.42, triple: 0.12 },
  functionalist: { triple: 0.22, offset: 0.3 },
  modern: { triple: 0.2, offset: 0.45 },
  villa: { small: 0.4, triple: 0.1 },
  industrial: { small: 0.6 },
  office: { triple: 0.25, offset: 0.25 },
};
/** Chance that the joinery is painted a colour of its own. */
const JOINERY_CHANCE: Readonly<Record<OrnamentStyle, number>> = {
  classic: 0.3, jugend: 0.4, functionalist: 0.3, modern: 0.2, villa: 0.2, industrial: 0.3, office: 0.15,
};
interface Hsl { h: number; s: number; l: number }
const _color = new THREE.Color();
const hslOf = (hex: string): Hsl => _color.set(hex).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
const PAINT_HSL = PAINT_COLORS.map(hslOf);

/** Below this saturation a colour goes with any other. */
const NEUTRAL = 0.16;
const hueApart = (a: Hsl, b: Hsl) => {
  const apart = Math.abs(a.h - b.h);
  return Math.min(apart, 1 - apart);
};

/** Whether `paint` sits with `wall`: near enough in hue, or one of them a neutral, and far
 * enough in tone to be seen as meant without the front falling into two houses. */
function paintSuits(wall: Hsl, paint: Hsl, striped: boolean): boolean {
  const tone = Math.abs(wall.l - paint.l);
  // Repeated over a whole front, what sets off a ground storey is a deck chair.
  if (tone < 0.04 || tone > (striped ? 0.16 : 0.2)) return false;
  // Strips and stripes run up to the glass: a dark one is taken for more window.
  if (striped && paint.l < 0.5) return false;
  // A grey one on a bright wall is an awning: that wall wants its own hue.
  if (striped && wall.s > 0.3) return hueApart(wall, paint) < 0.07 && paint.s >= NEUTRAL;
  return wall.s < NEUTRAL || paint.s < NEUTRAL || hueApart(wall, paint) < 0.07;
}

/** Brick is fired clay: red to brown, and neither pale nor grey. */
function isBrickColor({ h, s, l }: Hsl): boolean {
  return s > 0.18 && l < 0.56 && (h < 0.075 || h > 0.97);
}

export function resolveFacadeFinish(input: {
  style: OrnamentStyle;
  region: Region;
  wallColor: string;
  /** Whether the rows are storeys, which a painted ground storey needs. */
  storeyGrid: boolean;
  levels: number;
  unit: (key: string) => number;
}): FacadeFinish {
  const { style, region, unit } = input;
  const wall = hslOf(input.wallColor);

  let surface: FacadeSurface = pick<FacadeSurface>(SURFACE_CHANCES[style], unit('surface'), 'plain');
  // Small wooden houses are boarded in the north and the alps whatever red they are.
  const timber = style === 'villa' && (region === 'nordic' || region === 'alpine' || region === 'northAmerica');
  if (timber) surface = unit('surface') < 0.5 ? 'boards' : 'plain';
  else if (isBrickColor(wall) && unit('brick') < 0.85) surface = 'brick';

  let zone: PaintZone = pick<PaintZone>(ZONE_CHANCES[style], unit('zone'), 'none');
  if (zone === 'ground' && (!input.storeyGrid || input.levels < 2)) zone = 'none';
  if (zone === 'groundAndTop' && (!input.storeyGrid || input.levels < 4)) zone = 'none';
  const suiting: number[] = [];
  const striped = zone === 'columns' || zone === 'rows';
  PAINT_HSL.forEach((paint, index) => { if (paintSuits(wall, paint, striped)) suiting.push(index); });
  if (!suiting.length) zone = 'none';
  const paint = zone === 'none' ? 0 : suiting[Math.min(suiting.length - 1, Math.floor(unit('paint') * suiting.length))];

  const joinery = unit('joinery') < JOINERY_CHANCE[style]
    ? Math.min(JOINERY_COLORS.length - 1, Math.floor(unit('joinery-color') * JOINERY_COLORS.length))
    : null;

  return { surface, zone, paint, joinery, glazing: pick(GLAZING_CHANCES[style], unit('glazing'), 'ornament') };
}

let sharedPaint: THREE.Color[] | null = null;
/** PAINT_COLORS then JOINERY_COLORS, linear: one uniform array, the same for every material. */
export function paintUniformColors(): THREE.Color[] {
  sharedPaint ??= [...PAINT_COLORS, ...JOINERY_COLORS].map(hex => new THREE.Color(hex));
  return sharedPaint;
}

/** How much of the second colour covers the wall's own, on a storey and in a stripe. Nearly
 * opaque, the two read as two houses; leonel asked for it quieter (2027-01-02). */
const PAINT_COVER = 0.6;
const STRIPE_COVER = 0.45;

/**
 * The second colour, shared by the facade and the skyline shader so that it does not change
 * where one hands over to the other. Laid out from the window grid alone, which both have.
 * `grid` and `window` are aGrid and aWindowMetrics; x and y are in the grid's own frame.
 */
export const PAINT_ZONES_GLSL = `
  uniform vec3 uPaint[${PAINT_COLORS.length + JOINERY_COLORS.length}];
  vec3 paintZones(vec3 wall, int zone, int paint, vec2 at, vec4 grid, vec4 window, vec2 pixel) {
    float columns = floor(grid.z + 0.5);
    float rows = floor(grid.w + 0.5);
    if (zone == 0 || columns < 1.0 || rows < 1.0) return wall;
    vec2 aa = max(pixel, vec2(1e-5));
    float rise = at.y - grid.y;
    float mask = 0.0;
    if (zone <= 2) {
      float firstFloor = window.w - ${WINDOW_SILL_HEIGHT.toFixed(4)};
      mask = 1.0 - smoothstep(firstFloor - aa.y, firstFloor + aa.y, rise);
      if (zone == 2) {
        float topFloor = (rows - 1.0) * window.w - ${WINDOW_SILL_HEIGHT.toFixed(4)};
        mask = max(mask, smoothstep(topFloor - aa.y, topFloor + aa.y, rise));
      }
    } else if (zone == 3) {
      // From the lowest sill to the highest head, the width of the windows they join.
      float along = at.x - grid.x + (window.z - window.x) * 0.5;
      float column = floor(along / window.z);
      float fromCentre = abs(along - (column + 0.5) * window.z);
      float top = (rows - 1.0) * window.w + window.y;
      if (column >= 0.0 && column < columns) {
        mask = (1.0 - smoothstep(window.x * 0.5 - aa.x, window.x * 0.5 + aa.x, fromCentre))
          * smoothstep(-aa.y, aa.y, min(rise, top - rise));
      }
    } else {
      float upward = rise + (window.w - window.y) * 0.5;
      float row = floor(upward / window.w);
      float fromCentre = abs(upward - (row + 0.5) * window.w);
      if (row >= 0.0 && row < rows) {
        mask = 1.0 - smoothstep(window.y * 0.5 - aa.y, window.y * 0.5 + aa.y, fromCentre);
      }
    }
    return mix(wall, uPaint[paint], mask * (zone <= 2 ? ${PAINT_COVER.toFixed(2)} : ${STRIPE_COVER.toFixed(2)}));
  }
`;
