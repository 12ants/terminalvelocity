import { QUICK_MENU_ENTRIES, type QuickMenuId } from '@/game/quickMenu';
import { Icon } from '@/ui/components/Icon';
import { quickActionName, type QuickActions } from '@/ui/quickActions';
import { pressHandlers } from '@/ui/tap';
import './quick-menu.css';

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
            aria-label={quickActionName(label, action)}
            aria-pressed={action.pressed}
            aria-expanded={action.expanded}
            aria-keyshortcuts={shortcut}
            title={shortcut ? `${label} (${shortcut})` : label}
            {...pressHandlers(action.onPress)}
          >
            <Icon name={icon} size={19} />
            {action.waiting ? <span className="corner-dot" aria-hidden="true" /> : null}
            {action.open ? <span className="hud-badge is-open" aria-hidden="true">{action.open}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
