import { useState, type ReactNode } from 'react';
import type { CameraMode, PlayerMode } from '@/game/terminalVelocityRuntime';
import { PLAYER_FORMS } from '@/game/gameplayConfig';
import { CAMERA_LABELS, CAMERA_MODES } from '@/game/camera/cameraModes';
import type { BlobControlScheme } from '@/game/player/playerInput';
import { CHARACTER_IDS, CHARACTERS, type CharacterId } from '@/game/player/characterCatalog';
import { GTA_VEHICLE_KINDS, GTA_VEHICLES, type GtaVehicleKind } from '@/game/vehicles/gtaVehicleCatalog';
import type { HudRegion, HudVisibility } from '@/ui/hooks/useHudVisibility';
import type { SettingId } from '@/ui/settingInfo';
import { Icon, type IconName } from '@/ui/components/Icon';
import { SaveSlots } from '@/ui/components/SaveSlots';
import { SettingRow } from '@/ui/components/SettingRow';
import type { SavedGame } from '@/game/saveGame';
import type { ChatMessage, MultiplayerStatus } from '@/game/multiplayer/multiplayerClient';
import { MultiplayerPanel } from '@/ui/components/MultiplayerPanel';

/** Each HUD region named for what is in it. */
const REGIONS: Array<{ key: HudRegion; label: string }> = [
  { key: 'status', label: 'Speed & clock' },
  { key: 'actions', label: 'Action bar' },
  { key: 'context', label: 'Places & speech' },
  { key: 'controls', label: 'Controls' },
];

const REGION_INFO = { status: 'hudStatus', actions: 'hudActions', context: 'hudContext', controls: 'hudControls' } as const satisfies Record<HudRegion, SettingId>;

type Section = 'travel' | 'vehicles' | 'camera' | 'player' | 'multiplayer' | 'screen' | 'saves' | 'restart';

interface GameMenuProps {
  visibility: HudVisibility;
  onRegion: (region: HudRegion, visible: boolean) => void;
  /** Whether the music is playing, and its switch. */
  musicOn: boolean;
  onMusic: (on: boolean) => void;
  mode: PlayerMode;
  cameraMode: CameraMode;
  onCamera: (mode: CameraMode) => void;
  onMap: () => void;
  onBus: () => void;
  /** Opens the auto drive planner, or stops auto drive while it is on. Absent where the
   * player is in nothing it can drive, which leaves the row out. */
  onAutoDrive?: () => void;
  autoDriveOn?: boolean;
  /** Aircraft fly a straight line rather than drive a road route, and the row says so. */
  flying?: boolean;
  onRandomPlace: () => void;
  onSpawnCar: () => void;
  onSpawnVehicle: (kind: GtaVehicleKind) => void;
  /** Brings the horse. Optional so a menu without one simply leaves the row out. */
  onSpawnHorse?: () => void;
  /** Opens the garage, which lists every vehicle, the library's cars and buses too. */
  onOpenGarage?: () => void;
  onClearVehicles: () => void;
  onToggleBlobForm: () => void;
  blobControlScheme: BlobControlScheme;
  onToggleBlobControlScheme: () => void;
  /** The body the walker wears (characterCatalog.ts), and its choice. */
  character: CharacterId;
  onCharacter: (character: CharacterId) => void;
  inspectorEnabled: boolean;
  onInspector: () => void;
  /** Absent until the phone has been found. */
  onPhone?: () => void;
  /** What the player carries (InventoryPanel.tsx). */
  onInventory: () => void;
  phoneUnread: number;
  saveSlots: ReadonlyArray<SavedGame | null>;
  /** Whether the save was written. */
  onSaveGame: (slot: number) => boolean;
  onLoadGame: (slot: number) => void;
  autosave: SavedGame | null;
  onLoadAutosave: () => void;
  onSettings: () => void;
  /** Records a minute of play and gives a report on how fast it ran (SpeedTest.tsx). */
  onSpeedTest: () => void;
  /** Absent outside dev mode. */
  onDevTools?: () => void;
  onRestart: () => void;
  onClose: () => void;
  /** The multiplayer room this page is in, its state, and the panel's actions. */
  multiplayer: {
    room: string | null;
    status: MultiplayerStatus | null;
    name: string;
    onJoin: (room: string, name: string) => void;
    onCreate: (name: string) => void;
    onLeave: () => void;
    onCopyLink: () => Promise<boolean>;
    chat: ReadonlyArray<ChatMessage>;
    onSendChat: (text: string) => boolean;
    onGoTo: (id: string) => void;
  };
}

/** A row that does one thing. */
function Item({ icon, label, onClick, pressed, hint }: {
  icon?: IconName; label: string; onClick: () => void; pressed?: boolean; hint?: ReactNode;
}) {
  return (
    <button type="button" className="game-menu-item" aria-pressed={pressed} onClick={onClick}>
      {icon ? <Icon name={icon} size={15} /> : <span className="game-menu-spacer" aria-hidden="true" />}
      <span className="game-menu-label">{label}</span>
      {hint}
    </button>
  );
}

/**
 * The game menu, behind the button in the top-right corner: everything that is not a
 * control held in the hand, in sections that open one at a time, so the menu is a short
 * list until a section is asked for. It is the touch screen's way to everything the
 * keyboard has a key for, and the desktop's way to everything without one.
 */
export function GameMenu(props: GameMenuProps) {
  const [open, setOpen] = useState<Section | null>(null);
  // Here rather than in App: the menu unmounts as it closes, so "saved just now" lasts as
  // long as the menu it was saved from, and the next opening shows the time instead.
  const [justSaved, setJustSaved] = useState<number | null>(null);
  const { mode } = props;

  const section = (key: Section, icon: IconName, label: string, body: ReactNode, badge?: ReactNode) => {
    const expanded = open === key;
    return (
      <div className="game-menu-section">
        <button
          type="button"
          className="game-menu-item game-menu-heading"
          aria-expanded={expanded}
          onClick={() => setOpen(expanded ? null : key)}
        >
          <Icon name={icon} size={15} />
          <span className="game-menu-label">{label}</span>
          {badge}
          <Icon name="chevron" size={13} className="game-menu-chevron" />
        </button>
        {expanded ? <div className="game-menu-nested" role="group" aria-label={label}>{body}</div> : null}
      </div>
    );
  };

  return (
    <nav className="game-menu" aria-label="Game menu">
      {section('travel', 'map', 'Travel', (
        <>
          <Item icon="map" label="Map" onClick={props.onMap} />
          <Item icon="bus" label={mode === 'bus' ? 'Get off the bus' : 'Bus route'} onClick={props.onBus} hint={<kbd>B</kbd>} />
          {props.onAutoDrive ? (
            <Item
              icon={props.flying ? 'helicopter' : 'gps'}
              label={props.autoDriveOn
                ? (props.flying ? 'Stop autopilot' : 'Stop auto drive')
                : (props.flying ? 'Autopilot…' : 'Auto drive…')}
              pressed={props.autoDriveOn ?? false}
              onClick={props.onAutoDrive}
              hint={<kbd>U</kbd>}
            />
          ) : null}
          <Item icon="dice" label="Random place" onClick={props.onRandomPlace} />
        </>
      ))}
      {section('vehicles', 'car', 'Vehicles', (
        <>
          <Item label="Car" onClick={props.onSpawnCar} />
          {GTA_VEHICLE_KINDS.map((kind) => (
            <Item key={kind} label={GTA_VEHICLES[kind].label} onClick={() => props.onSpawnVehicle(kind)} />
          ))}
          {props.onSpawnHorse && <Item label="Horse" onClick={props.onSpawnHorse} />}
          {props.onOpenGarage && <Item label="All vehicles…" onClick={props.onOpenGarage} />}
          <Item icon="close" label="Remove spawned" onClick={props.onClearVehicles} />
        </>
      ))}
      {section('camera', 'camera', 'Camera', (
        <>
          {CAMERA_MODES.map((value) => (
            <Item key={value} label={CAMERA_LABELS[value]} pressed={props.cameraMode === value} onClick={() => props.onCamera(value)} />
          ))}
        </>
      ))}
      {section('player', 'player', 'Player', (
        <>
          {PLAYER_FORMS.blob && (mode === 'foot' || mode === 'blob') ? (
            <Item icon="blob" label={mode === 'blob' ? 'Back to normal' : 'Become blob'} onClick={props.onToggleBlobForm} hint={<kbd>G</kbd>} />
          ) : null}
          {mode === 'blob' ? (
            <Item
              label={`Controls: ${props.blobControlScheme === 'blobby' ? 'blobby' : 'direct'}`}
              onClick={props.onToggleBlobControlScheme}
              hint={<kbd>V</kbd>}
            />
          ) : null}
          <Item icon="backpack" label="Inventory" onClick={props.onInventory} hint={<kbd>I</kbd>} />
          {props.onPhone ? (
            <Item
              icon="phone"
              label="Phone"
              onClick={props.onPhone}
              hint={props.phoneUnread ? <span className="hud-badge">{props.phoneUnread}</span> : <kbd>T</kbd>}
            />
          ) : null}
          <Item icon="inspect" label="Inspect world" pressed={props.inspectorEnabled} onClick={props.onInspector} hint={<kbd>O</kbd>} />
          <div className="game-menu-subheading" id="game-menu-character">Character</div>
          <div role="group" aria-labelledby="game-menu-character">
            {CHARACTER_IDS.map((id) => (
              <Item key={id} label={CHARACTERS[id].label} pressed={props.character === id} onClick={() => props.onCharacter(id)} />
            ))}
          </div>
        </>
      ), props.phoneUnread && props.onPhone ? <span className="hud-badge">{props.phoneUnread}</span> : undefined)}
      {section('multiplayer', 'players', 'Multiplayer', <MultiplayerPanel {...props.multiplayer} />,
        props.multiplayer.room && props.multiplayer.status?.connection === 'connected'
          ? <span className="hud-badge" aria-label={`${props.multiplayer.status.peers.length + 1} in the room`}>{props.multiplayer.status.peers.length + 1}</span>
          : undefined)}
      {section('screen', 'eye', 'Show on screen', (
        <>
          {REGIONS.map(({ key, label }) => (
            <SettingRow key={key} info={REGION_INFO[key]} label={label}>
              <label className="game-menu-item game-menu-switch">
                <span className="game-menu-spacer" aria-hidden="true" />
                <span className="game-menu-label">{label}</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={props.visibility[key]}
                  onChange={(event) => props.onRegion(key, event.target.checked)}
                />
              </label>
            </SettingRow>
          ))}
          <p className="game-menu-note"><kbd>Z</kbd> hides or brings back everything</p>
        </>
      ))}
      {/* At the top level rather than in a section: the one thing in here a player reaches
          for mid-ride. */}
      <SettingRow info="music" label="Music">
        <label className="game-menu-item game-menu-switch">
          <Icon name="music" size={15} />
          <span className="game-menu-label">Music</span>
          <kbd>M</kbd>
          <input
            type="checkbox"
            role="switch"
            checked={props.musicOn}
            onChange={(event) => props.onMusic(event.target.checked)}
          />
        </label>
      </SettingRow>
      {section('saves', 'save', 'Save & load', (
        <SaveSlots
          slots={props.saveSlots}
          onSave={(slot) => { if (props.onSaveGame(slot)) setJustSaved(slot); }}
          onLoad={props.onLoadGame}
          justSaved={justSaved}
          autosave={props.autosave}
          onLoadAutosave={props.onLoadAutosave}
        />
      ))}
      <Item icon="settings" label="Settings" onClick={props.onSettings} />
      <Item icon="gauge" label="Speed test" onClick={props.onSpeedTest} />
      {props.onDevTools ? <Item icon="code" label="Developer tools" onClick={props.onDevTools} /> : null}
      {/* Behind its own section, so restarting is two taps and a stray one on the way to
          Settings does not drop the session. */}
      {section('restart', 'restart', 'Restart app', (
        <Item icon="restart" label="Restart now" onClick={props.onRestart} />
      ))}
    </nav>
  );
}
