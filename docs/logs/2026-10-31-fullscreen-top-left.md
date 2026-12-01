# Fullscreen button top left, from the loading screen on

Date: 2026-10-31
Branch: `claude/game-web-app-ux-b89hk6` (open)
Worktree: none (in place)

## Scope

Put the fullscreen toggle in the top-left corner from the very start of the game, on the
loading screen, and keep it there.

## The button

The previous change had moved fullscreen into the top-right cluster beside the menu
button, at z-index 42. The loading curtain is z-index 50, so on the loading screen the
button was mounted but covered.

- The button is now its own element (`.corner-fullscreen`), fixed top left at z-index 51,
  above the curtain. It is the same element from the first frame of the loading screen,
  through the opening film, into play. The top-right cluster now holds only the menu.
- It sits in the DOM just before the speed readout, which also lives top left, so the
  readout steps right with a sibling selector (`.corner-fullscreen ~ .hud-readout`). When
  the browser has no Fullscreen API (iPhone Safari) the button is not rendered and the
  readout keeps its old place.

## Trade-offs and things left undone

- Nothing else on the loading screen is pressable apart from Retry, so the button above
  the curtain does not compete with anything.

## Verification

In a browser (software WebGL, 844×390 touch): the button is at the same top-left spot on
the loading screen, over the film and in play. On the loading screen, `elementFromPoint`
at its centre is the button, not the curtain.

A new App test covers the button during loading, outside the menu's cluster, and kept as
the same element through the film and into play.

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 177 files, 2199 tests passed
pnpm test:e2e   # 30 passed
```
