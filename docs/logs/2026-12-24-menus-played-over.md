# Menus that close on a press outside and are played over

Date: 2026-12-24
Branch: `claude/project-thread-lze20o` (open)
Worktree: none (in place)

## Scope

Leonel: "clean up, organize and improve the menus (eg when clicking outside a menu - close
it, and the game should be controllable even if in a menu)", for a computer and a phone.

## The game goes on under a menu

Input was paused under every overlay. It now pauses only under what covers the game
(`coversGame`): the map, the bus and auto drive planners, the reset question and the title.
Opening a menu no longer releases held keys or the stick either.

- A panel beside the game carries `data-game-panel`. It takes focus on itself, not on its
  first button, so Space still jumps. A control clicked in it gives Space, Enter and the
  arrows back to the game; one reached by Tab keeps them, and the game does not see them.
- On a touch screen the menus stay clear of the stick and the buttons: above them upright,
  between them on its side. The settings were a sheet over the bottom of the screen.

## A press outside closes

`useOutsidePress` closes on the release of a press that did not move more than 10 px. A drag
looks around, so closing on the way down would make a menu impossible to keep open in play.
Buttons, the stick and the inspector are not "outside". The closing click does not fire the
weapon in hand; R still does. Escape closes one thing a press, topmost first, and with
nothing open it opens the menu.

## Where things are

- The game menu starts with Map, Vehicles, Phone (once found) and Inspect. Its Vehicles
  section is gone: the garage lists the same and more. So is the inventory row, whose button
  is always beside the menu's. Speed test, developer tools and restart are under More.
- The settings left `App.tsx` for `SettingsPanel.tsx`, in six tabs: Game, Screen, Camera,
  Graphics, Look, World. "Show on screen" moved there from the menu. The time of day can be
  set there, where it was only a readout. The heading and tabs stay in sight on scrolling.

## Trade-offs and things left undone

- On a phone held sideways a panel hides the middle of the view, the walker with it.
- The garage's rows still name keyboard keys on a touch screen.

## Verification

In Chromium at 1280x720 and as a Pixel 7 both ways up: with the settings open the walker
walked about 10 m by W or the stick, and a press on the view closed them.

```
pnpm lint --quiet   # clean
pnpm typecheck      # clean
pnpm vitest run     # 390 files, 4467 passed, 3 skipped
@lean Playwright    # 11 passed (two shards)
```

Before the last merge with `main`: `nearby-panel`, `retro-look`, `camera-modes` and the
desktop `hud-mobile` specs passed. The three `hud-mobile` touch layouts and both
`world-inspector` specs failed waiting for the Menu button on `/`, which the title screen
hides ([testing](../todo/testing.md)). `world-generation` and `load-path`'s settings steps
were edited for the tabs; `world-generation` was not run.
