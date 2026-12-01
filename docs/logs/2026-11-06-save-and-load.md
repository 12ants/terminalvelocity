# Save and load

Date: 2026-11-06
Branch: `claude/bold-ptolemy-myu4hc`
Worktree: none (in place)

## Scope

"Implement ability to save and load game."

## What a save is

The game already kept its progress running, under two keys written as it changes: the
story engine (`nacka.story.v1`) and the stamina items (`nacka.stamina.v1`). That is one
line of play. It only moves forward, and NEW GAME erases it. A save slot
(`game/saveGame.ts`) is a copy of it taken on purpose, plus the two things the running
progress never kept: where the player is (`getPlayerLngLat`) and the time of day. It
also stores the HUD's area name and the save's wall-clock time, so the slot can say what
it is ("Gamla Stan · 21:15 · saved 11/6/26, 2:07 PM").

There are three slots, in `nacka.saves.v1`. They are registered with the full reset,
and NEW GAME keeps them: they are what a player kept so they could come back.

## Loading

Loading writes the slot back over the running story and stamina keys, puts the place
and clock in `nacka.resume.v1`, and reloads the page. The story engine and the stamina
items then start from the slot through the same startup reads as any other session, so
nothing had to learn how to swap that state in mid-session. On the way back in:

- The settings start with the slot's time of day, so the sky does not jump to it later.
- The start screen is skipped. Once the opening film's hold is up, the player is taken
  off the bus (`leaveOpeningRide`) and teleported to the place on foot, exactly as WALK
  does from a chosen start location. This is retried for up to 5 s in case the hold is
  announced a frame early. If it still fails, the start screen comes back instead of
  leaving the film held with nothing on screen.
- The resume key is removed on mount, so a later reload starts normally.
  `readResume` only reads, because React can run a state initializer twice.

The load sets the reset's `resettingRef` guard, so the pagehide flush of the game being
left (its settings and its stamina) cannot overwrite the slot it just wrote.

## Where it is

- The game menu has a "Save & load" section with Save and Load per slot. A slot says
  "Saved just now" for as long as that menu stays open.
- The start screen has LOAD GAME, shown once any slot holds a game, with Load only.

## Trade-offs and things left undone

- The save keeps the place, not how the player got there. Whether they were in a car,
  a helicopter or the blob form, or aboard a bus, they load on foot at that spot.
- Spawned vehicles, the phone inbox and the camera are not in the save. The camera is a
  setting and carries over anyway.
- Loading from the menu does not ask first. It takes two taps (open the section, then
  Load), the same depth as Restart.
- Validation drops a slot that has no usable place or clock, and drops bad entries
  inside one that does. A slot saved under another origin loses its collected stamina
  items, by the same rule as the running stamina save.

## Verification

```
pnpm check   # 194 files, 2417 passed, 3 skipped
pnpm exec playwright test e2e/start-screen.spec.ts -g "loads back"   # 1 passed (2.1m)
```

Screenshots of the menu section and the start screen's LOAD GAME list were checked by eye.
The full `pnpm test:e2e` run is in the session's reply.
