# One band over two decks going the same way where they overlap

Date: 2026-10-31
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

"Continue", after [`2026-10-31-junction-shade-ramps.md`](2026-10-31-junction-shade-ramps.md).
That round's report offered the node left alone east of the start. Rendered from above and
from the road, it reads well enough: its streets overlap the way they always did, and
nothing shows from the car. Its streets sink 0.3m toward a node 42m off, so they miss the
1cm at-grade test within 2m of it.

The worst of what is left is on the bridges, which the original request singled out
("especially with bridges"). At the trunk interchange at 18.0577E 59.3289N, from above:

- one deck's edge lines ran across the next deck's lanes;
- pale slivers of a footway deck poked through a carriageway;
- dark railing lines crossed the merged surface.

Measured pair by pair, the decks there overlap in three ways:

- **opposite carriageways**, which already get a band with a double line (2026-10-29);
- **decks a level apart**, 1.5-9m, which are real grade separation seen from above;
- **decks going the same way**, a slip road joining a carriageway. These got nothing. Some
  stand level (0.00m apart over 8-12m) and flicker; others are 0.1-0.3m apart, and the
  higher one's edge line runs across the other.

On the ground, a same-way overlap is a merge (`RoadMerge`): the yielding way fades its
paint and draws under the other. Decks write depth, so draw order cannot put either one
under.

## The band (`sideBySide`, `roadCorridors.ts`)

The band the opposite carriageways already get works for same-way decks unchanged. It is a
top surface across exactly the strip both decks cover, `DECK_SINK` over the higher deck at
each edge. So it:

- wins the depth test against both;
- hides each deck's lines and grime in the band.

Each edge sits on whichever deck is higher there, so the band never floats over a gap.

A pair of one-way ways going the same way is now a band where the two overlap on a
structure. The band's other conditions are the opposite pair's, unchanged:

- their kerbs overlap by more than 0.8m;
- neither is a path;
- their decks are within 0.6m of each other;
- it runs 20m or more.

On the ground, same-way overlaps stay `RoadMerge`'s.

**Plain.** A same-way band paints no line: it is one road going one way. Before, the slip
road's inner edge line and the carriageway's outer one ran down it as a doubled pair.
Nor does it take kerb grime: its edges lie out on the two decks, and grime along them drew
two dark lines down the road. Its across coordinate is 0, as a compound junction's is.

On the shipped tiles there are:

- at the start, 2 same-way bands (70m), the motorway and a slip road beside it among them;
- around Sergels Torg, 7 (246m);
- around Gamla Stan, 5 (190m).

## Trade-offs and things left undone

- **Short level overlaps still flicker.** At the interchange the level pairs overlap for
  8-12m, under the 20m a band needs. One pair is also two trunk carriageways of one width
  closer than half a width in places, which the walk takes for one way and its tile-seam
  copy (`isTwin`).
- **The footway deck's slivers stay.** It crosses the carriageway at about 30 degrees, a
  few centimetres above it in places. That is a crossing, not a band.
- **A merge has no dashed line.** A real one paints a broken line between the joining lane
  and the carriageway; the band paints none.

## Verification

Before and after renders against the previous commit:

- the interchange at 18.0577E 59.3289N from above and from two sides;
- four of the new bands, each from above and from both directions at a driver's eye
  height on the deck: the motorway and its slip road at the start, the secondary and
  tertiary decks at 18.0642E 59.3347N, the minor and tertiary decks at 18.0691E 59.3327N,
  and the trunk and its ramp at 18.0679E 59.3214N.

From above, the doubled edge lines where the slip road joins the motorway at the start
are gone, and two edge lines that crossed the interchange's merged decks with them. At
eye height nothing new appears.

Each new test was checked against a mutation of the code it covers: no same-way bands, a
line down one, and grime along its edges. Each fails the test written for it. Bands on the
ground too is an equivalent mutant: on the ground the merge pass claims every same-way
overlap first, which the existing merge test covers.

Build cost, against the previous commit (`node scripts/bench-world-build.mjs
[--location <name>] --runs 5`, the two trees alternated twice, the median of builds 2-5):

```
              before                     after
start         708ms, worst 23.2ms        752ms, worst 26.4ms
Sergels Torg  1752ms, worst 70.2ms       1795ms, worst 61.4ms
```

The start was run again, alternated three times: 704ms against 707ms. Both differences
are within the spread of builds on this machine.

```
NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium pnpm test:all   # exit 0
  lint          # clean
  typecheck     # clean
  test          # 170 files, 2127 tests passed
  test:e2e      # 26 passed (9.8m), software WebGL
```

## Follow-ups

- Bands over short level overlaps, and two same-way carriageways of one width under half a
  width apart (mirrored in `docs/TODO.md`).
