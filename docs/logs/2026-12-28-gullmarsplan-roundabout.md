# Gullmarsplan's roundabout, and what was wrong round it

Date: 2026-12-28
Branch: `claude/project-thread-h8q931`
Worktree: none (in place)

## Scope

"check around gullmarsplan for problems and inconsistencies and fix them". Photographed from
above and from the street, and each fault fixed by a rule for the whole map.

## What was wrong

- **A wall half a metre high across the lanes** where the western street meets the ring.
  `levelStreetMouthsJob` is what puts a side street level with the road it joins, and it left
  this one alone for three reasons. The ring turns more than 25 degrees at the node, so it was
  no road going through. The motorway under the bridge counted as something to keep clear of,
  though the street was to be raised. And at 11 % the street was already steeper than an eased
  one may be. Now a way that goes through its node may bend 60 degrees, only what a street is
  moved nearer to stops it, and one left with a step of over 8 cm may climb at 15 %.
- **Two railed holes in the lanes.** The street, the ramps and the ring are deck sheets of their
  own, since they part at different heights further out, and only a hole inside one sheet was
  paved. `deckGaps.ts` finds the small ones between sheets, and every sheet beside one lays it.
  The same holes were in the motorway at Nackarondellen and in Stadshuset's ramps.
- **Nine metres of the opening without a railing.** Two decks that end on one line each took the
  other for road going on. `carriesOnPastRailing` now asks whether the other goes on past it.
- **A notch of grass in the sidewalk**, with a lamp in it, at a map tile's border. The end of each
  piece of street was taken for the end of its sidewalk, and cut to a nose.
- **A lone strip of sidewalk** between two ramps went with the wall: it was there because the
  street was not level with the ring.

## Trade-offs and things left undone

- Twenty more short stretches at the 46 places are steeper than 10 %, up to 15 %, where there was a step.
- Two small openings to the sky at the kerb under the bridge at Liljeholmen (local -8511, -54).
  They are in the live game too, and are next.
- Not timed on a phone.

## Verification

```
pnpm typecheck          # clean
eslint, changed files   # 0 errors
vitest run              # every file passes, on the merge with the newest main
playwright --grep @lean # 13 passed, in two shards
road survey, 46 places  # at Gullmarsplan ledges 12 to 5, jolts 16 to 12, leans 17 to 13;
                        # over all of them ledges 43 to 36, jolts 235 to 232, steep 31 to 51
```

The survey was run before two last changes: a gap that is a bank between two roads is left
open (Tegelbacken, where the survey found one filled), and a road that only passes under a node
does not count as a junction. Photographs before and after at Gullmarsplan, Nackarondellen,
Stadshuset, Tegelbacken, Sergels torg, Järva krog and Liljeholmen.
