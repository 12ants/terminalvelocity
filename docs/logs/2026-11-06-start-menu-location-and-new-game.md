# Start screen: a starting location and a new game

Date: 2026-11-06
Branch: `claude/bold-ptolemy-myu4hc` (open)
Worktree: none (in place)

## Scope

"Make it possible to choose 'new game', 'starting location', etc on start screen."

1. Choose where to start from the start screen.
2. Start a new game from the start screen.

## Starting location

A START AT button under the four ways to play opens a list of places, the overmap's
`TELEPORT_LOCATIONS`, and returns to the choices once one is picked. Reusing that list
rather than making a new one means every place on it is already known to be on open
ground (Sergels Torg's point was moved off the fountain for exactly that reason).

The choice is a user setting (`startLocation`), validated against the list's labels on
load, so a place renamed or dropped later falls back to Nacka instead of showing a
location nothing can teleport to.

Nacka is where the film already is, so choosing it moves nothing. Anywhere else hides
WAKE UP, because the opening bus runs from Nacka only and riding it from elsewhere would
need a different film; WALK becomes the primary (pulsing) choice. WALK, DRIVE and FLY
leave the bus (`leaveOpeningRide`) and then `teleportTo` the place **before**
`boardNewVehicle`, so the car or helicopter is parked where the player is going and not
at the kerb the bus was at. X still releases the film onto the bus whatever is chosen;
it is unadvertised and stays that way.

## New game

Shown only when the session loaded progress (story flags, quest log entries or collected
stamina items): with nothing saved there is nothing to start over from. It asks first,
then `resetNackaProgress` removes the story and stamina keys only
(`NACKA_PROGRESS_STORAGE_KEYS`) and reloads onto a fresh film. Settings, render options
and camera dials survive: a player starting over has no reason to set them again, and
the menu's "Restart app" already covers erasing everything. It sets the same
`resettingRef` guard as the full reset, so a throttled stamina or settings write cannot
land between the removal and the reload.

## Trade-offs and things left undone

- No CONTINUE: the player's position is not saved, so continuing and starting are the
  same act; the quest log and stamina simply carry over as before.
- The world at a far starting location streams in after the teleport, as it does from
  the overmap; there is no extra hold while it loads.

## Verification

```
pnpm vitest run tests/App.test.tsx tests/game/resetGame.test.ts tests/game/userSettings.test.ts  # 3 files, 112 passed, 1 skipped
pnpm exec playwright test e2e/start-screen.spec.ts -g "starting location"  # 1 passed
pnpm test:all  # see below
```

## Follow-ups

- A "random place" start (`spawnRandomPlace`) needs world data around the target before
  it can choose, so it was left out.
