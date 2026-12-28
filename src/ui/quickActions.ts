import type { QuickMenuId } from '@/game/quickMenu';

export interface QuickAction {
  /** `button` is what a panel opened from here gives the focus back to. */
  onPress: (button: HTMLElement) => void;
  /** For what is on or off. */
  pressed?: boolean;
  /** For what opens a panel. */
  expanded?: boolean;
  /** Something waiting behind it: unread messages. */
  waiting?: number;
  /** How many are still open behind it: objectives. Quieter than `waiting`, being there most
   * of the time. */
  open?: number;
  /** What it is set to or would do now, which the menu shows in place of its name. */
  detail?: string;
}

/** What every entry does now; null where it would do nothing, which leaves it off screen. */
export type QuickActions = Record<QuickMenuId, QuickAction | null>;

/** What a button is called to a screen reader: its name, and what its symbol cannot say. */
export function quickActionName(label: string, { detail, waiting, open }: QuickAction): string {
  return [label, detail, waiting ? `${waiting} unread` : null, open ? `${open} open` : null].filter(Boolean).join(', ');
}
