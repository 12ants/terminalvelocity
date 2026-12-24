import type { GtaVehicleKind } from '@/game/vehicles/gtaVehicleCatalog';

/** How the title screen's MAP starts the player at the place chosen: on foot, at the wheel,
 * or at a helicopter's controls. */
export type StartMode = 'foot' | 'drive' | 'fly';

/** The map's own choice of how to start there (OverMap's `choice`). */
export const START_MODES: ReadonlyArray<{ id: StartMode; label: string }> = [
  { id: 'foot', label: 'WALK' },
  { id: 'drive', label: 'DRIVE' },
  { id: 'fly', label: 'FLY' },
];

/** The vehicle each start parks and boards there, none on foot. */
export const START_MODE_VEHICLE: Readonly<Record<StartMode, GtaVehicleKind | null>> = {
  foot: null,
  // One of the cars the streets are parked with, a different one each time.
  drive: 'traffic',
  fly: 'helicopter',
};
