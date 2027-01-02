/**
 * The menu's buttons, one list for both places they stand: all of them under the menu button
 * while the menu is open (GameMenu.tsx), and the ones the player has picked on the screen the
 * rest of the time (QuickMenu.tsx). Which ones show is a player setting (userSettings.ts). What each does is the HUD's (App), one action for every id here, so an
 * entry added to this list fails the type-check until it does something.
 */
import type { IconName } from '@/ui/components/Icon';

interface QuickMenuEntry {
  id: string;
  label: string;
  /** The word under the symbol in the menu, where the label is too long for it. */
  short?: string;
  icon: IconName;
  /** The keyboard's way to the same thing. */
  shortcut?: string;
  /** When the button is on screen, for those that are not always: one that would do
   * nothing is left out rather than drawn dead. */
  when?: string;
  /** Needs the phone, so it is not offered, nor its name given away, before it is found. */
  needsPhone?: boolean;
  /** The same for the GPS. */
  needsGps?: boolean;
}

/** In the order they stand, in the menu and on screen, so a button keeps its place among the
 * others. Those that come and go are last: one that appears moves nothing. */
export const QUICK_MENU = [
  { id: 'objectives', label: 'Objectives', icon: 'objectives', shortcut: 'H' },
  { id: 'map', label: 'Map', icon: 'map' },
  { id: 'lookfor', label: 'Look for', icon: 'pin', shortcut: 'J' },
  { id: 'bus', label: 'Bus route', short: 'Bus', icon: 'bus', shortcut: 'B' },
  { id: 'random', label: 'Random place', short: 'Random', icon: 'dice' },
  { id: 'mylocation', label: 'Travel to my location', short: 'My location', icon: 'locate' },
  { id: 'vehicles', label: 'Vehicles', icon: 'car', shortcut: 'N' },
  { id: 'character', label: 'Character', icon: 'player' },
  { id: 'inventory', label: 'Inventory', icon: 'backpack', shortcut: 'I' },
  { id: 'camera', label: 'Change camera', short: 'Camera', icon: 'camera', shortcut: 'C' },
  { id: 'horde', label: 'Zombie horde', short: 'Horde', icon: 'skull' },
  { id: 'sky', label: 'Weather & time', short: 'Weather', icon: 'cloud-sun' },
  { id: 'radio', label: 'Radio', icon: 'music', shortcut: 'M' },
  { id: 'inspect', label: 'Inspect world', short: 'Inspect', icon: 'inspect', shortcut: 'O' },
  { id: 'multiplayer', label: 'Multiplayer', short: 'Players', icon: 'players' },
  { id: 'saves', label: 'Save & load', short: 'Saves', icon: 'save' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
  { id: 'devtools', label: 'Dev tools', icon: 'code' },
  { id: 'gps', label: 'GPS', icon: 'satnav', shortcut: 'Y', needsGps: true },
  { id: 'phone', label: 'Phone', icon: 'phone', shortcut: 'T', needsPhone: true },
  { id: 'flashlight', label: 'Flashlight', icon: 'flashlight', shortcut: 'F', needsPhone: true },
  { id: 'autodrive', label: 'Auto drive', icon: 'gps', shortcut: 'U', when: 'when driving' },
  { id: 'headlights', label: 'Headlights', icon: 'headlights', shortcut: 'L', when: 'in a vehicle' },
] as const satisfies readonly QuickMenuEntry[];

export type QuickMenuId = (typeof QUICK_MENU)[number]['id'];

export const DEFAULT_QUICK_MENU: readonly QuickMenuId[] = ['objectives'];

/** The entries with what is optional about them readable on every one. */
export const QUICK_MENU_ENTRIES: readonly (QuickMenuEntry & { id: QuickMenuId })[] = QUICK_MENU;

/** A stored choice, less whatever this version has no button for. An empty list is a choice
 * (nothing on screen); anything but a list is none, and gets the default. */
export function normalizeQuickMenu(raw: unknown): QuickMenuId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_QUICK_MENU];
  return QUICK_MENU.filter(({ id }) => raw.includes(id)).map(({ id }) => id);
}

export function withQuickMenuEntry(chosen: readonly QuickMenuId[], id: QuickMenuId, shown: boolean): QuickMenuId[] {
  return normalizeQuickMenu(shown ? [...chosen, id] : chosen.filter((other) => other !== id));
}
