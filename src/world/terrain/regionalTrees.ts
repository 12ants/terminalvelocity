/** What grows where: the mix of tree forms in each region (world/region.ts), for the woods
 * and parks the scatter plants and for the mapped trees nobody named a species for. */
import type { Region } from '@/world/region';
import type { TreeForm } from './vegetation';

/** Forms with the roll each reaches up to, in order; the last takes the rest. */
export type FormMix = ReadonlyArray<readonly [form: TreeForm, below: number]>;

interface RegionalTrees {
  /** Of the table's share of conifers (SPECIES), how much holds here. */
  coniferScale: number;
  /** Of the table's trees per hectare, how many stand here. At most 1: the scatter grid is
   * sized for the table's densest. */
  densityScale: number;
  /** Of the table's trees per hectare on mown grass (`grass`), how many stand here. The table
   * counts Stockholm's lawns, which lie among woods; the map calls the Champ de Mars the same. */
  lawnScale: number;
  /** Of its built-up streets, how many are lined with trees (streetTrees.ts). None at home,
   * where every tree is the map's or the scatter's. */
  linedStreets: number;
  /** How much of a small house's garden is planted (gardenTrees.ts), against the leafiest. */
  gardenScale: number;
  broadleaves: FormMix;
  conifers: FormMix;
  /** Mapped trees with no species, mostly along streets. */
  streetBroadleaves: FormMix;
  streetConifers: FormMix;
}

const BROADLEAF: FormMix = [['broadleaf', 1]];
const PINE_AND_SPRUCE: FormMix = [['pine', 0.45], ['spruce', 1]];

const TEMPERATE: RegionalTrees = {
  coniferScale: 0.35, densityScale: 1, lawnScale: 5, linedStreets: 0.45, gardenScale: 0.8,
  broadleaves: [['birch', 0.24], ['broadleaf', 1]], conifers: PINE_AND_SPRUCE,
  streetBroadleaves: BROADLEAF, streetConifers: PINE_AND_SPRUCE,
};

export const REGIONAL_TREES: Readonly<Record<Region, RegionalTrees>> = {
  nordic: {
    coniferScale: 1, densityScale: 1, lawnScale: 1, linedStreets: 0, gardenScale: 0.8,
    broadleaves: [['birch', 0.4], ['broadleaf', 1]], conifers: PINE_AND_SPRUCE,
    streetBroadleaves: [['birch', 0.2], ['broadleaf', 1]], streetConifers: [['spruce', 1]],
  },
  temperate: TEMPERATE,
  // Planes along the boulevards.
  paris: { ...TEMPERATE, coniferScale: 0.15, lawnScale: 6, linedStreets: 0.7 },
  alpine: {
    coniferScale: 1.15, densityScale: 1, lawnScale: 3, linedStreets: 0.2, gardenScale: 0.6,
    broadleaves: [['birch', 0.25], ['broadleaf', 1]], conifers: [['pine', 0.25], ['spruce', 1]],
    streetBroadleaves: BROADLEAF, streetConifers: [['spruce', 1]],
  },
  mediterranean: {
    coniferScale: 0.8, densityScale: 0.8, lawnScale: 5, linedStreets: 0.5, gardenScale: 0.6,
    broadleaves: [['palm', 0.3], ['broadleaf', 1]], conifers: [['cypress', 0.5], ['umbrella', 1]],
    streetBroadleaves: [['palm', 0.2], ['broadleaf', 1]], streetConifers: [['cypress', 0.5], ['umbrella', 1]],
  },
  desert: {
    coniferScale: 0.15, densityScale: 0.6, lawnScale: 4, linedStreets: 0.25, gardenScale: 0.3,
    broadleaves: [['palm', 0.55], ['umbrella', 0.68], ['broadleaf', 1]], conifers: [['cypress', 1]],
    streetBroadleaves: [['palm', 0.7], ['broadleaf', 1]], streetConifers: [['cypress', 1]],
  },
  tropical: {
    coniferScale: 0, densityScale: 1, lawnScale: 4, linedStreets: 0.4, gardenScale: 0.9,
    broadleaves: [['palm', 0.46], ['umbrella', 0.5], ['broadleaf', 1]], conifers: [['pine', 1]],
    streetBroadleaves: [['palm', 0.35], ['umbrella', 0.5], ['broadleaf', 1]], streetConifers: [['pine', 1]],
  },
  eastAsia: {
    coniferScale: 0.6, densityScale: 1, lawnScale: 4, linedStreets: 0.4, gardenScale: 0.5,
    broadleaves: BROADLEAF, conifers: [['pine', 0.55], ['spruce', 1]],
    streetBroadleaves: BROADLEAF, streetConifers: [['pine', 1]],
  },
  northAmerica: {
    coniferScale: 0.65, densityScale: 1, lawnScale: 4, linedStreets: 0.45, gardenScale: 1,
    broadleaves: [['birch', 0.22], ['broadleaf', 1]], conifers: PINE_AND_SPRUCE,
    streetBroadleaves: BROADLEAF, streetConifers: PINE_AND_SPRUCE,
  },
};

export function formFrom(mix: FormMix, roll: number): TreeForm {
  return (mix.find(([, below]) => roll < below) ?? mix[mix.length - 1])[0];
}
