# No slits in the decks

Date: 2026-12-25
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 163)
Worktree: none (in place)

## Scope

"Continue", after every bridge connection on the map had been checked
([log](2026-12-24-every-bridge-connection.md)). Read as: what that left undone, as general rules.

## Counting slits

A scratch script looked at every edge of the road surfaces that has a triangle on one side only, and
asked whether there is road again within 30 cm across it. At the 40 usual places `main` had 1,215 m
of such edges on bridges, 1.1 km of them under 3 cm wide: about 550 m of slits, as both sides count. The
ground had 28 m, nearly all where two roads run beside each other.

## Hairlines on a grade

`triangulateOnGroundJob` leaves out a triangle whose three corners are in a line in plan, unless they
are level: on a bank it stands on edge as a flap. "Level" was within 2 mm, so on a bridge that climbs
every one of them was left out, and each is a slit as long as its longest side. It is now the middle
corner's distance from the line between the other two that counts, so a grade is as good as level. On
a deck it may be 5 cm off, the same as the rest of a deck's surface (`DECK_FIT.float`). This alone
left 45 m of the 813 m that were 3 to 6 mm wide.

## Corners the pieces do not share

A deck is cut across its ways, and where two cuts cross the point is rounded to the centimetre: the
piece whose edge runs past keeps straight on. `withSharedCorners` (`polygonOps.ts`) puts every corner
that lies on another piece's edge into that edge, and makes two corners a centimetre apart one. Only
for decks: the ground is cut on the elevation grid, whose corners both sides have.

## A piece given as another's hole

Where the outlines of two pieces touch at a corner the clipper can give the one as a hole of the
other, outside its outline. At Gullmarsplan a triangle of road 4 m long and up to 33 cm wide was gone
that way once the decks there were joined (below); `main` drew it. The check that adds up the pieces (`wholeOf`) missed it, since other pieces overlap by more
than it. What lies in such a hole, is road, and is covered by nothing is now laid.

## Two decks side by side

Gullmarsplan's two carriageways lie 10 to 80 cm apart at one height for 90 m and were two decks with a
slot between them, for two reasons:

- One of them dives under the other further on, and a pair that crosses anywhere was never joined.
  Such a pair is now cut where the two part, like any other, if they are level anywhere.
- The ramps outside them are more than `OPEN_GAP` (3.5 m) apart, and two bridges with an open gap
  between them are kept two, with everything joined to either. It is not an open gap where other
  decks lie in it. This holds only for pairs that are level all the while: without that, decks at
  Hammarby were joined into banks of up to 213 %.

## Lines between carriageways

Where two opposite carriageways lay 0.35 to 1.5 m apart each kept its edge line and the double line was
painted as well, four lines that came and went with the gap. The two rules now share one bound: the
double line where the edge lines are covered, the edge lines where they are not. The double line also
had a gap on the outside of every bend, where a point is beside neither of the other's two pieces.

## Trade-offs and things left undone

- Where the two decks at Gullmarsplan begin to part, two patches of 12 and 16 m2 slope 20 % across.
  They were an open slot before.
- About 11 m of edges under 3 cm apart are left, 6 m of slits, most of it at Tegelbacken (local -6628,
  -2104), and one of 3 cm at local -10059, -2643, outside the 40 places.
- The slots of 10 to 30 cm that are left are where decks at different heights part (Slussen), or under
  a pavement (Tegelbacken).
- The two street ends listed yesterday as in the air (local -7308, -3012 and -2963, -6063) meet
  their road, in photographs and in the heights the wheels stand on. The list was out of date.
- The 13 kerb jumps at ramps are untouched, and so is the seam between a pavement and a deck's
  sidewalk.

## Verification

- Slits on decks, both sides counted, `main` against the branch: under 3 mm 169 m to 4, 3 to 6 mm
  813 to 2, 6 to 12 mm 98 to 5, 12 to 30 mm 18 to under 1, 3 to 10 cm 9 to 5, 10 to 30 cm 108 to 28.
- Road survey of 40 places as played, 426 km: jolts 144 to 129, leans 163 to 154, leaning metres 5,477
  to 4,700, banks 3 to 5 (above), ledges 27 as before.
- Each new test fails without its rule.
- `pnpm check` with `main` merged in: lint without errors, types clean, 4,679 of 4,683 unit tests
  passed and 3 were skipped; the one that failed, a new one asking too much, was put right and its
  file run again (21 passed).
- `@lean`: 11 passed, 0 failed.
- Photographs of the same points at Gullmarsplan before and after.
