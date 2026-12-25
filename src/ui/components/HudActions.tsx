import type { ReactNode } from 'react';
import { Icon, type IconName } from '@/ui/components/Icon';

interface HudActionsProps {
  inspectorEnabled: boolean;
  onWorld: (trigger: HTMLElement) => void;
  onMap: (trigger: HTMLElement) => void;
  onLookFor: (trigger: HTMLElement) => void;
  onBus: (trigger: HTMLElement) => void;
  onInspector: () => void;
  onRandomPlace: () => void;
  /** Opens the vehicle spawn menu, which also recalls the car. */
  onSpawnVehicle: (trigger: HTMLElement) => void;
  /** Whether the player has found the phone yet; until then there is no PHONE button. */
  hasPhone: boolean;
  phoneOpen: boolean;
  /** Unread count, shown on the button so a message that has already faded off screen is
   * still findable. */
  phoneUnread: number;
  onPhone: () => void;
  devMode: boolean;
  onDev: (trigger: HTMLElement) => void;
}

/** One button of the bar: a symbol, a short word under it, and its key in the corner. */
function Action({
  icon, label, name, shortcut, pressed, onClick, children,
}: {
  icon: IconName;
  label: string;
  /** The accessible name, where it says more than the visible word. */
  name: string;
  shortcut?: string;
  pressed?: boolean;
  onClick: (trigger: HTMLElement) => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={name}
      title={shortcut ? `${name} (${shortcut})` : name}
      aria-keyshortcuts={shortcut}
      aria-pressed={pressed}
      onClick={(event) => onClick(event.currentTarget)}
    >
      <Icon name={icon} />
      <span className="hud-action-label">{label}</span>
      {shortcut ? <kbd aria-hidden="true">{shortcut}</kbd> : null}
      {children}
    </button>
  );
}

/**
 * The action bar, in four groups read left to right: getting somewhere (map, bus, a random
 * place), getting a vehicle, the tools in hand (inspector, phone), and the game itself
 * (dev tools, settings). Fullscreen is its own button in the corner, always up. Each button is a symbol first, so the bar reads at a
 * glance and still fits a phone, where the words drop out and only the symbols stay.
 *
 * Nothing here is a second way to do something another button already does: the car is
 * the first entry of the vehicle menu, and dev mode is switched in the settings.
 */
export function HudActions({
  inspectorEnabled,
  onWorld,
  onMap,
  onLookFor,
  onBus,
  onInspector,
  onRandomPlace,
  onSpawnVehicle,
  hasPhone,
  phoneOpen,
  phoneUnread,
  onPhone,
  devMode,
  onDev,
}: HudActionsProps) {
  return (
    <nav className="hud-actions" aria-label="Game actions">
      <div className="hud-action-group" role="group" aria-label="Travel">
        <Action icon="map" label="MAP" name="Open map" onClick={onMap} />
        <Action icon="pin" label="LOOK FOR" name="Look for places" shortcut="J" onClick={onLookFor} />
        <Action icon="bus" label="BUS" name="Open bus picker" shortcut="B" onClick={onBus} />
        <Action icon="dice" label="RANDOM" name="Spawn at random open place" onClick={onRandomPlace} />
      </div>
      <div className="hud-action-group" role="group" aria-label="Vehicles">
        <Action icon="car" label="VEHICLES" name="Spawn a vehicle" shortcut="N" onClick={onSpawnVehicle} />
      </div>
      <div className="hud-action-group" role="group" aria-label="Tools">
        <Action
          icon="inspect" label="INSPECT" name="Toggle world inspector" shortcut="O"
          pressed={inspectorEnabled} onClick={onInspector}
        />
        {hasPhone ? (
          <Action
            icon="phone" label="PHONE" name={phoneUnread ? `Phone, ${phoneUnread} unread` : 'Phone'} shortcut="T"
            pressed={phoneOpen} onClick={onPhone}
          >
            {phoneUnread ? <span className="hud-badge" aria-hidden="true">{phoneUnread}</span> : null}
          </Action>
        ) : null}
      </div>
      <div className="hud-action-group" role="group" aria-label="Game">
        {devMode ? <Action icon="code" label="DEV" name="Developer tools" onClick={onDev} /> : null}
        <Action icon="settings" label="SETTINGS" name="World settings" onClick={onWorld} />
      </div>
    </nav>
  );
}
