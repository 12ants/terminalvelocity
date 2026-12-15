# A bridge's two carriageways land and stand as one deck; tunnel portals without a kink

Date: 2026-12-15
Branch: `claude/adoring-fermat-qw28t2` (open)
Worktree: none (in place)

## Scope

"Fix bridge, road and tunnel generations. Take screenshots of Västerbron södra." Asked
before building:

1. **Scope:** both: the paired carriageways at Västerbron's south end as a general rule,
   then a pass over the whole road survey (155 places), tunnels included.
2. **Where two carriageways of one bridge disagree in height, meet at the higher one,** so
   neither loses clearance and the street under the low side is no longer dug.

What Västerbron södra looked like on `main` (screenshots under SwiftShader, Hills on Real):
the southbound carriageway landed 3.1 m below the northbound (14.3 m and 17.4 m, ground
12.8 m). Each was a deck of its own with a parapet down the middle and a slit to the ground
between them, a deck slab hung over the lower road at the landing, and Långholmsgatan was
dug 1.2 m under the low side for its clearance.

## Junctions that cut one carriageway's landing short are let go

`releasedDeckJunctions` (`roadElevationProfile.ts`). The southbound carriageway runs 23 m
past its deck end onto a crossroads that is held at grade (`isGroundJunction`, since
2026-12-12); the northbound runs 95 m before its first. A ramp spends 6% per metre, so the
southbound deck end was pulled down to a 1.4 m lift while the northbound kept 4.6 m. The
lift each takes from the other (`sideBySideDecks`) cannot beat a pin.

So before the relaxation, each end of a bridge carriageway with a deck beside it is walked
out along its approach (ground carriageways only, one way on at each node, no forks) to the
first junction held at grade. Where the deck beside runs `PAIRED_END_SLACK` (5 m, 0.3 m at
the road grade) further before its own, or clear past `PAIRED_END_REACH` (the run a
crossing's clearance needs at 6%, 82 m), the short side's junction is not pinned. The lift
then ramps out through it and its other streets come down from it, which is what the real
Västerbroplan does on its rise.

Two limits on it:

- **The deck beside must be the same road:** one class, both slip roads or neither
  (`sameRoad`). A service road or a slip beside a motorway is a way of its own; levelled to
  the motorway, two of Essingeleden's decks grew a bump.
- **Only a junction within half the reach (41 m).** At Tumba one 70 m out was let go: the
  deck end gained 0.4 m and the junction stood on a hillside with its streets falling away
  at 16% in the world (the ramp's 6% is over the ground).

## Paired decks are levelled to the higher one

`levelPairedDecks`, after the decks are faired. Lifts pass between the two decks only at
their vertices, and a height only bends at a vertex, so between them the fairing left them
apart: up to 0.84 m along Västerbron's south span, which is past `SAME_LEVEL` (0.3 m) and
made two sheets. Each faired carriageway is now raised to the deck beside it where that one
stands higher (never the mean: neither may lose clearance), up to a crossing's clearance
(`PAIRED_MAX_RAISE`; further apart they are two ways at their own levels).

It is held, raise 0, where another carriageway meets the deck (fairDeck's holds) and at an
end that lands on a street; it is eased back to that at 1% (`PAIRED_EASE_GRADE`; at 2% two
Essinge decks had a bump of their own). Where a deck runs on into another faired deck (a
way cut at a tile edge), the two are raised alike at the joint, by the lesser of their raises
once eased, settled over up to six passes: taking the raw raise at the joint left a 0.73 m
step at Tegelbacken, where a short deck beyond the joint was eased down from its far end.

## Deck sheets join a deck to the ramp it lands on

`bridgeDecks.ts`. Two ways are kept apart for good where they overlap in plan more than
`SAME_LEVEL` apart. A deck and the ramp it lands on were compared a few metres down the ramp,
against the deck's clamped end: 0.33 m apart eight metres up Västerbron's 4% ramps. Since
`SAME_LEVEL` went from 2 m to 0.3 m this morning, every carriageway landing on a ramp was
"apart" from its own ramp, and a sheet with one could not take in the other carriageway. With
heights matching, Västerbron still had a slit and a parapet each side of it down the middle.
Within 25 m of where one way's end meets the other (`nearNode`), they are no longer marked
apart; further on, a slip road that leaves a deck can still pass under it.

## A tunnel portal on a hillside has no kink

`drapeRoadPolyline`. A vertex at grade is laid over its cross-section (the bank's envelope),
which on a hillside stands over its profile height; the held (dug or raised) samples next to
it were interpolated from the profile height. At the Essinge tunnel's portal the vertex was
laid 0.42 m over its profile height and the first dug sample 0.7 m in was at the profile
height: a 60% drop at the mouth of the tube, and the same on the bridge running into it. Held
samples now run from where an at-grade end vertex is laid (`laidAtGrade`, found before the
loop with the segment state the loop would lay it with). The portal is now 11%, the tube's
real fall over its first 24 m.

## Tried and reverted

A vertex in each bridge beside every vertex and crossing span of the other
(`besideDeckCutsJob`), with a lift handed only to that vertex, so a partner with one long
segment did not take a lift along its whole length. Over eleven bridge places it gave 128
bumps and 177 warps against `main`'s 91 and 140 (with the rest of this change, 85 and 127):
the lone vertex lift was a tent where the old both-ends lift was a plateau, and the deck
fill was then handed on one hop too far. Reverted; it is a follow-up.

## Numbers

All 155 survey places (`pnpm road:survey all`), against `main`:

| | main | this branch |
|---|---|---|
| junctions off grade | 47 | 57 |
| steps | 3 | 3 |
| steep | 66 | 67 |
| short | 84 | 84 |
| bumps | 312 | 302 |
| warps | 307 | 297 |

The ten more junctions off grade are the released ones (Hornstull 3.1 m, the Västerbron
landing; Danvik 3.0 m; Flemingsberg, Ekerö, Liljeholmen about 2 m). Steep: the Essinge
portal's 60% is now 11%; one new is Västerbron's north end (below).

At the Västerbron south landing (survey at 18.030, 59.3205, r 600 m) the two carriageways
end at 17.40 and 17.42 m (were 14.28 and 17.42) and stand within 0.1 m of each other along
the whole bridge; Långholmsgatan lies on the ground under it (was dug to 11.27 m, ground
12.47 m).

## Trade-offs and things left undone

- **The released junctions stand off the ground.** At Västerbroplan the crossroads is 3.1 m
  up, and its streets (Långholmsgatan's branch and a footpath) come down from it as short
  raised ramps; from the west they read as a V under the landing. Asked for: the low side
  meets the high one.
- **Västerbron's north end** still lands its two carriageways 1.1 m apart: the southbound's
  junction is 69 m out, past the 41 m limit set for Tumba. Its last segment falls at 10%,
  and levelling tips it to 11% (`marieberg`'s new steep).
- **A partner deck with one long segment** beside a lift still stands at the lift along that
  whole segment (`sideBySideDecks` lifts both ends). Levelling cannot bring the other deck up
  to it at an end held by its approach; see the revert above.
- `pnpm road:survey` builds the flat world's sheets but measures profiles only; the slit
  between Västerbron's decks was found in the renderer, not by a count.

## Verification

```
pnpm check            # lint, tsc clean; Vitest 341 files, 4005 passed, 3 skipped (before the
                      #   last two rules; see the final run below)
pnpm road:survey all  # the table above
```

Screenshots of Västerbron södra before and after under SwiftShader (`?dev=1`, resumed at
18.032, 59.319, `__TERMINALVELOCITY_TUNNELS__.lookFrom`), and a physics probe across the
deck (`groundAt`): one surface at 17.87 m from carriageway to carriageway.

New tests: the landing, the span and the class rule (`roadElevationProfile.test.ts`, "paired
carriageways landing"), the portal drape (`roadDatum.test.ts`), and a deck joined to the
ramps it lands on (`bridgeDecks.test.ts`); each fails on `main`'s code.

## Follow-ups

- Release the junction at Västerbron's north end without bringing back Tumba's hillside
  ramps: limit the release by the world grade the ramp would need, not by distance.
- A vertex in a partner deck beside a lift, without the tent (see "Tried and reverted").
