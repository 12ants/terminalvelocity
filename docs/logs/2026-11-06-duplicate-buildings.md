# Buildings drawn twice on the same spot

Date: 2026-11-06
Branch: `claude/bold-ptolemy-myu4hc`
Worktree: none (in place)

## Scope

"Some buildings are rendered twice on the same spot and are therefore z-fighting, fix
this."

## What the map actually holds

The provider already removed two kinds of tile-seam copy:

- exact copies (`footprintKey`);
- copies with the same feature id from two tiles (`isSeamCopy`).

To find what got past both, I loaded the cached tiles for every teleport location
through the real provider. I listed every pair of buildings where at least half of the
smaller footprint lies under the other. There were three groups:

1. **The same building from two tiles under different feature ids:** 92 to 232 pairs a
   location, same height. A z14 tile merges many buildings into one MultiPolygon and
   numbers it itself, so the neighbour's copy of a house has another id, and
   `isSeamCopy` (which requires the same id) never matched it.
2. **Two polygons of one tile over the same ground,** such as a building and a part
   traced over it: a handful a location.
3. **A taller part standing inside a lower outline,** a tower over its podium or a spire
   over a nave: 57 to 117 at Djurgården, Gamla Stan and Sergels Torg. The two sets of
   walls coincide where they share an edge, up to the lower roof. `partyWalls.ts`
   deliberately leaves overlapping buildings alone.

## Fix

`world/buildings/buildingDuplicates.ts` runs once per load at the end of the provider's
normalize. It goes by geometry alone (footprint, holes and height), whatever the ids and
tiles say:

- **Same height (within 0.5 m),** with 80 % or more of the smaller footprint under the
  other: the smaller one goes. Of two equal footprints, the later one goes.
- **A lower building** 92 % or more inside a taller one: it goes. Its walls are hidden
  inside the taller one, except where they coincide with its walls.
- **A taller building** 92 % or more inside a lower one: it stays, drawn 10 cm inside
  its own outline. Its walls then stand behind the podium's up to the podium roof, and
  above the roof a 10 cm step can't be seen. Buildings can't start above the ground
  here, which would be the full fix.

Coverage is sampled on an 8 x 8 grid over the smaller footprint, outside its holes, so a
kiosk in a block's courtyard is not counted as inside the block. Pairs come from a 64 m
grid keyed by the flat `row * columns + column` integer. Every box lies inside the
extent the grid is cut from, so no key wraps.

**Cost.** The first version took 44 ms in one block at Sergels Torg. Two changes fixed
that:

- An exact early rejection: the covered area can't exceed the two boxes' overlap. This
  settles the terrace neighbours whose boxes only graze, and brought it down to 15 ms.
- The pass is now a generator. The sliced loader yields every 48 samplings on its 6 ms
  budget. The worst single slice is now 2.9 ms at Sergels Torg and 5.9 ms at Nacka.

## Result

Pairs left after the pass, out of those listed above: same height, 1 to 26 a location,
all overlapping by under 80 %. The towers are still listed because they still overlap;
they are drawn inset now.

## Verification

```
pnpm check   # 195 files, 2430 passed, 3 skipped
```

The new tests cover:

- copies with different ids;
- equal copies;
- a lower building inside a taller one;
- terraces and half-overlaps, which are kept;
- a courtyard kiosk, which is kept;
- a tower's inset, in both ring windings;
- the sliced pass giving the same answer as the single pass;
- at the provider: two tiles carrying one house under different ids.

`tests/world/props/streetLights.test.ts`'s slice-time test failed once while two copies
of `pnpm check` were running together. It passed 3 times out of 3 alone, and this change
does not touch it.
