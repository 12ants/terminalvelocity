/**
 * The spawnable vehicles, as the spawn menu lists them.
 *
 * Pure data. Three GLBs are gta11's own (Sketchbook's car, helicopter and airplane) and
 * still carry the metadata Sketchbook reads off them: which nodes are wheels, rotors and
 * control surfaces, and which hidden boxes and spheres make up the collision hull. See
 * gtaVehicleModel.ts for how that metadata becomes this game's physics. The RV is
 * the game's own (scripts/build-rv.mjs) and has no markers; rvModel.ts declares the same things for it.
 */

export const GTA_VEHICLE_KINDS = ['sedan', 'helicopter', 'airplane', 'rv'] as const;
/** The four the spawn menu lists by hand, plus 'traffic': the ambient parked cars drawn
 * from the model library (trafficVehicles.ts) and streamed along the roads, and 'boat': the
 * boats of boatCatalog.ts, moored along the shores. */
export type GtaVehicleKind = typeof GTA_VEHICLE_KINDS[number] | 'traffic' | 'boat';

/**
 * Sketchbook units to metres. Its character is 1.03 units tall and the boxman stands
 * 1.75m here (boxmanModel.ts), and at the same factor its car is 4.2m long, which is a
 * small hatchback, so one scale holds for the character and every vehicle.
 */
export const GTA_VEHICLE_SCALE = 1.7;

/**
 * Per gta11 vehicle: where the player steps out, relative to its origin (`side` to its
 * left, which is the driver's door, `back` along its length); how near its origin a walker
 * has to be to get in; how far ahead of the player it is parked when spawned; and how high
 * the ENTER button floats over it. The airplane is left behind the wing rather than under
 * it, and parked further off because its wings are six metres across.
 */
export const GTA_VEHICLE_LAYOUT: Record<GtaVehicleKind, {
  side: number; back: number; reach: number; spawnAhead: number; buttonLift: number;
}> = {
  sedan: { side: 1.9, back: 0, reach: 3.4, spawnAhead: 5.5, buttonLift: 1.8 },
  helicopter: { side: 2.3, back: 0, reach: 4.2, spawnAhead: 7, buttonLift: 2 },
  airplane: { side: 1.4, back: -2.6, reach: 4.4, spawnAhead: 8, buttonLift: 2.5 },
  // Parked far enough off that its near end, half its length away, is clear of the player.
  rv: { side: 2.2, back: 0, reach: 3.4, spawnAhead: 9.5, buttonLift: 3.2 },
  // The library models, ambient or spawned from the garage. The spawn-ahead is a floor:
  // a longer model is parked further off (applySpawnVehicle). Reach and button height are
  // a saloon's.
  traffic: { side: 1.9, back: 0, reach: 3.4, spawnAhead: 6, buttonLift: 1.8 },
  // Put on the nearest water rather than at a set distance (applySpawnVehicle).
  boat: { side: 1.6, back: 0, reach: 3.4, spawnAhead: 6, buttonLift: 1.9 },
};

interface GtaVehicleDefinition {
  kind: GtaVehicleKind;
  /** What the spawn menu calls it. */
  label: string;
  /** Kilograms. Decides what it shoves aside and what shoves it. */
  mass: number;
  /** How the frame loop drives it. */
  handling: 'car' | 'helicopter' | 'airplane' | 'boat';
  /** What the scene is multiplied by to be in metres. */
  scale: number;
}

export const GTA_VEHICLES: Record<GtaVehicleKind, GtaVehicleDefinition> = {
  // The terminalvelocity car's own mass, because the sedan is driven through the same
  // applyCarControls, whose drag and forces are sized for it.
  sedan: { kind: 'sedan', label: 'Sedan', mass: 1250, handling: 'car', scale: GTA_VEHICLE_SCALE },
  helicopter: { kind: 'helicopter', label: 'Helicopter', mass: 1400, handling: 'helicopter', scale: GTA_VEHICLE_SCALE },
  airplane: { kind: 'airplane', label: 'Airplane', mass: 700, handling: 'airplane', scale: GTA_VEHICLE_SCALE },
  // A loaded motorhome of its length is five tonnes and more. Its scene arrives in metres already
  // (rvModel.ts), so nothing is left to scale.
  rv: { kind: 'rv', label: 'RV', mass: 5000, handling: 'car', scale: 1 },
  // The ambient parked cars: an ordinary saloon's mass, driven through the same sedan
  // transmission. Their scenes are normalized to metres by trafficVehicles.ts, so the
  // scale is 1. Not in GTA_VEHICLE_KINDS, so the spawn menu never lists it.
  traffic: { kind: 'traffic', label: 'Parked car', mass: 1200, handling: 'car', scale: 1 },
  // Each boat has a mass of its own (boatCatalog.ts); this is only where none is given.
  boat: { kind: 'boat', label: 'Boat', mass: 900, handling: 'boat', scale: 1 },
};

/** How many spawned vehicles stand in the world at once. A spawn past this removes the
 * oldest, so a player tapping SPAWN does not fill the street with rigid bodies. */
export const MAX_GTA_VEHICLES = 8;
