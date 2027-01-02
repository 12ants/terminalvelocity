/**
 * Which part of the world this is, for the looks the map says nothing about: what a wall is
 * painted, what a roof is laid with and what grows in a park. The tiles carry a footprint
 * and a height and little else, so everywhere on earth was built as Stockholm: falu-red
 * cottages on Santorini and birches in Cairo.
 *
 * Broad on purpose. Each region is a handful of longitude/latitude boxes, tested in order,
 * and what no box holds is `temperate`. The looks themselves sit with what they colour:
 * walls in buildings/facadePalette.ts, roofs in buildings/roofStyle.ts and roofShape.ts,
 * trees in terrain/regionalTrees.ts.
 */
import type { LngLat } from './types';

export type Region =
  | 'nordic' | 'paris' | 'temperate' | 'alpine' | 'mediterranean' | 'desert' | 'tropical' | 'eastAsia' | 'northAmerica';

type Box = readonly [west: number, south: number, east: number, north: number];

/** First match wins, so a box may run on under the ones above it. */
const REGION_BOXES: ReadonlyArray<readonly [Region, readonly Box[]]> = [
  // The Nordic countries and the Baltic, with everything as far north as them.
  ['nordic', [[7.5, 54.7, 32, 72], [4, 57.5, 32, 72], [-180, 60, 180, 90]]],
  // One city, because its pale stone and zinc roofs are like nothing round it.
  ['paris', [[2, 48.65, 2.75, 49.05]]],
  ['alpine', [[5.8, 45.75, 15.5, 47.75]]],
  ['mediterranean', [
    [-10, 35.9, 3.4, 43.6], // Iberia
    [3.4, 41, 7.5, 44.4], // Provence
    [7.5, 35.7, 14, 45.75], // Italy, Tunis
    [14, 35.7, 18.6, 45.6], // The Adriatic
    [18.6, 34.7, 45, 42.2], // Greece, Turkey, Cyprus
    [34, 31.2, 36.7, 34.7], // The Levant
    [-10, 33, 11, 37.4], // The Maghreb's coast
  ]],
  ['desert', [
    [-17.5, 16, 60, 37], // The Sahara, Egypt, Arabia, Persia
    [45, 23.5, 74, 45], // Iran to the Indus, Central Asia
    [-117, 31, -103, 37.3], // The American Southwest
    [-81.5, -27, -69.5, -14], [-81.5, -14, -76, -4], // Peru's coast, the Atacama
    [12, -28, 19, -17], // The Namib
    [120, -31, 140, -20], // Inland Australia
  ]],
  ['eastAsia', [[98, 24.5, 150, 54], [106, 21.9, 150, 24.5]]],
  // The tropics, with India up to the hills and Florida's tip.
  ['tropical', [[-180, -23.5, 180, 23.5], [68, 5, 98, 30], [-115, 15, -75, 26.5]]],
  ['northAmerica', [[-170, 23.5, -50, 60]]],
];

export function regionAt(place: LngLat): Region {
  for (const [region, boxes] of REGION_BOXES) {
    if (boxes.some(([west, south, east, north]) =>
      place.lng >= west && place.lng <= east && place.lat >= south && place.lat <= north)) return region;
  }
  return 'temperate';
}

/**
 * The page's one region. A module value rather than an argument, because a wall's colour
 * and a roof's shape are asked for by a dozen builders that must all agree, none of which
 * knows where on earth its local metres are. Safe for the reason the origin is
 * (game/worldOrigin.ts): it is set once from it, before anything is built, and a place too
 * far off to share it is reached by reloading. Nordic until then, so a world built without
 * a place (a test, the sample world) is Stockholm.
 */
let current: Region = 'nordic';

export const currentRegion = (): Region => current;

export function setWorldRegion(region: Region): void {
  current = region;
}
