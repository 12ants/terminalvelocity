# Ramp ends drawn as one deck, gap-free railings round tight corners, rounded deck grades

Date: 2026-12-08
Branch: `claude/road-lips-railings-179676680211269` (open)
Worktree: none (in place)

## Scope

"continue" on the follow-ups left by the 2026-12-07 deck work
([log](2026-12-07-decks-colliders-railings.md)):

1. Roads drawn with a lip where they stand a little over grade.
2. Railings that still kink at tight gore noses.
3. The crumpled deck sheet at the north end of Västerbron.

## 1. The lip was a ramp's far half drawn as a ribbon

Measured again on current main first. The 7 to 28 cm lifts of way 268300452 are gone: main's
coarser elevation grid (32/16 m) moved the ground. The lip seen in the probe's
`ribbon>carriageway` count (1,143 cells at the Nacka interchange) was a different thing:
way 80188332, the second half of a ramp down from a flyover. It tops out at 1.49 m, a
centimetre under `ROAD_DECK_LIFT` (1.5 m), so it was a ribbon, while the half it carries on
from (8265460802) was in a deck sheet. Where they met, the ribbon was a dark slab with walls
lying across the carriageway, with a round end over the road at grade.

- `bridgeDecks.ts` `carriedOnDecks`: a way whose end is on a deck way's end, and off the
  ground there (more than `GRADE_TOLERANCE`, 5 cm), is drawn with the decks too, and so on
  down the chain. `threeWorld.ts` seeds it with what was a deck before (tagged bridges and
  ways over `ROAD_DECK_LIFT`).
- The sheet's outline is now square across an end where it has landed (lift at most
  `LANDED`, 5 cm): the strip is rounded as before, then cut square `CLOSE_RADIUS` past the
  landing, which the closing's offset back removes. Rounded, the sheet ran on over the
  ground's carriageway for half the road's width at 5 cm, which read as a hump across the
  road. My first attempt butt-ended the strip and put a 1 cm round cap on the other end;
  the caps left notches in the outline that broke 60 railing loops, so it was replaced.

At the interchange: `ribbon>carriageway` 1,143 to 0, `deck>ribbon` 199 to 0,
`carriageway>ribbon` 92 to 0.

## 2. Railings: a turn limit, spikes, and loops walked from their heads

- `bridgeRailings.ts` `smoothRun`: the 1.5 cm sag limit alone let a section on a deck
  outline's 2.5 m rounded corner run 0.55 m and turn 13 degrees from the next. A piece now
  also turns at most `SECTION_TURN` (7 degrees) from the piece before, measured chord to chord
  in 3D so grade changes count too. `MIN_SECTION` went from 0.6 m to 0.3 m so a tight
  corner can be followed.
- `withoutSpikes`: a point where the line turns back by more than 150 degrees is a sliver
  of the outline. A railing round it stood a hairpin of 0.2 m blocks out and back.
- `bridgeDecks.ts`: the parapet loops are walked from the head of each open stretch first.
  Started part way along one in map order, the walk stopped where the walk from its head
  later ran into it, and the parapet had a gap there. Rounding the deck grades (3) made more
  such stretches and showed it: loose railing ends went from 40 to 101, and are 48 with this.

At the interchange, joints over 12 degrees went from 47 to 18 of about 1,080, and joints
whose grade changes by more than 0.08 from 37 to 15.

## 3. Deck grades rounded off the ground

`roads/deckCurves.ts` `roundDeckBends`, applied as each profile is laid in
`buildRoadElevationProfilesJob`, so ribbon, sheet and physics read one curve. Where a road
stands over 0.3 m off its grade, a change of grade over 0.02 at a sample is rounded with a
triangular average 8 m either side, on samples added every 2 m round it. Västerbron's
north carriageway (282748372) went from level to falling 8 in 100 in one sample; its partner
(497784952) bent at other points, and the sheet blending them creased between.

- Fully applied from 1.0 m of lift, ramped in from 0.3 m, so a road on the ground stays on
  the ground's surface.
- Never under grade, never more than `MAX_LOWER` (0.15 m) under where it stood: a deck over a
  crossing loses at most that from its 4.9 m clearance.
- Ends stay put, and so does any point where another way meets it (`createNodeIndexJob`,
  built only for a build that has a bend to round). Without that a way passing through
  another's end was lowered under it.

Within 200 m of Västerbron's north end, sheet creases over 0.03 per metre went from 99 to
70; on the two carriageways from 14 (up to 0.086) to 3 (at most 0.043).

## Trade-offs and things left undone

- **Two bridges on one layer crossing** (Västerbron north, about (-8218, -1069)): the minor
  road's bridge 104330 and the approach's bridge 306877222 are both layer 1. The crossing is
  unresolved by design (`resolveCrossing` does not guess), so the two decks stand 1.9 m
  apart through each other. Needs a rule with evidence (a bridge's length or kind) to pick
  which goes over. In docs/todo/streets-and-night.md.
- Railing props are about 10% more numerous at Nacka (321 to 353 in the bench's first
  street layer): tight corners take shorter sections.
- The rounding adds samples, so decks and physics have a few more quads near bends. The
  build bench is within run-to-run noise of main (Nacka builds 3.9/3.1/2.8 s against
  3.8/2.8/3.6 s on main).
- The loop-walk fix has no unit test of its own: an open stretch needs a triangulation that
  leaves an edge off the outline, which I could not build in a fixture. It is covered by
  the browser probe numbers above.

## Verification

```
pnpm check       # lint clean, tsc clean, 317 files, 3715 passed, 3 skipped
pnpm test:lean   # check again, then 10 @lean Playwright specs passed (8.0 min)
pnpm perf:build  # Nacka builds 3924/3051/2841 ms, worst slice 31 ms
```

Browser probes (scratch scripts, real ground, Nacka interchange at (40, -400), radius
300 m): stacking counts, physics against drawn faces (0 points over 5 cm, worst -5 cm, of
65,396), railing joints and loose ends as quoted above.

## Follow-ups

- Same-layer bridge crossings (above).
- 7 railing sections at (86, 47, -276) on 3628428152 still have road at their height on
  both sides.
