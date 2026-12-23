# Roads carried far higher than they need, let down

Date: 2026-12-22
Branch: `claude/jolly-tesla-vsvpjb` (merged to `main` in #75, the footways in #78)
Worktree: none (in place)

## Scope

"More fixes", off the road survey's own list after
[the last round](2026-12-22-decks-cut-where-they-part.md): the steepest road and the worst
clearance in it, both at Gullmarsplan.

## What was wrong

The trunk road (layer 4) clears what is under it at 47.6 m. It stood at 54 there, went on to
58.3 and landed on a hill at 37 m, twenty metres up, at up to 44 in 100. The street that
carries it on was propped up to meet it for 220 m, over a road it is mapped as passing
**under**, which the survey had as 9 m short.

A deck's lift is worked out over its datum, and where the ground climbs under it the deck
climbs too, lift and all. `todo/elevation.md` has three tries at that where the lift is
made; each threw another deck about by 10 m or more.

## The pass

`lowerOverliftedRoadsJob` (`overliftedRoads.ts`) runs on the finished heights, before the
carriageways are levelled with each other, and only ever lowers. Roads over 6 m above
their ground somewhere are let down to the least height that:

- clears what passes under them (and what passes over is only helped);
- for a bridge, spans straight between those, the ground where it lands on a street, and
  its own height where it runs on into another deck. Without the straight span a high
  bridge would sag to the valley floor, the least it "needs" there;
- is no steeper than the road grade away from any of that, along each road and through
  every node into the next;
- is where each road it meets is, if that one is not coming down.

What it cannot improve it leaves, and it keeps a metre in hand (`SPARE`), so the rest of
the network is not shaved by centimetres. How far a road comes down is what is averaged, to
round its ends; averaging the height instead left a 0.44 m step where the lowering began.

The slip road that dips under the trunk road at the fork (last round's `riseFrom`) had been
let keep the climb of its own sag, 44 in 100. It is now on one line, between the clearance
of what is over it and of what is under it, at up to 8% more than the line's own grade.

## What it did

Gullmarsplan, before and after: short 9 to 5, steep 14 to 11 (the worst 44% to 24%), ledges
47 to 31, bumps 14 to 13, warps 21 to 19, banks 2 to 1. The trunk road peaks at 46.5 m and
lands 6 m over the hill.

Over 32 places: short 35 to 31, steep 26 to 23, banks 39 to 37, ledges 216 to 200, warps 165
to 167. Five other places changed by one bump or tilt each.

## The footways it left hanging

Merged, and wrong: the pass let down **any** road high over its ground, a bridge's footways
too. With nothing under them to clear they came down on their own, and then stood too far
under the carriageway to be laid level with it again (`followCarriageway`). At Gullmarsplan
and Skanstull footways hung up to 17 m under the bridge they are the side of, for 200 m
and more. No test and no survey count looked at that; it was seen in a picture, where the
footway that had been the bridge's edge was a strip of its own below it.

- A footway on a bridge is no longer looked at by the pass, and does not hold a road up.
- One beside its carriageway nearly all its way may now be up to 3 m off it at each end
  (`FOLLOW_END_GAP`, it was 1.5) and still follow: Gullmarsplan's was 1.6 m off at one end,
  which left all 620 m of it down.
- `road:survey` counts **footways** over a metre off the carriageway beside them. Before the
  pass there were 3 at Gullmarsplan and 2 at Skanstull, after it 5 and 4, now 4 and 2: what
  is left is short or was there before, 4.2 m at most.

## Trade-offs and things left undone

- **Still 24% at Gullmarsplan** for a few metres, where the trunk road leaves the fork: its
  own profile bends there, and this pass does not smooth what it does not lower.
- **A deck that runs into another deck keeps its height at the joint**, so a chain of
  bridges is let down one bridge at a time and only from its landings.

## Verification

The pass as merged:

```
pnpm test             # 4130 passed, 3 skipped
pnpm typecheck, lint  # clean; 0 errors
pnpm perf:build       # builds 2082/1047/1267 ms, worst slice 21.9/14.9/22.0 ms (before
                      # 1889/1457/1403 and 23.0/15.3/15.2)
playwright --grep @lean  # 11 of 11 passed (6.7 min)
```

The footways' fix:

```
pnpm road:survey      # 32 places, before #75 and after both: short 35 to 31, steep 26 to
                      # 23, banks 39 to 37, ledges 216 to 202, footways 32 to 29, warps
                      # 165 to 171, bumps 141 to 142; every other count the same.
                      # Neighbouring places overlap, so some are counted twice
pnpm test             # 4132 passed, 3 skipped
pnpm typecheck, lint  # clean; 0 errors
pnpm perf:build       # builds 2348/1323/1243 ms, worst slice 32.7/10.9/19.0 ms. The flat
                      # world, same fingerprint as before: it does not time this pass
playwright --grep @lean  # 11 of 11 passed (7.1 min)
```

Pictures of Gullmarsplan before #75, after it and after the footways' fix, from the same two
places: the footway is the bridge's edge again, and the trunk road still lands low.
Skanstull was not photographed, only surveyed.
