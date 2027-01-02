/**
 * What the ground is made of in each region (world/region.ts): the bare ground's colours,
 * how far the mapped landuse leans toward them, and how much grass stands in it. The
 * palettes this shifts (groundTone.ts, build/geometry/groundGeometry.ts, surfacePattern.ts)
 * are a wet northern country's, under which a dune in Dubai was a lawn.
 *
 * A lean rather than a palette each: a park stays a park beside its street, and a kind added
 * to the one table is right everywhere.
 */
import * as THREE from 'three';

import { GROUND_MUTING, muteColor } from '@/world/mutedPalette';
import { currentRegion, type Region } from '@/world/region';

/** Who keeps the green: a gardener, a farmer, the rain, or nobody. */
export type GroundCare = 'tended' | 'sown' | 'wild' | 'earth';

/** Kinds that are the same anywhere: they are not ground. */
const FIXED: ReadonlySet<string> = new Set(['swimming_pool', 'ice', 'glacier']);
const TENDED: ReadonlySet<string> = new Set([
  'park', 'garden', 'grass', 'flowerbed', 'shrubbery', 'recreation_ground', 'village_green', 'cemetery', 'grave_yard',
  'cemetery_wall', 'pitch', 'golf_course', 'stadium', 'sports_centre', 'wetland', 'marsh', 'bog', 'swamp', 'reedbed', 'wet_meadow',
]);
const SOWN: ReadonlySet<string> = new Set(['farmland', 'orchard', 'vineyard', 'allotments']);
const WILD: ReadonlySet<string> = new Set(['meadow', 'grassland', 'forest', 'wood', 'scrub', 'heath']);

/** The care a kind of landuse gets; null where it is no ground at all. Anything unnamed is
 * earth: yards, rock, sand and whatever is built on. */
export function groundCareOf(kind: string): GroundCare | null {
  if (FIXED.has(kind)) return null;
  return TENDED.has(kind) ? 'tended' : SOWN.has(kind) ? 'sown' : WILD.has(kind) ? 'wild' : 'earth';
}

type Lean = readonly [toward: number, share: number];

interface GroundSpec {
  /** The bare ground, sRGB: open country, a suburb's verge, a city's paving and gravel. */
  open: number;
  suburb: number;
  city: number;
  /** The grass a yard's lawn patches go to. */
  lawn: number;
  /** Of the pattern's lawn patches in yards and bare ground, how much grows. */
  lawnShare: number;
  /** Of the tufts nobody waters, how many stand. */
  wildTufts: number;
  leans: Readonly<Partial<Record<GroundCare, Lean>>>;
}

const NORDIC: GroundSpec = {
  open: 0x7f8d63, suburb: 0x838873, city: 0x7a7b77, lawn: 0x788d58, lawnShare: 1, wildTufts: 1, leans: {},
};

/** Rain and mild winters: a greener green. */
const TEMPERATE: GroundSpec = {
  ...NORDIC, open: 0x778a62, lawn: 0x70895b,
  leans: { tended: [0x6d8a55, 0.4], wild: [0x6f8856, 0.35] },
};

const REGIONAL_GROUND: Readonly<Record<Region, GroundSpec>> = {
  nordic: NORDIC,
  temperate: TEMPERATE,
  paris: TEMPERATE,
  alpine: {
    ...NORDIC, open: 0x758b60, lawn: 0x708b5a,
    leans: { tended: [0x6d8c55, 0.35], wild: [0x6c8656, 0.35] },
  },
  // Straw by summer, over pale earth.
  mediterranean: {
    open: 0x99916b, suburb: 0x918b75, city: 0x89847a, lawn: 0x83895f, lawnShare: 0.6, wildTufts: 0.7,
    leans: { tended: [0x86905f, 0.45], sown: [0x9c8a62, 0.5], wild: [0x9a9166, 0.6], earth: [0x9c8f76, 0.4] },
  },
  // Sand and dust. What is green here is watered.
  desert: {
    open: 0xb29b74, suburb: 0xa99678, city: 0x96897a, lawn: 0x8c8c60, lawnShare: 0.12, wildTufts: 0.08,
    leans: { tended: [0x8f9060, 0.45], sown: [0x858b55, 0.4], wild: [0xb09a72, 0.85], earth: [0xb39c78, 0.75] },
  },
  // Deep green over red earth.
  tropical: {
    open: 0x6e8857, suburb: 0x79865f, city: 0x827e74, lawn: 0x66884f, lawnShare: 1, wildTufts: 1,
    leans: { tended: [0x65884e, 0.5], sown: [0x718a4c, 0.5], wild: [0x5d7f49, 0.55], earth: [0x8f8060, 0.25] },
  },
  eastAsia: {
    ...NORDIC, open: 0x788a65, suburb: 0x83857a, lawn: 0x71875d, lawnShare: 0.7,
    leans: { tended: [0x6e8857, 0.35], sown: [0x7b8b58, 0.4], wild: [0x66804f, 0.35] },
  },
  // Drier summers than Europe's, over most of it.
  northAmerica: {
    ...NORDIC, open: 0x868a69, suburb: 0x858678, lawn: 0x768a5f,
    leans: { tended: [0x748b59, 0.3], sown: [0x958a63, 0.4], wild: [0x858962, 0.35] },
  },
};

interface GroundColors {
  open: THREE.Color;
  suburb: THREE.Color;
  city: THREE.Color;
  lawn: THREE.Color;
}
const muted = (hex: number) => muteColor(new THREE.Color(hex), GROUND_MUTING);
const colors = new Map<Region, GroundColors>();

export const regionalGround = (): GroundSpec => REGIONAL_GROUND[currentRegion()];

/** The region's ground colours, linear. Shared: copy before changing one. Kept, because the
 * ground asks once a vertex. */
export function groundColors(): GroundColors {
  const region = currentRegion();
  let found = colors.get(region);
  if (!found) {
    const { open, suburb, city, lawn } = REGIONAL_GROUND[region];
    colors.set(region, found = {
      open: muted(open), suburb: muted(suburb), city: muted(city), lawn: muted(lawn),
    });
  }
  return found;
}

const _toward = new THREE.Color();

/** A landuse colour as this region's ground would have it, in place. */
export function leanToRegion(kind: string, color: THREE.Color): THREE.Color {
  const care = groundCareOf(kind);
  const lean = care && regionalGround().leans[care];
  return lean ? color.lerp(_toward.setHex(lean[0]), lean[1]) : color;
}
