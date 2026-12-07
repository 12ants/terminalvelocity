# Kerb stones, sunken pavements, flatter highways, lit tunnels and concrete decks

Date: 2026-12-06
Branch: `claude/awesome-cannon-hrbifw` (open)
Worktree: none (in place)

## Scope

"Improve the generation of roads, bridges, tunnels, etc so they render more smoothly and
seamlessly and coherently ... look good and render fast and blend nicely into the
environment. Add a lip to the curbs and slant the sidewalks slightly down into the ground."

Settled with the requester before building:

1. **Kerb lip**: a raised granite stone, about 16 cm wide, standing ~2 cm proud of the
   paving, its road-side top edge bevelled.
2. **Sidewalk back edge**: sunk a few centimetres under the ground, no step.
3. **Roads, mostly highways**: flatter, not following every small height variation of the
   terrain model.
4. Structure seams, tunnel look, bridge decks, and speed first throughout.

## Kerb stone (`roads/sidewalks.ts`, `roads/polygonOps.ts`, `roads/pavements.ts`)

Each kerb face of a ground or deck sidewalk is now drawn as a stone profile instead of one
vertical quad: foot (6 cm under the road), the road-side face up to a 2 cm bevel, the top
`KERB_STONE_LIP` (2 cm) over the paving's own edge back to `KERB_STONE_WIDTH` (16 cm), and a
back face reaching 3 cm under the paving so the paving's slope away from the kerb never
opens a slit under the stone.

- The stone follows the kerb face's own line. The inward direction at a vertex shared by two
  kerb faces is mitered (scale capped at 2.5 so a hairpin does not spike across the paving),
  so it bends round a junction's rounded corner unbroken. Where a kerb run ends (at a dropped
  kerb, not at a tile's seam) a small end cap closes the profile.
- The stone's back stays on the original paving edge plus the lip. Laying a separate stone
  mesh over the paving would have z-fought with it along 16 cm of every street; drawing it as
  the kerb face's profile costs 16 vertices a face instead of 4 and adds no draw call.
- The paving shader read its slabs in a frame that broke at every triangle of the surface.
  Each top vertex now carries its distance behind the kerb and its distance along it
  (`outlinePlace` in `polygonOps.ts`, a query over the same segment grid as `outlineProbe`:
  the foot on the nearest outline segment, plus that ring's running length up to it), and
  the slabs are laid in that frame, rows parallel to the kerb round its bends. Two
  alternatives were tried in the browser and dropped: slabs square to the world ran
  diagonally down every street that does not, and a frame taken from the screen-space
  gradient of the distance in the fragment shader was noise, since projecting world
  coordinates kilometres from the origin on a direction with float error in it puts the
  joints metres off. A vertex with no kerb within 8 m is marked (`aPave.z` -1) and a
  triangle with one is laid square to the world, as is one whose corners were placed along
  different kerbs (the shader sees its coordinate change faster than its position). A
  24 m reach was tried too, so wide pavements would get the kerb's frame further out: on
  squares it laid neighbouring triangles by different kerbs, a zig-zag of slabs, and went.
  The same frame made two things work that
  had been dormant: the grime band against the kerb and the tactile band behind a dropped
  kerb.

## Sunken back edge (`roads/sidewalks.ts`, `threeWorld.ts`)

`SidewalkGround.backSink` (set to `BACK_SINK` = `BACK_LIP` + 4 cm for ground sidewalks only)
lets every vertex on the paving's back outline down that far, so the paving slopes from the
kerb into the ground and grass meets it instead of a 4 cm step. Back edges that are another
kerb (an island) or a deck's edge are not sunk. The skirt quads that used to hang off the back
edge are skipped where both ends are sunk, which pays for part of the stones' vertices.

## Flatter highways (`terrain/roadGrading.ts`)

Grading used one smoothing window for every street (3 cells, at least 12 m, nodes moved at
most 4 m). A motorway graded at a residential street's window took every hummock of the
terrain model. Now three tiers, graded in turn, highest first:

| tier | window per side | at least | max move |
|------|----------------:|---------:|---------:|
| motorway, trunk | 6 cells | 80 m | 6 m |
| primary, secondary | 4 cells | 36 m | 5 m |
| everything else | 3 cells | 12 m | 4 m |

- Each tier reads the ground the tiers before it left, so a slip road or side street runs
  into the main road at the height the main road was given, and ground one tier has claimed
  is left alone by the next.
- OSM splits one road into many ways (lanes, limits, bridges); each way's smoothing used to
  end on raw ground at both ends, which put a kink at every split. `joinedLines` chains ways
  of the same tier meeting end to end (within 5 cm, turning less than 60 degrees) into one
  line before smoothing.
- The smoothing is two box passes (a triangle filter) over a prefix sum, so the longer
  window costs the same per sample as the short one.

## Tunnel look (`roads/tunnelGeometry.ts`)

The tunnel interior is unlit vertex colour; it was one flat tone end to end. `tubeLight` now
shades it: an ambient floor of 0.6 and, at each fitting, a band of light across the whole
tube, walls and roof (a gaussian 3.2 m along the road and 12 m across; a round pool from
the road's middle never reached the walls), plus an entrance zone that is up to 45%
brighter at a portal's mouth and fades out over 40 m in, as a real tunnel's threshold
lighting does. Ceilings are split at the
centreline so the band can peak there, and the same light is applied to the walls, ceiling
and the floor strips.

## Bridge decks (`roads/bridgeDecks.ts`)

The slab's walls and underside were drawn in the asphalt's own shade: a bridge's side read
as the road folded over its edge and its underside was a black lid from the street under it.
The road shader's shade channel now tints them as concrete: walls `DECK_SIDE_SHADE` 1.85,
underside `DECK_UNDERSIDE_SHADE` 2.6. Kept sheets store how many of their vertices are the
top so the shade survives a reuse.

## Keeping it sliced

`pnpm perf:build` first showed warm builds' worst slice at 23-33 ms against base's 12-13 ms.
Attributing slow slices to the yield each began and ended at (a throwaway instrumentation of
every `yield` under `src/world`, run on both trees) found two of this change's own:

- **Tube lighting** ran every vertex of three surfaces in the slice that built the ends, and
  looked up nine string keys per vertex and every portal of the snapshot. Now an integer
  grid for the fittings and another for the portals, both over their own extent and range
  checked, no `exp` for a fitting more than three spreads along the road, and 2,000 vertices
  a slice.
- **The deck sidewalk's placement from the kerb** (`outlinePlace`) ran in the slice that
  goes on to the deck's slab and parapets, already the build's slowest. It now has slices of
  its own, 4,000 vertices each, and a yield before handing back.

The rest of the slow slices are the same sites on both trees (the deck slab, the road
surface's triangulation, `threeWorld`'s street pass).

## Trade-offs and things left undone

- **Structure seams are mostly untouched.** Looked at in the survey: tunnel, cutting and
  footbridge ribbons overlap a little at their ends, and adjacent ramps can each draw a
  parallel railing. Nothing was changed there; it is in `todo/tunnels-and-rails.md`.
- The kerb stone adds 12 vertices and 18 indices per kerb face over the old quad, plus a
  5-vertex cap per run end; removing the back skirts where the edge is sunk takes some back.
  The warm world build is 10-20% longer on the start area (see Verification), mostly that
  geometry; it was not cut further.
- Grading's heavier windows move ground under highways up to 6 m (was 4 m). A motorway
  mapped along a cliff top could level a little more of it.
- The stone's top is flat and level; a cross-fall toward the road is not modelled.
- The slabs' along-the-kerb coordinate restarts on each ring of the carriageway's outline
  as a tile clips it, so cross joints can step at a tile's seam (rows along the kerb do
  not); on a wide square, triangles past 8 m from a kerb or between two kerbs are laid square to the world, so
  the two frames meet along triangle edges there.

## Verification

```
pnpm check      # lint and tsc clean; Vitest 309 files, 3648 passed, 3 skipped
pnpm test:lean  # check as above, then the @lean Playwright slice: 10 passed (9.9m)
```

`pnpm perf:build` (start area, flat world, 3 runs each, same machine, base = `5db5abb`):

| | base | this change |
|---|---:|---:|
| warm builds | 2159, 2062 ms | 2376, 2584 ms |
| worst slice, warm builds | 12.7, 12.4 ms | 15.7, 13.2 ms |
| slices over 8 ms, warm builds | 15, 7 | 14, 15 |
| streamed in, world | 899-1104 ms | 894-1176 ms |

The fingerprint changes (7c03cdce, was 6986953a), as it must: the stones, the sunken back
edge and the deck sidewalks' geometry are new. The machine is noisy: the same tree's runs
differ by 20%.

Unit tests added or updated: `tests/world/roads/sidewalks.test.ts` (stone profile, miter,
caps, sunken back, distance behind and along the kerb),
`tests/world/roads/polygonOps.test.ts` (`outlinePlace`), `tests/world/terrain/roadGrading.test.ts`
(tiers, joined ways, highway flatter than a residential street over the same bumps),
`tests/world/roads/tunnelGeometry.test.ts` (light bands, entrance zone),
`tests/world/roads/bridgeDecks.test.ts` (slab shades on fresh and kept sheets).

Looked at in the browser on real ground (`?dev=1`, Södermalm at 18.0727, 59.3150, and the
start area): the stones are in the game world's `world:pavements` (35k vertices of stone
face), read as a lighter bevelled band along every kerb, and the slabs run with the kerb;
bridge undersides and tunnel portals looked at from the street.

## Follow-ups

- Structure seams: trim tunnel/cutting/footbridge ribbon overlaps at their ends; one railing
  where two ramps run side by side.
- Measure the graded highways on a Nacka load (the grading cost and how far it moves ground),
  as the earlier grading follow-up already asked.
