# Streets and night

Pavements, lamps, relief and the night town. Part of the [backlog](README.md); anything
finished moves to [`progress/`](../progress/README.md) and gets a `logs/` entry.

## Night, pavements and relief, next steps

From `logs/2026-11-07-title-screen-relief-facades-pavements-lamps.md`:

- **Wheels step up a kerb.** The raised pavement is footing for walkers only; cars and the
  bus drive through its 10 cm kerb.
- **Dropped kerbs at crossings.** Done 2026-11-07 where a path reaches the kerb and at every
  pavement end,
  open again from 2026-11-16 (the sidewalk grown from the road surface had one kerb height
  everywhere), and done again 2026-11-27 where a path's centreline crosses the kerb line
  (`roads/kerbDrops.ts`, `logs/2026-11-27-squares-streets-platforms.md`). Tactile paving behind a
  drop shows since 2026-12-06, when the surface's top began carrying its distance behind the
  kerb. Still none: a lowered kerb across a driveway, which cuts the sidewalk instead.
- ~~**Sidewalks on bridge decks**~~ Done 2026-11-17: the inner 1.6 m of a street's sheet,
  a kerb over it, from the line the ground's sidewalk now stops on.
- **Lane lines through a merge** stop and start at each mapped way, so a slip road joining a
  deck has a gap in its lines and a stub beside it (Gullmarsplan,
  [log](../logs/2026-12-22-footways-on-their-bridges.md)).
- ~~**Keep sidewalks off water and out of buildings**~~ (2026-11-16). Measured and left
  alone 2026-11-17: water is noise and the paving in footprints is under the walls.
- ~~**Paved footways in the city.**~~ Done (2026-11-07), per way by built-up density
  (`repavePaths`). Per stretch is still open, for a path that runs from town into a wood.
- **Pavements, paths and bridges, left over** (from `logs/2026-11-07-pavements-paths-bridges.md`):
  match the `paved` footway's grey to the pavement's on a real GPU; a throat from a street
  pavement's end into a mapped footway deck. The deck sidewalk items went with the deck
  sidewalk (above).
- ~~**Bridge deck sheets crumple where carriageways disagree**~~ Smoothed 2026-12-08
  ([log](../logs/2026-12-08-ramp-ends-railings-deck-curves.md)): grade bends off the ground
  are rounded (`deckCurves.ts`); the north carriageways' creases went from 14 (up to 0.086)
  to 3 (at most 0.043).
- **Deck sheet cells cancel over seams** (2026-12-09,
  [log](../logs/2026-12-09-ground-worker-sidewalks-bridge-decks.md)). A sheet is cut at each
  way's samples by one cell per way for every other stretch; where two ways' cells overlap
  over a seam they cancel under the partition's even-odd rule, and a piece runs from one
  way's kerb to the other's. The top is now fitted to the blend (5 cm), which splits those
  pieces, and doubled central Stockholm's deck triangles (21,500 to 47,000). Cuts that
  survive the overlap would let the fit split far less.
- **Tunnel digs make V troughs in bridge ramps** at Tegelbacken (2026-12-09): four trunk
  ways tagged bridge are dug into the Klara tunnel's approach, at the road grade down and
  up again (a 12% change of grade at the bottom). `deckCurves.ts` rounds only bends off
  the ground; rounding a dug sag would raise its bottom into the dig's cap.
- **Plain ways crossing at two heights off the ground** (seen 2026-12-08 at Västerbron
  north, about (-8218, -1069); re-measured 2026-12-09). Not two bridges, as first noted:
  footway 45188260 and road 13000 are both plain layer-0 ways that the approach ramp lifted
  through their junctions (0.7 m and 2.5 m), so where they cross without a shared node one
  stands 1.8 m over the other, each through the other's surface. Within 600 m, 11 such
  crossings are 0.3 to 2.5 m apart. Levelling them (the lower raised to the higher, a path
  to a carriageway) was tried on 2026-12-09 and reverted: each raised way lifts its own
  junctions in turn, and it put 900 m more of the park's footpaths over 0.5 m up (1,867 m to
  2,760 m; 611 m to 1,053 m over 1.5 m) while leaving 8 of the 11. Several are ways that
  end just on another (under `CROSSING_END_TOUCH`), a T-junction without a node. A fix
  wants the lift to fall off from the crossing rather than raise whole segments, or the
  ramp's propagation to stop at paths that are not its own sidewalks. A steeper grade for
  every path leaving a ramp (12% against the roads' 6%) was tried on 2026-12-09 and
  reverted: it halved the lifted path (1,867 m to 1,014 m over 0.5 m) but left the 11
  crossings at 11, and the sidewalks mapped as their own ways beside the raised road
  dropped off it, baring the road's side. Telling a sidewalk from a park path needs a test
  of its own (the tiles carry no `footway=sidewalk`), such as running beside a carriageway
  for most of its length. That test is in since 2026-12-09
  ([log](../logs/2026-12-09-sidewalks-and-park-paths.md)): a path that is not a sidewalk
  leaves a ramp at 12%, which took the lifted path round Västerbron north from 1,867 m to
  1,362 m and the crossings from 11 to 10, the worst 2.5 m apart gone. The rest are the
  crossings themselves, still to do.
- ~~**Decks and ribbons over the ground's own carriageway**~~ Fixed 2026-12-07
  ([log](../logs/2026-12-07-decks-colliders-railings.md)): a ramp's deck and ribbon are
  drawn only where it leaves the ground (`offGradeSpans`); railings are cut into sections
  that stay within 1.5 cm of a smoothed line. Railing joints over 12 degrees at the
  Nacka interchange went from 47 to 18 on 2026-12-08 (turn limit per section). The 7
  sections at (86, 47, -276) with road at their height on both sides are the gore nose's
  barrier between the ramp and the carriageway it leaves, which is right (checked 2026-12-09).
- **`vehicle-enter.spec.ts` fails** (seen 2026-11-08): after clicking ENTER beside the
  spawned car the player stays on foot. It fails the same way at 440ac84, so it predates
  the 2026-11-07 title and pavement work; bisect further back.
- **`gta-vehicle-interaction` Airplane is flaky** (seen 2026-11-08): in the full suite the
  plane stood 75 m above its spawn height once driving, during a restream; alone it passed.
- **Paving colour per palette.** The pavement's colours are fixed in `roads/pavements.ts`
  (`withPavingPattern`);
  `facadePalette.ts` already carries a `pavement` colour per palette.
- **Measure the lamp lights on a real GPU.** Four shadowed spot lights on every lit fragment
  has only been seen under SwiftShader; pick the count per quality tier from that.
- ~~**Real elevation.**~~ Done (2026-11-07): Mapterhorn terrain under the relief; see
  "Real elevation, next steps" below.

## Crashable street follow-ups (2026-11-28)

From `logs/2026-11-28-crashable-street.md`:

- **Islands at big junctions**, not only where the map's footpath crosses a street, and a
  keep-right bollard on an island's nose.
- **The bus passes 0.12 m from an island lamp's hitbox**; a bus off its line knocks one over.
- **Traffic signals could come apart** into pole and head the way lamps do.
- ~~**A broken lamp still lights its pool**~~: done 2026-12-02 (`logs/2026-12-02-world-and-rendering-pass.md`). Knocking over a street lamp, "no" board, or traffic/pedestrian signal extinguishes its emissive lens/panel, halo, real spot light, shadow decal, and baked `lampLightMap` pool (keeping coverage radius intact) and persists across street rebuilds.
- **Railing debris mixes concrete and steel**, as the strike does not say which look the
  section had.

## Night town follow-ups (2026-11-01)

- ~~The "no" boards have no colliders: a walker or a car passes through the pillars. They are
  not props in `propRegistry.ts`, so they cannot be knocked over either.~~ Done 2026-12-02:
  `noSignProps` registers colliders and base/screen debris pieces, and knocking a board down
  turns off its glowing faces, real light, shadow decal, and baked pool.
- Mid-block zebra crossings on major roads now carry paired vehicle and pedestrian traffic
  signals with stop lines and bus obedience (2026-12-02); signals on quiet residential
  streets stay unsignalised by design.
- Their light on the ground is the lamp light map's, which only the cinematic tier bakes;
  on the performance tier a board glows but throws no pool. Their glow, and the traffic
  signals' halos and pools, compile their programs at the first dusk, not in the warm-up
  (both start hidden, as the lamp halos do).
- The signals' road throws are flat quads 8 cm over the ground the mast stands on. Where
  the carriageway is lifted more than that over its verge (a deck, a ramp), the throw is
  under the road and does not show; a throw over a kerb lies flat through the kerb's step.
- A junction's walk signals have no crossing painted between them: the zebra planner
  (`roadCrossings.ts`) places crossings where a mapped footway meets a street, and does
  not know about the junction's signal search.
- The far-side and island heads are not read by the bus (`busCorridor.ts` finds its
  signals itself, without islands), which needs none of them to stop correctly.
- With the neon off, the shopfronts' own fascia lettering is the only signage, dimmed
  and broken on purpose. Turning neon back on is `DEFAULT_WORLD_FEATURES.neonSigns`.
- The music starts at the first press anywhere, not with the film itself, because the
  browser will not start audio before one. An installed app, or a site the browser has
  learnt the player plays sound on, may start it straight away.
- The music's volume is fixed (`MUSIC_VOLUME`); there is no slider, and the switch is not
  saved: every ride turns it back on.
