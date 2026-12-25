# A small radio menu from the radio button

Date: 2026-12-25
Branch: `claude/project-thread-9t4ecr` (open)
Worktree: none (in place)

## Scope

"When the player presses the radio symbol, a small radio menu should appear."

## One set of controls, two places

The quick menu's radio button switched the radio on or off. It now opens `RadioMenu`, the game
menu's `RadioPanel` in a panel of its own, as an overlay like the others: a press outside or
on the button closes it, and the game is played on beside it. It borrows the game menu's box,
which already stands clear of the quick buttons and the touch controls.

It shows the stations with the radio off too, and picking one turns it on; in the game menu
they stay folded away while it is off. M and the key legend still switch it with no menu.

## Verification

```
pnpm lint       # 0 errors
pnpm typecheck  # clean
pnpm test       # 418 files, 4745 passed, 3 skipped
playwright test --grep @lean  # 12 passed
```

In Chromium at 1280x720, Pixel 7 and Pixel 7 on its side: the button opens the menu, a station
picked there plays, and the button closes it with the radio still on.
