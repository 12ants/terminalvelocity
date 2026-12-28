import type { ReactNode } from 'react';
import type { CameraMode, PlayerMode } from '@/game/terminalVelocityRuntime';
import { PLAYER_FORMS } from '@/game/gameplayConfig';
import type { GtaVehicleKind } from '@/game/vehicles/gtaVehicleCatalog';
import type { BlobControlScheme } from '@/game/player/playerInput';
import { CAMERA_LABELS } from '@/game/camera/cameraModes';
import { scopeFov, WEAPONS, type WeaponKind } from '@/game/combat/weapons';

interface ControlLegendActions {
  /** E: get in, get out, talk, listen — whatever is in reach. */
  onInteract: () => void;
  /** B: the bus planner, or off the bus. */
  onBus: () => void;
  /** C: the next camera. */
  onCamera: () => void;
  /** N: the vehicle menu. */
  onSpawn: () => void;
  /** G: pill and blob, swapped. */
  onBlobForm: () => void;
  /** V: the blob's control scheme. */
  onBlobScheme: () => void;
  /** Z: the whole HUD away. */
  onHideHud: () => void;
  /** K: enemies on or off. */
  onEnemies?: () => void;
  /** I: the inventory. */
  onInventory?: () => void;
  /** L: vehicle headlights on or off. */
  onHeadlights?: () => void;
  /** U: auto drive / autopilot destination picker, or disengage when active. */
  onAutoDrive?: () => void;
  /** M: the radio on or off. */
  onRadio?: () => void;
}

/**
 * A key the legend names. One that does something on a single press is a button too, so
 * a player with a mouse in hand can press the chip rather than hunt for the key; one that
 * is held (WASD, SHIFT, SPACE) is only a label, since a click cannot hold it down.
 */
function Key({ keys, label, onPress }: { keys: string; label: ReactNode; onPress?: () => void }) {
  if (!onPress) {
    return <span className="legend-key"><kbd>{keys}</kbd><span>{label}</span></span>;
  }
  return (
    <button
      type="button"
      className="legend-key is-action"
      aria-keyshortcuts={keys}
      onClick={(event) => {
        // Off the button at once, so Space or Enter afterwards drives the game rather than
        // pressing the chip again from wherever the pointer left it.
        event.currentTarget.blur();
        onPress();
      }}
    >
      <kbd>{keys}</kbd><span>{label}</span>
    </button>
  );
}

/**
 * The key legend in the bottom right: the keys for whatever the player is right now, and
 * the camera and HUD keys that apply everywhere.
 */
export function ControlLegend({
  mode,
  cameraMode,
  vehicleKind,
  blobControlScheme,
  footInteract,
  actions,
  weapon = null,
  enemiesOn = false,
  headlightsOn = true,
  autoDriveOn = false,
  radioStation = null,
}: {
  mode: PlayerMode;
  cameraMode: CameraMode;
  vehicleKind: GtaVehicleKind | null;
  blobControlScheme: BlobControlScheme;
  footInteract: string;
  actions: ControlLegendActions;
  /** The weapon in hand, named on its chip, and with ATTACK beside it while drawn. */
  weapon?: WeaponKind | null;
  enemiesOn?: boolean;
  headlightsOn?: boolean;
  autoDriveOn?: boolean;
  /** The station playing, or null while the radio is off. */
  radioStation?: string | null;
}) {
  const camera = <Key keys="C" label={`CAMERA · ${CAMERA_LABELS[cameraMode].toUpperCase()}`} onPress={actions.onCamera} />;
  const hide = <Key keys="Z" label="HIDE HUD" onPress={actions.onHideHud} />;
  const radio = <Key keys="M" label={radioStation ? `RADIO · ${radioStation.toUpperCase()}` : 'RADIO'} onPress={actions.onRadio} />;
  if (mode === 'bus') {
    return (
      <div className="control-hint">
        <Key keys="WASD" label="WALK" />
        <Key keys="B" label="GET OFF" onPress={actions.onBus} />
        {camera}
        {radio}
        {hide}
      </div>
    );
  }
  const getOut = <Key keys="E" label="GET OUT" onPress={actions.onInteract} />;
  const lights = <Key keys="L" label={`LIGHTS · ${headlightsOn ? 'ON' : 'OFF'}`} onPress={actions.onHeadlights} />;
  const autoDrive = <Key keys="U" label={autoDriveOn ? 'AUTO · ON' : 'AUTO'} onPress={actions.onAutoDrive} />;
  const scope = scopeFov(weapon) !== null ? <Key keys="Q" label="SCOPE" /> : null;
  let body: ReactNode;
  if (cameraMode === 'freecam') {
    body = (
      <>
        <Key keys="WASD" label="FLY" /><Key keys="ARROWS" label="LOOK" />
        <Key keys="SPACE" label="UP" /><Key keys="Q" label="DOWN" />
      </>
    );
  } else if (mode === 'foot') {
    body = (
      <>
        <Key keys="WASD" label="WALK" /><Key keys="DRAG" label="LOOK" /><Key keys="SHIFT" label="RUN" />
        <Key keys="SPACE" label="JUMP" />{PLAYER_FORMS.ball ? <Key keys="X" label="BALL" /> : null}
        <Key keys="E" label={footInteract} onPress={actions.onInteract} />
        <Key keys="N" label="SPAWN VEHICLE" onPress={actions.onSpawn} />
        {PLAYER_FORMS.blob ? <Key keys="G" label="BECOME BLOB" onPress={actions.onBlobForm} /> : null}
        <Key keys="1-8" label={weapon ? `WEAPON · ${WEAPONS[weapon].label}` : 'WEAPONS'} />
        {weapon ? <Key keys="R / CLICK" label="ATTACK" /> : null}
        {scope}
        <Key keys="K" label={`ENEMIES · ${enemiesOn ? 'ON' : 'OFF'}`} onPress={actions.onEnemies} />
        <Key keys="I" label="INVENTORY" onPress={actions.onInventory} />
      </>
    );
  } else if (mode === 'vehicle' && vehicleKind === 'helicopter') {
    body = (
      <>
        <Key keys="SPACE" label="UP" /><Key keys="X" label="DOWN" /><Key keys="WS" label="LEAN" />
        <Key keys="AD" label="TURN" /><Key keys="SHIFT" label="DASH" />{autoDrive}{lights}{getOut}
      </>
    );
  } else if (mode === 'vehicle' && vehicleKind === 'airplane') {
    body = (
      <>
        <Key keys="SHIFT" label="THROTTLE" /><Key keys="WS" label="PITCH" /><Key keys="AD" label="ROLL" />
        <Key keys="SPACE" label="BRAKE" />{autoDrive}{lights}{getOut}
      </>
    );
  } else if (mode === 'vehicle' && vehicleKind === 'boat') {
    body = (
      <>
        <Key keys="WASD" label="STEER" /><Key keys="SHIFT" label="BOOST" /><Key keys="SPACE" label="SLOW DOWN" />{lights}{getOut}
      </>
    );
  } else if (mode === 'vehicle') {
    body = (
      <>
        <Key keys="WASD" label="DRIVE" /><Key keys="SHIFT" label="BOOST" /><Key keys="SPACE" label="HANDBRAKE" />{autoDrive}{lights}{getOut}
      </>
    );
  } else if (mode === 'blob') {
    // The V chip names the scheme currently in force, not the one V switches to: "V /
    // BLOBBY CONTROLS" read as though V were the way to turn them on even while they were.
    const blobby = blobControlScheme === 'blobby';
    body = (
      <>
        <Key keys="WASD" label={blobby ? 'MOVE (CAMERA-RELATIVE)' : 'WALK'} /><Key keys="SHIFT" label="RUN" />
        <Key keys="X" label="BALL" /><Key keys="DRAG" label={blobby ? 'LEAN AND GO' : 'CLICK TO MOVE'} />
        <Key keys="V" label={`CONTROLS: ${blobby ? 'BLOBBY' : 'DIRECT'}`} onPress={actions.onBlobScheme} />
        <Key keys="G" label="BACK TO NORMAL" onPress={actions.onBlobForm} />
      </>
    );
  } else if (mode === 'train') {
    // Nothing to steer: the train runs to its timetable, and E gets off where it stops.
    body = <Key keys="E" label="GET OFF AT A STATION" onPress={actions.onInteract} />;
  } else if (mode === 'horse') {
    body = (
      <>
        <Key keys="W" label="CANTER" /><Key keys="W+SHIFT" label="GALLOP" /><Key keys="SPACE" label="JUMP" />
        <Key keys="AD" label="TURN" />{autoDrive}
        <Key keys="1-8" label={weapon ? `WEAPON · ${WEAPONS[weapon].label}` : 'WEAPONS'} />
        {weapon ? <><Key keys="DRAG" label="AIM" /><Key keys="R / CLICK" label="ATTACK" /></> : null}
        {scope}
        <Key keys="E" label="DISMOUNT" onPress={actions.onInteract} />
      </>
    );
  } else {
    body = <><Key keys="WASD" label="DRIVE" /><Key keys="SHIFT" label="BOOST" /><Key keys="SPACE" label="HANDBRAKE" />{autoDrive}{lights}{getOut}</>;
  }
  return (
    <div className="control-hint">
      {body}
      {camera}
      <Key keys="B" label="BUS" onPress={actions.onBus} />
      {radio}
      {hide}
    </div>
  );
}
