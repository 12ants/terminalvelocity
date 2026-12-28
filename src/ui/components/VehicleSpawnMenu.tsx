import { useRef } from 'react';
import { seatCapacity } from '@/game/multiplayer/vehicleSeats';
import { GTA_VEHICLE_KINDS, GTA_VEHICLES, type GtaVehicleKind } from '@/game/vehicles/gtaVehicleCatalog';
import { BOAT_MODELS } from '@/game/vehicles/boatCatalog';
import { libraryModelNames, TRAFFIC_MODELS } from '@/game/vehicles/trafficVehicles';
import { Icon } from '@/ui/components/Icon';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';

/** What each vehicle is flown or driven with, as the menu tells it before you get in. */
const HOW_TO: Record<GtaVehicleKind, string> = {
  sedan: 'WASD drive, Shift boost, Space handbrake, L lights',
  helicopter: 'Space up, X down, W/S lean, A/D turn, Shift dash, L lights',
  airplane: 'Shift throttle, W/S pitch, A/D roll, Space brake, L lights',
  rv: 'E at its side door to step in, and at the wheel to drive. A locker, a stove, a workbench, a TV and a hatch to the roof inside',
  traffic: 'WASD drive, Shift boost, Space handbrake, L lights',
  boat: 'On the nearest water: WASD steer, Shift boost, Space slow down',
};

const LIBRARY_NAMES = libraryModelNames();
/** The 90s cars first: they are what the streets are parked with. */
const LIBRARY_ORDER = TRAFFIC_MODELS.map((model, index) => ({ model, index }))
  .sort((a, b) => Number(b.model.authored ?? false) - Number(a.model.authored ?? false));

/**
 * The vehicle spawn menu: the game's own car and the horse, which are recalled rather than
 * duplicated, gta11's vehicles, and every model in the vehicle library (the 90s
 * cars parked along the streets, then the cars, motorhomes and buses found only here), any number of which can be
 * parked. Each spawn lands in front of the player; E gets in.
 */
export function VehicleSpawnMenu({
  onSpawnCar,
  onSpawnHorse,
  onSpawnVehicle,
  onClear,
  onClose,
}: {
  onSpawnCar: () => void;
  onSpawnHorse: () => void;
  onSpawnVehicle: (kind: GtaVehicleKind, modelIndex?: number) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useDialogFocus(panelRef, onClose, true);
  return (
    <section ref={panelRef} className="world-panel vehicle-spawn-panel" data-game-panel tabIndex={-1} role="dialog" aria-label="Spawn a vehicle">
      <div className="panel-heading">
        <div><small>GARAGE</small><h2>Spawn a vehicle</h2></div>
        <button onClick={onClose} aria-label="Close vehicle menu"><Icon name="close" size={18} /></button>
      </div>
      <p>Parks in front of you. Walk up to it and press E, or tap ENTER, to get in.</p>
      <div className="render-options">
        <div className="render-option">
          <span>Car<small>WASD drive, Shift boost, Space handbrake, L lights</small></span>
          <button type="button" aria-label="Spawn Car" onClick={onSpawnCar}>Spawn</button>
        </div>
        <div className="render-option">
          <span>Horse<small>E to mount, WASD ride, Shift gallop, Space jump</small></span>
          <button type="button" aria-label="Spawn Horse" onClick={onSpawnHorse}>Spawn</button>
        </div>
        {GTA_VEHICLE_KINDS.map((kind) => (
          <div className="render-option" key={kind}>
            <span>{GTA_VEHICLES[kind].label}<small>{HOW_TO[kind]}</small></span>
            <button type="button" aria-label={`Spawn ${GTA_VEHICLES[kind].label}`} onClick={() => onSpawnVehicle(kind)}>
              Spawn
            </button>
          </div>
        ))}
        {BOAT_MODELS.map((model, index) => (
          <div className="render-option" key={model.id}>
            <span>{model.label}<small>{HOW_TO.boat} · {seatCapacity('boat', model.length)} seats</small></span>
            <button type="button" aria-label={`Spawn ${model.label}`} onClick={() => onSpawnVehicle('boat', index)}>
              Spawn
            </button>
          </div>
        ))}
        {LIBRARY_ORDER.map(({ model, index }) => (
          <div className="render-option" key={model.file}>
            <span>{LIBRARY_NAMES[index]}<small>{HOW_TO.traffic} · {seatCapacity('traffic', model.length)} seats</small></span>
            <button type="button" aria-label={`Spawn ${LIBRARY_NAMES[index]}`} onClick={() => onSpawnVehicle('traffic', index)}>
              Spawn
            </button>
          </div>
        ))}
        <div className="render-option">
          <span>Spawned vehicles</span>
          <button type="button" aria-label="Remove spawned vehicles" onClick={onClear}>Remove all</button>
        </div>
      </div>
    </section>
  );
}
