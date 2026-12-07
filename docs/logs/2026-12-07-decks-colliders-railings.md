# Decks only where they leave the ground, physics on what is drawn, smoother railings

Date: 2026-12-07
Branch: `claude/roads-level-tunnels-179662449325307` (open, PR #19)
Worktree: none (in place)

## Scope

The request: "some roads/bridges etc, look like a jumbled mess and the physics collider
needs to be accurate to what is being shown", and then "railings also needs to look
smoother". It came with two screenshots:

1. A motorway interchange over a railway at dusk. The deck between a curving ramp and the
   main road is one dark sheet, with railings running across it.
2. A bridge with a ramp at grade, in daylight. Pale concrete wedges and grey slabs overlap
   the road, and the parapets are broken and kinked.

All measurements below are from a scratch probe on real ground (Hills on Real). It
rasterises every drawn road, deck, path and pavement face within a radius onto a 0.5 m
grid. For each cell it counts:

- two surfaces within 3 to 60 cm of each other ("stacked")
- the gap between physics' ground height and the top drawn surface
- railing sections with road at their own height on both sides, and the turn between
  consecutive sections

The places were the Nacka interchange at Värmdöleden and the tertiary bridges at about
(40, -400), and the north end of Västerbron.

## 1. A deck only where the road leaves the ground (`surfaceWays.ts`, `bridgeDecks.ts`)

The ground surface already takes a profiled road's runs at grade (`gradeRuns`). The deck
sheet and the road's own ribbon were still built along the whole way. So every approach
ramp laid a slab a few centimetres over the ground's own carriageway for the length of
its run at grade, and the two showed through each other in patches. The slab's concrete
walls (`DECK_SIDE_SHADE`) also stood out of the road along its edges. That is the
screenshots' grey and pale wedges. In flat Node builds, Nacka's whole Värmdöleden
interchange was one 1.1 by 1.6 km sheet of 46 ways, joined through their stretches at
grade.

`offGradeSpans` gives the sample runs off grade, each with the segment climbing out of the
run at grade on either side. A deck way's `spans` limits the sheet's outline to those runs.
A tagged bridge stays a deck from end to end. A ribbon that is neither a bridge, a tunnel
nor a pier is drawn the same way, a piece per span. A cut end keeps the default stub, which
dissolves into the surface it overlaps.

At the Nacka interchange, deck over the ground carriageway went from 18,678 cells to
3,064. Those left are the climbing segments, where the deck rises off the surface. Ground
carriageway above a deck went from 447 to 0. Ribbon over the carriageway went from 3,033
to 2,818; see the trade-offs.

## 2. Physics stands on what is drawn (`roadElevationProfile.ts`, `drawnSurface.ts`)

`roadElevationAtPoint` answered from each profile's ribbon. That ribbon is straight
between samples and tilted by each sample's cross-fall. What is drawn is cut onto the
elevation grid across its width, and since change 1 only covers where the road leaves the
ground. Worse, a profiled road the ground surface draws entirely still had its ribbon in
the index, at its datum. At the Nacka interchange, physics stood more than 5 cm over the
drawn road at 3,632 of 65,379 points (5.6%), up to 0.49 m: an invisible road above the
visible one.

After the road buckets are built, each profiled road's drawn top faces (`upwardTriangles`:
faces whose normal is within about 70 degrees of up, so not a slab's walls or underside)
replace its profile in the index (`setDrawnRoadSurfaces`). A visible road that is not a
ribbon is left to the terrain. Deck sheets were already answered this way. The index is
rebuilt in slices right after, before the street layer and physics use it. Roads outside
the drawn reach keep their profiles, so a car that outruns the build still has a bridge
under it.

Physics more than 5 cm over the drawn road at the Nacka interchange went from 3,632
points to 2. At Västerbron's north end it is 3 of 21,720. The 138 points under the drawn
road by 5 cm are the carriageway's own base elevation over the terrain.

## 3. Smoother railings (`bridgeRailings.ts`)

Both railing paths, along a road's edges and round a sheet's outline, sampled each
segment of their line separately. Every vertex of the line was a joint, and a deck
outline's corners came out of Clipper as a few vertices each. At the Nacka interchange,
151 of 1,179 joints turned more than 12 degrees and 98 bent more than 8% in grade.

`smoothRun` does three things:

- **Rounds the line's corners.** Two passes of Chaikin, each cut capped at 0.4 m so an
  inside corner does not step off the deck past `RAILING_INSET`. The new points lie on
  the line's own segments, so their heights and lifts are the deck's.
- **Finds straight pieces.** It walks the line at 0.25 m and takes each piece as long as
  it can while staying within 1.5 cm of the line, in plan and height (`SECTION_SAG`).
  Pieces are capped at 24 m so the test stays linear; two pieces that make one straight
  run are merged.
- **Cuts pieces evenly.** Each piece is cut into equal sections about `SECTION_LENGTH`
  long, as a straight line always was. No section is shorter than 0.6 m.

Round a 10 m bend a section is now about a metre, and turns 6 degrees from the next.
Joints over 12 degrees went from 151 to 58 (the rest are gore noses tighter than the
capped cut can round), and grade kinks from 98 to 49. There are fewer sections in all
(1,202 to 910), because straight runs are no longer cut at every outline vertex.

## Trade-offs and things left undone

- **Small lifts still make a ribbon.** At the Nacka interchange about 2,800 cells of ribbon
  stand 7 to 28 cm over the ground carriageway beside them: ways like 268300452 whose
  smoothed profile sits that far over their grade for their whole length. They now meet
  the carriageway cleanly and physics follows them, but a lip shows along their edge.
  Snapping lifts that small to grade would steepen the start of every ramp; not done.
- **No exact match for the screenshots.** I did not find where in the map they were
  taken. The fixes target what they show, measured at the Nacka interchange and at
  Västerbron.
- **The climbing segment is drawn twice.** The surface reaches one sample into the climb
  and the deck starts one sample before it, so the two overlap over that segment, the deck
  rising off the surface.

## Verification

```
pnpm check      # lint clean (warnings only from uncommitted scratch scripts), typecheck clean,
                # 315 files, 3693 passed, 3 skipped
pnpm test:lean  # the same Vitest counts, then 10 @lean specs passed (8.3 min)
pnpm perf:build # build 3 2144 ms (2035 ms before), worst slice 12.5 ms, fingerprint changed
```

New tests:

- `offGradeSpans`
- a sheet with spans lays no slab over the run at grade
- `setDrawnRoadSurfaces` answers from drawn faces, and leaves a ground-drawn road to the
  ground
- `upwardTriangles` keeps a slab's top only
- a railing round a 15 m bend turns under 8 degrees per joint

Each fails on the old code: no spans, profile answers, 15-degree joints.

## Follow-ups

- Small profile lifts (under about 0.3 m) on roads that are not ramps: snap them to grade,
  or draw them on the ground (`docs/todo/elevation.md`).
- Gore noses tighter than a 0.4 m corner cut still make a kinked railing.
