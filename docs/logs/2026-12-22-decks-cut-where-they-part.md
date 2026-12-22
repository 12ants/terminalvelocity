# Decks cut where they part, a sagging motorway levelled, and a road survey that sees both

Date: 2026-12-22
Branch: `claude/jolly-tesla-vsvpjb` (open)
Worktree: none (in place)

## Scope

"Continue with the road survey": teach it to see a bank across a bridge deck, which it had
missed at Västerbron ([log](2026-12-22-footbridge-walls-pier-spans.md)), and look for more.

## Why the survey missed it

`warps` compares the profiles of two ways side by side and skips any pair more than 0.3 m
apart, as never being one deck sheet. But two ways level *anywhere* were one sheet along
all of both. So the worse the bank, the surer it was to be skipped.

Two counts were added, both off what is drawn or stood on rather than off the profiles:

- **banks**: top faces of the deck meshes sloping over 15% across every way by them, 4 m²
  or more to a 40 m cell. With this survey on the code before the footway fix, Västerbron
  has 22; after it, 4.
- **ledges**: a wheel run along each lifted road on both sides of its middle, on
  `roadElevationAtPoint`; a step over 12 cm between two places half a metre apart.

## What it found, and why

The same at every interchange: 48 banks at Gullmarsplan, 55 at Gröndal, up to 10 m high
and four in one. A slip road is level with the motorway where it leaves it, so the two were
one sheet, and a hundred metres on, 8 m under it and still beside it, the sheet was
stretched from one to the other like a tent. Only ways that pass right over each other
were kept apart.

## The cut

`splitDivergingJob` runs before the sheets are gathered. Where two ways that are level
somewhere come to stand further apart than a sheet should slope between them (`PART_TILT`,
12%), the lesser of the two (the footway, or the narrower) is cut where they were last
level. The level stretch stays in the sheet and the rest is a deck of its own.

- **Where they were last level, not where they had parted.** Cut at the 12%, the sheet was
  up to a metre out of true across the cut, and the road had a step of up to 0.6 m.
- **Decks level nowhere are kept apart outright.** Gullmarsplan's two carriageways, 7.7 m
  apart, were chained into one sheet by the ways joining each to the next.
- **Longest side by side first.** Pairs are joined by how many steps they are level for, so
  where one join shuts out another the seam falls across a road, not along it.
- **A road that runs on into another sheet** ends square on it, with no parapet or kerb
  across, and is eased over 15 m (`CUT_EASE`) onto the height the other sheet has there.
- **Paint** asks the sheet of the stretch it is on: a road can now be in several.

## A carriageway that sagged under its twin

With the decks cut apart, Gröndal showed what the bank had covered: both of the motorway's
carriageways cross the hill at 35 m, and over the valley past it one stayed at 36 and the
other fell to 28.7. `levelPairedDecks` raises the lower of two carriageways to the other,
but by no more than a crossing's clearance (4.9 m), so the deeper one sagged the surer it
was to be left. A third time for the same mistake, after Västerbron's footways and the
survey itself.

One that runs beside the other for 0.8 of its length now follows it up to 12 m
(`PAIRED_FAR_RAISE`):

- limited near the places it is held, and there on the finished road's own grade (6%).
  Limited all along, on the raise's slope, it was still 2.4 m low coming off the hill and
  3.6 m low past the tile's edge;
- never into the clearance of a deck passing over it;
- not at all if it reaches less than 0.8 of the way. Gullmarsplan's is held low by a slip
  road that meets it, and half raised it was two humps where there had been a sag.

Gröndal's two are within 10 cm over 850 m, but for the first 50 m from the landing, where
they are up to 1 m apart. `road:survey` counts two carriageways over 1.5 m apart as
**pairs**.

## Trade-offs and things left undone

- **Two pairs at Gullmarsplan are still 5 to 8 m apart**, and Essingeleden's 2 to 3 m. The
  first is held at a node where a slip road and the next deck meet it at the low height;
  the node would have to rise with all three.
- **A few new ledges**, against more removed: at Sergels torg three of 13 to 28 cm on one
  service road, and in Gamla stan one of 14 and one of 39 cm.
- **Essingeleden keeps 11 small banks**, under a metre but for one on a footway, where
  carriageways 0.7 to 0.9 m apart are still one sheet.
- The largest ledges counted at Gullmarsplan (8.75 m) are the count's own: where a ramp and
  a trunk road leave one node, one down and one up, the wheel follows the upper until it
  runs off its edge.

## Verification

VERIFICATION
