# Both lanes level off a bridge

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 120)
Worktree: none (in place)

## Scope

The rest of "smooth, flat, driveable roads" from
[level streets and whole decks](2026-12-23-level-streets-and-whole-decks.md): the ripples
across a bridge near its ends, by a rule and not by place.

## The rule

`levelPairedDecks` puts a bridge's two carriageways at one height, but only where both are
tagged bridge. The raised streets that carry them down are tagged ground and each ramped by
itself, 0.3 to 1.5 m apart. Every piece of deck blends that gap its own way, and every joint
between two pieces was a fold across the road.

`levelPairedApproachesJob` (`roads/pairedApproaches.ts`) raises the lower of two carriageways
of one road wherever they run side by side off the ground, tagged bridge or not. What it
will not do, each because an earlier version did it and the survey showed it:

- **Lower anything.** Nothing under either loses headroom.
- **Make a road steeper than 9 in 100 that was not.** Without the limit the steep places
  went from 8 to 17.
- **Move a place already at two heights,** or one a street on the ground runs through:
  steps between roads went from 3 to 7.
- **Raise a side street twice** where two raised ways share its end.

The raise grows by 2 in 100 at most. A street that only ends on a raised one follows it, over
as long as 3 in 100 takes.

## Cost

25 to 32 ms a build at four places, from 36 to 44 for the first version, in pieces of 1 to
8 ms (15 before). Ramps with no carriageway of their own road beside them are dropped by a
box test, and a coarse map of the raised points answers for the tens of thousands of points
nowhere near one.

## Trade-offs and things left undone

- Three junctions on ramps now count as over half a metre off the ground: Djurgårdsbron
  (0.6 to 1.1 m, and a second at 0.7) and Danvik (0.5). They come up with the ramp they are
  on, and every road at them with it.
- Gullmarsplan keeps its folds where the carriageways are over 1.5 m apart.

## Verification

Forty places as played, before and after:

| | Before | After |
|---|---|---|
| Decks sloping across (banks) | 15 | 7 |
| Ledges along a deck | 58 | 52 |
| Twisted decks (warps) | 66 | 63 |
| Bumps | 63 | 65 |
| Jolts, leans | 173, 183 | 172, 178 |
| Too steep, steps | 8, 3 | 8, 3 |
| Junctions off the ground | 11 | 14 |

```
pnpm check       # 0 errors, 376 files, 4346 passed, 3 skipped
playwright @lean # 11 passed
```

Photographed at Gröndal and Tegelbacken before and after. Not measured on a phone.
