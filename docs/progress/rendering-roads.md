# Rendering: roads, junctions and bridges

Part of the [progress folder](README.md). 

- **A bridge's footway is one deck with its street** (2026-11-28, `roads/bridgeDecks.ts`'s
  `footwayDeckWays`). A footway or cycle track mapped as its own bridge within 3 m of a
  street deck's kerb, at its height, is gathered into the street's sheet: one deck, the
  parapet round the outside of both, and the footway's strip off the carriageway the
  street's sidewalk there, kerbed. A sheet's parapet is drawn wherever any of its ways is
  near the player (it was filed under its first way, and a big sheet could lose all of it),
  and a deck lamp stands out on a joined footway's sidewalk rather than in the lane. A
  platform mapped as a line beside a track is raised along it (`platformLineAreas`), and a
  closed one read as its area; a street running into a hidden passage ends square at its
  mouth (`passageMouths`). A street meeting a dug road at a junction, or its other
  carriageway alongside it, no longer roofs it as a tunnel: the slab of tube roof that stood
  over the street at Slussen's tunnel mouths is gone. A way tagged `indoor` (a station's
  concourse, a mall's walkways) is no road: drawn across squares, and under them lifting the
  streets to clear it, Odengatan nearly 10 m over Odenplan and Vasagatan 6 m over
  T-Centralen.
- **Squares, pedestrian streets, platforms and lowered kerbs** (2026-11-27). The tiles' `transportation`
  polygons were all dropped; the pedestrian and footway areas and the platforms on the
  ground are now `WorldData.plazas`.
  - A square is paved as part of the sidewalk (`SurfaceArea` in `roads/roadSurface.ts`):
    joined to the pavements beside it and rounded where they meet, the carriageway cut out
    with a kerb. Sergels torg was a lawn and Slottsbacken bare ground.
  - A pedestrian street (`WorldRoad.pedestrian`, OSM `highway=pedestrian`) through the
    built-up city is paved 7 m wide (`PEDESTRIAN_STREET_WIDTH`), not as a 2 m footpath.
  - A platform (`roads/platforms.ts`) stands over the ground by the track along it, a
    short step under a train's floor beside a railway or the tunnelbana, a step over the
    rails at a tram stop, a kerb high where no track runs by. Its edge along a track has a
    pale coping and a white line, it is solid (boxes with the bridges' frames), walked on
    through the paving's index, and a rider leaving a train steps off onto it.
  - The kerb drops to 2 cm where a footway's centreline crosses it, over the path's width
    and 0.3 m either side, ramping back up over 0.8 m (`roads/kerbDrops.ts`): the paving's
    outline gets a corner at each drop's sides and ramp feet.
  - Dev bridge: `__TERMINALVELOCITY_TUNNELS__.lookFrom(x, y, z, yaw, pitch)` puts the camera anywhere
    and `drawn(name)` says whether a mesh is built, for screenshot surveys.
- **The roads are one surface** (2026-11-16, `roads/roadSurface.ts`). The ways on the
  ground are widened, joined per 128 m tile with Clipper (WebAssembly since 2026-12-09) and closed by 2.5 m: every
  inside corner rounded, every gap under 5 m paved, small traffic islands filled, a
  roundabout's island kept. One asphalt for every drivable class. Junctions, merges,
  roundabouts, split carriageways and bends are all that one operation; the junction
  patches (`roadJunctions.ts`), the fills between ways (`roadCorridors.ts`), shade ramps,
  paint fades and the per-road draw order are gone.
  - Laid on the ground by partitioning it along the landuse banks' contours before it is
    triangulated, splitting edges that sag and lifting what is left
    (`roadSurfaceMesh.ts`), then draped on the elevation lattice. Ground surfaces are
    pulled toward the camera by 0.2% of their distance, at most 8 cm
    (`GROUND_SURFACE_PULL`). Nothing showed through the carriageway in probes of the built
    scene, flat or with Hills at Real.
  - Paint is strips over the surface, painted only where no other carriageway covers the
    line (`roadMarkings.ts`): a centre line stops at a junction, a slip road's edge line
    where its lane joins.
  - Sidewalks are the carriageways that take one, grown by its width, minus the
    carriageway, plus the paved footways (`sidewalks.ts`): raised to a 10 cm kerb at the
    road, falling to 4 cm over the ground behind. `PavementIndex.topAt` and the
    pavement occupancy are answered from them.
  - Decks adjoining at one height are one sheet (`bridgeDecks.ts`): one outline, one slab,
    heights blended across its ways, a railing only on the outline and open where a
    road carries on ([the rules](road-rules.md)). Physics stands on the sheet.
  - Tiles' outlines, triangles and sidewalks are cached across snapshots. First build at
    the start location 2.44 s (was 1.73 s); a streamed rebuild's street layer 1.03 s (was
    1.98 s).
  - Gone and not rebuilt: deck sidewalks, dropped kerbs and tactile paving, lowered kerbs
    across driveways, turning circles, the median's double line.
    and [`todo/rendering.md`](../todo/rendering.md).
  - 2026-11-17: contours of banks the carriageway never meets are left out of its
    partition (`curvesThatCut`, 7% off a first build), and every step of the road build
    that ran whole between two yields is sliced: the sidewalks, their geometry and walking
    index, a tile's triangles and closing, a sheet's outline and railing. The worst
    slices of a street and a streamed rebuild are back near what they were before the
    surface.
  - 2026-11-17: the ground's sidewalk ends square where its street leaves the ground (a
    `cut` surface layer at each ramp foot, bridge head and tunnel portal) instead of
    ringing across the road. A street's deck sheet has a 1.6 m sidewalk inside each
    outer edge, a kerb over the deck, from that same line, walked on and railed on; not
    round a median gap, facing another deck within 12 m, or beside a mapped footway deck.
    Deck sheets are kept across streamed snapshots (`DeckSheetCache`).
  - 2026-12-24: the street's kerbs close in to that sidewalk's over the last 20 m before the
    deck (`deckKerbs.ts`, the `narrow` layer), the ground's pavement draws in beside the ramp
    (the `ramp` layer, only as wide as the road), and the back of a pavement tapers where the
    street type changes (`pavementTapers.ts`).
  - 2026-12-24, after a check of all 1,100 bridge connections on the map: what the clipper and
    the triangulation lay is added up against what was asked for and any loss made good
    (`wholeOf`, `halvesOf`); a street or ramp whose end the map leaves within 1.5 m of the
    road it runs into is joined to it, clear of that road's ends (`roadCurves.ts`); a deck's
    sidewalk under 25 m is laid only where it carries on at both ends; and the asphalt
    between two one-way roads that merge or part is hatched (`hatchedAreas.ts`).
  - 2026-12-25: a deck's pieces share their corners (`withSharedCorners`) and keep the triangles
    that lie in line on a grade, so its asphalt has no hairline slits; two decks level side by side
    are one until they part, also where the one goes on to pass under the other; opposite
    carriageways have the double line or their edge lines, never both.
  - 2026-12-25: a street keeps its kerb and pavement through a dip under a bridge, up to the
    cutting's walls and between two carriageways that dip together (`cuttingWalks.ts`); and each
    kerb of a street closes in to a deck's by what is on its own side alone, so a fork or a side
    street opposite no longer leaves it a square step (`deckKerbs.ts`).
  - 2026-12-27: a deck's sidewalk is 2 m wide and lies outside its lanes, which the deck is wider
    for, so the street's kerb runs straight on; `deckKerbs.ts` and the `narrow` layer are gone.
- Superseded 2026-11-16 by the one road surface (top of this section). Ways that run
  side by side are drawn as the one road they make (2026-10-29,
  `roadCorridors.ts`). A pavement beside its street, a footway beside a cycle track and
  the two carriageways of a divided road are joined kerb to kerb across a gap of up to
  3m on the ground. A bridge drawn as several ways becomes one deck: the gap between
  decks (up to 6m, 2.5m to a pavement) is a slab of their own depth just under them, so
  there are no railings down the middle of Centralbron and no water between its
  carriageways. Physics stands on that slab, and it collides. Where two ways
  part, the fill ends in a notch, the paved gore of a fork, rather than in a square cut.
  Opposite carriageways get a solid double line down the median. A one-way carriageway or
  street paints its lanes across its width with no centre line. Side-by-side tagged
  bridges of one layer are lifted together, so one crossing's clearance no longer stands
  one carriageway 2.6m above the other. A street carrying straight on into a narrower one
  is drawn in to it over a taper.
  Since the same day's second round, a fill stops at a fork's paved nose and leaves a gap
  where a street crosses the median, and a one-way way that runs over another going the
  same way, a slip road merging, fades its markings out over the stretch and draws under
  it (`RoadMerge`).
  Where a road's two carriageways overlap instead, a strip over the band they share is
  drawn over both. It covers each one's inner edge line, grime and lanes there and paints
  the double line down its middle; on a bridge it is a top surface just over the decks.
  Two decks going the same way get a plain one where they overlap, a slip road joining a
  carriageway on a structure (2026-10-31, see
  `logs/2026-10-31-same-way-deck-bands.md`).
- Where a ramp carries on into the next way up off the ground, no ledge stands across the
  road at the joint, drawn or under the wheels. Each way's stub there is cut to what the
  bend between the two needs (2026-10-31, `RoadElevationProfile.stubs`, see
  `logs/2026-10-31-joined-deck-stubs.md`).
- A grass gore whose sharp point runs under a motorway lane no longer shows through it:
  the drape takes a cross-section where the point's ridge tops out, and the drawn bank
  insets a sharp corner by its exact miter where that fits between its sides (2026-10-31,
  see `logs/2026-10-31-gore-tip-under-lane.md`).
- A pavement's deck lying level on its carriageway's no longer flickers through it: the
  carriageway's deck wins the depth test, as the road is drawn over the path on the
  ground (2026-10-30, `PAVEMENT_DECK_DEPTH_BIAS`, see
  `logs/2026-10-30-bridge-pavement-flicker.md`).
- Superseded 2026-11-16 (one asphalt for every class). A road ending in a compound
  junction in another asphalt's grey, a motorway ramp's
  lighter one at the start, takes the junction's over the 15m before its mouth, and the
  crossings and fills on it with it (2026-10-31, `RoadShade`, the third component of
  `aRoadPaint`). Before, it stopped in a straight line across the road where the
  junction's paving began.
- **Zebra crossings** (`roadCrossings.ts`, 2026-10-29): where a footpath's centreline
  crosses a primary, secondary or tertiary street's at grade, at 60 degrees or squarer,
  half-metre stripes run across the street from kerb to kerb, 3m wide. They are drawn
  after every ground road and junction. Before, a pavement stopped at one kerb and began
  again at the other.
- **Performance, 2026-11-01:** the road build's longest slices are sliced (worst warm
  slice at Sergels Torg 149ms to 28ms, `render/mergeGeometriesJob.ts`); the scene's light
  count no longer changes at dusk, dawn or the car's first spawn, so nothing recompiles
  every lit program; and the bridge collider refresh costs about 0.2ms instead of 3 to
  30ms. Ways under construction are drawn as their class and never routed over.
- Roads drape over landuse banks instead of running buried through them, sit 3cm over the
  ground, carry lane paint in metres, and `pier` ways are timber boardwalks clear of the
  water from the quay out. Decks lying across a bank tilt, with their colliders, parapets
  and lamps. Islands are cut out of the water sheet, and no shore band paints over one.
  Lamp halos draw after every road.
- Bridge decks stand on piers (`bridgePiers.ts`): columns under a cap beam at an even
  spacing under every stretch clear of the ground, never on the carriageway the deck
  crosses and never in the middle of the water it spans. Each column collides. A
  grade-separated crossing is no longer taken for a signalled junction (no masts under a
  bridge, and the bus no longer stops on one for a red light below), and no shelter or post
  box stands at street level beside a bridge's lifted approach ramp. See
  `docs/logs/2026-10-17-bridge-piers-and-grade-separation.md`. See `docs/logs/2026-10-13-cinematic-world-and-camera-pass.md`.
- **Traffic lights** (`crossingSignals.ts`, `trafficLights.ts`) stand between the two halves
  of a zebra crossing, on its refuge island, and nowhere else (since 2026-12-24,
  [log](../logs/2026-12-24-traffic-lights-at-crossings.md)). One pole to a crossing carries
  everything ([log](../logs/2026-12-24-traffic-lights-on-one-pole.md)): a head each way along
  the street, under them a walk signal each way across it, and a push button. No street lamp
  stands on the island. Crossings within 35 m of each other are one installation: over two
  streets that cross, the arms of a junction in two phases. They cycle green/amber/red as a
  pure function of one clock, so a light off screen is never out of step. The bus obeys them:
  `resolveBusRoute` (`busCorridor.ts`) plans the same lights over its own fetched corridor, and
  the ride autopilot brakes for the nearest ahead stop that isn't green, re-checking every
  tick. The car and cross traffic remain unaffected.
- **How they are drawn** (`trafficLightMeshes.ts`): two draws for all of them by night and one
  by day. The masts, lenses included, are one instanced mesh; what each shows is two small
  instanced attributes, from which the shader lights the lens, the figure in a walk lens, the
  hood round it and the housing's face. The second draw is the glow, which is only there for
  whoever stands in front of the lens.
- **Their light** is real, as the ad boards' is. Each lit face is a pool of its own in the
  lamps' light map (`lampLightMap.ts`), out over the lane or the stripes it faces, recoloured in
  place when it changes, so the colour lies on the road, the walls and whoever walks through
  it. Nearby (at most two of the lamps' four shadow-casting spot lights) the heads throw
  shadows, and on the tier without shadow maps the shadow decals do (`lightShadows.ts`). At
  night each mast lays its own outline on the ground away from the two street lamps that light
  it most (`props/mastShadows.ts`). None of it is drawn by day, when the sun does it.
- Motorways and trunk roads paint as their own tier (`getRoadStyleKey`): a solid, wider,
  whiter centre line and a shade lighter asphalt than primary/secondary, without moving
  either out of the `major` `RoadFamily` that traffic-light and bus-stop placement key
  off.
- Z-fighting is handled structurally rather than by bias tuning: class-ordered road
  elevation plus a fixed per-road draw order, extruded landuse terrain instead of decals,
  and road elevation smoothed to clear terrain without spiking.
- Grade separation is a sampled `RoadElevationProfile` per affected road
  (`roadElevationProfile.ts`) that rendering and physics both read. A crossing resolves by
  normalized `structure`/`layer`, the winner lifts to a clearance the module owns, and
  that lift then ramps out through the *shared road nodes* at each end — so a bridge tagged
  over its span alone still meets the ordinary streets it joins at the same height instead
  of ending in mid-air. Roads with no separation evidence never enter the map.
- A road tagged `bridge` stands off the ground on the tag alone (`BRIDGE_MIN_DECK_LIFT`),
  whether or not the crossing search found a road beneath it — which in a city built on
  water is most of them. The lift is capped at what the span's own length can ramp out at
  the max grade, so a footbridge over a ditch stays a hump rather than pushing a viaduct's
  earthwork into the paths at both its ends.
- The deck slab has a *per-point* thickness, so the approach ramps that carry a bridge back
  to street level are extruded as the same structure and taper into the ground where they
  reach grade, instead of the tagged span ending on an end cap with a bare ribbon
  continuing off it.
- Decks and their ramps carry steel railings (`bridgeRailings.ts`, `railingMeshes.ts`:
  instanced, a tall one where people walk and a guardrail on motorways and trunk roads), built off the same mitered ribbon frame (`roadRibbon.ts`) as the carriageway so a
  post cannot drift off the deck at a bend. Height grows with the deck's own lift rather
  than switching on at a threshold, so a railing rises out of the approach as it climbs.
- **Bridges are solid from both sides, and the space under them is empty.** A committed
  build hands physics a list of `BridgeCollider` frames (`world/bridgeColliders.ts`), which
  `physics/bridgeLayer.ts` streams in and out around the player the way buildings and props
  already are. Deck frames are boxes one slab thick, so nothing fills the clearance
  underneath: a car or a pill passes under a viaduct instead of climbing an invisible wall,
  and the same slab stops a jump from below at its underside rather than hoisting the
  jumper onto the road above (`resolveCharacterCeiling`). Railing frames are read straight
  off the *rendered* parapet prisms, so every opening, bend and slope is identical in
  collision and in the mesh without a second placement algorithm.
- **Every body asks the ground where it already is.** `roadElevationAtPoint` and the shared
  `groundHeightAt` callback take a `maxHeight`, and answer with the highest road surface at
  or below it. Callers pass their own height plus a small step allowance, so a deck
  overhead can never become the surface a body stands on, while a body already on that deck
  keeps it. This is what makes driving, walking, riding and busing *under* a bridge work at
  all — the car and its wheels, the pill, the blob, the horse, the follow camera and the
  bus's four suspension corner probes all go through it.
- The point query resolves against the same mitered triangles the carriageway is drawn from
  rather than a capsule around the centreline, so the pavement at an outer bend and at the
  endpoint overlap where two ways meet is solid, and the empty inner corner of a bend is
  not. Crossings resolve lowest structure first, so an upper deck in a stack clears the
  actual lower deck rather than the terrain beneath both.
- Parapets stop at junctions. A railing post or rail is dropped where another profiled road
  covers it at *the same height* (within a few centimetres), which is a deck-height test
  rather than a layer-tag test — so a ramp joining a tagged span at grade opens too. The
  rail between two posts is sampled along its whole length, so a narrow path joining
  between two posts still gets an opening instead of a rail across its mouth. A road
  crossing *underneath* is at a different height and leaves the parapet intact.
- An elevated deck draws in its own merged, depth-writing pass ordered after every ground
  road, which is what stops the carriageway it crosses over from painting across it. Ground
  roads still do not write depth, so same-class junctions resolve by draw order as before.
  The deck variant also alpha-clips: a depth write happens whatever a fragment's alpha is,
  so the near-invisible fringe its edge and tip fades leave was being written as an
  invisible occluder and bit holes out of the water and the road under a deck's own end.
- A deck is also the one road geometry that casts: it is a closed slab (top, underside,
  walls, caps) standing over a carriageway, each face group carrying its own vertices so
  none of them borrows another's normal. Ground ribbons still only receive — they can cast
  nothing but onto themselves.
- A road ribbon's ends dissolve over exactly the half-width stub `extendRoadEndpoints`
  adds past each mapped endpoint, and not at all where the end is a deck standing off the
  ground with an approach ramp to hand over to, or where a junction patch covers it.
- **Junctions and dead ends look like roads** (`roadJunctions.ts`, 2026-10-18).
  Superseded 2026-11-16 by the one road surface (top of this section); kept as history.
  - Where three or more flat roads meet, through roads included, a patch fills the node
    with curved kerbs between the arms. The ends it covers keep a 5cm opaque stub and stop
    dissolving past the far kerb.
  - A bend of 25° or more gets its outside corner filled.
  - A residential street that just stops ends in a turning circle. The circle is kept off
    buildings, water, other roads and banks.
  - Every patch paves the pavement-occupancy index with its outline. Lamps, benches, bins,
    post boxes, shelters and scattered tree trunks keep off curved corners, turning circles
    and rounded ends (2026-10-20). A service road or path gets a rounded end of its own
    width.
  - Patches carry no centre line or wheel tracks (`aRoadPaint`). They drape over landuse
    kerbs along the same contours the ribbons use.
  - Each arm is fanned from its own end. An end is joined only where the patch covers it.
  - A main road running through a junction, or split into two ways at it, keeps its
    centre line across the patch.
  - Tunnels, decks, ramps, piers and anything meeting them are left as they were. A road
    with an elevation profile still gets its junction where it lies at grade around the
    node (2026-10-20). Before, any profile at all left a junction out: 604 of them on the
    cached map, now 387, each on a real lift or dig.
  - On the cached map: 1631 patches with 88.6k triangles in a build, beside 190k of
    ribbon. Planning takes 560–840ms per build, in about 530 slices at p95 about 3ms.
  - Each patch is ordered against its own roads in its style's draw call
    (`orderRoadDrawing`): over the ones that end in it, under the ones that carry on.
  - Junctions joined by links inside one junction (one-way links up to 40m, two-way up
    to 12m: a signalled box, a roundabout's ring, a staggered crossroads) are drawn as one
    (2026-10-29, `joinCompoundJunctions`). Every patch takes the links' style, each link
    gets a cover, and all of it draws after every ground road, so every road ending in it
    stops at its mouths. The junction under Värmdöleden at the start of the opening ride
    was a patchwork of two shades, square ends and edge lines.
  - A kerb's curve runs at most 6m past where the two kerb lines meet, so a shallow fork
    ends in a tight nose rather than a wedge of tarmac (2026-10-29). Patches and fills are
    worn as evenly dark as a ribbon's tracks and grime leave it on average
    (`UNPAINTED_WEAR`); they were about 5% lighter. See `docs/logs/2026-10-29-roads-junction-clusters-ramps-merges.md`.
- Footpaths are opaque warm gravel with a pixel and a half of antialiased edge, so a
  crossing is the colour of the paths into it. At 0.22 opacity every crossing compounded
  into a paler blob, and footbridge decks clipped every fragment away.
- The road elevation build is sliced into the frame budget: `buildRoadElevationProfilesJob`
  is a generator the surface build delegates to with `yield*`, yielding at each phase
  boundary and every 256 items inside its loops. Longest unyielded stretch 12.5ms -> 2.7ms
  at 3070 nearby roads, total time unchanged — which is the point of slicing.
- `buildRoadElevationProfiles` reads the ground through the terrain spatial index rather
  than scanning every landuse polygon per query — 2.1x at 1537 nearby roads, 3.9x at 3070,
  measured before and after. The index was the dominant cost of the whole step and had
  never been threaded into that module.
- Roads: corner-aware smoothing on import, so straight runs keep their vertex count and
  only real bends are rounded; and a shaded cross-fall, so a carriageway reads as a
  crowned surface without tripling its vertex count to build one.
