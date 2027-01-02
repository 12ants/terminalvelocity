# Street furniture and night visibility

Part of the [progress folder](README.md). 

- **The street is there to crash through** (2026-11-28).
  - Lamps stand every 20 m (from 30), with the caps half as large again.
  - A refuge island stands halfway across each zebra crossing on a wide two-way street, and
    in the median of a divided road: two raised halves, one of them with the crossing's
    traffic light and no other post, and the road's own level between them where people walk
    (since 2026-12-24).
  - Standing props are hit by boxes wider than drawn, a lamp's 0.6 m square, and weigh
    what they are drawn as.
  - Lamps (base, column, head), ad boards (two pillars and the panel) and bridge railing
    sections come apart into pieces when knocked loose.
  - A hard hit on any prop throws a puff of debris.
  - Bridge railings are fewer: none on culverts, and a ramp's from 1.2 m. They come in two
    looks per bridge, a concrete parapet or a motorway guardrail, and each 3 m section breaks
    off at about 25 km/h.
  -
- **The map's flights of steps are steps on a hill** (2026-11-20, `roads/stairways.ts`;
  only with real elevation). A way tagged steps (`WorldRoad.steps`, from the tiles'
  `subclass=steps`, its kind still `path`) is laid on the ground as stone treads: a riser
  of exactly 0.16 m where the ground rises past the tread before, a landing where it does
  not. Stood on like a doorstep. 81 flights and 796 treads round five places on the
  shipped tiles.
- **On a slope, doors, stoops and windows meet the ground** (2026-11-18, stage three of
  [`todo/door-paths.md`](../todo/door-paths.md); only with real elevation, the flat world
  is unchanged). The building's floor stays where it was:
  - Each wall gets a ground line. A window the hill reaches (sill within 0.3 m of the
    line) is not drawn, and the plinth rises with the ground. The line rides in the spare
    components of `aFacadeColor` and `aDoorGlass`, not a new attribute.
  - A door's wall is chosen with the height of the ground at its foot counted against it.
  - The door stands on its doorstep, and the doorstep on the ground: uphill the sill is
    lifted to the hill, and downhill the stoop grows to as many 16 cm risers as reach the
    ground, up to 12 (`MAX_STOOP_STEPS`). Where that does not fit, a shorter flight with
    the door lower in its wall.
  - A wall the ground falls further from than the facade is drawn down (4 m) stands on a
    plain stone foundation down to the ground (2026-11-19, 86 of 4 086 walls measured; see
    `logs/2026-11-19-wall-foundations.md`).

  On the shipped tiles round five places: doors with the sill under the ground went from
  142 of 721 to 1, doors with nothing down to the ground from 302 to 10, and half-buried
  windows from 1 514 to 2.
- **Doors face the street, and the pavement or a path reaches them** (2026-11-17, stages one
  and two of [`todo/door-paths.md`](../todo/door-paths.md)):
  - A door the map does not place goes in the wall the street is reached from
    (`roads/walkableIndex.ts`, per snapshot), not the longest.
  - The pavement runs on to any wall standing within 3 m behind it, and a door set up to
    12 m back gets a paved walk out to the pavement (`roads/doorPaving.ts`, as `paved` ways
    in the sidewalk band). Gamla stan's lanes are paved wall to wall.
  - Every other door gets a footpath, up to 40 m, to the nearest pavement, verge street,
    path, or a neighbour's door path. It goes straight out, or out a step and turned. It is
    paved in the city and gravel elsewhere.

  On the shipped tiles round five places, doors standing on something to walk on went
  from 141 of 720 to 685 of 721; most of the rest open onto enclosed courtyards. Mapped
  driveways stay dropped.
- The lit "no" boards (2026-11-09) are physics props a car at about 30 km/h knocks over, and
  share the four real lamp lights: the nearest lamps or boards get them, a board's in its
  own colour, three times as strong, from the face the player is in front of, so the
  boxman and the vehicles are lit by it and throw its shadow.
- The street detail follows the player (2026-11-09): pavements, lamps and their baked light
  pools, signals, shelters, furniture, post boxes, signs, neon, trees, bridge railings and
  piers are one street layer (`threeWorld.ts`'s `buildStreetInto`, `world:street`), rebuilt
  on its own, sliced and staged, once the player is 120 m from where it was last built,
  round a point 100 m ahead of them, and dropped behind them with the layer it replaces. It
  used to be built once per snapshot and run out a few hundred metres into a long drive.
  Generated props are named by position, so a knocked-over one stays down across rebuilds.
- Real lamp light (2026-11-07, `props/lampLightRig.ts`): the four lamps nearest the player
  carry shadow-casting spot lights over their baked pools, shading only the bodies that move
  (player, bus, cars), so the bus and the player throw shadows at night, on the road too.
  Streets are lit every 30 m (was 45 m) and the lamp caps are higher. Raised pavements
  (`roads/pavements.ts`, since 2026-11-16 grown from the road surface by
  `roads/sidewalks.ts`; see Rendering): along built-up streets, stood on by walkers and the furniture.
  Since 2026-11-07
  each side is one continuous strip of cross-sections along the mitered kerb line, carried
  round bends where the map splits a street into ways. It narrows past obstacles, runs up
  to a facade, and steps out round a junction's rounded corner at full width. It keeps off
  junction patches and the fills between ways as well as other carriageways. A 10 cm
  granite kerb with a chamfer over the road at every station, paving falling to 4 cm over
  the ground behind, faint procedural slab and kerb-stone joints. Built in slices.
  Paths carry on into them:
  a path across a pavement goes under it, with a dropped kerb and tactile paving where it
  reaches the street. A footway beside the street is taken into the pavement. Every
  pavement end ramps down to the road. Paths that stop a few metres short of a street are
  carried on to it (`roads/pathLinks.ts`). Footways where the streets have pavements are
  drawn in a paved grey (`repavePaths`, the `paved` road style); in woods and fields they
  stay gravel.
  Since 2026-11-07:
  a path leaving a pavement's back edge gets the paving run on 1.2m along it, rounded into
  the edge either side, and a footway turning away is followed back round a fillet. Paved
  footways draw the pavement's slabs. Until 2026-11-16, street bridges got a 1.6m sidewalk inside each edge
  of the deck, unless a footway is mapped on its own deck beside it, and the street's
  pavement rises with the approach ramp and narrows onto it. The pavement runs on across
  driveways (service roads up to 6m) with a 3cm lowered kerb, is 3.2m along main roads and
  2m along living streets, and is weathered in patches. Ramp and deck paving is its own
  mesh, not cut onto the ground lattice. `PavementIndex.topAt` takes a height ceiling.

- Street furniture keeps out of the trees and out of each other (`pavementOccupancy.ts`,
  2026-10-18). One index per world build holds what stands beside the roads: trees by
  trunk and by crown as drawn, mapped objects, signal heads, shelters, lamps, benches, bins
  and post boxes. The build fills it least freedom first (trees, mapped objects, signals,
  shelters, lamps, generated benches and bins, generated post boxes), and each stage
  commits only what survived its cap. Lamps and shelters step up to 4.5m and 6m along the
  kerb past what blocks them. Lamps prefer a gap between crowns, and two posts lighting
  the same carriageway stand at least 12m apart, which ended the cluster of first posts on
  every junction corner and the doubled post at every way continuation and tile seam. See
  `docs/logs/2026-10-18-shared-pavement-occupancy.md`. The scattered trees give way to all
  of it rather than the other way round: placed after the furniture, a fill tree is drawn
  only where its trunk and crown stay clear of what stands there, so a forest road's lamps
  stand clear of the spruces (`docs/logs/2026-10-18-trees-give-way-to-furniture.md`).
- A lamp post with nowhere to stand in reach of its kerb looks further out, behind a
  pavement the map draws as its own footway, and then on the kerb across the road
  (2026-10-20). Before this, 135 of the 350 verge posts due on the cached map were dropped,
  and every other post on a dual carriageway. Over the whole map the walk now places 2258
  lamps where it placed 1902.
- Furniture is generated along `minor` (residential) streets too, kept out of water and
  off bridge spans, and every placement cap keeps the nearest items. Lamps, signals and
  neon are sliced generators selected per road segment.
- At night each lamp lights a pool baked into a per-build lamp light map (warm under
  lamps, cool under shelters, coloured under neon) that roads, facades and the ground read,
  with a soft instanced halo per lamp. Main roads get 8m outreach-arm columns, side
  streets lanterns, decks parapet posts. See `docs/logs/2026-10-13-cinematic-world-and-camera-pass.md`.

- Sparse world data now gains deterministic roadside trash cans and benches, plus fountains
  in clear park/garden areas. Placement yields per candidate, caps at 180 generated objects,
  rejects roads, buildings and water, and stays within the building draw distance.
- Bins have lids, benches have supports and backrests, and fountains have a water surface
  and central jet. All parts remain instanced. Nearby bins and benches use breakaway prop
  physics; fountain basins have static collisions. Mapped furniture now shares terrain
  height between rendering and collision registration.
- Night ambient colors are brighter and street fill rises from 1.8 to 2.3 for better
  obstacle and road visibility. Daylight stops and the dark sky remain intact.
- New proposals: gameplay and
  engineering.

## Shelters, signs and other street objects

- Ad boards (`world/props/noSigns.ts`, 2026-11-01): free-standing advertising boards on
  two pillars (one at each end of the panel), at a seeded random spacing (about 230 m) and kerb along every carriageway but
  motorways, at least 120 m apart, clear of the furniture, roads, buildings and water.
  Since 2026-11-06 each face carries one of eight retro ads (`world/props/adPosters.ts`,
  images in `src/assets/ads/`, packed at runtime into one shared atlas the face shader
  samples by a per-instance index; the board is 3 x 4 m to match them), lit from behind:
  a poster by day, brighter at night with an additive glow round the board in the poster's
  own colour, and a 7.5 m pool of it baked into the lamp light map. Until the atlas has
  loaded a face says "no" in black on that colour, as every board did before. Four instanced draws, at most 48 boards a build, drawn to 300 m (2027-01-02), on the street-furniture toggle.
  The street lamps' and boards' lights shade whatever the player is at night (`lightShadows.ts`:
  up to three ground decals, on foot the body's outline from the light (`bodySilhouettes.ts`),
  softer away from the feet, as strong as the baked pool at that spot; `ThreeWorld.setShadowCaster`, sized per body in the runtime).
- Bus shelters (`world/busStops.ts`) are placed procedurally along primary/secondary/
  tertiary roads, 320m apart and alternating sides, the same way street lamps are —
  glass panels between metal corner bars, an arched roof, a wooden bench, and a
  fluorescent tube baked into a material colour on the lamps' own dusk curve. Seven
  instanced parts for the whole batch; on the street-furniture toggle. Scenery only —
  the bus does not yet serve them.
- Post boxes (`world/mailboxes.ts`) stand along residential, service and unclassified
  streets, 470m apart, all on one kerb of a given road (chosen from the road's own id, so
  a rebuild never moves one across the street), never within 40m of another box, surveyed
  or generated, and clear of every shelter, lamp, signal, tree and bench (the occupancy
  index above). Yellow body, arched lid, dark slot facing the pavement; five instanced
  parts, on the street-furniture toggle, and inspectable as "Post box". Individually
  mapped `amenity=post_box` nodes join the same batch (facing taken from the nearest
  road) instead of the crude generic prop they used to get.
- A bonfire camp (`bonfireCamp.ts` + `bonfireModel.ts`) stands at an authored point
  in Ryssbergen: five seated pills, a stone-ringed fire, and the first thing in the world
  that talks back. Walk within 6m and `E · LISTEN` surfaces one line from that pill's own
  wrapping sequence. Its fire is the second real light in the world after the phone torch,
  gated on the night factor and flickering as a pure function of the clock. Switched off
  since 2026-11-09 (`CAMP_ENABLED` in `features.ts`): not built, no LISTEN, and the
  "Listen at the bonfire" beat has no place to fire at.
- Lamp posts stand on the surface under them rather than at `y = 0`: the terrain beside the
  road, or — where the road is a deck — inboard of its kerb, inside the parapet, at the
  deck's own height. The deck height is asked per road at the lamp's own distance along it,
  so a lamp on the street running *under* a viaduct is not hoisted onto it.
- GLB models can be spawned from the companion repository `12ants/models` (dev tools →
  Model library). The catalogue is discovered from the repository listing so a model added
  there needs no change here, with a baked-in fallback when discovery fails; every spawn is
  normalised from its own bounding box so its longest side is 4m and its base is on the
  ground, and placed through the same ground sampler everything else uses. *Tip last* turns
  a model authored Z-up upright and re-fits it. Decoration only: no
  collision, and a world rebuild leaves them alone.
- Street furniture stands on the ground under it, not at `y = 0`: bus shelters, post boxes
  and traffic signals go through one `standOnGround` post-step off the shared terrain
  datum, and their collision frames follow. Deliberately a post-step rather than something
  the generators do (unlike the lamps, whose height also decides their *horizontal*
  placement) — where a shelter goes is a question about roads, how high it stands is a
  question about the ground.
