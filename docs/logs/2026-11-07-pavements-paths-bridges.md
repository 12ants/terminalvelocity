# Pavements blend with paths, run onto bridges and across driveways

Date: 2026-11-07
Branch: `ccr-fe14f423-bgraj4` (open)
Worktree: none (in place)

## Scope

The plan in [`../plans/2026-11-07-pavements-paths-bridges.md`](../plans/2026-11-07-pavements-paths-bridges.md),
from the request "expand and enhance the pavement even more, and make pathways able to
blend with them and make sidewalks able to render on bridges if needed and have pathways
on them. make it look natural". The "driveable" part was dropped at the requester's word.

1. The pavement's height lookup takes a ceiling
2. Paths blend into pavements
3. Sidewalks on bridges
4. Expand the pavement: driveways (4a), corners (4b, dropped), widths (4c), weathering (4d)

## 1. A height ceiling on `PavementIndex.topAt`

`topAt(x, z, maxHeight)` answers the highest paving at or below the ceiling. Before, it
answered the highest paving under the point, which was harmless while no pavement stood
over another. Item 3 puts sidewalks on decks over streets.

- `streetGroundAt` asks from the terrain plus `STREET_FOOTING_REACH`, which is
  `ROAD_DECK_LIFT + 0.3`. A pavement beside a road lifted up to the deck threshold is
  still a street's footing for a lamp or a bench. A deck's sidewalk overhead is not.
- `doorstepSurfaceAt` passes `feetY + DOORSTEP_STEP_REACH` as the ceiling instead of
  filtering afterwards.
- The query box and visitor are built once per index, not a closure per call. The
  person's footing asks this every tick.

## 2. Paths blend into pavements

- **A path's mouth.** `openingAt` probes `MOUTH_PROBE` (0.3m) past the back edge for a path
  crossing it at an angle.
  - Where one goes on there, the paving runs on `MOUTH_FLARE` (1.2m) along it and comes down
    to `PATH_CLEAR` (2cm) over the path's ribbon. Before, it stood at `BACK_LIP` over the
    ground, with an outer face across the path.
  - Either side, it rounds into the back edge with a concave fillet of the same radius.
  - `differ` bisects on the mouth flag, so the path's edges are found to within `REFINE`.
  - `flareEdges` inserts stations `FILLET_STEP` (0.3m) apart through each fillet,
    interpolated from the two probed either side. The fillet is drawn from what was
    probed, not probed again. Its reach is capped by `clearTo`, the furthest the opening
    walk found clear.
- **A footway turning away.** Where a taken-in footway ends and the station past it has
  open ground behind, the back edge comes in round a fillet as long as the drop, at most
  `PEEL_REACH` (3m). Before, it stepped straight in.
- **Paved footways draw the pavement's slabs.**
  - `PAVING_SLAB` (0.6m) moved to `roadStyle.ts`, and `pavements.ts` uses it.
  - The `paved` style sets a new `slabs` flag. The road shader lays the joints and a
    per-slab shade off the ribbon's own along and across coordinates.
  - Both fade with the pixel's footprint, as the pavement's do.
- **A footbridge is not a footway.** `hitAt` ignores a path whose ribbon stands more than
  `ROAD_DECK_LIFT` over the ground. A footbridge over a street had been seen by the
  pavement under it as a footway to take in or drop the kerb for. The path probe has no
  notion of height (`roadDirectionAt` is 2D).

The colours were not matched by measurement as the plan asked. The headless frames are
from SwiftShader, and its lighting is not the reference. See Follow-ups.

## 3. Sidewalks on bridges

- **Which bridges.** `takesPavement` now takes a street-class bridge, still not a tunnel.
  - Each station asks `surface.liftAt` (the profile's lift over its own at-grade line).
    A station on a tagged bridge, or past `ROAD_DECK_LIFT`, is a deck station.
  - Its opening is a sidewalk, `-DECK_SIDEWALK` (1.6m) to the deck's edge.
  - It is narrowed to keep `DECK_MIN_CARRIAGEWAY` (4.6m) of road, and there is none under
    `PAVEMENT_MIN_WIDTH`.
- **"If needed".**
  - **Ends built up.** A bridge's density is its ends', since water under the span is
    never built up.
  - **No mapped sidewalk.** There is no deck sidewalk at a station where a footway runs
    along it, at the deck's height (within `MAPPED_SIDEWALK_RISE`, 1m), within
    `MAPPED_SIDEWALK_PROBES` of its kerb line. That covers inward too, since a
    carriageway's deck is often drawn wider than the map's kerbs.
  - This is the plan's "the street has one" criterion approximated by density. It is what
    decides the approach pavements anyway, and the runs of another way are not known while
    one way is planned.
- **Inside the deck, not widened.** Lanes, colliders, piers and railings are as they
  were. The railing stands on the back of the sidewalk, and its top rail is now 1.05m over
  the paving rather than 1.15m. It was not raised, because railings are built before
  pavements are planned. Bridge lamps already stand 0.7m in from the deck's edge
  (`LAMP_DECK_INSET`), which is on the sidewalk.
- **One run from the street onto the deck.** `taperToDecks` brings the street's pavement
  in to the deck's sidewalk over `DECK_TAPER` (10m) before the first deck station:
  - its kerb runs out onto the carriageway;
  - its back edge comes in to the road's edge.
- **Heights.**
  - On a deck: the profile's own surface (`deckSurfaceAt`, tilted across), a kerb over
    it, and `DECK_CROSS_FALL` (2%) back up to the edge.
  - On an approach ramp: the at-grade line plus the road's lift, blended in from 5 to
    15cm of lift.
  - Before, a pavement beside a ramp stayed at the ground's grade, buried under the road
    climbing past it. The blend starts above 5cm so a datum's rounding does not move the
    flat world's kerbs.
  - A ramp pavement keeps its outer face down to the ground, as a retaining wall.
- **No kerb ramp at a way split.** A run that carries on into the next way of the same
  street (`continuations`) no longer ramps its kerb down at the joint. That was a dip at
  every way split, not only on bridges. The approach way and the bridge way are two ways.
- **A mesh of its own.** `splitLiftedRuns` cuts runs where stations go onto a ramp or a
  deck, sharing the station between them. Lifted pieces are built as they are
  (`world:pavements:decks`). `drapeOnLatticeJob` keeps each vertex's height over the
  ground, but between vertices it follows the ground's planes, so it would have bent a
  deck over the river's bed.

## 4. Expanding the pavement

- **4a, driveways.** `isDriveway` is a service road up to `DRIVEWAY_MAX_WIDTH` (6m). It
  no longer gets pavements of its own, and the street's pavement runs on across it:
  - `threeWorld` splits these out of the carriageways that `blocked` asks, into
    `surface.driveway`;
  - the kerb is lowered to `DRIVEWAY_KERB` (3cm), spread like a crossing's drop;
  - there is no tactile paving;
  - the paving is held over the driveway's surface by the over-not-under rule a crossing
    path uses;
  - a service lane running along the street (within `ALONG_PATH`) still stops it.
- **4b, corners: dropped.** The plan claimed that the quadrant behind every rounded
  junction corner was left as grass. It is not. A coverage map of two crossing 8m streets
  with corner radii 3, 6, 10 and 14m shows the two pavements closing the L round each
  corner with no gap.
  - The pavement does break mid-curve on corners of 18m and more, where the step out
    passes `MAX_CORNER_INSET` (4m).
  - The junction builder caps every fillet and turning circle at 9m (`filletRadius`,
    `roadJunctions.ts`), so none is built.
  - Nothing was added.
- **4c, widths.** `pavementWidthFor`:
  - a major road gets `MAJOR_PAVEMENT_WIDTH` (3.2m);
  - a living street or service road gets `NARROW_PAVEMENT_WIDTH` (2m);
  - everything else keeps `PAVEMENT_WIDTH` (2.4m).

  Only `nominal` uses it. The far-wall and footway reaches are measured as before.
- **4d, weathering.** In `withPavingPattern`:
  - a world-space value noise over `WEATHER_PATCH` (23m) varies the slabs' grey by ±6%;
  - the paving darkens by 7% over `KERB_GRIME` (0.35m) behind the kerb stone.

  There is no new attribute. A per-run variant (asphalt footways in the suburbs) was not
  done, because it needs a per-run value the geometry does not carry.

## Trade-offs and things left undone

- **The driveable kerb was dropped.** Wheels still drive through the kerb.
- **Dual carriageways on a bridge.** Each carriageway of a road mapped as two one-way
  bridges gets a sidewalk on both sides, including the median side. The `blocked` probe
  that would see the other carriageway is 2D, so on a deck it also sees the street under
  the bridge, and it cannot be used there as it is.
- **A mapped footway deck beside a bridge.**
  - The ground pavement takes it in while it is low.
  - The pavement ends with its `END_RAMP` where the footway lifts past `ROAD_DECK_LIFT`.
  - The plan's throat from the pavement's end into the footway deck was not built.
- **A driveway's mouth** still has the junction's rounded corner patches either side,
  and the kerb steps out round them on the way across.
- **Railings on deck sidewalks** were not raised by the kerb height (see 3).
- **Colours.** `paved` and the pavement's grey were not matched by measurement.

## Verification

```
pnpm vitest run tests/world/roads/pavements.test.ts   # 42 passed (14 new)
pnpm check                                            # lint, typecheck clean; 209 files, 2550 passed, 3 skipped
```

Playwright, on `main` after the merge (dc6a650), one worker:

- **The suite run.** 26 passed and `ball-form` was skipped, out of the 34 tests. The
  run's own timeout stopped it after `start-screen`.
- **The remaining 7.**
  - `world-inspector` (2) and `world-surfaces` (1) passed. They had first failed with
    `ERR_CONNECTION_REFUSED`, after the web server died.
  - `world-generation` passed (1.2m). It had first timed out once, right after the
    hour-long run.
  - `vehicle-enter` fails: after clicking ENTER the player stays on foot, "car" expected,
    "foot" received. It fails the same way at 1d23107 (before this merge), at 6136743
    (before the title and PS2 work) and at 440ac84 (before any of this session's game
    changes), so it is older than this work. It is listed in `docs/TODO.md`.

Headless frames (SwiftShader, `?dev=1`, the title's MAP on foot): see "Seen in the game".

## Seen in the game

There were two headless builds under SwiftShader, through the title's MAP on foot: one at
Stockholm's centre and one 25 map pixels north of it (Norrmalm).

- **Proxy.** The browser has to be launched with the session's proxy, or no tiles arrive
  and the world is bare ground.
- **Build time.** The world took about seven minutes to build.
- **Errors.** There were no page errors.
- **Counts.** A temporary console line, not committed, counted on the Norrmalm build:

  | What                               | Count |
  | ---------------------------------- | ----- |
  | Runs                               | 204   |
  | Lifted pieces                      | 43    |
  | Stations                           | 3858  |
  | Stations on a ramp or a deck       | 585   |
  | Stations on a deck sidewalk        | 104   |
  | Stations lowered for a driveway    | 21    |

  So deck sidewalks, ramp pavements and driveway crossings all occur on real data.
- **The frames don't settle the look.** It was night in all of them: the seeded noon did
  not take. The chase camera stood on grass or by the water, so none of them shows a kerb
  closely enough to judge a mouth, a deck sidewalk or a driveway. Looking at those in the
  game is still to do.

## Follow-ups

- Match `paved`'s colour to the pavement's on a real GPU, at noon and at dusk.
- Keep a deck sidewalk off the median of a dual-carriageway bridge (a height-aware
  carriageway probe).
- A throat from the street pavement's end into a mapped footway deck.
- Raise a bridge railing by the kerb height where a deck sidewalk lies under it.
