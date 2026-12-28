# The area name is where you are, and the quick menu starts empty

Date: 2026-12-28
Branch: `claude/project-thread-0rge13` (merged to `main`)
Worktree: none (in place)

## Scope

1. The name of the current area should not say Nacka at the wrong time.
2. It should fit in with the rest of the interface.
3. Dev tools and inventory should not be in the default quick menu.

## Why it said Nacka

The street was the only thing looked up. Off every named street the runtime fell back on
`ORIGIN_NAME`, which is the name of the place the coordinates are measured from: Nacka anywhere
in greater Stockholm, wherever the player stood.

`src/game/currentArea.ts` now answers it: the street, else the part of town, else nothing.
The parts of town are the map tiles' own `place` points, now loaded into `WorldData.districts`.

- A point has no outline, so each kind of place has a reach, and the nearest in proportion to its reach wins.
- A place across water is passed over. Distance alone named Kvarnholmen at the start on Djurgården.
- A city's name is the last resort, since its point stands in the middle of one district.
- A new street has to last a second before it is named and is kept four seconds after leaving it, so
  a crossing does not flicker. A jump of more than 200 m drops the old name at once.

## The tag

It is the black tag the names over places have, drawn from the same `--game-ui-*` variables,
and fades in and out over `AREA_HOLD_MS`.

## The quick menu

`DEFAULT_QUICK_MENU` is empty. Settings revision 3 takes inventory and dev tools out of saved
menus as well, because a changed default alone never reaches somebody who has played before.
Any other button a player picked stays. Both are still in the menu, and in Settings > Screen.

## Trade-offs and things left undone

- Someone who chose inventory or dev tools on purpose loses them once: a saved default and a
  choice look the same.
- Where no place is near, such as at Hellasgården, nothing is shown.
- Reaches are estimates; near a border between two parts of town the name can be the neighbour's.

## Verification

```
tsc --noEmit                 # clean
eslint . --quiet             # clean
vitest run                   # 484 files, 5326 passed, 3 skipped
playwright --grep @lean      # 13 passed
```

Looked at in the browser at the start, Tantolunden (phone on its side), the old origin, Skansen,
Medborgarplatsen and Hellasgården: Djurgårdsvägen, Tantolundsvägen, Per Hallströms Väg,
Djurgården, Södermalm and nothing.
