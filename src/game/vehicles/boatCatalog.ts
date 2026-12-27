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
    id: 'boat_rowing', label: 'Rowing boat with outboard', length: 4.3, beam: 1.6, freeboard: 0.46, draft: 0.16, sole: 0.1,
    mass: 260, topSpeed: 5.5, acceleration: 2.2, turnRate: 1.15, seat: { x: 0.24, y: 0.42, z: -1.05 },
    colors: [
      { hull: WHITE, trim: NAVY, deck: OAK }, { hull: RED, trim: WHITE, deck: OAK },
      { hull: GREEN, trim: CREAM, deck: TEAK }, { hull: SKY, trim: WHITE, deck: PALE },
    ],
  },
  {
    id: 'boat_launch', label: 'Wooden launch', length: 6.4, beam: 2.1, freeboard: 0.62, draft: 0.3, sole: 0.12,
    mass: 1300, topSpeed: 7, acceleration: 1.6, turnRate: 0.75, seat: { x: 0.42, y: 0.5, z: -0.7 },
    colors: [
      { hull: MAHOGANY, trim: CREAM, deck: TEAK }, { hull: OAK, trim: WHITE, deck: MAHOGANY },
      { hull: WHITE, trim: MAHOGANY, deck: TEAK }, { hull: BLACK, trim: OAK, deck: MAHOGANY },
    ],
  },
  {
    id: 'boat_motor', label: 'Motorboat', length: 5.5, beam: 2.15, freeboard: 0.66, draft: 0.26, sole: 0.12,
    mass: 850, topSpeed: 15, acceleration: 4.6, turnRate: 0.95, seat: { x: -0.48, y: 0.5, z: -0.35 },
    colors: [
      { hull: WHITE, trim: NAVY, deck: PALE }, { hull: WHITE, trim: RED, deck: CREAM },
      { hull: NAVY, trim: WHITE, deck: PALE }, { hull: CREAM, trim: GREEN, deck: TEAK },
    ],
  },
  {
    id: 'boat_cabin', label: 'Cabin cruiser', length: 7.8, beam: 2.7, freeboard: 0.9, draft: 0.36, sole: 0.16,
    mass: 2600, topSpeed: 11, acceleration: 2.6, turnRate: 0.62, seat: { x: -0.6, y: 0.62, z: -1.3 },
    colors: [
      { hull: WHITE, trim: NAVY, deck: TEAK }, { hull: WHITE, trim: GREEN, deck: PALE },
      { hull: NAVY, trim: CREAM, deck: TEAK }, { hull: CREAM, trim: RED, deck: TEAK },
    ],
  },
  {
    id: 'boat_rib', label: 'Rubber boat', length: 5.8, beam: 2.3, freeboard: 0.5, draft: 0.24, sole: 0.12,
    mass: 700, topSpeed: 18, acceleration: 5.6, turnRate: 1.05, seat: { x: 0, y: 0.62, z: -0.5 },
    colors: [
      { hull: GREY, trim: BLACK, deck: PALE }, { hull: ORANGE, trim: BLACK, deck: GREY },
      { hull: BLACK, trim: GREY, deck: GREY }, { hull: NAVY, trim: GREY, deck: PALE },
    ],
  },
];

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
