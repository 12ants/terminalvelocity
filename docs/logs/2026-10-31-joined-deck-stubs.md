# No ledge where a ramp carries on into the next way

Date: 2026-10-31
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

"Continue", after [`2026-10-31-same-way-deck-bands.md`](2026-10-31-same-way-deck-bands.md).
That round's report offered the footway deck that pokes through the carriageway at the
trunk interchange. Measured across the shipped tiles, a footway deck crossing a road deck
within 30cm of its height was rare. At three such places rendered from above, nothing
showed. So instead I rendered what a player drives first: 19 shots at a driver's eye
height, every 300m along the motorways within 1.1km of the start.

The motorway read well, except at the joints between its ways on the climb onto the
bridge north of the start. There a black ledge ran across all lanes:

- where the approach ramp's two ways meet, 1.66m up;
- worse where the ramp meets the bridge, 4.97m up.

## Why (`extendRoadEndpoints`, the profile's stubs)

Each ribbon reaches a stub past each of its ends, half its width long: 6.8m on a motorway.
The stub closes the hairline or corner two ways leave where they meet. On a profiled way
it stands flat at its end's height, in the drawn deck, its colliders, and the surface
physics stands on (`profileSurface`) alike.

On a slope, the way it reaches over keeps climbing or falling under it. So each stub stood
over the next way's surface by that way's grade times the stub's length:

- on the motorway's 6% climb onto its bridge, 41cm;
- between the two ramp ways, where the grade changes from 3% to 6%, 20cm.

The stub's end wall faced the traffic coming up: the dark ledge. And `roadElevationAtPoint`
takes the highest surface at a point, so the ground height physics reads jumped by the
same amount. Sampled every 25cm along the motorway's centreline across both joints, the
largest jump was 42cm.

Measured at every lifted end that meets another profiled way's end at its height, carrying
on within 30 degrees:

```
               pairs   step >5cm   >10cm   >20cm   >40cm
start          138     69          57      42      9
Sergels Torg   858     354         228     120     0
Gamla Stan     674     278         155     96      0
```

## Trimmed stubs (`trimJoinedStubs`, `roadElevationProfile.ts`)

Once the profiles are final, each lifted end (5cm or more over its grade) that carries
straight on into another profiled way's end gets a shorter stub. That means within the
0.75m the ramp propagation takes for one node, within 10cm of its height, and turning at
most 30 degrees. The stub is as long as the bend needs:

- **the distance between the two ends;**
- **plus the corner outside the bend:** half the wider way's width times the tangent of
  half the turn;
- **plus 25cm.**

Straight on, the two end sections lie on each other and that is 25cm. The length is kept
on the profile (`RoadElevationProfile.stubs`), so all of these read the same number:

- the drawn deck and its colliders (`roadDeckSamples`);
- the surface physics stands on (`profileSurface`);
- the ribbon's tip fade and the origin its distances along are counted from
  (`buildRoadGeometry`).

An end keeps its whole stub when it is:

- at grade, where the tip dissolves into whatever it meets;
- meeting nothing at its height;
- at a node a third way runs through;
- turning more than 30 degrees onto any way it meets. Only the whole stub closes a corner
  that open.

After, by the same measure:

```
               step >5cm   >10cm   >20cm   >40cm
start          26          17      12      1
Sergels Torg   144         102     61      0
Gamla Stan     109         66      43      0
```

The largest jump along the motorway's centreline across the two joints is 3cm, which is
the 6% grade over the 25cm left. 77 of 304 profiles at the start have a stub trimmed.

**Sliced, and looked up the cheap way round.** The pass runs after the profiles, in the
same job. A first version filed every profile sample in the junctions' 20m cells and
looked each lifted end up among them: 10-27ms in one block at Sergels Torg, where a dense
cell held hundreds of samples. It now files only the lifted ends, in 2m cells, and looks
each sample up among those, yielding every 256 profiles. At Sergels Torg that is 5-13ms a
build in all, with no slice over 5ms.

## Trade-offs and things left undone

- **Forks keep the ledge.** An end meeting one way straight on and another turning more
  than 30 degrees keeps its whole stub, and with it the step over the straight one.
  Trimmed, it would leave the corner toward the turning way open. Of the steps over 5cm
  left, these are 15 of 26 at the start, 115 of 144 around Sergels Torg and 85 of 109
  around Gamla Stan. Most of the rest are ends at a node a third way runs through, and
  trimmed stubs through a bend of 20-30 degrees, long enough still to stand a little
  proud.
- **Lane dashes shift by the stub's change.** A ribbon's dash phase is counted from the
  tip of its start stub.
- **A faint crease stays at each joint**, where the grade changes from one way to the
  next, and the 25cm stub's end wall.

## Verification

Before and after renders against the previous commit:

- from a driver's eye height on the approach ramp, toward the joint at 1.66m;
- toward the joint where the ramp meets the bridge, 4.97m up;
- from the bridge, looking back down;
- from above, over the first joint, for any gap the shorter stubs open.

The ledges are gone; a faint crease is left at each joint. From above, the deck is
continuous.

Each new test was checked against a mutation of the code it covers: the ribbon ignoring the
profile's stubs, no trimming, trimming at any turn, trimming at grade, trimming past a way
running through the node, the physics surface ignoring the stubs, the deck samples
ignoring them, and the tip fading over the full stub. Each fails a test. The at-grade and
through-way cases each needed a fixture of their own: in the first, the obvious ones never
reached the code.

Build cost, against the previous commit (`node scripts/bench-world-build.mjs
[--location <name>] --runs 5`, the two trees alternated twice, the median of builds 2-5):

```
              before                     after
start         692ms, worst 23.6ms        725ms, worst 23.2ms
Sergels Torg  1810ms, worst 65.9ms       1834ms, worst 65.3ms
```

Timed on its own, the pass takes 2-5ms a build at the start and 5-13ms at Sergels Torg.
The rest of the difference is the spread of builds on this machine.

```
NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium pnpm test:all   # exit 0
  lint          # clean
  typecheck     # clean
  test          # 170 files, 2129 tests passed
  test:e2e      # 26 passed (10.3m), software WebGL
```

## Follow-ups

- Trim a fork's stub toward the way it carries straight on into, and close the corner
  toward the other some other way (mirrored in `docs/TODO.md`).
- The grass showing through the motorway's right lane where a slip road leaves, seen on
  the same drive, at 18.1769E 59.3135N (mirrored in `docs/TODO.md`). Fixed in
  [`2026-10-31-gore-tip-under-lane.md`](2026-10-31-gore-tip-under-lane.md), which also
  corrects the place first given here.
