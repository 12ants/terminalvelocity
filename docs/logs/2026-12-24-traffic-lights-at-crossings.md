# Traffic lights at crossings

Date: 2026-12-24
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 136)
Worktree: none (in place)

## Scope

"Fix the traffic lights so they cast light and shadows like the ad signs but only put them
in-between zebra crossings and make the pavement plateau not rise up where people should walk
but next to them."

## The crossings had gone

With walking paths off by default since 2026-12-23, the footways were dropped before the
crossings were planned from them: no zebra crossing, island or crossing light at any of nine
places counted. The world settings now hand on the walks they leave undrawn
(`WorldData.hiddenWalks`), and a street is striped where one crosses it, drawn or not.

## Where the lights stand

`crossingSignals.ts` replaces the search for junctions and the masts at kerbs. Each refuge
island has one mast with a head each way, on the half its lamp does not take, and a walk signal
on each half. Crossings within 35 m are one installation, and where they lie over two streets
that cross they run a junction's two phases. The bus plans its stops by the same function, so it
stops at the lights that are drawn.

## The island

Two raised halves, 1.6 m either side of the crossing's middle, and the road itself between them.
The pavement's kerbs come down at both ends of the stripes, for which a crossing gives the surface
plan a walking line of its own, whatever path leads there.

Three things showed once the middle was level:

- A divided road's two sets of stripes lay over each other where the map's widths overlap: each
  now stops at the island.
- The centre lines ran through the stripes: every line of a street stops short of its crossings.
  A dash cut to under 1 m is left out, as it read as one more stripe.
- Paving the gap level with the road left a bright sliver of stripe in the joint, and the gap is
  a carriageway to look at anyway, so it is left to the road.

## Light and shadow

The light was a flat additive quad on the road. It fell on nobody and on no wall. A mast is now a
source in the lamps' light map, as an ad board is, recoloured in place when its aspect changes with
only its own texels sent. The two nearest are also real spot lights with shadows, on the player's
side of the mast.

The shadow decals of the lowest quality, for lamps and boards as well, had been stuck at the
world's origin since 2026-12-23: `fixTransforms` freezes what the world adds and nothing updated
their matrices. They do it themselves now, and a test holds it.

## Trade-offs and things left undone

- A street too narrow for an island, a lone one-way street, and a junction no mapped footway
  crosses have no traffic light any more. That is what was asked for.
- A walk signal's small pool at its foot is still a flat quad.

## Verification

Photographs at Stureplan and Hornstull, day and night, at high and lowest quality. At Stureplan
by night, both with paths on: 284 draw calls against 285, 292 000 triangles against 288 000.

The road survey reads the same as `main` at all 40 places, driven as played.

```
pnpm check       # 0 errors, 386 files, 4423 passed, 3 skipped
playwright @lean # 11 passed
```
