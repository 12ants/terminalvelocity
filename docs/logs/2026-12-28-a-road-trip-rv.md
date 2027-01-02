# A road trip RV

Date: 2026-12-28
Branch: `claude/project-thread-ylnmj4` (open)
Worktree: none (in place)

## Scope

"Create a roomy RV that can be used for road trips with storage and cooking and crafting
possibilities inside and a hatch to the roof that can be accessed from inside. Add the CRT TV
inside."

## The model

The RV replaces the 1973 Winnebago rather than standing beside it: the Winnebago's cabin was
a corridor, with no room for a galley, a bench and a ladder. It is built from nothing by
`scripts/build-rv.mjs` (flat panels and one 512 px sheet, about 4,900 triangles in 15 meshes,
150 KB against the old 477 KB), so there is nothing drawn that the game does not use.

The cabin is its own meshes, so it can be drawn cut away from whichever side the camera is on,
as the bus and the old camper were. The roof is walked on top of the same shell.

## Storage, cooking and crafting

- The locker is 24 slots, one for every RV, saved with the game and stocked at the start so
  the stove and bench work the first time.
- Seven recipes in `inventory/recipes.ts`. They take from the locker before the pockets.
- Scrap (stations, shops, diners) and cloth (shelves, kitchens) are new finds.

## The television

The game's existing CRT set, on a low cabinet, shown and playing only while someone is
aboard, so a parked RV costs no video decoding.

## Trade-offs and things left undone

See the RV section of [`docs/todo/vehicles.md`](../todo/vehicles.md). The stock, recipes and
loot rates are first guesses. Not measured on a phone.

## Verification

`pnpm check` and `pnpm test:lean`, and `e2e/rv.spec.ts` (1 passed). Counts are in the pull
request. Played and photographed under software WebGL.

## Follow-ups

- Shooting from the roof; finding an RV parked in the world.
