# Side streets meet the kerb

Date: 2026-12-24
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 124)
Worktree: none (in place)

## Scope

More of "smooth, flat, driveable roads" by rules that hold everywhere. A pale strip across
half a side street's mouth at Tegelbacken was a step of 25 cm.

## The step

Two roads that join share a node on both their centrelines, and each profile is right there.
But the through road is flat across, and a street that climbs to it at 8 in 100 is still
0.25 m under it where it reaches its edge, 3 m short of the node. Of 97 raised junctions at the
40 surveyed places, 49 had more than 8 cm of this, up to 0.6 m.

`levelStreetMouthsJob` (`roads/streetMouths.ts`) puts the side street on the through road's
surface over its half width, and eases it back to its own height over 24 m or more. What holds
it: the next junction, a road over or under it, where it lands, and a grade of 10.5 in 100. The
first version eased over 8 m and had too little to give on the ramps that needed it most; one
with a limit of 12 in 100 made three more steep places.

## The railing

With the street level, the railing on its left stopped a section early: sections are 3 m, and
one that ended on the other road was dropped whole. `upToOpenings` (`bridgeRailings.ts`) finds
where the opening starts and stands a shorter piece up to it.

## Trade-offs and things left undone

- 38 of the 97 still have some of the step: there is no room to ease in, or the ramp is as
  steep as it may be. Most are at Gullmarsplan and by the City Hall.
- Of 114 403 pieces of railing at the 40 places, three at Gullmarsplan stand in a lane, where
  one did before: two pieces of half a metre at one joint (-5441,1129), and one between two
  decks 0.9 m apart.

## Verification

Forty places as played, before and after:

| | Before | After |
|---|---|---|
| Junctions with a step at the mouth | 49 | 38 |
| Ledges along a deck | 52 | 42 |
| Twisted decks (warps) | 63 | 58 |
| Jolts, leans | 172, 178 | 171, 174 |
| Too steep | 8 | 8 |

7.6 ms a build on average, 19 at most, in pieces.

```
pnpm check       # 0 errors, 378 files, 4359 passed, 3 skipped
playwright @lean # 11 passed
```
