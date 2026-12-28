import { QUICK_MENU_ENTRIES, type QuickMenuId } from '@/game/quickMenu';
import { Icon } from '@/ui/components/Icon';
import { quickActionName, type QuickAction, type QuickActions } from '@/ui/quickActions';
import { pressHandlers } from '@/ui/tap';

/**
 * The game menu: every button there is (quickMenu.ts), in a block under the menu button. One
 * level deep: a button does its thing or opens its own panel in the menu's place, so nothing
 * is behind a section that has to be opened first, and the block is short enough to leave a
 * phone's stick and buttons free. What is set once and left is in the settings.
 */
export function GameMenu({ actions, onPress }: {
  actions: QuickActions;
  /** The menu's own part in a press (whether it goes) is its owner's, and so is the action. */
  onPress: (id: QuickMenuId, action: QuickAction) => void;
}) {
  return (
    <nav className="game-menu is-tiles" data-game-panel aria-label="Game menu">
      {QUICK_MENU_ENTRIES.map(({ id, label, short, icon, shortcut }) => {
        const action = actions[id];
        if (!action) return null;
        return (
          <button
            key={id}
            type="button"
            className="game-menu-tile"
            aria-label={quickActionName(label, action)}
            aria-pressed={action.pressed}
            aria-keyshortcuts={shortcut}
            title={shortcut ? `${label} (${shortcut})` : label}
            {...pressHandlers(() => onPress(id, action))}
          >
            <Icon name={icon} size={20} />
            <span>{action.detail ?? short ?? label}</span>
            {shortcut ? <kbd aria-hidden="true">{shortcut}</kbd> : null}
            {action.waiting ? <span className="hud-badge" aria-hidden="true">{action.waiting}</span> : null}
            {action.open ? <span className="hud-badge is-open" aria-hidden="true">{action.open}</span> : null}
          </button>
        );
      })}
    </nav>
  );
}
