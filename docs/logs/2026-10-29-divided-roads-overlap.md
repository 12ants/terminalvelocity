# One centre line where a road's two carriageways overlap

Date: 2026-10-29
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

"Continue", after [`2026-10-29-water-across-seams.md`](2026-10-29-water-across-seams.md),
whose report named this as the next step.

The map draws a divided road as one one-way way per carriageway, on centrelines that are
often closer together than the carriageways are wide. Measured on the shipped tiles:

- 19 opposite pairs within 500m of the start overlap, by up to 4.6m, along 1.2km;
- 36 pairs around Sergels Torg and 40 around Gamla Stan, some of them bridges:
  Centralbron's trunk decks overlap by up to 4.8m.

Where the two overlapped, the side-by-side fills of the first round had nothing to fill.
Each carriageway drew its own inner kerb grime, its lanes and, on a motorway or trunk
road, its inner edge line across the other's surface. Nothing marked where one direction
ended and the other began. From the deck of Centralbron, one carriageway's edge line ran
up the middle of the bridge like a centre line belonging to neither.

## The band they share (`overlapStation`, `roadCorridors.ts`)

The corridor walk already pairs each way with its nearest neighbour on each side. A pair
of one-way ways carrying traffic opposite ways is now a **band**, not ignored, when:

- their kerbs overlap by more than 0.8m;
- neither is a path;
- both are at grade, or both on decks within 0.6m of each other.

A band station runs from one carriageway's inner kerb to the other's: exactly the strip
both cover. It stops where a third way crosses its middle at the same level, as a median
does at a cross street.

Runs of band stations become a **strip drawn over both carriageways**, where every other
fill is drawn under both (`RoadCorridorFill.overlap`, the patch's `under` in
`orderRoadDrawing`). It covers each one's inner edge line, its grime and any lane divider
falling in the band. It paints the solid double line down its middle
(`ROAD_LANES.median`), on motorways and trunk roads too: their own inner edge lines lie in
the band, so without it nothing would divide the two directions.

- **Under 20m (`MIN_MEDIAN_RUN`) there is no strip**: that is two ramps passing at an
  interchange, not a divided road.
- **No notch at its ends:** that is for a fork's gore.
- **It goes in the draw call of the higher-styled of the two**, ordered after that one's
  ribbon, so it is drawn after both.

## On a bridge

Both decks already stand under the band, and both collide. So the strip is a top surface
only, with no slab, no surface handed to the elevation queries and no colliders. It sits
`DECK_SINK` (2cm) over the higher deck at each edge.

- **Level with the decks, it flickered.** Unlike ground roads, the deck material writes
  depth, so a strip at deck height fought both decks for every pixel. From above, the
  line came out speckled, and from the deck it was notched where a deck won.
- **It has no underside.** Roads write no depth to hide one, so an underside would show
  through both decks from below.

## Two carriageways are not one way's seam copy (`isTwin`)

A way of the same kind and width lying within half a width of another was taken for its
tile-seam copy: the way itself, not a neighbour. Two carriageways of one road drawn that
close were skipped the same way. A copy runs the same way as the original, so a pair
carrying traffic opposite ways is never twins now.

## A median worn like the road (`roadStyle.ts`)

A median's paint weight is 1. That had switched off last round's even unpainted wear
(`UNPAINTED_WEAR`), and medians take no wheel tracks, so a median came out about 5%
lighter than the carriageways. On a 2m median between them it read as paint. On a band
several metres wide it was a pale strip down the road.

A median is now worn evenly, and takes no kerb grime: its edges lie under the
carriageways, or out in them where the two overlap, and they are no kerb. Grime on them
drew two dark lines down the road.

## Trade-offs and things left undone

- **Each carriageway keeps its own lanes.** Its dividers are spaced across its own full
  width, so the lanes either side of the centre line can be narrower than the outer ones.
  Laying the lanes of both across the union would mean one surface for the whole road.
- **A crossing cuts the line.** A footpath crossing a divided road splits the band, and a
  piece left under 20m keeps no line. On the start's north approach, the 18m between a
  pedestrian crossing and the junction has none.
- **A kink in a bridge can split the band.** The tertiary bridge at 18.0630E 59.3281N
  shows a short gap in its line at its bend.

## Verification

On the shipped tiles there are:

- within 500m of the start, 8 strips on the ground, 358m;
- around Gamla Stan, 4 on the ground (154m) and 6 on decks (408m);
- around Sergels Torg, 7 on the ground (424m) and 6 on decks (474m).

Before and after renders against the previous commit:

- the start's north approach, from above and from the road;
- Centralbron, from above and from its deck;
- the tertiary bridge at 18.0630E 59.3281N.

Each new test was checked against a mutation of the code it covers: twins taken
regardless of direction, no bands at all, the deck strip as a sunk slab, short bands
kept, and no line on a motorway. Each fails the test written for it. The first-round test
"needs nothing where two ways already overlap" asserted the old behaviour for exactly
this pair. It now checks what still holds: ways overlapping the same way (a merge), or
two-way, get no fill.

```
NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium pnpm test:all   # exit 0
  lint          # clean
  typecheck     # clean
  test          # 169 files, 2114 tests passed
  test:e2e      # 26 passed (9.8m), software WebGL
```

## Follow-ups

- Lay one road's lanes across both carriageways where they overlap.
- Mirrored in `docs/TODO.md`.
