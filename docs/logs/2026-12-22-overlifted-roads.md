# Roads carried far higher than they need, let down

Date: 2026-12-22
Branch: `claude/jolly-tesla-vsvpjb` (open)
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

SWEEP

## Trade-offs and things left undone

- **Still 24% at Gullmarsplan** for a few metres, where the trunk road leaves the fork: its
  own profile bends there, and this pass does not smooth what it does not lower.
- **A deck that runs into another deck keeps its height at the joint**, so a chain of
  bridges is let down one bridge at a time and only from its landings.

## Verification

VERIFICATION
