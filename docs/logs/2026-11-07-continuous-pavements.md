# Continuous pavements that follow the kerb, keep off other roads and sit low

Date: 2026-11-07
Branch: `claude/pensive-dirac-ypvbfi` (open)
Worktree: none (in place)

## Scope

"Fix the sidewalks so they are generated properly and besides the roads smoothly and
uninterrupted in a discrete manner with more details and make sure they don't render on
top of other roads or too high. They should look good and natural."

Read as: (1) continuous along the road, round bends, (2) understated, (3) more detail,
(4) never over another road's surface, (5) no higher than a kerb.

## What was wrong

Headless screenshots of the Nacka start area (night, Hills at Flat) showed it plainly:

- **Piano keys on every curve.** `planPavementsJob` built one slab per polyline segment,
  square to that segment. A curve drawn as a vertex every metre or two came out as a row
  of separate tiles with a wedge of lawn between each and the next.
- **One flat top per run.** A run's top was the highest of its two ends, so on any slope
  it stood up to a metre over the road at its low end.
- **On top of junctions.** Clearance was tested against the ways' centreline strips only.
  The junction patches' rounded corners, turning circles and the fills between parallel
  ways (`roadJunctions.ts`, `roadCorridors.ts`) were not tested, so pavements ran across
  every junction's curved corner.
- **Missing exactly where they belong.** A 3m piece was dropped if anything stood within
  its 2.4m, including a building. Inner-city streets, where the facade is 2-3m from the
  kerb, got no pavement at all.
- **A slab on the lawn.** Level at 12cm over a road that already stands 4cm over the
  ground, with a 16cm vertical face down to the ground behind it.

## The new planner (`roads/pavements.ts`)

**Stations along the kerb.** Each side of a road is cut into stations on the kerb line, on
every vertex and at most 2m apart. Each station's cross-section direction is the mitered
frame the carriageway itself is built from (`roadRibbonFrames`). Neighbouring cross-sections
on a bend share a line, so the strip is continuous by construction. 2m is under the 2.3m a
2m footway blocks with the road margin, so no way crossing the pavement passes between two
stations unseen.

**Way splits on a bend.** Where exactly two pavement-taking ways meet end to end turning
less than 50 degrees (`continuations`), each end is mitered with the other way's first
segment, so the two pavements meet on the bisector. Before, each ended square to its own
last segment.

**What fits, not whether a slab fits.** Each station probes out from the kerb, 0.6m apart:

- the first thing in the way (another carriageway or footway, a fill between ways, water)
  ends the pavement there, bisected to under 8cm;
- a facade closer than the pavement's width, or up to 1.5m further back, takes the
  pavement to the wall, tucked 15cm into it;
- a junction's rounded corner at the kerb line moves the inner edge out across it (up to
  4m), and the pavement keeps its full width beyond. The pavement follows the corner's
  curve round to the next street, where that street's pavement, following the same curve
  from the other side, meets it on the diagonal. Junction patches and fills are now told
  apart (`corner` vs `blocked`) for exactly this: stepping out across a fill would put a
  pavement behind a footway.

Neighbours that disagree are bisected down to 0.5m, so an end or a narrowing lands within
half a metre of what caused it. The back edge is then kept off its neighbours' obstacles
and tapered (0.6m per metre). The taper works on each station's shortfall from its own full
width, so a pavement swinging out round a corner keeps its width. The inner edge is left
as found: a corner's chords between stations stay off its paving, and keeping the edge any
further out showed a sliver of ground. A density dip under 30m, an 80m density cell's
contour crossing a street, no longer ends a pavement mid-block.

**Heights per station.** The kerb stands 10cm (was 12) over the road surface at that
station, so the pavement follows the road up a hill. The paving falls from the kerb stone to
4cm over the ground behind it, at most 7% (12% at a wall), with an outer face only where a
bank falls away faster. The back lip was 1.5cm at first, and the lawn's landuse surface came
up through the paving in a ragged line under Hills at Real; 4cm clears the landuse lift.

## Detail

The cross-section is now a granite kerb face with a 2cm chamfer shaded as a rounded arris,
a 16cm level kerb stone, then the paving. `withPavingPattern` chains onto the lamp-pool
material's `onBeforeCompile` and lays 60cm concrete slabs with faint joints and a little tone
per slab, and 1.2m kerb stones with their joints. The pattern is driven by a per-vertex
`aPave` (metres along the kerb, metres out, surface kind), so the slabs bend round a curve.
The joints fade with `fwidth` once a pixel spans a few centimetres. The joint contrast is
20% (paving) and 25% (kerb). It was 30%/35% at first, which read as tiles rather than
pavement.

## Build cost

The planner probes more: about ten probes per 2m against five per 3m before. On the Nacka
start build (`pnpm perf:build`, 9,911 stations in 298 runs) planning is about 180ms in total,
in slices of at most 5ms, now about 2.5ms with `PROBES_PER_YIELD` at 250. The first version
built the geometry and the walking index unsliced, 51-59ms and 20ms in one slice each. Both
are jobs now (`buildPavementGeometryJob`, `buildPavementIndexJob`), writing into typed arrays
sized up front:

| | build ms (3 runs) | slices | worst slice ms |
|---|---|---|---|
| before | 1308 / 987 / 794 | 1847 | 39.2 / 21.4 / 22.5 |
| first version | 1439 / 1255 / 900 | 1980 | 59.6 / 63.8 / 48.3 |
| sliced | 1512 / 1017 / 904 | 2183 | 47.3 / 16.1 / 12.8 |

The first run of each is a cold JIT and noisy. The build fingerprint changes, as it should.

## Trade-offs and things left undone

- At a corner the two streets' pavements overlap past the curve's middle. Their tops
  are equal on the diagonal and part by a few millimetres either side, so the seam is a
  clean mitre, but both patterns are drawn there and the higher one wins pixel by pixel
  near the diagonal.
- A crossing footway or a driveway cuts the pavement (it ends with an end face either side)
  rather than dropping the kerb to the road. Real dropped kerbs and tactile paving at
  crossings are not modelled.
- Where the map draws the pavement as its own footway beside the street (within 3m, filled
  by `roadCorridors.ts`), there is no raised pavement: the footway and fill are the
  pavement, at road level.
- The back edge stands 4cm over a wall's foot, so the bottom 4cm of a door or a stoop's
  first riser is behind the paving.
- Still not a collider: cars and the bus drive through the 10cm kerb.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 206 files, 2507 passed, 3 skipped
pnpm test:e2e   # 34 specs, results in the commit that follows
pnpm perf:build -- --runs 3   # table above
```

`tests/world/roads/pavements.test.ts` went from 6 to 16 tests: one strip each side round
a curve drawn in short segments; carried round a bend where two ways meet; stopping at
a crossing street within a bisection of its edge and never over it; narrowing past a
footway alongside, and dropping only where it cannot fit; running to a facade; following a
junction corner round at full width; following a hill kerb by kerb; falling to the
ground behind; the geometry built in slices; the pattern chained after the lamp pools.

Screenshots (SwiftShader, free camera on the same four pavement spots before and after,
with Hills at Flat and at Real) were checked by eye: curves continuous, junction corners
wrapped, facades reached, no slab over a carriageway or a junction corner.

## Follow-ups

- Dropped kerbs (and tactile paving) where a mapped crossing meets the pavement.
- Wheels stepping up the kerb.
- Paving colour per palette (`facadePalette.ts` already carries a `pavement` colour).
