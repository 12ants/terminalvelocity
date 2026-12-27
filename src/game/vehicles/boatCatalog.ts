/**
 * The boats, as numbers: what each is called, how big it is, how it goes and what colours it
 * comes in. boatModel.ts draws them from these, boatMotion.ts moves them by them, and
 * boatField.ts moors them round the player.
 *
 * Every measure is in the boat's own frame: metres, forward = +z, +x to port (left), and
 * y = 0 at the waterline, so a boat floats where its origin is on the water's surface.
 */

export interface BoatColors {
  /** Topsides, the stripe under the gunwale, and the deck and thwarts. */
  hull: number;
  trim: number;
  deck: number;
}

export interface BoatModel {
  /** What a vehicle's `modelFile` says for it. There is no file: boatModel.ts builds it. */
  id: string;
  label: string;
  length: number;
  beam: number;
  /** Gunwale over the waterline amidships. */
  freeboard: number;
  /** Hull under it: water shallower than this is aground. */
  draft: number;
  /** The floor inside. Over the waterline, or the sheet of water would be drawn in the boat. */
  sole: number;
  mass: number;
  /** m/s flat out, without Shift. */
  topSpeed: number;
  /** m/s^2 off the mark. */
  acceleration: number;
  /** rad/s with the wheel hard over. */
  turnRate: number;
  /** How many of every hundred moored boats are this one; 0 for one no quay is given by chance. */
  share: number;
  /** Rowed: burns nothing, and its oars go with the stroke. */
  oars?: boolean;
  /** A ship: decks of cabins over the hull, funnels, and gangways at the height of a quay
   * instead of a gunwale to climb over. Moored where the map has one (shipField.ts). */
  ship?: { decks: number; funnels: number; deckHeight: number };
  /** Where the driver sits. */
  seat: { x: number; y: number; z: number };
  colors: readonly BoatColors[];
}

const WHITE = 0xe9e7df;
const CREAM = 0xdcd2b8;
const NAVY = 0x22354f;
const RED = 0x8f2f28;
const GREEN = 0x2f5646;
const BLACK = 0x23272a;
const GREY = 0x7e868a;
const ORANGE = 0xc85a22;
const SKY = 0x7fa3b5;
const MAHOGANY = 0x6d3b20;
const OAK = 0x9a6a3c;
const TEAK = 0xa98358;
const PALE = 0xc9c6bb;

export const BOAT_MODELS: readonly BoatModel[] = [
  {
    id: 'boat_rowing', share: 9, label: 'Skiff with outboard', length: 4.3, beam: 1.6, freeboard: 0.46, draft: 0.16, sole: 0.1,
    mass: 260, topSpeed: 5.5, acceleration: 2.2, turnRate: 1.15, seat: { x: 0.24, y: 0.42, z: -1.05 },
    colors: [
      { hull: WHITE, trim: NAVY, deck: OAK }, { hull: RED, trim: WHITE, deck: OAK },
      { hull: GREEN, trim: CREAM, deck: TEAK }, { hull: SKY, trim: WHITE, deck: PALE },
    ],
  },
  {
    id: 'boat_launch', share: 11, label: 'Wooden launch', length: 6.4, beam: 2.1, freeboard: 0.62, draft: 0.3, sole: 0.12,
    mass: 1300, topSpeed: 7, acceleration: 1.6, turnRate: 0.75, seat: { x: 0.42, y: 0.5, z: -0.7 },
    colors: [
      { hull: MAHOGANY, trim: CREAM, deck: TEAK }, { hull: OAK, trim: WHITE, deck: MAHOGANY },
      { hull: WHITE, trim: MAHOGANY, deck: TEAK }, { hull: BLACK, trim: OAK, deck: MAHOGANY },
    ],
  },
  {
    id: 'boat_motor', share: 11, label: 'Motorboat', length: 5.5, beam: 2.15, freeboard: 0.66, draft: 0.26, sole: 0.12,
    mass: 850, topSpeed: 15, acceleration: 4.6, turnRate: 0.95, seat: { x: -0.48, y: 0.5, z: -0.35 },
    colors: [
      { hull: WHITE, trim: NAVY, deck: PALE }, { hull: WHITE, trim: RED, deck: CREAM },
      { hull: NAVY, trim: WHITE, deck: PALE }, { hull: CREAM, trim: GREEN, deck: TEAK },
    ],
  },
  {
    id: 'boat_cabin', share: 9, label: 'Cabin cruiser', length: 7.8, beam: 2.7, freeboard: 0.9, draft: 0.36, sole: 0.16,
    mass: 2600, topSpeed: 11, acceleration: 2.6, turnRate: 0.62, seat: { x: -0.6, y: 0.62, z: -1.3 },
    colors: [
      { hull: WHITE, trim: NAVY, deck: TEAK }, { hull: WHITE, trim: GREEN, deck: PALE },
      { hull: NAVY, trim: CREAM, deck: TEAK }, { hull: CREAM, trim: RED, deck: TEAK },
    ],
  },
  {
    id: 'boat_rib', share: 6, label: 'Rubber boat', length: 5.8, beam: 2.3, freeboard: 0.5, draft: 0.24, sole: 0.12,
    mass: 700, topSpeed: 18, acceleration: 5.6, turnRate: 1.05, seat: { x: 0, y: 0.62, z: -0.5 },
    colors: [
      { hull: GREY, trim: BLACK, deck: PALE }, { hull: ORANGE, trim: BLACK, deck: GREY },
      { hull: BLACK, trim: GREY, deck: GREY }, { hull: NAVY, trim: GREY, deck: PALE },
    ],
  },
  // Added after the rest: a room names a model by its place in this list.
  {
    id: 'boat_row', share: 54, oars: true, label: 'Rowing boat', length: 4.5, beam: 1.5, freeboard: 0.42, draft: 0.14, sole: 0.09,
    mass: 170, topSpeed: 3, acceleration: 1.5, turnRate: 1.2, seat: { x: 0, y: 0.38, z: -0.1 },
    colors: [
      { hull: WHITE, trim: GREEN, deck: OAK }, { hull: OAK, trim: MAHOGANY, deck: TEAK },
      { hull: RED, trim: WHITE, deck: OAK }, { hull: SKY, trim: WHITE, deck: PALE },
      { hull: GREEN, trim: WHITE, deck: OAK }, { hull: BLACK, trim: CREAM, deck: TEAK },
    ],
  },
  {
    id: 'ship_steamer', share: 0, ship: { decks: 2, funnels: 1, deckHeight: 2.7 }, label: 'Archipelago steamer',
    length: 50, beam: 10.5, freeboard: 3, draft: 0.7, sole: 0.3,
    mass: 60_000, topSpeed: 9, acceleration: 0.7, turnRate: 0.2, seat: { x: 0, y: 8.9, z: 11.2 },
    colors: [
      { hull: WHITE, trim: NAVY, deck: TEAK }, { hull: BLACK, trim: CREAM, deck: TEAK }, { hull: WHITE, trim: GREEN, deck: OAK },
    ],
  },
  {
    id: 'ship_passenger', share: 0, ship: { decks: 3, funnels: 1, deckHeight: 2.9 }, label: 'Passenger ship',
    length: 95, beam: 17, freeboard: 6, draft: 0.7, sole: 0.3,
    mass: 120_000, topSpeed: 11, acceleration: 0.6, turnRate: 0.13, seat: { x: 0, y: 15.3, z: 22.2 },
    colors: [
      { hull: NAVY, trim: WHITE, deck: TEAK }, { hull: WHITE, trim: RED, deck: TEAK }, { hull: BLACK, trim: RED, deck: OAK },
    ],
  },
  {
    id: 'ship_liner', share: 0, ship: { decks: 5, funnels: 2, deckHeight: 3 }, label: 'Ocean liner',
    length: 155, beam: 25, freeboard: 9.5, draft: 0.7, sole: 0.3,
    mass: 200_000, topSpeed: 14, acceleration: 0.6, turnRate: 0.09, seat: { x: 0, y: 25.1, z: 36.5 },
    colors: [
      { hull: BLACK, trim: WHITE, deck: TEAK }, { hull: WHITE, trim: NAVY, deck: TEAK }, { hull: NAVY, trim: CREAM, deck: TEAK },
    ],
  },
];

/** The model a 0..1 roll moors at a quay, by its share. */
export function mooredModelIndex(roll: number): number {
  let left = roll * BOAT_MODELS.reduce((sum, { share }) => sum + share, 0);
  for (const [index, { share }] of BOAT_MODELS.entries()) {
    if (share > 0 && left < share) return index;
    left -= share;
  }
  return 0;
}

export function boatModel(id: string | null): BoatModel | null {
  return BOAT_MODELS.find((model) => model.id === id) ?? null;
}

/** Models a variant can name, times the paints: the one number a room carries a boat as,
 * the way it does a car (trafficVehicles.ts). */
const VARIANT_MODELS = 32;

export function boatVariantOf(modelIndex: number, paint: number): number {
  return modelIndex + paint * VARIANT_MODELS;
}

/** The boat a room's number means; no model for one this page has not got. */
export function boatOfVariant(variant: number | null): { model: BoatModel | undefined; paint: number } {
  const value = variant ?? 0;
  return { model: BOAT_MODELS[value % VARIANT_MODELS], paint: Math.floor(value / VARIANT_MODELS) };
}
