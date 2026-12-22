# Decks cut where they part, and a road survey that sees banks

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

## Trade-offs and things left undone

- **The heights themselves are wrong at some bridges, and it now shows.** Gröndal's two
  motorway carriageways stand at 28.7 and 36.2 m, and Gullmarsplan's at 36.1 and 43.8. They
  were folded into each other and are now two decks, which is what the profiles say, but
  the real bridges are level.
- **A few new ledges**, against more removed: at Sergels torg three of 13 to 28 cm on one
  service road, and in Gamla stan one of 14 and one of 39 cm.
- **Essingeleden keeps 11 small banks**, under a metre but for one on a footway, where
  carriageways 0.7 to 0.9 m apart are still one sheet.
- The large ledges at Gullmarsplan (8.75 m, 3.43 m) were there before, and are places
  where a road's surface stops with another's far under it.

## Verification

VERIFICATION
