# A quick menu the player puts together

Date: 2026-12-25
Branch: `claude/project-thread-lze20o` (open)
Worktree: none (in place)

## Scope

"Implement a menu system that can be customized by the player to toggle quick menu entries
to show on screen." Read as: buttons on the screen itself, each doing one thing, that the
player switches on and off one by one, remembered between sessions.

## The catalogue

`src/game/quickMenu.ts` lists the entries in the order they are drawn. App.tsx holds one
action for every id (`QuickActions` is a `Record`), so a new entry does not type-check until
it does something. The choice is `quickMenu` in the user settings: an empty list is kept as
a choice, and an id this version does not know is dropped.

- The backpack was a fixed corner button. It is now the one entry on by default, so it can
  be switched off like the rest. It moved from beside the menu button to under it.
- An entry that would do nothing now (headlights on foot) is not drawn. The phone and the
  flashlight are not even offered before the phone is found, which would give it away.

## Where the buttons stand

- Upright and on a desktop: a column under the menu button. On a phone on its side the
  touch buttons leave no height for one, so it is a row to the left of the menu button.
- `--quick-column` (quick-menu.css) moves everything that opens at the right edge aside, so
  the buttons still work with a panel open and appear as they are switched on in the menu.
- Not hidden with Z: the player asked for each of them, and Z is off at every start.
- A browser makes no click of a second touch, so with a thumb on the stick the buttons would
  have been dead. They answer `pointerup` for a touch that is not the primary one.

## Trade-offs and things left undone

- The order is fixed, and the player cannot drag the buttons elsewhere.
- On a phone on its side the row lies under an open menu.
- The other touch buttons that use `onClick` (weapon, lights) are still dead to a second
  touch; not touched here.

## Verification

```
pnpm lint --quiet        # clean
pnpm typecheck           # clean
pnpm test                # 408 files, 4648 passed, 3 skipped
playwright --grep @lean  # 11 passed, in two shards
```

In Chromium at 1280x720, Pixel 7 and Pixel 7 on its side: all nine entries available on foot
drawn clear of the touch buttons, the inspector card and the menu, and hit at their centres;
Radio answered once to a tap with a finger held on the stick, and once to a tap alone.
