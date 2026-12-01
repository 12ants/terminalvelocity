# Zebra crossings where a footpath crosses a street

Date: 2026-10-29
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

"Continue", after [`2026-10-29-divided-roads-overlap.md`](2026-10-29-divided-roads-overlap.md).

That round's report offered three leftovers. Before taking one, I rendered the start
junction from every approach at a driver's eye height, and again at midnight, when every
session starts. None of the three showed from the road:

- **the lanes of overlapping carriageways:** laying them across both would also put a
  0.6m jog in each lane line wherever an overlap begins and ends;
- **a motorway ramp merging into a lower-class road:** one place near the start;
- **a ramp's lighter highway grey at a compound junction's mouth:** an 8-level step in
  colour.

What did show, and is the walkways half of the original request: **where a footpath
crosses a street, the walkway simply stopped.** Paths are drawn first of the ground roads
and the street over them, so the pavement ended at one kerb and began again at the other
with bare carriageway between. Measured on the shipped tiles:

- within 500m of the start, 56 path centrelines cross a street's at grade;
- around Sergels Torg, 264.

## Where (`roadCrossings.ts`)

A crossing goes where a drawn footpath's centreline crosses a drawn street's, and only
where:

- **the street is primary, secondary or tertiary, and not a slip road.** Of the crossings
  measured, about half were over service roads (driveways, car parks) and residential
  streets, which in Stockholm are mostly crossed unmarked;
- **the crossing is at 60 degrees or squarer.** A footway running along a street and
  drifting across it is no crossing;
- **both are at grade there:** the junction planner's own `flatAt`, over the street's
  width and 2m of the path. A deck, a footbridge or an underpass gets none.

Footways crossing one street within 8m of each other, a footway and a cycle track side
by side, get one crossing, the first found. Taking every ground way as at grade, there are
13 crossings within 500m of the start and 85 within 500m of Sergels Torg; the build's own
`flatAt` also leaves out any on a ramp's slope.

## What

Each crossing is a plate 3m wide along the street, square across it, from kerb to kerb
less 0.3m. It is laid over the ground by `PatchBuilder`, as a junction patch is.

- **The stripes** are a fourth lane layout, `ROAD_LANES.crossing`: half-metre bands with
  half-metre gaps (the Swedish övergångsställe's), along a coordinate that runs kerb to
  kerb. They are set so the first and last stripe stand as far in from each kerb.
- **Drawn in the street's own style**, so the asphalt between the stripes is the street's.
  It is worn evenly like a median, with no wheel tracks and no kerb grime (`plate` in the
  shader).
- **In a draw call of its own** (`roadMeshRenderOrder(..., crossing)`): after every ground
  road and every compound junction, before every deck. Nothing on the ground is drawn
  over it.

Where a footpath crosses a divided road, each carriageway gets its own plate, and the two
meet at the median. The centre line from the previous round already stops at the
footpath (its crossing test), so it ends at the stripes.

## Trade-offs and things left undone

- **Every qualifying footway crossing is striped.** The tiles carry no `crossing=*` tags,
  so a crossing mapped as unmarked or signal-controlled is striped all the same.
- **Square to the street, not along the path.** At 60 degrees and squarer the difference
  is under a stripe's width at the kerbs.
- **Two plates across a divided road overlap in the band its carriageways share.** The one
  drawn second sets the stripes there, so their phase can jump at that band's edge.

## Verification

Before and after renders against the previous commit:

- the start's north approach, from above and from a driver's eye height approaching the
  crossing;
- the tertiary street north-east of Sergels Torg.

Each new test was checked against a mutation of the code it covers: any angle, no
spacing, any street, a street not at grade, and stripes from the kerb rather than
centred. Each fails the test written for it.

Build cost, against the previous commit (`node scripts/bench-world-build.mjs
[--location <name>] --runs 5`, the two trees alternated twice, the median of builds 2-5):

```
              before                     after
start         756ms, worst 26.0ms        790ms, worst 23.9ms
Sergels Torg  1841ms, worst 63.7ms       1980ms, worst 60.0ms
```

A CPU profile over four builds at Sergels Torg puts the crossing pass at about 47ms a
build: 31ms of it is draping the 85 plates over the ground, as junction patches are, and
16ms is finding them. The rest of the difference in the medians is the spread of builds
on this machine. A plate laid flat without the drape would poke through wherever a
landuse bank crosses the street, so the drape stays.

```
NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium pnpm test:all   # exit 0
  lint          # clean
  typecheck     # clean
  test          # 170 files, 2121 tests passed
  test:e2e      # 26 passed (10.1m), software WebGL
```

## Follow-ups

- Stripe only crossings mapped as marked, if the tiles ever carry the tag.
