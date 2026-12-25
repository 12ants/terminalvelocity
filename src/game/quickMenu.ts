/**
 * The quick menu: the buttons a player can put on the screen beside the game menu's, each
 * doing one thing without the menu being opened first. Which ones show is a player setting
 * (userSettings.ts). What each does is the HUD's (App), one action for every id here, so an
 * entry added to this list fails the type-check until it does something.
 */
import type { IconName } from '@/ui/components/Icon';

interface QuickMenuEntry {
  id: string;
  label: string;
  icon: IconName;
  /** The keyboard's way to the same thing. */
  shortcut?: string;
  /** When the button is on screen, for those that are not always: one that would do
   * nothing is left out rather than drawn dead. */
  when?: string;
  /** Needs the phone, so it is not offered, nor its name given away, before it is found. */
  needsPhone?: boolean;
}

/** In the order they stand on screen, whatever order they were switched on in, so a button
 * keeps its place among the others. */
export const QUICK_MENU = [
  { id: 'inventory', label: 'Inventory', icon: 'backpack', shortcut: 'I' },
  { id: 'map', label: 'Map', icon: 'map' },
  { id: 'lookfor', label: 'Look for', icon: 'pin', shortcut: 'J' },
  { id: 'vehicles', label: 'Vehicles', icon: 'car', shortcut: 'N' },
  { id: 'phone', label: 'Phone', icon: 'phone', shortcut: 'T', needsPhone: true },
  { id: 'flashlight', label: 'Flashlight', icon: 'flashlight', shortcut: 'F', needsPhone: true },
  { id: 'camera', label: 'Change camera', icon: 'camera', shortcut: 'C' },
  { id: 'radio', label: 'Radio', icon: 'music', shortcut: 'M' },
  { id: 'headlights', label: 'Headlights', icon: 'headlights', shortcut: 'L', when: 'in a vehicle' },
  { id: 'autodrive', label: 'Auto drive', icon: 'gps', shortcut: 'U', when: 'when driving' },
  { id: 'bus', label: 'Bus route', icon: 'bus', shortcut: 'B' },
  { id: 'random', label: 'Random place', icon: 'dice' },
  { id: 'inspect', label: 'Inspect world', icon: 'inspect' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
] as const satisfies readonly QuickMenuEntry[];

export type QuickMenuId = (typeof QUICK_MENU)[number]['id'];

/** The backpack was a fixed button in the corner before the player had a say. */
export const DEFAULT_QUICK_MENU: readonly QuickMenuId[] = ['inventory'];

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
