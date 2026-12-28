# Objectives on screen, with a count

Date: 2026-12-28
Branch: `claude/project-thread-0rge13` (merged to `main`)
Worktree: none (in place)

## Scope

The objectives symbol on by default, with an indicator of the number of objectives.

## The button

`DEFAULT_QUICK_MENU` holds `objectives`. Settings revision 4 adds it to saved quick menus, since
every save holds every setting. Taken off after that, in Settings > Screen, it stays off.

## The count

`QuickAction.open` is the number of objectives given and not done, drawn on the button on screen
and on the tile in the menu, and read out as "Objectives, 1 open". It is not `waiting`: that is
red and says "unread", for something new, while an objective is open most of the time. With none
open there is no number.

The symbols of the quick buttons were dimmer than the menu button's, because `.corner-button` in
`index.css` won over their own colour. They are now as bright.

## Verification

```
tsc --noEmit                 # clean
eslint . --quiet             # clean
vitest run                   # 485 files, 5333 passed, 3 skipped
playwright --grep @lean      # 13 passed
```

Looked at on a phone upright and on its side, and at 1280 x 720, with one objective open.
