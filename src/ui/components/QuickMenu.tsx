import { QUICK_MENU_ENTRIES, type QuickMenuId } from '@/game/quickMenu';
import { Icon } from '@/ui/components/Icon';
import './quick-menu.css';

export interface QuickAction {
  /** `button` is what a panel opened from here gives the focus back to. */
  onPress: (button: HTMLElement) => void;
  /** For what is on or off. */
  pressed?: boolean;
  /** For what opens a panel. */
  expanded?: boolean;
  /** Something waiting behind it: unread messages. */
  waiting?: number;
}

/** What every entry does now; null where it would do nothing, which leaves it off screen. */
export type QuickActions = Record<QuickMenuId, QuickAction | null>;

/** The buttons the player has put on screen (quickMenu.ts), beside the game menu's own. */
export function QuickMenu({ shown, actions }: { shown: readonly QuickMenuId[]; actions: QuickActions }) {
  const entries = QUICK_MENU_ENTRIES.filter(({ id }) => shown.includes(id) && actions[id]);
  if (!entries.length) return null;
  return (
    <div className="quick-menu" role="group" aria-label="Quick menu">
      {entries.map(({ id, label, icon, shortcut }) => {
        const action = actions[id]!;
        return (
          <button
            key={id}
            type="button"
            className="corner-button quick-button"
            aria-label={action.waiting ? `${label}, ${action.waiting} unread` : label}
            aria-pressed={action.pressed}
            aria-expanded={action.expanded}
            aria-keyshortcuts={shortcut}
            title={shortcut ? `${label} (${shortcut})` : label}
            onClick={(event) => action.onPress(event.currentTarget)}
            // With a thumb on the stick, a tap here is a second touch, and a browser makes
            // no click of one.
            onPointerUp={(event) => {
              if (event.pointerType === 'touch' && !event.isPrimary) action.onPress(event.currentTarget);
            }}
          >
            <Icon name={icon} size={19} />
            {action.waiting ? <span className="corner-dot" aria-hidden="true" /> : null}
          </button>
        );
      })}
    </div>
  );
}
